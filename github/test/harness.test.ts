// End to end on a real server (`testServer` with this plugin), on This device, with gh a stand-in script first on PATH
// that answers from two JSON files the test writes: the server's real path runs (the machine reached, gh run through its
// host, the store, the loop as the server, `SessionControl`). Two cases:
// - the agents' tools in a test harness's session (`testHarness`: the worker in the test's process, a faux model the
//   test drives): watch, `already` on a second watch, the list, unwatch;
// - the wake in a session with a real worker (made as a person makes one, its model the test model provider's): a
//   person watches from the pane's call, a check fails, and the loop places one message in the session, which the
//   agent answers. That case waits for the loop's first read, one tick (a minute) after the watch.
// (A test harness's worker serves no `SessionControl`: the server routes a session's control to a real worker, so the
// wake is tested on one.)
// And the find of a session by its pull request: a person's read (the pane's call) is remembered, refreshed and
// forgotten when the branch has no pull request any more, and `PullRequestFinder` answers it only to a person who may
// read the session, checked at each find.

import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type P4Principal,
	type Role,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/p4/v1";
import { Project } from "@earendil-works/p4/v1/coding";
import { ThisDevice } from "@earendil-works/p4/v1/environments";
import type { Location } from "@earendil-works/p4/v1/harness";
import { makeWorkspace, OneThing, Things } from "@earendil-works/p4/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/p4/v1/sessions";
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
import { type FoundPullRequest, PullRequest, PullRequestFinder } from "../contract.ts";
import { PrMemory } from "../pr-memory.ts";
import { ghCheck, ghNowDetails, ghView, type Now } from "./watch-fixtures.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * Where the plugin loads from: a copy of its files without `node_modules` (Pi Roam's built-ins are installed there,
 * and a plugin folder may not hold another plugin), inside the plugin's folder so its imports resolve from
 * `node_modules` as the original's do. Removed after the run; `.gitignore` names it.
 */
const COPY = join(ROOT, ".e2e", "atlas-github");

/** Copies the plugin's own files (not `node_modules`, the tests or an earlier copy) to `COPY`. */
async function copyPlugin(): Promise<void> {
	await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
	await mkdir(COPY, { recursive: true });
	for (const name of await readdir(ROOT)) {
		if (["node_modules", "test", ".e2e"].includes(name)) continue;
		await cp(join(ROOT, name), join(COPY, name), { recursive: true });
	}
}

/**
 * The stand-in gh: `pr view` prints view.json (or, while a file `no-pr` is there, says the branch has no pull request),
 * `api graphql` prints details.json, anything else fails.
 */
const FAKE_GH = `#!/bin/sh
dir=$(dirname "$0")
case "$1 $2" in
  "pr view")
    if [ -f "$dir/no-pr" ]; then echo 'no pull requests found for branch "feature/pane"' >&2; exit 1; fi
    cat "$dir/view.json"; exit 0 ;;
  "api graphql") cat "$dir/details.json"; exit 0 ;;
esac
echo "fake gh: $*" >&2
exit 1
`;

let fake: string;
let repo: string;
let t: TestServer;
let machine: Location["machine"];

/** gh answers `now` from here on. */
async function ghAnswers(now: Now): Promise<void> {
	await writeFile(join(fake, "view.json"), JSON.stringify(ghView(now)));
	await writeFile(join(fake, "details.json"), JSON.stringify(ghNowDetails(now)));
}

before(async () => {
	fake = await mkdtemp(join(tmpdir(), "atlas-github-gh-"));
	await writeFile(join(fake, "gh"), FAKE_GH);
	await chmod(join(fake, "gh"), 0o755);
	await ghAnswers({ checks: [ghCheck("test", "running")] });
	// The machine's commands inherit the server's environment: the stand-in comes first.
	process.env.PATH = `${fake}:${process.env.PATH ?? ""}`;
	repo = join(fake, "repo");
	await mkdir(repo);
	await copyPlugin();
	t = await testServer({ plugins: [COPY, TEST_MODEL_PROVIDER] }, context);
	const one = await t.host.get(OneThing, { kind: ThisDevice.name }, context);
	machine = ids.thing(await until(one.thing, (id) => id !== "", within("This device", context)), ThisDevice);
});

after(async () => {
	try {
		await t?.close(context);
	} finally {
		await rm(fake, { recursive: true, force: true });
		await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
	}
});

describe("the agents' tools in a session", () => {
	let h: TestHarness;
	before(async () => {
		h = await testHarness(t, { plugins: [COPY], location: { machine, folder: ids.folder(repo) } }, context);
	});
	after(() => h?.close(context));

	/** The model's turn running `code` as a script, then its answer. */
	function respondWith(code: string): void {
		h.respond([
			fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("ok")]),
		]);
	}

	/** What the last script returned, parsed. */
	function scriptResult(): unknown {
		const text = h.results().at(-1)?.text ?? "";
		return JSON.parse(text.slice(text.indexOf("{")));
	}

	it("watches the branch's pull request, answers `already` the second time, lists it and unwatches", async () => {
		respondWith(
			"const first = await tools.atlas__github__tools__watch({}); " +
				"const again = await tools.atlas__github__tools__watch({ number: 123 }); " +
				"const listed = await tools.atlas__github__tools__watches({}); " +
				"return { first, again, listed };",
		);
		assert.equal((await h.ask("Watch the pull request.", context)).status, "done");
		const result = scriptResult() as {
			first: { number: number; already: boolean; checks: string; repository: string };
			again: { already: boolean };
			listed: { watches: { number: number; conversation: string }[] };
		};
		assert.deepEqual(
			[result.first.number, result.first.already, result.first.repository, result.first.checks],
			[123, false, "acme/shop", "0 failing, 1 running, 0 passing, 0 skipped"],
		);
		assert.equal(result.again.already, true);
		assert.deepEqual(
			result.listed.watches.map((watch) => [watch.number, watch.conversation]),
			[[123, "1"]],
		);
		respondWith("return await tools.atlas__github__tools__unwatch({});");
		assert.equal((await h.ask("Stop watching.", context)).status, "done");
		assert.deepEqual(scriptResult(), { stopped: 1 });
	});
});

/** Runs `fn` as `who`, over a link signed in as them (what their page does). */
async function as<T>(who: PagePerson, fn: (ctx: Ctx<P4Principal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}

/** What `who`'s find of `query` answers. */
function findAs(who: PagePerson, query: string): Promise<FoundPullRequest[]> {
	return as(who, async (ctx) => (await ctx.get(PullRequestFinder, {})).find({ query }, ctx));
}

describe("finding a session by its pull request", () => {
	/** Who makes the case's session and sets roles, as a plugin would. */
	const BY = { kind: "plugin", plugin: ids.plugin("test.maker") } as const;

	it("remembers a read, refreshes and forgets it, and answers only a person who may read the session", async () => {
		const store = await thingsStore(t.host, context);
		const owner = await machineOwner(t, context);
		const reader = await person(t, { name: "Reader" }, context);
		const session = sessionOf(
			await store.makeWorkspace(
				{
					workspace: store.pi,
					kind: SessionWorkspace.name,
					name: "Pane work",
					input: { shared: false, model: null, location: null },
					by: BY,
				},
				context,
			),
		);
		const agent = (await store.placesIn(session, context)).find(({ kind }) => kind === AgentKind.name)?.thing;
		assert.ok(agent !== undefined);
		await until(
			store.madePending,
			(rows) => rows.every(({ thing }) => thing !== agent),
			within("the session made", context),
		);
		/** `who`'s finds of `query` in this case's session. */
		const here = async (who: PagePerson, query: string) =>
			(await findAs(who, query)).filter((found) => found.session === session);
		/** Gives `reader` `role` on the session's agent thing. */
		const role = (role: Role) =>
			store.setRole(
				{
					workspace: session,
					thing: agent,
					party: { kind: "person", person: reader.person },
					role,
					source: BY,
					by: BY,
				},
				context,
			);
		/** The owner's read of the session's pull request (the chip's call), as gh answers now. */
		const read = () =>
			as(owner, async (ctx) =>
				(await ctx.get(PullRequest, { session })).read(
					{ at: { machine, folder: ids.folder(repo) }, details: false },
					ctx,
				),
			);

		// Nothing read yet: nothing to find.
		assert.deepEqual(await here(owner, "#123"), []);
		await ghAnswers({ checks: [ghCheck("test", "fail")] });
		assert.equal((await read()).kind, "pr");
		const [found, ...more] = await here(owner, "#123");
		assert.deepEqual(more, []);
		assert.deepEqual(
			found && [
				found.sessionName,
				found.repository,
				found.number,
				found.title,
				found.head,
				found.state,
				found.checks,
			],
			["Pane work", "acme/shop", 123, "Add the pull request pane", "feature/pane", "open", "failing"],
		);
		assert.equal(found?.score, 100);
		assert.equal((await here(owner, "12"))[0]?.score, 80, "a number's start");
		assert.equal((await here(owner, "pull request pane")).length, 1, "the title's words");
		assert.equal((await here(owner, "feature/pane")).length, 1, "the branch");
		assert.deepEqual(await here(owner, "#124"), []);

		// The access rule, checked at each find: no Read on the session, no answer.
		assert.deepEqual(await findAs(reader, "#123"), [], "a person without Read gets nothing");
		await role("viewer");
		assert.deepEqual(
			(await findAs(reader, "#123")).map((each) => each.session),
			[session],
			"Read on the session's agent thing suffices",
		);
		await role("none");
		assert.deepEqual(await findAs(reader, "#123"), [], "taken away: nothing cached across finds");

		// A watch's read refreshes the row of its pull request.
		await t.host.root(async (ctx) => {
			await (await ctx.get(PrMemory, {})).refresh(
				{
					session,
					repository: "acme/shop",
					number: 123,
					title: "Add the pull request pane",
					head: "feature/pane",
					state: "merged",
					checks: "passing",
					readAt: Date.now() as FoundPullRequest["readAt"],
				},
				ctx,
			);
		}, context);
		assert.deepEqual(
			(await here(owner, "123")).map((each) => [each.state, each.checks]),
			[["merged", "passing"]],
		);

		// The branch has no pull request any more: forgotten.
		await writeFile(join(fake, "no-pr"), "");
		try {
			assert.equal((await read()).kind, "noPullRequest");
		} finally {
			await rm(join(fake, "no-pr"), { force: true });
		}
		assert.deepEqual(await here(owner, "#123"), []);

		// Read again, then the session removed for good (what `SessionRemoved` runs): forgotten.
		assert.equal((await read()).kind, "pr");
		assert.equal((await here(owner, "#123")).length, 1);
		await t.host.root(async (ctx) => (await ctx.get(PrMemory, {})).forgetSession({ session }, ctx), context);
		assert.deepEqual(await here(owner, "#123"), []);
	});

	it("refuses a session's worker", async () => {
		await assert.rejects(
			t.host.root(async (ctx) => ctx.get(PullRequestFinder, {}), context, {
				principal: { kind: "worker", session: "s-none" as SessionId },
			}),
		);
	});
});

describe("the wake, in a session with a real worker", () => {
	let owner: PagePerson;

	/** Runs `fn` as the machine's owner, over a link signed in as them (what their page does). */
	async function asOwner<T>(fn: (ctx: Ctx<P4Principal>) => Promise<T>): Promise<T> {
		return (await t.client(owner, context)).root(fn, context);
	}

	it(
		"places one message in the session when the checks finish failing; the agent answers it",
		{ timeout: 300_000 },
		async () => {
			await ghAnswers({ checks: [ghCheck("test", "running")] });
			owner = await machineOwner(t, context);
			const by = { kind: "person", person: owner.person } as const;
			const session = await t.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const input = { folder: ids.folder(repo) };
				const { workspace: home } = await makeWorkspace(
					things,
					Project,
					{ workspace: pi, name: "Shop", input, by },
					ctx,
				);
				const provider = await testModelProvider(t, { workspace: home, by: owner, script: ["On it."] }, ctx);
				const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: home, name: "Fix", input: { model }, by },
					ctx,
				);
				return sessionOf(made.workspace);
			}, context);
			// The owner watches from the pane (its call), the main conversation told.
			const watched = await asOwner(async (ctx) =>
				(await ctx.get(PullRequest, { session })).watch({ at: { machine, folder: ids.folder(repo) } }, ctx),
			);
			assert.equal(watched.kind, "watching");
			// A watch of the branch's pull request is remembered: the session is found by it.
			assert.ok(
				(await findAs(owner, "#123")).some((found) => found.session === session),
				"found by its pull request",
			);
			await ghAnswers({ checks: [ghCheck("test", "fail")] });
			const entries = await asOwner(async (ctx) => {
				const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
				const [row] = (await until(list.list, (each) => each.rows.length > 0, within("the agent thing", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
				const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
				const read = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
				// The loop reads one tick after the watch, then places the wake; the agent answers it.
				await until(
					read.view,
					(view) => answered(view as ConversationView | null),
					within("the wake's answer", ctx),
				);
				return (await read.entries({ limit: 20, order: "ascending" }, ctx)).items as EntryRecord[];
			});
			const texts = entries.map((entry) => JSON.stringify(entry.model ?? entry.data ?? null));
			const wakes = texts.filter((text) => text.includes("<github-watch>"));
			assert.equal(wakes.length, 1, "one message");
			assert.match(wakes[0]!, /All 1 checks finished; 1 failed: CI \/ test/);
			assert.match(wakes[0]!, /atlas__github__tools__unwatch/);
			assert.ok(
				texts.some((text) => text.includes("On it.")),
				"the agent answered",
			);
			// Still watched (not merged): stopped from the pane.
			const stopped = await asOwner(async (ctx) => (await ctx.get(PullRequest, { session })).unwatch({}, ctx));
			assert.deepEqual(stopped, { stopped: 1 });
		},
	);
});

/** Whether a conversation's window holds an answer. */
function answered(view: ConversationView | null): boolean {
	return view?.entries.some((entry) => entry.kind === "pi.assistant") ?? false;
}
