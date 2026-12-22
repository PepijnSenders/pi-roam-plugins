// Both services' connections on the server (`Connections`), server code only: the owner's app, the choice of what the
// agents may do, the place, the sign-in and its tokens, and the MCP server made from them. It checks no caller: the
// Settings thing (`server.ts`) lets only an owner in.
//
// - The app's secret and the tokens are in Pi's Secrets, bound to the Settings thing; the document holds their names
//   there. A new value is saved before the document names it, and an old one removed after; the start removes what a
//   stop left between the two.
// - A token is renewed before it runs out, one renewal at a time per service however many ask, under this object's own
//   life (a caller that leaves ends none). The new tokens are saved before anyone gets one: Slack takes a refresh token
//   once. A save that fails is tried again with the same tokens, not with a spent refresh token.
// - A renewal the service refuses, a choice or a client changed, or lost tokens end the sign-in with why (`ended`). Its
//   MCP server stays, without a token, so what the owner narrowed on it is there after the next sign-in. Sign out and
//   another place remove it.
// - The MCP server is made only once signed in and with a place chosen, never at a place nobody chose. Deleted by hand
//   (or with its place) it isn't made again: the place is no longer chosen.

import {
	awaitWithContext,
	bool,
	type Context,
	type Ctx,
	checkValue,
	contribute,
	type FacetHost,
	invalid,
	type MessageData,
	method,
	nul,
	obj,
	type P4Principal,
	PersonId,
	PluginError,
	type Reference,
	reportError,
	type Static,
	str,
	ThingId,
	union,
	until,
	WorkspaceId,
} from "@earendil-works/p4/v1";
import { AttemptId } from "@earendil-works/p4/v1/auth";
import { type McpServerId, McpServerKind } from "@earendil-works/p4/v1/mcp";
import { makeThing, OneThing, ServerRuntime, Things } from "@earendil-works/p4/v1/server";
import { CredentialSignIns } from "@earendil-works/p4/v1/server/auth";
import { McpSignInSources } from "@earendil-works/p4/v1/server/mcp";
import { Secrets, valueUnavailable, withSecret } from "@earendil-works/p4/v1/server/secrets";
import {
	Access,
	ConnectorsKind,
	Ended,
	FLOWS,
	Rule,
	SERVICES,
	ServiceId,
	type ServiceState,
	Services,
	scopesOf,
} from "./contract.ts";
import { messages, serviceName } from "./messages.ts";
import { type Client, MCP_URLS, renew, revoke, Tokens, whoIs } from "./oauth.ts";
import { connectorsPlugin } from "./plugin.ts";

/** What a finished sign-in hands over: the tokens, the scopes they have, and the client and choice it was made for. */
export const Credential = obj({
	clientId: str(),
	access: Access,
	tokens: Tokens,
	/** The scopes as the service said them, a space between. */
	scopes: str(),
});

/** What a finished sign-in hands over (see the schema). */
export type Credential = Static<typeof Credential>;

/** A sign-in as the document keeps it: its attempt, its tokens' name in Secrets, by whom, whose account. */
const SignIn = obj({
	attempt: AttemptId,
	secret: str(),
	person: PersonId,
	who: str(),
	access: Access,
	scopes: str(),
});
type SignIn = Static<typeof SignIn>;

/** One service in the document. */
const Kept = obj({
	client: union([obj({ clientId: str(), secret: str() }), nul()]),
	access: Access,
	place: union([WorkspaceId, nul()]),
	signIn: union([SignIn, nul()]),
	ended: union([Ended, nul()]),
	/** The MCP server this plugin made, and where. */
	server: union([obj({ thing: ThingId, place: WorkspaceId }), nul()]),
});
type Kept = Static<typeof Kept>;

/** A service nobody set up: read only, no place. */
const FIRST: Kept = { client: null, access: "read", place: null, signIn: null, ended: null, server: null };

/** Both services' connections. No token, code or secret is in it, only the names Secrets gave them. */
const Document = connectorsPlugin.document("connections", {
	schema: obj({ slack: Kept, gmail: Kept }),
	version: 1,
	initial: () => ({ slack: FIRST, gmail: FIRST }),
	persist: true,
	// Small and written seldom: a checkpoint each time keeps it a single row.
	checkpointWhen: () => true,
});

/** Both services' connections: see the file's head. */
export const Connections = connectorsPlugin.local("connections", {
	version: 1,
	params: {},
	members: {
		services: Services,
		/** Each service's sign-in now, by its attempt; `""`: none. What a service's MCP server connects again for. */
		signedIn: obj({ slack: str(), gmail: str() }),
		setClient: method(obj({ service: ServiceId, clientId: str(), clientSecret: str() })),
		removeClient: method(obj({ service: ServiceId })),
		setAccess: method(obj({ service: ServiceId, access: Access })),
		setPlace: method(obj({ service: ServiceId, place: WorkspaceId })),
		/** The client and the choice a sign-in is for, secret included, for the sign-in's flow; `null`: not set up. */
		client: method(
			obj({ service: ServiceId }),
			union([obj({ clientId: str(), clientSecret: str(), access: Access }), nul()]),
		),
		/** Adopts `person`'s finished `attempt` for `thing`, the Settings thing it was started for. */
		signIn: method(obj({ service: ServiceId, person: PersonId, attempt: AttemptId })),
		/** Signs out here and at the service; whether the service confirmed it. */
		signOut: method(obj({ service: ServiceId }), obj({ revoked: bool() })),
		/** An access token good for a while; `null` while signed out. */
		token: method(obj({ service: ServiceId }), union([str(), nul()])),
		/** MCP server `thing` was deleted. */
		gone: method(obj({ service: ServiceId, thing: ThingId })),
		/** What MCP server `thing` allows now; `null`: none of these. */
		ruleOf: method(obj({ thing: ThingId }), union([Rule, nul()])),
	},
});

/** A token this close to running out is renewed first. */
const RENEW_MS = 5 * 60_000;

/** The scopes a service adds by itself, which give no more than who the person is. */
const HARMLESS: ReadonlySet<string> = new Set(["identify"]);

/** The name of `service`'s sign-in source. */
const sourceOf = (service: ServiceId) => connectorsPlugin.id(service);

/** Serves `Connections` on `host`, and contributes both services' sign-in sources. */
export function serveConnections(host: FacetHost<P4Principal>): void {
	host.serve(
		Connections,
		(_params, self) => {
			const kept = self.document(Document);
			const live = Promise.withResolvers<Context>();
			const parts: Parts = {
				secrets: self.get(Secrets, {}),
				things: self.get(Things, {}),
				settings: self.get(OneThing, { kind: ConnectorsKind.name }),
				live: live.promise,
				signIns: (person, ctx) => ctx.get(CredentialSignIns, { person }),
				read: (service) => kept.value[service],
				write: (service, change, ctx) =>
					self.tx(async (tx) => {
						const draft = await tx.draft(kept);
						const next = change(draft[service]);
						if (next !== undefined) draft[service] = { ...draft[service], ...next };
					}, ctx),
			};
			const of = { slack: new Connection("slack", parts), gmail: new Connection("gmail", parts) };
			const runtime = self.registry(ServerRuntime);
			/** Runs `job` under this object's life, in a scope of its own: a caller that leaves ends nothing half done. */
			const whole = async <T>(job: (ctx: Ctx<P4Principal>) => Promise<T>, ctx: Context): Promise<T> =>
				awaitWithContext(runtime.value.host.root(job, await live.promise), ctx);
			self.onLive(async (ctx) => {
				live.resolve(ctx);
				try {
					const thing = await until(parts.settings.thing, (id) => id !== "", ctx);
					const tokens = SERVICES.flatMap((service) => {
						const { client, signIn } = kept.value[service];
						return [client?.secret, signIn?.secret].filter((each) => each !== undefined);
					});
					await parts.secrets.keepOnly({ thing, tokens }, ctx);
					for (const service of SERVICES) await whole((own) => of[service].follow(own), ctx);
				} catch (error) {
					if (ctx.abortSignal?.aborted !== true) {
						reportError("connectors: the MCP servers were not brought up to date", error, ctx);
					}
				}
			});
			return {
				services: self.derive([kept], ([now]) => ({
					slack: shown("slack", now.slack),
					gmail: shown("gmail", now.gmail),
				})),
				signedIn: self.derive([kept], ([{ slack, gmail }]) => ({
					slack: slack.signIn?.attempt ?? "",
					gmail: gmail.signIn?.attempt ?? "",
				})),
				setClient: ({ service, ...client }, ctx) => whole((own) => of[service].setClient(client, own), ctx),
				removeClient: ({ service }, ctx) => whole((own) => of[service].removeClient(own), ctx),
				setAccess: ({ service, access }, ctx) => whole((own) => of[service].setAccess(access, own), ctx),
				setPlace: ({ service, place }, ctx) => whole((own) => of[service].setPlace(place, own), ctx),
				client: ({ service }, ctx) => of[service].client(ctx),
				signIn: ({ service, person, attempt }, ctx) =>
					whole((own) => of[service].signIn(person, attempt, own), ctx),
				signOut: ({ service }, ctx) => whole((own) => of[service].signOut(own), ctx),
				token: async ({ service }, ctx) => (await of[service].token(ctx)) ?? null,
				gone: ({ service, thing }, ctx) => of[service].gone(thing, ctx),
				ruleOf: async ({ thing }) => {
					for (const service of SERVICES) {
						const { server, signIn, access } = kept.value[service];
						if (server?.thing === thing) return { service, access, person: signIn?.person ?? null };
					}
					return null;
				},
			};
		},
		// Its methods carry secrets between this plugin's own objects.
		{ untraced: true },
	);
	contribute(host, connectorsPlugin.id("sources"), (object) => {
		const connections = object.get(Connections, {});
		object.contribute(
			McpSignInSources,
			SERVICES.map((service) => ({
				source: sourceOf(service),
				maker: connectorsPlugin.name,
				label: messages.message("source", serviceName(service)),
				signedOut: messages.message("sourceSignedOut", serviceName(service)),
				url: () => MCP_URLS[service],
				token: async (context: Context) => (await connections.token({ service }, context)) ?? undefined,
				// A renewal is no change: the next request simply carries the new token.
				changes: object.derive([connections.signedIn], ([now]) => now[service]),
				gone: async (thing: McpServerId, ctx: Ctx<P4Principal>) => {
					await connections.gone({ service, thing }, ctx);
				},
			})),
		);
	});
}

/** What a connection works with. */
type Parts = {
	readonly secrets: Reference<typeof Secrets>;
	readonly things: Reference<typeof Things>;
	/** The Settings thing the secrets are bound to. */
	readonly settings: Reference<typeof OneThing>;
	/** The context of the object's life. */
	readonly live: Promise<Context>;
	signIns(person: PersonId, ctx: Ctx<P4Principal>): Promise<Reference<typeof CredentialSignIns>>;
	read(service: ServiceId): Kept;
	/** Writes the fields `change` answers from what is kept in the same transaction; `undefined`: none. */
	write(service: ServiceId, change: (now: Kept) => Partial<Kept> | undefined, ctx: Context): Promise<void>;
};

/** One service's connection. Its changes run one after another. */
class Connection {
	readonly #service: ServiceId;
	readonly #parts: Parts;
	#line: Promise<unknown> = Promise.resolve();
	/** The current tokens, read once from Secrets. */
	#tokens: { readonly attempt: AttemptId; readonly tokens: Tokens } | undefined;
	/** The renewal under way; tokens a renewal got that are not saved yet. */
	#renewing: { readonly attempt: AttemptId; readonly done: Promise<string | undefined> } | undefined;
	#unsaved: { readonly attempt: AttemptId; readonly tokens: Tokens } | undefined;
	/** The MCP server being removed by this plugin: its `gone` is no deletion by hand. */
	#removing: ThingId | undefined;

	constructor(service: ServiceId, parts: Parts) {
		this.#service = service;
		this.#parts = parts;
	}

	get #now(): Kept {
		return this.#parts.read(this.#service);
	}

	#write(change: (now: Kept) => Partial<Kept> | undefined, ctx: Context): Promise<void> {
		return this.#parts.write(this.#service, change, ctx);
	}

	/** Runs `job` after every earlier one settled. */
	#inLine<T>(job: () => Promise<T>): Promise<T> {
		const run = this.#line.then(job, job);
		this.#line = run.catch(() => undefined);
		return run;
	}

	setClient({ clientId, clientSecret }: Client, ctx: Ctx<P4Principal>): Promise<null> {
		return this.#inLine(async () => {
			const secret = await this.#save(clientSecret, ctx);
			const before = this.#now;
			await this.#write(() => ({ client: { clientId, secret } }), ctx);
			if (before.client !== null) await this.#forget(before.client.secret, ctx);
			// A new secret of the same client keeps its sign-ins; another client has none of them.
			if (before.client !== null && before.client.clientId !== clientId) await this.#end("client", ctx);
			return null;
		});
	}

	removeClient(ctx: Ctx<P4Principal>): Promise<null> {
		return this.#inLine(async () => {
			await this.#out(ctx);
			const { client } = this.#now;
			if (client === null) return null;
			await this.#write(() => ({ client: null }), ctx);
			await this.#forget(client.secret, ctx);
			return null;
		});
	}

	setAccess(access: Access, ctx: Ctx<P4Principal>): Promise<null> {
		if (scopesOf(this.#service, access) === undefined) {
			throw invalid("args", `connectors: ${this.#service} has no choice "${access}"`);
		}
		return this.#inLine(async () => {
			if (this.#now.access === access) return null;
			await this.#write(() => ({ access }), ctx);
			await this.#end("access", ctx);
			return null;
		});
	}

	setPlace(place: WorkspaceId, ctx: Ctx<P4Principal>): Promise<null> {
		return this.#inLine(async () => {
			await this.#write(() => ({ place }), ctx);
			await this.#follow(ctx);
			return null;
		});
	}

	async client(ctx: Context): Promise<{ clientId: string; clientSecret: string; access: Access } | null> {
		const { client, access } = this.#now;
		if (client === null) return null;
		return { clientId: client.clientId, clientSecret: await this.#read(client.secret, ctx), access };
	}

	signIn(person: PersonId, attempt: AttemptId, ctx: Ctx<P4Principal>): Promise<null> {
		return this.#inLine(async () => {
			// Every page of the owner showing the finished attempt hands it over: once is enough.
			if (this.#now.signIn?.attempt === attempt) return null;
			const signIns = await this.#parts.signIns(person, ctx);
			const thing = this.#parts.settings.thing.value;
			const adopted = await signIns.adopt({ attempt, flow: FLOWS[this.#service], thing }, ctx);
			const credential = adopted.credential as Credential;
			if (checkValue(Credential, credential) !== undefined) {
				throw invalid("args", "connectors: that is no sign-in of this plugin's");
			}
			const { tokens, scopes } = credential;
			const refuse = async (message: MessageData, english: string) => {
				await revoke(this.#service, tokens);
				return invalid("args", `connectors: ${english}`, { message });
			};
			const { client, access } = this.#now;
			if (client?.clientId !== credential.clientId || access !== credential.access) {
				throw await refuse(messages.message("changedMeanwhile"), "the client or the choice changed meanwhile");
			}
			if (this.#exceeds(scopes, access)) {
				throw await refuse(
					messages.message("excessScopes", serviceName(this.#service)),
					"the service gave more rights than the choice asks for",
				);
			}
			const who = await whoIs(this.#service, tokens.access);
			const secret = await this.#save(JSON.stringify(tokens), ctx);
			const before = this.#now.signIn;
			const signIn: SignIn = { attempt, secret, person, who, access, scopes };
			await this.#write(() => ({ signIn, ended: null }), ctx);
			// The old tokens are only dropped: Google takes back the account's whole grant with one, the new one's too.
			if (before !== null) await this.#forget(before.secret, ctx);
			await this.#follow(ctx);
			return null;
		});
	}

	signOut(ctx: Ctx<P4Principal>): Promise<{ revoked: boolean }> {
		return this.#inLine(() => this.#out(ctx));
	}

	/** Makes the MCP server follow what is kept: the start's pass. */
	follow(ctx: Ctx<P4Principal>): Promise<void> {
		return this.#inLine(() => this.#follow(ctx));
	}

	/** An access token good for a while; `undefined` while signed out. Throws while the service can't be asked. */
	async token(ctx: Context): Promise<string | undefined> {
		const { signIn } = this.#now;
		if (signIn === null) return undefined;
		const tokens = await this.#tokensOf(signIn, ctx);
		if (tokens === undefined) return undefined;
		if (tokens.expiresAt === null || tokens.expiresAt - Date.now() > RENEW_MS) return tokens.access;
		if (this.#renewing?.attempt !== signIn.attempt) {
			const done = this.#renew(signIn, tokens).finally(() => {
				if (this.#renewing?.done === done) this.#renewing = undefined;
			});
			// Each caller observes it; none left waiting leaves it unhandled.
			done.catch(() => undefined);
			this.#renewing = { attempt: signIn.attempt, done };
		}
		return awaitWithContext(this.#renewing.done, ctx);
	}

	/**
	 * MCP server `thing` was deleted: by hand or with its place, so the place is no longer chosen and none is made again.
	 * Not in the line: a removal of this plugin's waits for this answer there.
	 */
	async gone(thing: ThingId, ctx: Context): Promise<null> {
		if (this.#removing !== thing) {
			await this.#write((now) => (now.server?.thing === thing ? { server: null, place: null } : undefined), ctx);
		}
		return null;
	}

	/** Renews `signIn`'s tokens, which run out soon or did: the new access token. */
	async #renew(signIn: SignIn, tokens: Tokens): Promise<string | undefined> {
		const ctx = await this.#parts.live;
		const { attempt } = signIn;
		const current = () => this.#now.signIn?.attempt === attempt;
		let fresh = this.#unsaved?.attempt === attempt ? this.#unsaved.tokens : undefined;
		if (fresh === undefined) {
			// Without a refresh token the sign-in simply ran out.
			if (tokens.refresh === null) return this.#endWith(attempt, { why: "refused", code: "token_expired" }, ctx);
			const client = await this.client(ctx);
			if (client === null || !current()) return undefined;
			const answer = await renew(this.#service, client, tokens.refresh);
			switch (answer.kind) {
				case "refused":
					return this.#endWith(attempt, { why: "refused", code: answer.code }, ctx);
				case "unavailable":
					if (tokens.expiresAt !== null && tokens.expiresAt > Date.now()) return tokens.access;
					throw new PluginError(
						connectorsPlugin.id("unavailable"),
						`connectors: ${this.#service} can't renew the sign-in now`,
						{ message: messages.message("unavailable", serviceName(this.#service)) },
					);
				case "granted": {
					const { scopes } = answer.grant;
					if (scopes !== null && this.#exceeds(scopes.join(" "), signIn.access)) {
						await revoke(this.#service, answer.grant.tokens);
						return this.#endWith(attempt, { why: "excess", code: "" }, ctx);
					}
					fresh = answer.grant.tokens;
				}
			}
			this.#unsaved = { attempt, tokens: fresh };
		}
		const saving = fresh;
		return this.#inLine(async () => {
			if (!current()) {
				// Signed out while the service answered: the new tokens go the same way.
				this.#unsaved = undefined;
				await revoke(this.#service, saving);
				return undefined;
			}
			const thing = this.#parts.settings.thing.value;
			await this.#withBytes(JSON.stringify(saving), (value) =>
				this.#parts.secrets.replace({ thing, token: signIn.secret, value }, ctx),
			);
			this.#unsaved = undefined;
			this.#tokens = { attempt, tokens: saving };
			return saving.access;
		});
	}

	/** `signIn`'s tokens; `undefined` when they are lost, which ends it. */
	async #tokensOf(signIn: SignIn, ctx: Context): Promise<Tokens | undefined> {
		const { attempt } = signIn;
		if (this.#tokens?.attempt === attempt) return this.#tokens.tokens;
		let tokens: Tokens;
		try {
			tokens = JSON.parse(await this.#read(signIn.secret, ctx)) as Tokens;
		} catch (error) {
			// A vault that fails now is no loss: the next request tries again.
			if (!valueUnavailable(error)) throw error;
			if (this.#now.signIn?.secret !== signIn.secret) return undefined;
			return this.#endWith(attempt, { why: "lost", code: "" }, await this.#parts.live);
		}
		if (this.#now.signIn?.attempt !== attempt) return undefined;
		// A renewal may have put newer ones there while Secrets answered.
		if (this.#tokens?.attempt !== attempt) this.#tokens = { attempt, tokens };
		return this.#tokens.tokens;
	}

	/** Ends sign-in `attempt`, if it is still the current one, because of `ended`: its MCP server stays. */
	async #endWith(attempt: AttemptId, ended: Ended, ctx: Context): Promise<undefined> {
		await this.#inLine(async () => {
			const { signIn } = this.#now;
			if (signIn?.attempt !== attempt) return;
			await this.#write(() => ({ signIn: null, ended }), ctx);
			await this.#dropTokens(signIn, ctx);
		});
		return undefined;
	}

	/** Ends the current sign-in, if any, because the owner changed what it was for (`why`), also at the service. */
	async #end(why: Ended["why"], ctx: Context): Promise<void> {
		const { signIn } = this.#now;
		if (signIn === null) return;
		const tokens = await this.#lastTokens(signIn, ctx);
		await this.#write(() => ({ signIn: null, ended: { why, code: "" } }), ctx);
		await this.#dropTokens(signIn, ctx);
		if (tokens !== undefined) await revoke(this.#service, tokens);
	}

	/** Signs out: here first, then at the service; the MCP server goes. */
	async #out(ctx: Ctx<P4Principal>): Promise<{ revoked: boolean }> {
		const { signIn } = this.#now;
		const tokens = signIn === null ? undefined : await this.#lastTokens(signIn, ctx);
		await this.#write(() => ({ signIn: null, ended: null }), ctx);
		if (signIn !== null) await this.#dropTokens(signIn, ctx);
		const revoked = signIn === null || (tokens !== undefined && (await revoke(this.#service, tokens)));
		await this.#follow(ctx);
		return { revoked };
	}

	/** `signIn`'s tokens for a sign-out at the service; `undefined` when they can't be read: that ends no sign-out. */
	async #lastTokens(signIn: SignIn, ctx: Context): Promise<Tokens | undefined> {
		if (this.#unsaved?.attempt === signIn.attempt) return this.#unsaved.tokens;
		if (this.#tokens?.attempt === signIn.attempt) return this.#tokens.tokens;
		try {
			return JSON.parse(await this.#read(signIn.secret, ctx)) as Tokens;
		} catch {
			return undefined;
		}
	}

	async #dropTokens(signIn: SignIn, ctx: Context): Promise<void> {
		this.#tokens = undefined;
		this.#unsaved = undefined;
		await this.#forget(signIn.secret, ctx);
	}

	/** Makes the MCP server follow what is kept (see the file's head). Runs in the line. */
	async #follow(ctx: Ctx<P4Principal>): Promise<void> {
		const { things } = this.#parts;
		const { server, signIn, ended, place } = this.#now;
		if (server !== null) {
			if ((await things.nameOf({ thing: server.thing }, ctx)) === null) {
				// Deleted while this plugin didn't hear; or, with another place chosen, by a removal a stop cut short.
				await this.#write(() => (server.place === place ? { server: null, place: null } : { server: null }), ctx);
			} else if (server.place !== place || (signIn === null && ended === null)) {
				this.#removing = server.thing;
				try {
					await things.remove({ thing: server.thing }, ctx);
				} finally {
					this.#removing = undefined;
				}
				await this.#write(() => ({ server: null }), ctx);
			}
		}
		const now = this.#now;
		if (now.server !== null || now.signIn === null || now.place === null) return;
		const { thing } = await makeThing(
			things,
			McpServerKind,
			{
				workspace: now.place,
				name: this.#service,
				input: { transport: { kind: "http", url: MCP_URLS[this.#service] }, source: sourceOf(this.#service) },
				by: { kind: "plugin", plugin: connectorsPlugin.name },
				// A make that a stop cut short is answered the same thing again.
				key: connectorsPlugin.id(this.#service),
			},
			ctx,
		);
		const made = { thing, place: now.place };
		await this.#write(() => ({ server: made }), ctx);
		// Deleted right after its make: its `gone` found nothing kept.
		if ((await things.nameOf({ thing }, ctx)) === null) await this.gone(thing, ctx);
	}

	/** Whether `scopes` (a space between) hold more than choice `access` asks for. */
	#exceeds(scopes: string, access: Access): boolean {
		const asked = scopesOf(this.#service, access) ?? [];
		return scopes.split(" ").some((scope) => scope !== "" && !asked.includes(scope) && !HARMLESS.has(scope));
	}

	/** Saves `text` in Secrets: its name there. */
	#save(text: string, ctx: Context): Promise<string> {
		const thing = this.#parts.settings.thing.value;
		return this.#withBytes(text, (value) => this.#parts.secrets.put({ thing, value }, ctx));
	}

	/** Runs `use` with `text` as bytes, cleared afterwards. */
	async #withBytes<T>(text: string, use: (value: Uint8Array) => Promise<T>): Promise<T> {
		const value = new TextEncoder().encode(text);
		try {
			return await use(value);
		} finally {
			value.fill(0);
		}
	}

	/** The text Secrets keeps as `token`. */
	#read(token: string, ctx: Context): Promise<string> {
		const thing = this.#parts.settings.thing.value;
		return withSecret(this.#parts.secrets, { thing, token }, (value) => new TextDecoder().decode(value), ctx);
	}

	/** Removes what Secrets keeps as `token`; a failure leaves it to the next start. */
	async #forget(token: string, ctx: Context): Promise<void> {
		const thing = this.#parts.settings.thing.value;
		await this.#parts.secrets
			.remove({ thing, token }, ctx)
			.catch((error: unknown) => reportError("connectors: an old secret was not removed yet", error, ctx));
	}
}

/** `kept` as Settings shows it. */
function shown(service: ServiceId, { client, access, place, signIn, ended }: Kept): ServiceState {
	const asked = scopesOf(service, access) ?? [];
	const has = new Set(signIn?.scopes.split(" "));
	return {
		clientId: client?.clientId ?? "",
		access,
		place,
		signIn:
			signIn !== null
				? { kind: "signedIn", who: signIn.who, partial: asked.some((scope) => !has.has(scope)) }
				: client === null
					? { kind: "notSetUp" }
					: { kind: "signedOut", ended },
	};
}
