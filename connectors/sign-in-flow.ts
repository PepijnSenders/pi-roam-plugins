// The services' sign-in flows (`CredentialFlows`): OAuth with the owner's own app, the browser coming back to Auth's one
// callback. Auth runs an attempt for one person, for ten minutes at most, and hands its tokens to that person alone;
// this flow makes the state and the PKCE verifier (32 random bytes each, for this attempt) and lets Auth claim the state
// once, at the exact redirect address. Only the Settings thing starts one (`server.ts`, an owner's), for itself.
//
// A failure here is shown as written, so it is this file's own words, in English (Auth takes no translation from a
// flow), with an error code at most. What an owner can mend is refused before (`startSignIn`) or after (`signIn`), in
// the person's language.

import { randomBytes } from "node:crypto";
import { isLoopback } from "@earendil-works/p4/v1";
import { type CredentialFlow, OAUTH_CALLBACK_PATH, type OAuthReturnHandler } from "@earendil-works/p4/v1/server/auth";
import { Connections, type Credential } from "./connections.ts";
import { BROWSER, FLOWS, type ServiceId, scopesOf } from "./contract.ts";
import { messages, serviceName } from "./messages.ts";
import { authorizeUrl, exchange, issuedBy } from "./oauth.ts";

/**
 * The redirect address of `service` for a page at `origin` (as Pi admitted its link), the one to register at the
 * service; `undefined` where the service takes none: both want HTTPS, Google also this machine's own address.
 */
export function redirectAddress(service: ServiceId, origin: string | undefined): string | undefined {
	const url = origin === undefined ? null : URL.parse(origin);
	if (url === null) return undefined;
	const allowed = url.protocol === "https:" || (service === "gmail" && url.protocol === "http:" && isLoopback(url));
	return allowed ? new URL(OAUTH_CALLBACK_PATH, url).href : undefined;
}

/** The sign-in flow of `service`; `returns` is where Auth hands over the browser's return. */
export function signInFlow(service: ServiceId, returns: () => OAuthReturnHandler | undefined): CredentialFlow {
	const name = serviceName(service);
	return {
		flow: FLOWS[service],
		methods: [{ method: BROWSER, label: messages.message("signIn"), browser: true }],
		failures: "own",
		run: async (interaction, { thing, browserOrigin }, ctx) => {
			const redirectUrl = redirectAddress(service, browserOrigin);
			const handler = returns();
			// A page may start any flow for no thing: this one only runs for the Settings thing, which checked the owner.
			if (thing === null || redirectUrl === undefined || handler === undefined) {
				throw new Error("Sign in from Settings → Slack and Gmail.");
			}
			const client = await (await ctx.get(Connections, {})).client({ service }, ctx);
			const scopes = client === null ? undefined : scopesOf(service, client.access);
			if (client === null || scopes === undefined) throw new Error(`Save the client of your ${name} app first.`);
			const state = randomBytes(32).toString("base64url");
			const verifier = randomBytes(32).toString("base64url");
			const waiting = handler.expect({ state, redirectUrl }, interaction.signal);
			try {
				const url = authorizeUrl(service, { clientId: client.clientId, scopes, redirectUrl, state, verifier });
				interaction.notify({ type: "auth_url", url });
				const back = await waiting.response;
				interaction.signal.throwIfAborted();
				if (back === null)
					throw new Error(`${name} gave no access: it was declined there, or the app isn't allowed.`);
				if (!issuedBy(service, back.iss))
					throw new Error("The answer didn't come from the service. Sign in again.");
				const answer = await exchange(
					service,
					client,
					{ code: back.code, redirectUrl, verifier },
					interaction.signal,
				);
				if (answer.kind === "unavailable") throw new Error(`${name} can't be reached now. Try again later.`);
				if (answer.kind === "refused") throw new Error(`${name} refused the sign-in (${answer.code}).`);
				// The scopes are what the choice is checked against: without them there is nothing to trust.
				if (answer.grant.scopes === null) throw new Error(`${name} didn't say what it gave. Sign in again.`);
				const credential: Credential = {
					clientId: client.clientId,
					access: client.access,
					tokens: answer.grant.tokens,
					scopes: answer.grant.scopes.join(" "),
				};
				return credential;
			} finally {
				waiting.close();
			}
		},
	};
}
