// OAuth at the two services, and nothing else that leaves this plugin: the address of the sign-in page, the exchange of
// a code, a renewal, a sign-out and whose account it is. Every address is a constant here: a client secret, a code or a
// token is sent to these alone (a redirect is refused, not followed), and the MCP servers' addresses (`MCP_URLS`), where
// pi.mcp sends the access token, are constants too. What a service answers is never passed on: only an error code of
// letters and `_`, so no failure can carry a token.

import { createHash } from "node:crypto";
import { lit, nul, num, obj, type Static, str, union } from "@earendil-works/p4/v1";
import type { ServiceId } from "./contract.ts";

/** Each service's MCP server. */
export const MCP_URLS: Readonly<Record<ServiceId, string>> = {
	slack: "https://mcp.slack.com/mcp",
	gmail: "https://gmailmcp.googleapis.com/mcp/v1",
};

/** Each service's OAuth endpoints, and the read of whose account a token is for. */
const ENDPOINTS = {
	slack: {
		authorize: "https://slack.com/oauth/v2_user/authorize",
		token: "https://slack.com/api/oauth.v2.user.access",
		revoke: "https://slack.com/api/auth.revoke",
		who: "https://slack.com/api/auth.test",
	},
	gmail: {
		authorize: "https://accounts.google.com/o/oauth2/v2/auth",
		token: "https://oauth2.googleapis.com/token",
		revoke: "https://oauth2.googleapis.com/revoke",
		who: "https://gmail.googleapis.com/gmail/v1/users/me/profile",
	},
} as const satisfies Record<ServiceId, Record<"authorize" | "token" | "revoke" | "who", string>>;

/** The issuer a return from Google names. Slack names none. */
const GOOGLE_ISSUER = "https://accounts.google.com";

/** How long one request to a service may take. */
const TIMEOUT_MS = 20_000;

/** The owner's app at a service. */
export type Client = { readonly clientId: string; readonly clientSecret: string };

/**
 * A sign-in's tokens, as Secrets keeps them. `refresh` `null`: the service gave none; `expiresAt` `null`: the access
 * token doesn't run out.
 */
export const Tokens = obj({ access: str(), refresh: union([str(), nul()]), expiresAt: union([num(), nul()]) });

/** A sign-in's tokens (see the schema). */
export type Tokens = Static<typeof Tokens>;

/** What the service gave: the tokens and the scopes it says they have (`null`: it said none). */
export type Grant = { readonly tokens: Tokens; readonly scopes: readonly string[] | null };

/** Why a request got nothing: the service `refused` it for good, or is `unavailable` now (worth another try). */
export const Refusal = union([obj({ kind: lit("refused"), code: str() }), obj({ kind: lit("unavailable") })]);

/** Why a request got nothing (see the schema). */
export type Refusal = Static<typeof Refusal>;

/** What a request for tokens came to. */
export type GrantAnswer = { readonly kind: "granted"; readonly grant: Grant } | Refusal;

/** The PKCE challenge (S256) of `verifier`. */
export function challengeOf(verifier: string): string {
	return createHash("sha256").update(verifier).digest("base64url");
}

/** The sign-in page of `service` for the owner's app, asking for `scopes`. */
export function authorizeUrl(
	service: ServiceId,
	asked: {
		readonly clientId: string;
		readonly scopes: readonly string[];
		readonly redirectUrl: string;
		readonly state: string;
		readonly verifier: string;
	},
): string {
	const url = new URL(ENDPOINTS[service].authorize);
	const query = {
		response_type: "code",
		client_id: asked.clientId,
		redirect_uri: asked.redirectUrl,
		scope: asked.scopes.join(" "),
		state: asked.state,
		code_challenge: challengeOf(asked.verifier),
		code_challenge_method: "S256",
		// A refresh token comes only with offline access, and again only with a new consent.
		...(service === "gmail" ? { access_type: "offline", prompt: "consent" } : {}),
	};
	for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
	return url.href;
}

/** Whether a return naming issuer `iss` (none: `undefined`) may be `service`'s (RFC 9207). */
export function issuedBy(service: ServiceId, iss: string | undefined): boolean {
	return iss === undefined || service !== "gmail" || iss === GOOGLE_ISSUER;
}

/** Exchanges the sign-in's `code` for tokens. */
export function exchange(
	service: ServiceId,
	client: Client,
	back: { readonly code: string; readonly redirectUrl: string; readonly verifier: string },
	signal: AbortSignal,
): Promise<GrantAnswer> {
	return grant(
		service,
		client,
		{
			grant_type: "authorization_code",
			code: back.code,
			redirect_uri: back.redirectUrl,
			code_verifier: back.verifier,
		},
		signal,
	);
}

/** New tokens for refresh token `refresh`; the answer keeps it where the service gives no new one. */
export async function renew(
	service: ServiceId,
	client: Client,
	refresh: string,
	signal?: AbortSignal,
): Promise<GrantAnswer> {
	const answer = await grant(service, client, { grant_type: "refresh_token", refresh_token: refresh }, signal);
	if (answer.kind !== "granted" || answer.grant.tokens.refresh !== null) return answer;
	return { kind: "granted", grant: { ...answer.grant, tokens: { ...answer.grant.tokens, refresh } } };
}

/** Ends the sign-in of `tokens` at `service`; whether the service confirmed it. */
export async function revoke(service: ServiceId, tokens: Tokens): Promise<boolean> {
	const answer =
		service === "slack"
			? await send(ENDPOINTS.slack.revoke, { method: "POST", headers: bearer(tokens.access) })
			: await send(ENDPOINTS.gmail.revoke, form({ token: tokens.refresh ?? tokens.access }));
	return answer.kind === "answered";
}

/** Whose account `access` is for, as a person knows it; `""` when the service doesn't say. */
export async function whoIs(service: ServiceId, access: string): Promise<string> {
	const answer = await send(ENDPOINTS[service].who, { method: "GET", headers: bearer(access) });
	if (answer.kind !== "answered") return "";
	const { body } = answer;
	const said =
		service === "slack" ? [text(body.user), text(body.team)].filter(Boolean).join(", ") : text(body.emailAddress);
	return said.slice(0, 300);
}

/** Asks the token endpoint of `service` for a grant. */
async function grant(
	service: ServiceId,
	{ clientId, clientSecret }: Client,
	asked: Readonly<Record<string, string>>,
	signal?: AbortSignal,
): Promise<GrantAnswer> {
	const answer = await send(
		ENDPOINTS[service].token,
		form({ ...asked, client_id: clientId, client_secret: clientSecret }),
		signal,
	);
	if (answer.kind !== "answered") return answer;
	const { body } = answer;
	const access = text(body.access_token);
	if (access === "") return { kind: "refused", code: "unknown_answer" };
	const seconds = typeof body.expires_in === "number" && body.expires_in > 0 ? body.expires_in : undefined;
	return {
		kind: "granted",
		grant: {
			tokens: {
				access,
				refresh: text(body.refresh_token) || null,
				expiresAt: seconds === undefined ? null : Date.now() + seconds * 1000,
			},
			scopes: typeof body.scope === "string" ? body.scope.split(/[\s,]+/).filter(Boolean) : null,
		},
	};
}

/** What a service answered: its JSON object, or why there is none. */
type Answer = { readonly kind: "answered"; readonly body: Readonly<Record<string, unknown>> } | Refusal;

/** Slack's error codes that say "not now", not "no". */
const SLACK_BUSY: ReadonlySet<string> = new Set([
	"fatal_error",
	"internal_error",
	"rate_limited",
	"ratelimited",
	"request_timeout",
	"service_unavailable",
	"team_added_to_org",
]);

/** Sends one request to `url`, one of the constants above. Never throws, and never tells what was sent or answered. */
async function send(url: string, init: RequestInit, signal?: AbortSignal): Promise<Answer> {
	const limit = AbortSignal.timeout(TIMEOUT_MS);
	let status: number;
	let body: Readonly<Record<string, unknown>>;
	try {
		const response = await fetch(url, {
			...init,
			redirect: "error",
			signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
		});
		status = response.status;
		const answered = await response.text();
		const parsed: unknown = answered === "" ? {} : JSON.parse(answered);
		body = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
	} catch {
		// The error may name what was sent.
		return { kind: "unavailable" };
	}
	if (status >= 500 || status === 429) return { kind: "unavailable" };
	const code = codeOf(body.error);
	// Slack says no with status 200 and `ok: false`.
	if (status < 400 && body.ok !== false && body.error === undefined) return { kind: "answered", body };
	return SLACK_BUSY.has(code) ? { kind: "unavailable" } : { kind: "refused", code };
}

/** The error code `error`, when it is one: letters and `_` alone, so nothing else a service writes passes. */
function codeOf(error: unknown): string {
	return typeof error === "string" && /^[a-z_]{1,50}$/.test(error) ? error : "unknown";
}

/** A POST of `fields` as a form. */
function form(fields: Readonly<Record<string, string>>): RequestInit {
	return {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
		body: new URLSearchParams(fields).toString(),
	};
}

/** The headers carrying access token `access`. */
function bearer(access: string): Record<string, string> {
	return { authorization: `Bearer ${access}`, accept: "application/json" };
}

/** `value` when it is text a header can carry or a page can show, else `""`. */
function text(value: unknown): string {
	return typeof value === "string" && !/[\p{Cc}]/u.test(value) ? value : "";
}
