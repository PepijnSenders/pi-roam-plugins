// End to end on a real server (`testServer` with this plugin), Auth, Secrets, MCP and the things the real ones, Slack
// and Google the stand-ins of `vendors.ts`, the browser's return a real request to Auth's callback at an https name:
// - only an owner sets up: another Admin sees the state and changes nothing, an Editor and agents don't hold it;
// - the whole sign-in, the exact address, scopes and PKCE it asks with, a wrong, reused and cancelled state, a refused
//   code, more rights than chosen, and the MCP server made only once signed in and with a place;
// - renewals: one for many callers, the new token saved before use (a restart goes on with it), a busy service, a
//   refusal that signs out with why;
// - a changed choice, a changed place, a deletion by hand, signing out;
// - agents: they read, a send waits for the owner's yes to the whole text and runs once, a decline and "read only"
//   run nothing, also under another alias;
// - no secret in any member, log line, transcript or file of the data directory.

import assert from "node:assert/strict";
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type Host,
	idOf,
	type P4Principal,
	Request,
	RequestInbox,
	type ThingId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/p4/v1";
import type { AttemptId } from "@earendil-works/p4/v1/auth";
import { Project } from "@earendil-works/p4/v1/coding";
import { McpServerKind } from "@earendil-works/p4/v1/mcp";
import { makeWorkspace, OneThing, Things } from "@earendil-works/p4/v1/server";
import { CredentialSignIns } from "@earendil-works/p4/v1/server/auth";
import {
	builtInPlugin,
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	type TestThings,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/p4/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/p4/v1/worker";
import { Connections } from "../connections.ts";
import { type Access, ConnectorsKind, type ServiceId, type ServiceState, scopesOf } from "../contract.ts";
import { type StandIns, standIns } from "./vendors.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** A copy of the plugin without `node_modules`, inside its folder so its imports resolve; `.gitignore` names it. */
const COPY = join(ROOT, ".e2e", "atlas-connectors");

/** A plugin of the test's that lets Pi answer at `HOST`, as a real one behind HTTPS does. */
const HOSTS = join(ROOT, ".e2e", "hosts");
const HOST = "pi.example.com";
const REDIRECT = `https://${HOST}/x/pi.auth/callback`;

async function copyPlugins(): Promise<void> {
	await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
	await mkdir(COPY, { recursive: true });
	for (const name of await readdir(ROOT)) {
		if (["node_modules", "test", ".e2e"].includes(name)) continue;
		await cp(join(ROOT, name), join(COPY, name), { recursive: true });
	}
	await mkdir(HOSTS);
	await writeFile(
		join(HOSTS, "plugin.json"),
		JSON.stringify({ name: "hosts", version: "1.0.0", title: "Hosts", description: "The test's https name." }),
	);
	await writeFile(
		join(HOSTS, "server.ts"),
		`import { defineFacet } from "@earendil-works/p4/v1";
import { Http } from "@earendil-works/p4/v1/server";
export default defineFacet((_host, self) => self.contribute(Http, { hosts: ["${HOST}"] }));
`,
	);
}

let t: TestServer;
let store: TestThings;
let owner: PagePerson;
let settings: ThingId;
let shop: WorkspaceId;
let lab: WorkspaceId;
let vendors: StandIns;
/** The owner's page at the https name. */
let page: Host<P4Principal>;

before(async () => {
	vendors = standIns();
	await copyPlugins();
	t = await testServer({ plugins: [COPY, HOSTS, TEST_MODEL_PROVIDER] }, context);
	store = await thingsStore(t.host, context);
	owner = await machineOwner(t, context);
	shop = await project("Shop");
	lab = await project("Lab");
	await ready();
});

after(async () => {
	try {
		await t?.close(context);
	} finally {
		vendors.close();
		await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
	}
});

/** Holds the server's things anew: at the start, and after a restart. */
async function ready(): Promise<void> {
	settings = await t.host.root(async (ctx) => {
		const one = await ctx.get(OneThing, { kind: ConnectorsKind.name });
		return until(one.thing, (thing) => thing !== "", within("the Settings thing", ctx));
	}, context);
	page = await t.client(owner, context, { host: HOST });
}

/** Every case starts with no client, read only, and stand-ins that behave. */
beforeEach(async () => {
	for (const service of ["slack", "gmail"] as const) {
		const vendor = vendors[service];
		Object.assign(vendor, { expiresIn: undefined, gives: undefined, renewal: undefined, held: undefined });
		vendor.redirects.clear();
		vendor.redirects.add(REDIRECT);
		await manage((all, ctx) => all.removeClient({ service }, ctx));
		await manage((all, ctx) => all.setAccess({ service, access: "read" }, ctx));
		Object.assign(vendor.seen, { token: [], revoke: [], calls: [] });
	}
});

/** A project named `name` right below Pi, made by the owner. */
function project(name: string): Promise<WorkspaceId> {
	return t.host.root(async (ctx) => {
		const by = { kind: "person", person: owner.person } as const;
		const input = { folder: ids.folder(t.home) };
		return (await makeWorkspace(await ctx.get(Things, {}), Project, { workspace: store.pi, name, input, by }, ctx))
			.workspace;
	}, context);
}

/** The Settings thing as Manage gives it in `ctx`, or `undefined`. */
async function managed(ctx: Ctx<P4Principal>) {
	const held = await ctx.get(ConnectorsKind.contract, { workspace: store.pi, thing: settings as never });
	return withTicks(held, "manage");
}

/** The Settings thing as Manage gives it. */
type Manage = NonNullable<Awaited<ReturnType<typeof managed>>>;

/** Runs `fn` with the Settings thing as `from`'s page holds it (the owner's by default). */
function manage<T>(fn: (all: Manage, ctx: Ctx<P4Principal>) => Promise<T>, from = page): Promise<T> {
	return from.root(async (ctx) => {
		const all = await managed(ctx);
		assert.ok(all !== undefined, "Manage is given");
		return fn(all, ctx);
	}, context);
}

/** How `service` stands. */
const state = (service: ServiceId): Promise<ServiceState> =>
	manage(async (all) => (all.services.value as Record<ServiceId, ServiceState>)[service]);

/** Saves the stand-in's client for `service`. */
const setUp = (service: ServiceId) => manage((all, ctx) => all.setClient({ service, ...vendors[service].client }, ctx));

/** Starts a sign-in as the owner: its attempt, and the address the browser opens. */
async function start(service: ServiceId): Promise<{ attempt: AttemptId; url: string }> {
	const attempt = await manage((all, ctx) => all.startSignIn({ service }, ctx));
	const now = await attemptWhere(attempt, (each) => each.status !== "working" || each.notices.length > 0);
	const notice = now.status === "working" ? now.notices.find((each) => each.type === "auth_url") : undefined;
	assert.ok(notice?.type === "auth_url", JSON.stringify(now));
	return { attempt, url: notice.url };
}

/** The owner's attempt `attempt` once `done` holds for it. */
function attemptWhere(attempt: AttemptId, done: (now: Shown) => boolean): Promise<Shown> {
	return t.host.root(async (ctx) => {
		const signIns = await ctx.get(CredentialSignIns, { person: owner.person });
		const now = await until(
			signIns.attempt,
			(each) => each?.attempt === attempt && done(each),
			within("the attempt", ctx),
		);
		assert.ok(now !== null);
		return now;
	}, context);
}
type Shown = NonNullable<Awaited<ReturnType<typeof shownAttempt>>>;
const shownAttempt = async (ctx: Ctx<P4Principal>) =>
	(await ctx.get(CredentialSignIns, { person: owner.person })).attempt.value;

/** The browser coming back to `url` from the service's page: the callback's status. */
function comeBack(url: URL): Promise<number> {
	return new Promise((resolve, reject) => {
		httpRequest(
			{
				hostname: "127.0.0.1",
				port: t.port,
				path: url.pathname + url.search,
				headers: {
					host: url.host,
					"sec-fetch-site": "cross-site",
					"sec-fetch-mode": "navigate",
					"sec-fetch-dest": "document",
				},
			},
			(response) => {
				response.resume();
				resolve(response.statusCode ?? 0);
			},
		)
			.on("error", reject)
			.end();
	});
}

/** A finished attempt: started, agreed to, come back. */
async function finished(service: ServiceId): Promise<AttemptId> {
	const { attempt, url } = await start(service);
	assert.equal(await comeBack(vendors[service].agree(url)), 200);
	const now = await attemptWhere(attempt, (each) => each.status !== "working");
	assert.equal(now.status, "done", JSON.stringify(now));
	return attempt;
}

/** The whole sign-in to `service` with choice `access`, its server at `place` (`null`: no place). */
async function signIn(service: ServiceId, access: Access = "read", place: WorkspaceId | null = shop): Promise<void> {
	await setUp(service);
	await manage((all, ctx) => all.setAccess({ service, access }, ctx));
	if (place !== null) await manage((all, ctx) => all.setPlace({ service, place }, ctx));
	const attempt = await finished(service);
	await manage((all, ctx) => all.signIn({ service, attempt }, ctx));
}

/** The plugin's MCP server for `service`, by its thing; `undefined`: none. */
async function serverOf(service: ServiceId): Promise<{ thing: ThingId; workspace: WorkspaceId } | undefined> {
	return page.root(async (ctx) => {
		for (const workspace of [store.pi, shop, lab]) {
			const list = await ctx.get(ThingsList, { workspace, kind: McpServerKind.name, from: "here" });
			const { rows } = await until(list.list, () => true, within("the MCP servers", ctx));
			const row = rows.find(({ name }) => name === service);
			const thing = row === undefined ? undefined : idOf(McpServerKind, row);
			if (thing !== undefined) return { thing, workspace };
		}
		return undefined;
	}, context);
}

/** The plugin's MCP server for `service` once it stands as `kind`, with its tools' names. */
async function standing(service: ServiceId, kind: "connected" | "signIn"): Promise<string[]> {
	const at = await serverOf(service);
	assert.ok(at !== undefined, `an MCP server for ${service}`);
	return page.root(async (ctx) => {
		const read = withTicks(await ctx.get(McpServerKind.contract, at as never), "read");
		assert.ok(read !== undefined);
		await until(read.status, (status) => status.kind === kind, within(`${service} ${kind}`, ctx));
		return read.tools.value.map(({ name }) => name);
	}, context);
}

/** A token of `service` as pi.mcp asks for one. */
const token = (service: ServiceId) =>
	t.host.root(async (ctx) => (await ctx.get(Connections, {})).token({ service }, ctx), context);

/** Refused with `words` in its message. */
const refused = (promise: Promise<unknown>, words: RegExp) => assert.rejects(promise, words);

describe("who sets it up", () => {
	it("is an owner alone", async () => {
		const admin = await person(t, { name: "Ben", in: [store.pi], role: "admin" }, context);
		const theirs = await t.client(admin, context, { host: HOST });
		await manage(async (all, ctx) => {
			assert.equal((all.services.value as Record<ServiceId, ServiceState>).slack.signIn.kind, "notSetUp");
			const service = "slack" as const;
			const ownerOnly = /only an owner/;
			await refused(all.redirectAddresses({}, ctx), ownerOnly);
			await refused(all.setClient({ service, clientId: "a", clientSecret: "b" }, ctx), ownerOnly);
			await refused(all.removeClient({ service }, ctx), ownerOnly);
			await refused(all.setAccess({ service, access: "write" }, ctx), ownerOnly);
			await refused(all.setPlace({ service, place: shop }, ctx), ownerOnly);
			await refused(all.startSignIn({ service }, ctx), ownerOnly);
			await refused(all.signIn({ service, attempt: "a1" as AttemptId }, ctx), ownerOnly);
			await refused(all.signOut({ service }, ctx), ownerOnly);
		}, theirs);
		const editor = await person(t, { name: "Cleo", in: [store.pi], role: "editor" }, context);
		await (await t.client(editor, context)).root(async (ctx) => {
			assert.equal(await managed(ctx).catch(() => undefined), undefined, "an Editor has no Manage");
		}, context);
		assert.deepEqual((await state("slack")).access, "read");
	});

	it("needs a client, and an address the service returns to", async () => {
		await refused(
			manage((all, ctx) => all.startSignIn({ service: "slack" }, ctx)),
			/no client/,
		);
		await setUp("slack");
		await setUp("gmail");
		assert.deepEqual(await manage((all, ctx) => all.redirectAddresses({}, ctx)), {
			slack: REDIRECT,
			gmail: REDIRECT,
		});
		// On the machine itself Pi has an http address: Google takes that one, Slack none.
		const local = await t.client(owner, context);
		const here = await manage((all, ctx) => all.redirectAddresses({}, ctx), local);
		assert.deepEqual(here, { slack: null, gmail: `http://127.0.0.1:${t.port}/x/pi.auth/callback` });
		await refused(
			manage((all, ctx) => all.startSignIn({ service: "slack" }, ctx), local),
			/no return/,
		);
	});
});

describe("a sign-in", () => {
	it("asks with exactly the choice's scopes, PKCE and the shown address", async () => {
		const asked = async (service: ServiceId, access: Access) => {
			await manage((all, ctx) => all.setAccess({ service, access }, ctx));
			return new URL((await start(service)).url);
		};
		await setUp("slack");
		await setUp("gmail");
		const states = new Set<string>();
		for (const [service, access] of [
			["slack", "read"],
			["slack", "write"],
			["gmail", "read"],
			["gmail", "drafts"],
			["gmail", "write"],
		] as const) {
			const url = await asked(service, access);
			const of = url.searchParams;
			assert.equal(
				url.origin + url.pathname,
				service === "slack"
					? "https://slack.com/oauth/v2_user/authorize"
					: "https://accounts.google.com/o/oauth2/v2/auth",
			);
			assert.deepEqual(of.get("scope")?.split(" "), scopesOf(service, access));
			assert.equal(of.get("redirect_uri"), REDIRECT);
			assert.equal(of.get("client_id"), vendors[service].client.clientId);
			assert.equal(of.get("code_challenge_method"), "S256");
			assert.match(of.get("code_challenge") ?? "", /^[\w-]{43}$/);
			assert.match(of.get("state") ?? "", /^[\w-]{43}$/);
			assert.ok(!url.href.includes(vendors[service].client.clientSecret));
			states.add(of.get("state") ?? "");
		}
		assert.equal(states.size, 5, "a new state each time");
		// Reading alone can write nowhere, and no Gmail choice but the last can send.
		assert.ok(!(scopesOf("slack", "read") ?? []).some((scope) => scope.includes("write")));
		assert.deepEqual(scopesOf("slack", "drafts"), undefined);
		await refused(
			manage((all, ctx) => all.setAccess({ service: "slack", access: "drafts" }, ctx)),
			/no choice/,
		);
	});

	it("takes the right state once, and no other", async () => {
		await setUp("slack");
		const { attempt, url } = await start("slack");
		const back = vendors.slack.agree(url);
		const wrong = new URL(back);
		wrong.searchParams.set("state", "x".repeat(43));
		assert.notEqual(await comeBack(wrong), 200, "a wrong state");
		const elsewhere = new URL(back);
		elsewhere.host = `127.0.0.1:${t.port}`;
		assert.notEqual(await comeBack(elsewhere), 200, "another origin than the one registered");
		assert.equal((await attemptWhere(attempt, () => true)).status, "working", "neither spent the attempt");
		assert.equal(await comeBack(back), 200);
		await attemptWhere(attempt, (each) => each.status === "done");
		assert.notEqual(await comeBack(back), 200, "the same state again");
		assert.equal(vendors.slack.seen.token.length, 1, "one exchange");
		// Nothing is kept until the owner's page hands the attempt over, and it is that person's alone.
		assert.equal((await state("slack")).signIn.kind, "signedOut");
		await manage((all, ctx) => all.signIn({ service: "slack", attempt }, ctx));
		assert.deepEqual((await state("slack")).signIn, { kind: "signedIn", who: "ann, acme", partial: false });
		await manage((all, ctx) => all.signIn({ service: "slack", attempt }, ctx));
		await manage((all, ctx) => all.signOut({ service: "slack" }, ctx));
		await assert.rejects(
			manage((all, ctx) => all.signIn({ service: "slack", attempt }, ctx)),
			"used once",
		);
	});

	it("is the person's who started it, another owner's page can't take it", async () => {
		const dora = await person(t, { name: "Dora", in: [store.pi], role: "admin" }, context);
		await store.setOwner({ person: dora.person, owner: true }, context);
		const theirs = await t.client(dora, context, { host: HOST });
		await setUp("gmail");
		const attempt = await finished("gmail");
		await assert.rejects(manage((all, ctx) => all.signIn({ service: "gmail", attempt }, ctx), theirs));
		assert.equal((await state("gmail")).signIn.kind, "signedOut");
		await manage((all, ctx) => all.signIn({ service: "gmail", attempt }, ctx));
		assert.equal((await state("gmail")).signIn.kind, "signedIn");
	});

	it("forgets the state of an attempt that ended", async () => {
		await setUp("gmail");
		const { attempt, url } = await start("gmail");
		await t.host.root(
			async (ctx) => (await ctx.get(CredentialSignIns, { person: owner.person })).cancel({ attempt }, ctx),
			context,
		);
		assert.notEqual(await comeBack(vendors.gmail.agree(url)), 200);
		assert.equal(vendors.gmail.seen.token.length, 0);
	});

	it("ends with a code of the service's when it refuses, and with none of its words", async () => {
		await setUp("gmail");
		const { attempt, url } = await start("gmail");
		const back = vendors.gmail.agree(url);
		const code = back.searchParams.get("code") ?? "";
		back.searchParams.set("code", `${code}-changed`);
		assert.equal(await comeBack(back), 200);
		const now = await attemptWhere(attempt, (each) => each.status === "ended");
		const said = JSON.stringify(now);
		assert.match(said, /Gmail refused the sign-in \(invalid_grant\)/);
		assert.ok(!said.includes(code));
		const other = await start("gmail");
		const foreign = vendors.gmail.agree(other.url);
		foreign.searchParams.set("iss", "https://evil.example.com");
		await comeBack(foreign);
		assert.match(
			JSON.stringify(await attemptWhere(other.attempt, (each) => each.status === "ended")),
			/didn't come from the service/,
		);
	});

	it("keeps none that got more rights than the owner chose", async () => {
		await setUp("slack");
		vendors.slack.gives = `${scopesOf("slack", "read")?.join(",")},chat:write`;
		const attempt = await finished("slack");
		await refused(
			manage((all, ctx) => all.signIn({ service: "slack", attempt }, ctx)),
			/more rights/,
		);
		assert.equal((await state("slack")).signIn.kind, "signedOut");
		assert.equal(vendors.slack.seen.revoke.length, 1, "given back at the service");
	});

	it("says when the service left out a right", async () => {
		vendors.gmail.gives = scopesOf("gmail", "read")?.join(" ");
		await signIn("gmail", "drafts", null);
		assert.deepEqual((await state("gmail")).signIn, { kind: "signedIn", who: "ann@acme.example", partial: true });
	});

	it("doesn't fit a choice or a client changed meanwhile", async () => {
		await setUp("gmail");
		const attempt = await finished("gmail");
		await manage((all, ctx) => all.setAccess({ service: "gmail", access: "write" }, ctx));
		await refused(
			manage((all, ctx) => all.signIn({ service: "gmail", attempt }, ctx)),
			/changed meanwhile/,
		);
	});
});

describe("the MCP server", () => {
	it("is made at the chosen place once signed in, never before, and goes with a sign-out", async () => {
		await signIn("slack", "read", null);
		assert.equal(await serverOf("slack"), undefined, "no place chosen");
		await manage((all, ctx) => all.setPlace({ service: "slack", place: shop }, ctx));
		assert.equal((await serverOf("slack"))?.workspace, shop);
		assert.ok((await standing("slack", "connected")).includes("slack_send_message"));
		await manage((all, ctx) => all.setPlace({ service: "slack", place: lab }, ctx));
		assert.equal((await serverOf("slack"))?.workspace, lab, "moved");
		await standing("slack", "connected");
		const out = await manage((all, ctx) => all.signOut({ service: "slack" }, ctx));
		assert.deepEqual(out, { revoked: true });
		assert.equal(await serverOf("slack"), undefined);
		assert.equal(await token("slack"), null);
		assert.equal((await state("slack")).place, lab, "the place stays chosen for the next sign-in");
	});

	it("deleted by hand, isn't made again until a place is chosen", async () => {
		await signIn("gmail");
		const at = await serverOf("gmail");
		assert.ok(at !== undefined);
		await t.host.root(async (ctx) => (await ctx.get(Things, {})).remove({ thing: at.thing }, ctx), context);
		const now = await state("gmail");
		assert.deepEqual([now.place, now.signIn.kind], [null, "signedIn"]);
		assert.equal(await serverOf("gmail"), undefined);
		await manage((all, ctx) => all.setPlace({ service: "gmail", place: shop }, ctx));
		await standing("gmail", "connected");
	});

	it("stays without a token when the choice changes, and works again after a new sign-in", async () => {
		await signIn("gmail");
		await standing("gmail", "connected");
		const before = await serverOf("gmail");
		await manage((all, ctx) => all.setAccess({ service: "gmail", access: "write" }, ctx));
		assert.deepEqual((await state("gmail")).signIn, {
			kind: "signedOut",
			ended: { why: "access", code: "" },
		});
		assert.equal(vendors.gmail.seen.revoke.length, 1, "the old rights are given back");
		await standing("gmail", "signIn");
		const attempt = await finished("gmail");
		await manage((all, ctx) => all.signIn({ service: "gmail", attempt }, ctx));
		await standing("gmail", "connected");
		assert.deepEqual(await serverOf("gmail"), before, "the same one, with what the owner set on it");
	});
});

describe("a renewal", () => {
	it("is one for many callers, and replaces the refresh token before anyone gets the new access", async () => {
		vendors.slack.expiresIn = 60;
		await signIn("slack", "read", null);
		const held = Promise.withResolvers<void>();
		vendors.slack.seen.token.length = 0;
		vendors.slack.held = held.promise;
		const asked = Array.from({ length: 5 }, () => token("slack"));
		await new Promise((resolve) => setTimeout(resolve, 100));
		vendors.slack.expiresIn = 43_200;
		held.resolve();
		const got = new Set(await Promise.all(asked));
		assert.equal(got.size, 1);
		assert.equal(vendors.slack.seen.token.length, 1, "asked once");
		assert.ok(vendors.slack.valid.has([...got][0] ?? ""));
		assert.deepEqual([await token("slack")], [...got], "and not again while it lasts");
	});

	it("goes on after a restart with the token it saved", { timeout: 300_000 }, async () => {
		vendors.slack.expiresIn = 60;
		await signIn("slack");
		// Each of these spends the refresh token before it: Slack's works once.
		await token("slack");
		await token("slack");
		t = await t.restart(context);
		store = await thingsStore(t.host, context);
		await ready();
		const now = await token("slack");
		assert.ok(now !== null && vendors.slack.valid.has(now));
		assert.equal((await state("slack")).signIn.kind, "signedIn");
		await standing("slack", "connected");
	});

	it("waits out a busy service", async () => {
		vendors.gmail.expiresIn = 60;
		await signIn("gmail", "read", null);
		vendors.gmail.renewal = "busy";
		const now = await token("gmail");
		assert.ok(now !== null && vendors.gmail.valid.has(now), "the old one while it lasts");
		assert.equal((await state("gmail")).signIn.kind, "signedIn");
		vendors.gmail.renewal = undefined;
		assert.notEqual(await token("gmail"), now);
	});

	it("that is refused signs out, saying why", async () => {
		vendors.gmail.expiresIn = 60;
		await signIn("gmail");
		vendors.gmail.renewal = "invalid_grant";
		assert.equal(await token("gmail"), null);
		assert.deepEqual((await state("gmail")).signIn, {
			kind: "signedOut",
			ended: { why: "refused", code: "invalid_grant" },
		});
		await standing("gmail", "signIn");
	});

	it("that brings more rights signs out", async () => {
		vendors.slack.expiresIn = 60;
		await signIn("slack", "read", null);
		vendors.slack.gives = `${scopesOf("slack", "read")?.join(" ")} chat:write`;
		assert.equal(await token("slack"), null);
		assert.deepEqual((await state("slack")).signIn, { kind: "signedOut", ended: { why: "excess", code: "" } });
	});
});

describe("the agents", () => {
	let h: TestHarness | undefined;
	/** Texts agents and pages saw, for the last case. */
	const texts: string[] = [];

	/** A session's agents right below Pi, holding the service's tools (`tool`: one of them). */
	async function agents(service: ServiceId): Promise<TestHarness> {
		h = await testHarness(t, { plugins: [COPY, builtInPlugin("mcp")] }, context);
		const at = await serverOf(service);
		assert.ok(at !== undefined);
		await h.held(at.thing, (held) => held.granted.has("use"), context);
		await standing(service, "connected");
		return h;
	}

	/** Has the agent run `code`; its result as the model gets it. */
	async function run(harness: TestHarness, code: string): Promise<string> {
		harness.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		await harness.ask("Go on.", context);
		const said = harness.results().at(-1)?.text ?? "";
		texts.push(said);
		return said;
	}

	/** The owner's one open request once it is there, answered by `answer`: its input. */
	function answered(answer: "allow" | "decline"): Promise<unknown> {
		return page.root(async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			for (const end = Date.now() + 30_000; Date.now() < end; ) {
				const [row] = (await inbox.page({ closed: false, limit: 10 }, ctx)).rows;
				if (row !== undefined) {
					const held = await ctx.get(Request, { request: row.request });
					if (answer === "allow") await held.answer?.({ answer: {} }, ctx);
					else await held.decline?.({}, ctx);
					texts.push(JSON.stringify(row));
					return row.input;
				}
				await new Promise((resolve) => setTimeout(resolve, 100));
			}
			throw new Error("no request came");
		}, context);
	}

	after(async () => h?.close(context));
	beforeEach(async () => {
		await h?.close(context);
		h = undefined;
	});

	it("read, and send only after the owner's yes to the whole text", { timeout: 300_000 }, async () => {
		await signIn("slack", "write", store.pi);
		const harness = await agents("slack");
		assert.match(
			await run(harness, `text(JSON.stringify(await tools.mcp__slack__slack_read_channel({ channel_id: "C1" })));`),
			/slack_read_channel ran/,
		);
		await run(
			harness,
			`text(JSON.stringify(await tools.mcp__slack__slack_send_message_draft({ message: "a draft" })));`,
		);
		assert.deepEqual(
			vendors.slack.seen.calls.map(({ name }) => name),
			["slack_read_channel", "slack_send_message_draft"],
			"neither asked",
		);
		const text = `Hello <@U2>\n${"all of it ".repeat(500)}‮end`;
		const code = `text(JSON.stringify(await tools.mcp__slack__slack_send_message(${JSON.stringify({ channel_id: "C1", message: text })})));`;
		const sending = run(harness, code);
		const input = await answered("allow");
		assert.deepEqual(input, {
			service: "slack",
			tool: "mcp__slack__slack_send_message",
			fields: [
				{ name: "channel_id", value: "C1" },
				{ name: "message", value: text.replace("‮", "\\u{202e}") },
			],
		});
		assert.equal(vendors.slack.seen.calls.length, 2, "nothing was sent before the yes");
		assert.match(await sending, /slack_send_message ran/);
		assert.deepEqual(vendors.slack.seen.calls.at(-1), {
			name: "slack_send_message",
			arguments: { channel_id: "C1", message: text },
		});
		// The yes was for that one call: the same again asks again. A tool the plugin doesn't know asks too.
		const again = run(harness, code);
		await answered("decline");
		assert.match(await again, /declined/);
		const unknown = run(harness, `text(JSON.stringify(await tools.mcp__slack__slack_new_tool({})));`);
		await answered("decline");
		assert.match(await unknown, /declined/);
		assert.equal(vendors.slack.seen.calls.length, 3, "sent once");
	});

	it("ask under any alias of the server", { timeout: 300_000 }, async () => {
		await signIn("slack", "write", store.pi);
		const at = await serverOf("slack");
		await page.root(async (ctx) => {
			const edit = withTicks(await ctx.get(McpServerKind.contract, at as never), "configure");
			await edit?.setAlias({ alias: "chat" }, ctx);
		}, context);
		const harness = await agents("slack");
		assert.match(await run(harness, `text(JSON.stringify(await tools.mcp__chat__slack_read_channel({})));`), /ran/);
		const sending = run(
			harness,
			`text(JSON.stringify(await tools.mcp__chat__slack_send_message({ message: "Hi" })));`,
		);
		await answered("decline");
		assert.match(await sending, /declined/);
		assert.equal(vendors.slack.seen.calls.length, 1);
	});

	it("can't write with less than Read and write, whatever they try", { timeout: 300_000 }, async () => {
		await signIn("gmail", "drafts", store.pi);
		const harness = await agents("gmail");
		assert.match(
			await run(harness, `text(JSON.stringify(await tools.mcp__gmail__create_draft({ subject: "Hi" })));`),
			/ran/,
		);
		assert.match(
			await run(harness, `text(JSON.stringify(await tools.mcp__gmail__send_message({ subject: "Hi" })));`),
			/create drafts here, nothing else/,
		);
		await manage((all, ctx) => all.setAccess({ service: "gmail", access: "read" }, ctx));
		const attempt = await finished("gmail");
		await manage((all, ctx) => all.signIn({ service: "gmail", attempt }, ctx));
		await standing("gmail", "connected");
		assert.match(
			await run(harness, `text(JSON.stringify(await tools.mcp__gmail__create_draft({ subject: "Hi" })));`),
			/only read gmail/,
		);
		assert.deepEqual(
			vendors.gmail.seen.calls.map(({ name }) => name),
			["create_draft"],
		);
	});

	it("lose the tools when the owner signs out", { timeout: 300_000 }, async () => {
		await signIn("gmail", "read", store.pi);
		const harness = await agents("gmail");
		assert.match(await run(harness, `text(JSON.stringify(await tools.mcp__gmail__search_threads({})));`), /ran/);
		await manage((all, ctx) => all.signOut({ service: "gmail" }, ctx));
		assert.doesNotMatch(
			await run(harness, `text(JSON.stringify(await tools.mcp__gmail__search_threads({})));`),
			/ran/,
		);
		assert.equal(vendors.gmail.seen.calls.length, 1);
	});

	it("and pages never see a secret, and no file holds one", { timeout: 300_000 }, async () => {
		for (const service of ["slack", "gmail"] as const) {
			vendors[service].expiresIn = 60;
			await signIn(service, "write", store.pi);
			await token(service);
			const at = await serverOf(service);
			await page.root(async (ctx) => {
				const read = withTicks(await ctx.get(McpServerKind.contract, at as never), "configure");
				assert.ok(read !== undefined);
				await until(read.status, (status) => status.kind === "connected", within("connected", ctx));
				texts.push(JSON.stringify([read.transport.value, read.source.value, read.status.value, read.tools.value]));
			}, context);
			texts.push(JSON.stringify(await state(service)));
			texts.push(JSON.stringify(await attemptOfOwner()));
		}
		texts.push(JSON.stringify(t.errors.map((error) => String((error as { error?: unknown }).error ?? error))));
		const files = await readdir(t.dataDir, { recursive: true, withFileTypes: true });
		for (const file of files) {
			if (file.isFile()) texts.push(await readFile(join(file.parentPath, file.name), "latin1"));
		}
		const secrets = [...vendors.slack.secrets, ...vendors.gmail.secrets];
		assert.ok(secrets.length > 20);
		assert.ok(
			texts.filter((text) => text.includes("slack-app")).length > 1,
			"the client id is there: the search works",
		);
		for (const secret of secrets) {
			assert.ok(!texts.some((text) => text.includes(secret)), `${secret.split("-").slice(0, 2).join(" ")} was seen`);
		}
	});

	/** The owner's last attempt as their page is shown it. */
	const attemptOfOwner = () => t.host.root(shownAttempt, context);
});
