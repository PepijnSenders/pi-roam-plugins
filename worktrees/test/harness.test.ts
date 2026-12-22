// End to end on a real server (`testServer` with this plugin), on This device, with real git repositories in a temporary
// folder. Sessions are made in a project whose place switch is on, as a person makes one, with a real worker; their
// first message comes from server code (`SessionControl`, as a scheduler's does):
// - the session works in a fresh worktree on a new branch before its agent's first request: its first system prompt
//   names the worktree and never the project's folder;
// - the same when the make takes longer than the harness waits for readiness (a slow fetch, a git first on PATH);
// - a refusal leaves it in the project's folder, said in its start; with the switch off nothing happens;
// - a person starts it on an existing branch, and no other worktree is made for it then;
// - nothing is removed with the session: archived, then removed, its worktree stays and is listed; a person's Remove is
//   refused while the agent runs, with changes and with unpushed commits;
// - who may call what.
// The same on an SSH host, an sshd of the test's own (`sshd.ts`; skipped without one): made there before the first
// request, and made whole when the connection breaks while git works.
// And the agents' tools, in a test harness's session (`testHarness`: a faux model the test drives).

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type P4Principal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/p4/v1";
import { Project } from "@earendil-works/p4/v1/coding";
import { ThisDevice } from "@earendil-works/p4/v1/environments";
import type { Location } from "@earendil-works/p4/v1/harness";
import { makeThing, makeWorkspace, OneThing, Things } from "@earendil-works/p4/v1/server";
import { AgentConversation, AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/p4/v1/sessions";
import { SshHost } from "@earendil-works/p4/v1/ssh";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/p4/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/p4/v1/web";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/p4/v1/worker";
import { type ListedWorktree, PlaceKind, SessionWorktree, type Start, type Worktree } from "../contract.ts";
import { COPY, copyPlugins, HOLD, removeCopies } from "./plugin-copy.ts";
import { commit, git, pushElsewhere, type Repositories, repositories } from "./repositories.ts";
import { NO_SSHD, type Sshd, startSshd } from "./sshd.ts";

let at: Repositories;
let t: TestServer;
let machine: Location["machine"];
let owner: PagePerson;
/** While this file is there, every model request waits (`plugin-copy.ts`). */
let held: string;
/** While this file names a git command (`fetch --quiet`), it takes 14 s more: longer than the harness waits for readiness. */
let slow: string;

before(async () => {
	at = await repositories();
	held = join(at.dir, "held");
	slow = join(at.dir, "slow");
	const bin = join(at.dir, "bin");
	await mkdir(bin);
	const script = `#!/bin/sh
PATH='${process.env.PATH}' git "$@"
code=$?
if [ -f '${slow}' ] && [ "$1 $2" = "$(cat '${slow}')" ]; then sleep 14; fi
exit $code
`;
	await writeFile(join(bin, "git"), script);
	await chmod(join(bin, "git"), 0o755);
	process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;
	await copyPlugins(held);
	t = await testServer({ plugins: [COPY, HOLD, TEST_MODEL_PROVIDER] }, context);
	const one = await t.host.get(OneThing, { kind: ThisDevice.name }, context);
	machine = ids.thing(await until(one.thing, (id) => id !== "", within("This device", context)), ThisDevice);
	owner = await machineOwner(t, context);
});

after(async () => {
	try {
		await t?.close(context);
	} finally {
		await at.remove();
		await removeCopies();
	}
});

/** Runs `fn` as `who`, over a link signed in as them (what their page does). */
async function as<T>(who: PagePerson, fn: (ctx: Ctx<P4Principal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** A project in `folder` with a model, on This device or `on`; its switch turned on unless `off`; the switch's id. */
async function project(name: string, folder: string, { off = false, on }: { off?: boolean; on?: typeof machine } = {}) {
	const by = { kind: "person", person: owner.person } as const;
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder), ...(on === undefined ? {} : { machine: on }) };
		const { workspace } = await makeWorkspace(things, Project, { workspace: pi, name, input, by }, ctx);
		const provider = await testModelProvider(t, { workspace, by: owner, script: ["Done."] }, ctx);
		const thing = off
			? undefined
			: (await makeThing(things, PlaceKind, { workspace, name: "Worktrees", input: {}, by }, ctx)).thing;
		return { workspace, provider, thing };
	}, context);
}

type TestProject = Awaited<ReturnType<typeof project>>;

/** A session made in `home` as a person makes one. */
async function sessionIn({ workspace, provider }: TestProject, name: string): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		return sessionOf(
			(await makeWorkspace(things, SessionWorkspace, { workspace, name, input: { model }, by }, ctx)).workspace,
		);
	}, context);
}

/** Server code's message to `session`'s agent, as a scheduler sends one. */
async function send(session: SessionId, text: string): Promise<void> {
	const author = { kind: "plugin", plugin: ids.plugin("test.scheduler"), name: "Scheduler" } as const;
	await t.host.root(async (ctx) => {
		await (await ctx.get(SessionControl, { session })).send({ text, author, requestId: text }, ctx);
	}, context);
}

/** `session`'s agent thing as the owner's page holds it, for `read`. */
async function agentOf<T>(
	session: SessionId,
	read: (agent: Awaited<ReturnType<typeof agentThing>>, ctx: Ctx<P4Principal>) => Promise<T>,
): Promise<T> {
	return as(owner, async (ctx) => read(await agentThing(session, ctx), ctx));
}

async function agentThing(session: SessionId, ctx: Ctx<P4Principal>) {
	const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(list.list, (each) => each.rows.length > 0, within("the agent thing", ctx))).rows;
	return withTicks(
		await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! }),
		"configure",
	)!;
}

/** Where `session` works now. */
const folderOf = (session: SessionId) => agentOf(session, async (agent) => agent.location.value?.folder);

/** `session`'s transcript, once `ready` says so of the page's view of it. */
async function entriesOf(
	session: SessionId,
	ready: (view: ConversationView) => boolean = () => true,
): Promise<EntryRecord[]> {
	return agentOf(session, async (agent, ctx) => {
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const read = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
		await until(read.view, (view) => view != null && ready(view as ConversationView), within("the transcript", ctx));
		return (await read.entries({ limit: 50, order: "ascending" }, ctx)).items as EntryRecord[];
	});
}

/** `session`'s transcript once its agent answered. */
const answered = (session: SessionId) =>
	entriesOf(session, (view) => view.entries.some((entry) => entry.kind === "pi.assistant"));

/** `session`'s start and worktrees, once `ready` says so. */
async function startOf(
	session: SessionId,
	ready: (start: Start) => boolean = (start) => start.kind === "made" || start.kind === "refused",
): Promise<{ start: Start; worktrees: readonly Worktree[] }> {
	return as(owner, async (ctx) => {
		const ref = await ctx.get(SessionWorktree, { session });
		const start = await until(ref.start, ready, within("the start", ctx));
		const listed = await ref.worktrees.watch(ctx);
		await listed.stop();
		return { start, worktrees: listed.value.rows };
	});
}

/** The place switch `home` has, with Worktrees, as `who`. */
async function tending<T>(
	{ workspace, thing }: TestProject,
	act: (tend: NonNullable<Awaited<ReturnType<typeof tendOf>>>, ctx: Ctx<P4Principal>) => Promise<T>,
	who: PagePerson = owner,
): Promise<T> {
	return as(who, async (ctx) => act((await tendOf(workspace, thing!, ctx))!, ctx));
}

async function tendOf(workspace: WorkspaceId, thing: NonNullable<TestProject["thing"]>, ctx: Ctx<P4Principal>) {
	return withTicks(await ctx.get(PlaceKind.contract, { workspace, thing }), "tend");
}

const listed = (home: TestProject, who?: PagePerson): Promise<readonly ListedWorktree[]> =>
	tending(home, (tend, ctx) => tend.worktrees({}, ctx), who);

/** The entries' text, the system prompts' sections among it. */
const textOf = (entries: readonly EntryRecord[]) => JSON.stringify(entries);

describe("a session made at a switched-on place", () => {
	it("works in a fresh worktree on a new branch before its agent's first request", { timeout: 120_000 }, async () => {
		const newest = await pushElsewhere(at, "main", "pushed-later");
		const home = await project("Shop", at.shop);
		const session = await sessionIn(home, "Fix login");
		await send(session, "Fix the login.");
		const entries = await answered(session);
		const { start, worktrees } = await startOf(session);
		const [worktree, ...more] = worktrees;
		assert.deepEqual(more, []);
		assert.deepEqual(start, { kind: "made", worktree: worktree?.worktree });
		const slug = session.slice(-8);
		assert.equal(worktree?.path, join(at.dir, "shop.worktrees", slug));
		assert.equal(await folderOf(session), worktree.path);
		assert.equal(git(worktree.path, "branch", "--show-current"), `pi/${slug}`);
		assert.equal(git(worktree.path, "rev-parse", "HEAD"), newest, "origin's main as it is now");
		// What the first request said: tools run in the worktree, and never in the project's folder.
		const text = textOf(entries);
		assert.ok(text.includes(`in ${worktree.path}.`), text);
		assert.ok(!text.includes(`in ${at.shop}.\\n`), text);
	});

	it("gives two sessions started at once a worktree each", { timeout: 120_000 }, async () => {
		const home = await project("Two", at.shop);
		const both = await Promise.all([sessionIn(home, "A"), sessionIn(home, "B")]);
		await Promise.all(both.map((session) => send(session, "Go.")));
		const starts = await Promise.all(both.map((session) => startOf(session)));
		const paths = starts.map(({ worktrees }) => worktrees[0]?.path);
		assert.equal(new Set(paths).size, 2);
		assert.deepEqual(await Promise.all(both.map(folderOf)), paths);
	});

	it("holds the first request when the make takes longer than readiness", { timeout: 180_000 }, async () => {
		const home = await project("Slow", at.shop);
		const session = await sessionIn(home, "Slow");
		await writeFile(slow, "fetch --quiet");
		try {
			await send(session, "Go.");
			const making = await startOf(session, (start) => start.kind !== "none");
			assert.equal(making.start.kind, "making", "the message is placed while the make goes on");
			// The harness waited its 10 s and placed the message; the agent has said nothing while the make goes on.
			await new Promise((resolve) => setTimeout(resolve, 1000));
			assert.equal((await startOf(session, () => true)).start.kind, "making");
			const kinds = (await entriesOf(session)).map((entry) => entry.kind);
			assert.ok(!kinds.includes("pi.assistant"), kinds.join());
			await answered(session);
			const { start, worktrees } = await startOf(session, () => true);
			assert.equal(start.kind, "made", "made before the answer");
			const asked = await readFile(`${held}.requests`, "utf8");
			assert.ok(asked.includes(`tools run in ${worktrees[0]!.path}, not in`), "the agent was told its folder");
			assert.equal(await folderOf(session), worktrees[0]!.path);
		} finally {
			await rm(slow, { force: true });
		}
	});

	it("stays in the project's folder when that is in no repository, and says so", { timeout: 120_000 }, async () => {
		const folder = join(at.dir, "notes");
		await mkdir(folder);
		const session = await sessionIn(await project("Notes", folder), "Notes");
		await send(session, "Go.");
		await answered(session);
		const { start, worktrees } = await startOf(session);
		assert.deepEqual([start.kind === "refused" && start.reason, worktrees.length], ["notRepository", 0]);
		assert.equal(await folderOf(session), folder);
	});

	it("does nothing while the switch is off, as Pi's is", { timeout: 120_000 }, async () => {
		const session = await sessionIn(await project("Off", at.shop, { off: true }), "Off");
		await send(session, "Go.");
		await answered(session);
		assert.deepEqual(await startOf(session, () => true), { start: { kind: "none" }, worktrees: [] });
		assert.equal(await folderOf(session), at.shop);
	});
});

describe("a person's start on an existing branch", () => {
	it("moves the session there, and its first message makes no other worktree", { timeout: 120_000 }, async () => {
		await pushElsewhere(at, "feature/cart", "cart");
		const session = await sessionIn(await project("Cart", at.shop), "Cart");
		const checkout = (ref: string) =>
			as(owner, async (ctx) => (await ctx.get(SessionWorktree, { session })).checkout({ ref }, ctx));
		const made = await checkout("feature/cart");
		assert.equal(made.kind, "made");
		await send(session, "Go on.");
		await answered(session);
		const { worktrees } = await startOf(session);
		assert.deepEqual(
			worktrees.map((row) => [row.branch, row.path]),
			[["feature/cart", join(at.dir, "shop.worktrees", "feature-cart")]],
		);
		assert.equal(await folderOf(session), worktrees[0]?.path);
		assert.equal((await checkout("feature/cart")).kind, "already");
		const main = await checkout("main");
		assert.deepEqual(main, { kind: "refused", reason: "checkedOut", detail: at.shop });
	});
});

describe("the worktrees a place made", () => {
	it(
		"stay when their session is archived and removed, and go only on a person's Remove",
		{ timeout: 180_000 },
		async () => {
			const home = await project("Keep", at.shop);
			const session = await sessionIn(home, "Keep");
			await send(session, "Go.");
			await answered(session);
			const [row] = await listed(home);
			assert.ok(row !== undefined);
			assert.deepEqual([row.session, row.sessionState], [session, "open"]);
			const { worktree, path } = row;
			const remove = (who?: PagePerson) => tending(home, (tend, ctx) => tend.remove({ worktree }, ctx), who);

			// Running: a request held under way.
			await writeFile(held, "");
			await send(session, "Again.");
			await agentOf(session, async (agent, ctx) => {
				await until(
					agent.conversations,
					({ rows }) => rows.some(({ run }) => run.kind === "busy"),
					within("the run", ctx),
				);
			});
			await assert.rejects(remove(), /is running/);
			await rm(held);
			await agentOf(session, async (agent, ctx) => {
				await until(
					agent.conversations,
					({ rows }) => rows.every(({ run }) => run.kind !== "busy"),
					within("the run's end", ctx),
				);
			});

			await writeFile(join(path, "draft"), "draft");
			await assert.rejects(remove(), /1 uncommitted changes/);
			await commit(path, "draft");
			await assert.rejects(remove(), /1 unpushed commits/);

			const store = await thingsStore(t.host, context);
			await as(owner, async (ctx) => {
				const place = await ctx.get(Workspace, { workspace: home.workspace });
				await withTicks(place, "move")!.archiveWorkspace({ workspace: session, archived: true }, ctx);
			});
			assert.equal((await listed(home))[0]?.sessionState, "archived");
			assert.ok(existsSync(path));
			await store.removeWorkspace({ workspace: session }, context);
			assert.equal((await listed(home))[0]?.sessionState, "removed");
			assert.ok(existsSync(path), "removed for good, the worktree stays");
			assert.deepEqual(await tending(home, (tend, ctx) => tend.disk({ worktree }, ctx)), {
				kind: "read",
				changes: 0,
				unpushed: 1,
			});
			await assert.rejects(
				tending(home, (tend, ctx) => tend.forget({ worktree }, ctx)),
				/still there/,
			);

			git(path, "push", "--quiet", "origin", row.branch);
			assert.deepEqual(await remove(), { branch: "deleted" });
			assert.ok(!existsSync(path));
			assert.deepEqual(await listed(home), []);
		},
	);

	it(
		"send an open session back to its folder when removed, and are forgotten once gone",
		{ timeout: 180_000 },
		async () => {
			const home = await project("Back", at.shop);
			const session = await sessionIn(home, "Back");
			await send(session, "Go.");
			await answered(session);
			const [row] = await listed(home);
			await tending(home, async (tend, ctx) => tend.remove({ worktree: row!.worktree }, ctx));
			assert.equal(await folderOf(session), at.shop);

			const other = await sessionIn(home, "Other");
			await send(other, "Go.");
			await answered(other);
			const [gone] = await listed(home);
			await rm(gone!.path, { recursive: true });
			await tending(home, async (tend, ctx) => {
				assert.deepEqual(await tend.disk({ worktree: gone!.worktree }, ctx), { kind: "gone" });
				await tend.forget({ worktree: gone!.worktree }, ctx);
				assert.deepEqual(await tend.worktrees({}, ctx), []);
			});
		},
	);

	it("are their people's alone", { timeout: 120_000 }, async () => {
		const home = await project("Rights", at.shop);
		const session = await sessionIn(home, "Rights");
		await send(session, "Go.");
		await answered(session);
		const viewer = await person(t, { name: "Viewer", in: [home.workspace], role: "viewer" }, context);
		const stranger = await person(t, { name: "Stranger", in: [] }, context);
		await as(viewer, async (ctx) => {
			assert.equal(await tendOf(home.workspace, home.thing!, ctx), undefined, "no Worktrees below Editor");
			const ref = await ctx.get(SessionWorktree, { session });
			await assert.rejects(ref.checkout({ ref: "main" }, ctx), /no Configure/);
			await assert.rejects(ref.begin({ fresh: true }, ctx), /only the session's own worker/);
		});
		await assert.rejects(as(stranger, async (ctx) => ctx.get(SessionWorktree, { session })));
		// Another session's worker is nobody here.
		await assert.rejects(
			t.host.root(async (ctx) => ctx.get(SessionWorktree, { session }), context, {
				principal: { kind: "worker", session: "s-none" as SessionId },
			}),
		);
	});

	it("are hidden from an Editor without Use on their machine", { timeout: 120_000 }, async () => {
		const home = await project("No use", at.shop);
		const session = await sessionIn(home, "No use");
		await send(session, "Go.");
		await answered(session);
		const [row] = await listed(home);
		const { worktree } = row!;
		const editor = await person(t, { name: "Editor", in: [home.workspace], role: "editor" }, context);
		assert.equal((await listed(home, editor)).length, 1, "with Use");
		// None on This device itself: an Editor below has Use on any other machine they see.
		const by = { kind: "manual" } as const;
		const party = { kind: "person", person: editor.person } as const;
		const store = await thingsStore(t.host, context);
		const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		await store.setRole({ workspace: pi, thing: machine, party, role: "none", source: by, by }, context);
		assert.deepEqual(await listed(home, editor), []);
		const refused = (act: Parameters<typeof tending<unknown>>[1]) =>
			assert.rejects(tending(home, act, editor), /no worktree/);
		await refused((tend, ctx) => tend.disk({ worktree }, ctx));
		await refused((tend, ctx) => tend.remove({ worktree }, ctx));
		await refused((tend, ctx) => tend.forget({ worktree }, ctx));
		assert.ok(existsSync(row!.path));
	});

	it("are hidden while their session is Private from who may not read it", { timeout: 120_000 }, async () => {
		const home = await project("Private", at.shop);
		const session = await sessionIn(home, "Private");
		await send(session, "Go.");
		await answered(session);
		const pi = await t.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
		const editor = await person(t, { name: "Everywhere", in: [pi], role: "editor" }, context);
		const viewer = await person(t, { name: "Reader", in: [pi], role: "viewer" }, context);
		const [row] = await listed(home, editor);
		assert.equal(row?.session, session, "an Editor of Pi has Use on This device and reads the session");
		await as(owner, async (ctx) =>
			withTicks(await ctx.get(Workspace, { workspace: session }), "share")!.setPrivate({ private: true }, ctx),
		);
		assert.deepEqual(await listed(home, editor), []);
		await assert.rejects(
			tending(home, (tend, ctx) => tend.disk({ worktree: row.worktree }, ctx), editor),
			/no worktree/,
		);
		await as(viewer, async (ctx) =>
			assert.equal(await tendOf(home.workspace, home.thing!, ctx), undefined, "a Viewer has no list at all"),
		);
		assert.equal((await listed(home)).length, 1, "the owner still sees it");
	});
});

describe("on an SSH host", { skip: NO_SSHD }, () => {
	let sshd: Sshd;
	let home: TestProject;
	before(async () => {
		sshd = await startSshd(join(at.dir, "sshd"), process.env.PATH!);
		const address = { host: "127.0.0.1", port: sshd.port, user: userInfo().username };
		const signIn = { kind: "system", identityFile: sshd.identityFile } as const;
		const on = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const by = { kind: "person", person: owner.person } as const;
			const input = { address, hostKeys: [sshd.hostKey], signIn };
			const workspace = await things.pi({}, ctx);
			return (await makeThing(things, SshHost, { workspace, name: "Build box", input, by }, ctx)).thing;
		}, context);
		home = await project("Remote", join(at.shop, "app"), { on: ids.thing(on, ThisDevice) });
	});
	after(() => sshd?.down());

	it("works in a fresh worktree there before its agent's first request", { timeout: 120_000 }, async () => {
		const session = await sessionIn(home, "Remote");
		await send(session, "Go.");
		const text = textOf(await answered(session));
		const { worktrees } = await startOf(session);
		assert.equal(await folderOf(session), join(worktrees[0]!.path, "app"));
		assert.ok(text.includes(`Tools run on Build box, in ${worktrees[0]!.path}/app.`), text);
	});

	it("is made whole when the connection breaks while git works", { timeout: 180_000 }, async () => {
		const session = await sessionIn(home, "Broken");
		const path = join(at.dir, "shop.worktrees", session.slice(-8));
		await writeFile(slow, "worktree add");
		try {
			const sent = send(session, "Go.");
			while (!existsSync(join(path, "app"))) await new Promise((resolve) => setTimeout(resolve, 50));
			sshd.down();
			await rm(slow);
			await new Promise((resolve) => setTimeout(resolve, 1000));
			assert.equal((await startOf(session, () => true)).start.kind, "making", "it is tried again");
			await sshd.up();
			await sent;
			await answered(session);
			const { start, worktrees } = await startOf(session);
			assert.equal(start.kind, "made", JSON.stringify(start));
			assert.deepEqual(
				worktrees.map((row) => row.path),
				[path],
			);
			assert.equal(await folderOf(session), join(path, "app"));
			assert.equal(git(path, "status", "--porcelain"), "");
		} finally {
			await rm(slow, { force: true });
		}
	});
});

describe("the agents' tools", () => {
	let h: TestHarness;
	before(async () => {
		const location = { machine, folder: ids.folder(join(at.shop, "app")) };
		h = await testHarness(t, { plugins: [COPY], location }, context);
	});
	after(() => h?.close(context));

	/** What `code` returns, run by the agent as a script. */
	async function script(code: string): Promise<unknown> {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("ok")]),
		]);
		assert.equal((await h.ask("Run it.", context)).status, "done");
		const text = h.results().at(-1)?.text ?? "";
		return JSON.parse(text.slice(text.indexOf("{")));
	}

	it("say where the agent works, and continue a branch in a worktree of its own", async () => {
		await pushElsewhere(at, "feature/search", "search");
		assert.deepEqual(await script("return await tools.atlas__worktrees__tools__info({});"), {
			repository: at.shop,
			folder: at.shop,
			branch: "main",
			worktree: { path: "", branch: "", base: "", note: "", session: "" },
		});
		assert.deepEqual(
			await script('return await tools.atlas__worktrees__tools__checkout({ ref: "feature/search" });'),
			{ branch: "feature/search", folder: join(at.dir, "shop.worktrees", "feature-search", "app"), made: true },
		);
		assert.equal(await folderOf(h.session), join(at.dir, "shop.worktrees", "feature-search", "app"));
		const refused = await script(
			'try { return { ok: await tools.atlas__worktrees__tools__checkout({ ref: "--force" }) }; } catch (error) { return { error: String(error) }; }',
		);
		assert.match((refused as { error: string }).error, /not a branch name/);
	});

	it("hold no tool that removes anything", async () => {
		const names = (await script(
			"return { names: Object.keys(tools).filter((name) => name.startsWith('atlas__worktrees')) };",
		)) as { names: string[] };
		assert.ok(names.names.includes("atlas__worktrees__tools__checkout"));
		assert.deepEqual(
			names.names.filter((name) => /remove|forget|delete/.test(name)),
			[],
		);
	});
});
