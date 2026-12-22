// Slack and Google for the tests, in this process: their sign-in pages, token endpoints and MCP servers, as far as the
// plugin uses them. The plugin's addresses are constants, and stay so: `standIns` replaces the test process's own
// `fetch`, answers those addresses itself, lets loopback through and refuses every other one, so no test reaches the
// network. Nothing in the plugin knows of it.
//
// The sign-in is checked as strictly as the services say they do: a registered redirect address, a code used once, the
// PKCE verifier of its challenge, the client's secret. A refresh token of Slack's works once and is replaced; Google's
// stays. An MCP server answers only a token that is valid now.

import { createHash, randomUUID } from "node:crypto";
import type { ServiceId } from "../contract.ts";

/** One tool as a stand-in's MCP server lists it. */
type Tool = { readonly name: string; readonly description: string; readonly inputSchema: object };

/** One request a stand-in got: its address, its form or JSON body, its bearer token. */
export type Seen = { readonly url: string; readonly body: unknown; readonly bearer: string };

/** A service's stand-in, and how the test makes it behave. */
export type Vendor = {
	/** The owner's app there. */
	readonly client: { readonly clientId: string; readonly clientSecret: string };
	/** The redirect addresses registered in the app. */
	readonly redirects: Set<string>;
	/** How long an access token lasts, in seconds; `undefined`: it doesn't run out and has no refresh token. */
	expiresIn: number | undefined;
	/** The scopes it gives instead of those asked for. */
	gives: string | undefined;
	/** The error code a renewal is refused with; `busy`: a server error; `undefined`: it works. */
	renewal: string | undefined;
	/** Held by a test: a renewal waits for it. */
	held: Promise<void> | undefined;
	/** Every secret it ever saw or gave: the client's secret, codes, tokens. */
	readonly secrets: Set<string>;
	/** The tokens that work now. */
	readonly valid: Set<string>;
	/** What it was asked, by endpoint. */
	readonly seen: { token: Seen[]; revoke: Seen[]; calls: { name: string; arguments: unknown }[] };
	/** What a person's browser does with the sign-in address `url`: agrees, and comes back to this address. */
	agree(url: string): URL;
};

/** Both stand-ins, and putting the real `fetch` back. */
export type StandIns = Readonly<Record<ServiceId, Vendor>> & { close(): void };

const tool = (name: string): Tool => ({ name, description: `Runs ${name}.`, inputSchema: { type: "object" } });

/** The tools each lists: some that read, one that drafts, one that sends, one no plugin knows. */
const TOOLS: Readonly<Record<ServiceId, readonly Tool[]>> = {
	slack: ["slack_read_channel", "slack_send_message_draft", "slack_send_message", "slack_new_tool"].map(tool),
	gmail: ["search_threads", "create_draft", "send_message", "trash_thread"].map(tool),
};

/** A service's stand-in, whose app's secrets start with its name. */
function vendor(service: ServiceId): Vendor & {
	token(form: URLSearchParams): object | number;
} {
	const codes = new Map<string, { challenge: string; redirect: string; scope: string }>();
	const refresh = new Map<string, string>();
	const secret = (kind: string) => {
		const made = `${service}-${kind}-${randomUUID()}`;
		own.secrets.add(made);
		return made;
	};
	const refuse = (error: string) => (service === "slack" ? { ok: false, error } : { status: 400, error });
	const grant = (scope: string, kept?: string) => {
		const access = secret("access");
		own.valid.add(access);
		const next = own.expiresIn === undefined ? undefined : (kept ?? secret("refresh"));
		if (next !== undefined) refresh.set(next, scope);
		return {
			...(service === "slack" ? { ok: true, user_id: "U1", team: { name: "acme" } } : {}),
			access_token: access,
			scope,
			...(next === undefined
				? {}
				: { expires_in: own.expiresIn, ...(kept === undefined ? { refresh_token: next } : {}) }),
		};
	};
	const own = {
		client: { clientId: `${service}-app`, clientSecret: `${service}-client-secret-${randomUUID()}` },
		redirects: new Set<string>(),
		expiresIn: undefined as number | undefined,
		gives: undefined as string | undefined,
		renewal: undefined as string | undefined,
		held: undefined as Promise<void> | undefined,
		secrets: new Set<string>(),
		valid: new Set<string>(),
		seen: { token: [], revoke: [], calls: [] } as Vendor["seen"],
		agree: (address: string) => {
			const { searchParams: asked } = new URL(address);
			const redirect = asked.get("redirect_uri") ?? "";
			if (!own.redirects.has(redirect)) throw new Error(`${redirect} is not registered`);
			if (asked.get("client_id") !== own.client.clientId) throw new Error("another client");
			if (asked.get("code_challenge_method") !== "S256") throw new Error("no PKCE");
			const code = secret("code");
			codes.set(code, {
				challenge: asked.get("code_challenge") ?? "",
				redirect,
				scope: own.gives ?? asked.get("scope") ?? "",
			});
			const back = new URL(redirect);
			back.searchParams.set("code", code);
			back.searchParams.set("state", asked.get("state") ?? "");
			if (service === "gmail") back.searchParams.set("iss", "https://accounts.google.com");
			return back;
		},
		token: (form: URLSearchParams): object | number => {
			if (form.get("client_id") !== own.client.clientId || form.get("client_secret") !== own.client.clientSecret) {
				return refuse("invalid_client");
			}
			if (form.get("grant_type") === "refresh_token") {
				if (own.renewal === "busy") return 503;
				if (own.renewal !== undefined) return refuse(own.renewal);
				const spent = form.get("refresh_token") ?? "";
				const scope = refresh.get(spent);
				if (scope === undefined) return refuse("invalid_grant");
				if (service === "gmail") return grant(scope, spent);
				refresh.delete(spent);
				return grant(own.gives ?? scope);
			}
			const code = codes.get(form.get("code") ?? "");
			codes.delete(form.get("code") ?? "");
			const verified = createHash("sha256")
				.update(form.get("code_verifier") ?? "")
				.digest("base64url");
			if (code === undefined || code.challenge !== verified || code.redirect !== form.get("redirect_uri")) {
				return refuse("invalid_grant");
			}
			return grant(code.scope);
		},
	};
	own.secrets.add(own.client.clientSecret);
	return own;
}

/** Puts the stand-ins in place of the network. */
export function standIns(): StandIns {
	const real = globalThis.fetch;
	const slack = vendor("slack");
	const gmail = vendor("gmail");
	const of = { slack, gmail };
	const json = (body: object | number) => {
		if (typeof body === "number") return new Response("<html>busy</html>", { status: body });
		return Response.json(body, { status: "status" in body ? Number(body.status) : 200 });
	};
	/** The token endpoint and the revocation of `service`. */
	const token = async (service: ServiceId, seen: Seen) => {
		of[service].seen.token.push(seen);
		await of[service].held;
		return json(of[service].token(seen.body as URLSearchParams));
	};
	const revoked = (service: ServiceId, seen: Seen) => {
		of[service].seen.revoke.push(seen);
		of[service].valid.clear();
		return json({ ok: true });
	};
	const who = (service: ServiceId, seen: Seen, body: object) =>
		of[service].valid.has(seen.bearer) ? json(body) : json({ status: 401, ok: false, error: "invalid_auth" });
	const answers: Readonly<Record<string, (seen: Seen) => Response | Promise<Response>>> = {
		"https://slack.com/api/oauth.v2.user.access": (seen) => token("slack", seen),
		"https://slack.com/api/auth.revoke": (seen) => revoked("slack", seen),
		"https://slack.com/api/auth.test": (seen) => who("slack", seen, { ok: true, user: "ann", team: "acme" }),
		"https://mcp.slack.com/mcp": (seen) => mcp("slack", slack, seen),
		"https://oauth2.googleapis.com/token": (seen) => token("gmail", seen),
		"https://oauth2.googleapis.com/revoke": (seen) => revoked("gmail", seen),
		"https://gmail.googleapis.com/gmail/v1/users/me/profile": (seen) =>
			who("gmail", seen, { emailAddress: "ann@acme.example" }),
		"https://gmailmcp.googleapis.com/mcp/v1": (seen) => mcp("gmail", gmail, seen),
	};
	globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return real(input, init);
		const answer = answers[url.origin + url.pathname];
		if (answer === undefined) throw new Error(`the tests reach no ${url.origin}`);
		const sent = await request.text();
		const form = request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded") === true;
		return answer({
			url: request.url,
			body: form ? new URLSearchParams(sent) : sent === "" ? null : JSON.parse(sent),
			bearer: (request.headers.get("authorization") ?? "").replace(/^Bearer /, ""),
		});
	};
	return {
		slack,
		gmail,
		close: () => {
			globalThis.fetch = real;
		},
	};
}

/** An MCP server's answer (Streamable HTTP, JSON) to one message, to a token that works now. */
function mcp(service: ServiceId, { valid, seen }: Vendor, { body, bearer }: Seen): Response {
	if (!valid.has(bearer)) return new Response("", { status: 401, headers: { "www-authenticate": "Bearer" } });
	if (body === null) return new Response("", { status: 405 });
	const message = body as { id?: unknown; method: string; params?: { name: string; arguments: unknown } };
	if (message.id === undefined) return new Response(null, { status: 202 });
	const ok = (result: object) => Response.json({ jsonrpc: "2.0", id: message.id, result });
	switch (message.method) {
		case "initialize":
			return ok({
				protocolVersion: "2025-06-18",
				capabilities: { tools: {} },
				serverInfo: { name: service, version: "1.0.0" },
			});
		case "tools/list":
			return ok({ tools: TOOLS[service] });
		case "tools/call":
			if (message.params !== undefined) seen.calls.push(message.params);
			return ok({ content: [{ type: "text", text: `${message.params?.name} ran` }] });
		default:
			return ok({});
	}
}
