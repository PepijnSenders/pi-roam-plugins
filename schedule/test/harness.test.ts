// End to end on a real server (`testServer` with this plugin), its loop, store and access rules the real ones:
// - a due schedule makes a session at its place, named from it and the time, whose agent gets the prompt and answers
//   (a session with a real worker, its model the test model provider's);
// - who may do what: a Viewer lists only, another Editor turns off and deletes but does not change or run, a person
//   without a role is not let in; a lost role and an archived place turn a schedule off, a model not offered does not;
// - the agents' tools in a test harness's session: refused at a place where the session's agents have no role, working
//   once a person gives them one, never on a person's schedule, off again once the role goes;
// - a restart: a time missed by 3 hours runs once, one missed by 13 hours is recorded, a run cut off is marked failed.
// A time is made due by writing the schedule's next time to the store: the loop looks at least every 30 seconds.

import assert from "node:assert/strict";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	idOf,
	type P4Principal,
	type Role,
	type SessionId,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/p4/v1";
import { Project } from "@earendil-works/p4/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/p4/v1/server";
import { AgentConversation, AgentKind } from "@earendil-works/p4/v1/sessions";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	type TestThings,
	testHarness,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/p4/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/p4/v1/web";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/p4/v1/worker";
import { type NewSchedule, type Run, type Schedule, Schedules } from "../contract.ts";
import { ScheduleStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * Where the plugin loads from: a copy of its files without `node_modules` (Pi Roam's built-ins are installed there,
 * and a plugin folder may not hold another plugin), inside the plugin's folder so its imports resolve from
 * `node_modules` as the original's do. Removed after the run; `.gitignore` names it.
 */
const COPY = join(ROOT, ".e2e", "atlas-schedule");

/** Copies the plugin's own files (not `node_modules`, the tests or an earlier copy) to `COPY`. */
async function copyPlugin(): Promise<void> {
	await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
	await mkdir(COPY, { recursive: true });
	for (const name of await readdir(ROOT)) {
		if (["node_modules", "test", ".e2e"].includes(name)) continue;
		await cp(join(ROOT, name), join(COPY, name), { recursive: true });
	}
}

/** Who writes the cases' roles, as a plugin would. */
const BY = { kind: "plugin", plugin: ids.plugin("test.maker") } as const;

const HOUR = 3600_000;

let t: TestServer;
let store: TestThings;
let owner: PagePerson;
let model: NonNullable<Schedule["model"]>;
let shop: WorkspaceId;

/** A schedule every day at 07:30. */
const DAILY: NewSchedule = {
	name: "Morning check",
	prompt: "Check the open orders.",
	when: { kind: "daily", time: "07:30" },
	timeZone: "Europe/Berlin",
};

before(async () => {
	await copyPlugin();
	t = await testServer({ plugins: [COPY, TEST_MODEL_PROVIDER] }, context);
	store = await thingsStore(t.host, context);
	owner = await machineOwner(t, context);
	shop = await project("Shop");
	const provider = await testModelProvider(t, { workspace: store.pi, by: owner, script: ["All fine."] }, context);
	model = { provider, model: ids.model("faux-1"), thinking: "off" };
});

after(async () => {
	try {
		await t?.close(context);
	} finally {
		await rm(join(ROOT, ".e2e"), { recursive: true, force: true });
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

/** Runs `fn` with `Schedules` of `place`, held as `who` over a link signed in as them (what their page does). */
async function at<T>(
	who: PagePerson,
	place: WorkspaceId,
	fn: (schedules: Awaited<ReturnType<typeof held>>, ctx: Ctx<P4Principal>) => Promise<T>,
): Promise<T> {
	return (await t.client(who, context)).root(async (ctx) => fn(await held(place, ctx), ctx), context);
}

/** `Schedules` of `place` in `ctx`. */
function held(place: WorkspaceId, ctx: Ctx<P4Principal>) {
	return ctx.get(Schedules, { place });
}

/** Makes `input` as `who` at `place`. */
const create = (who: PagePerson, place: WorkspaceId, input: NewSchedule) =>
	at(who, place, (schedules, ctx) => schedules.create(input, ctx));

/** Gives person `who` or session `who`'s agents `role` at `place`. */
function role(place: WorkspaceId, who: PagePerson | SessionId, role: Role): Promise<unknown> {
	const party =
		typeof who === "string"
			? ({ kind: "agent", session: who } as const)
			: ({ kind: "person", person: who.person } as const);
	return store.setRole({ workspace: place, party, role, source: BY, by: BY }, context);
}

/** Makes `schedule`'s next time `ago` ms ago. */
function due({ place, schedule }: Schedule, ago = 1000): Promise<unknown> {
	return t.host.root(
		async (ctx) =>
			(await ctx.get(ScheduleStore, {})).update({ place, schedule, nextAt: (Date.now() - ago) as EpochMs }, ctx),
		context,
	);
}

/** Schedule `schedule` as stored, once `done` holds for it. */
async function stored({ place, schedule }: Schedule, done: (row: Schedule) => boolean): Promise<Schedule> {
	const end = Date.now() + 90_000;
	for (;;) {
		const row = await t.host.root(
			async (ctx) => (await ctx.get(ScheduleStore, {})).get({ place, schedule }, ctx),
			context,
		);
		if (row !== null && done(row)) return row;
		assert.ok(Date.now() < end, `the schedule never got there: ${JSON.stringify(row)}`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

/** Whether a schedule's newest run ended (started, failed, missed or skipped). */
const ended = ({ runs }: Schedule) => runs[0] !== undefined && runs[0].outcome !== "starting";

/** Refused with `words` in its message. */
const refused = (promise: Promise<unknown>, words: RegExp) => assert.rejects(promise, words);

/** The entries of `session`'s main conversation once its agent answered, as the owner reads them. */
async function answeredEntries(session: SessionId): Promise<string[]> {
	return (await t.client(owner, context)).root(async (ctx) => {
		const list = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(list.list, (each) => each.rows.length > 0, within("the agent thing", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		const read = withTicks(await ctx.get(AgentConversation, { session, conversation: main }), "read")!;
		await until(
			read.view,
			(view) => (view as ConversationView | null)?.entries.some((entry) => entry.kind === "pi.assistant") ?? false,
			within("the answer", ctx),
		);
		const entries = (await read.entries({ limit: 20, order: "ascending" }, ctx)).items as EntryRecord[];
		return entries.map((entry) => JSON.stringify(entry.model ?? entry.data ?? null));
	}, context);
}

/** The session of run `run`. */
function sessionOfRun(run: Run | undefined): SessionId {
	assert.ok(run?.session, `a session: ${JSON.stringify(run)}`);
	return run.session;
}

describe("a due schedule", () => {
	it("makes one session at its place, whose agent gets the prompt", { timeout: 300_000 }, async () => {
		const made = await create(owner, shop, { ...DAILY, model });
		assert.ok(made.nextAt !== null && made.nextAt > Date.now());
		await due(made);
		const row = await stored(made, ended);
		const [run] = row.runs;
		assert.deepEqual([run?.outcome, run?.trigger, run?.detail, row.runs.length], ["started", "schedule", "", 1]);
		assert.equal(row.nextAt, made.nextAt, "tomorrow's time again");
		const session = sessionOfRun(run);
		const info = await store.workspace(session, context);
		assert.match(info?.name ?? "", /^Morning check · \d{4}-\d\d-\d\d \d\d:\d\d$/);
		assert.equal(info?.parent, shop);
		const texts = await answeredEntries(session);
		assert.equal(texts.filter((text) => text.includes("Check the open orders.")).length, 1, "the prompt, once");
		assert.ok(texts.some((text) => text.includes("All fine.")));
	});

	it("runs now, outside its times, also one that is off", { timeout: 300_000 }, async () => {
		const made = await create(owner, shop, { ...DAILY, model, on: false });
		const run = await at(owner, shop, (schedules, ctx) => schedules.runNow({ schedule: made.schedule }, ctx));
		assert.deepEqual([run.outcome, run.trigger], ["started", "manual"]);
		const row = await stored(made, ended);
		assert.deepEqual([row.on, row.nextAt, row.runs[0]?.session], [false, null, run.session]);
	});

	it("stays on when its model is not offered now, and says so", { timeout: 300_000 }, async () => {
		const gone = { ...model, model: ids.model("faux-gone") };
		const made = await create(owner, shop, { ...DAILY, model: gone });
		await due(made);
		const row = await stored(made, ended);
		assert.deepEqual([row.on, row.problem, row.runs[0]?.outcome], [true, null, "failed"]);
		assert.match(row.runs[0]?.detail ?? "", /faux-gone/);
	});
});

describe("who may do what", () => {
	it("lists for a Viewer, changes only for its owner, turns off and deletes for any Editor", async () => {
		const place = await project("Roles");
		const ann = await person(t, { name: "Ann", in: [place] }, context);
		const ben = await person(t, { name: "Ben", in: [place] }, context);
		const viewer = await person(t, { name: "Vic", in: [place], role: "viewer" }, context);
		const stranger = await person(t, { name: "Sam" }, context);
		const made = await create(ann, place, DAILY);
		const { schedule } = made;
		assert.deepEqual(made.owner, { kind: "person", person: ann.person, name: "Ann" });

		await refused(
			at(stranger, place, (schedules, ctx) => schedules.list({}, ctx)),
			/no role at this place/,
		);
		assert.equal((await at(viewer, place, (schedules, ctx) => schedules.list({}, ctx))).length, 1);
		await refused(create(viewer, place, DAILY), /may not start sessions/);
		await refused(
			at(viewer, place, (schedules, ctx) => schedules.setOn({ schedule, on: false }, ctx)),
			/only its owner/,
		);

		// Another Editor's changes would run with Ann's access: refused, but stopping is theirs.
		await refused(
			at(ben, place, (schedules, ctx) => schedules.update({ schedule, prompt: "Mine now." }, ctx)),
			/only its owner/,
		);
		await refused(
			at(ben, place, (schedules, ctx) => schedules.runNow({ schedule }, ctx)),
			/only its owner/,
		);
		const off = await at(ben, place, (schedules, ctx) => schedules.setOn({ schedule, on: false }, ctx));
		assert.deepEqual([off.on, off.nextAt], [false, null]);
		await refused(
			at(ben, place, (schedules, ctx) => schedules.setOn({ schedule, on: true }, ctx)),
			/only its owner/,
		);
		const removed = await at(ben, place, (schedules, ctx) => schedules.remove({ schedule }, ctx));
		assert.deepEqual(removed, { removed: true });
	});

	it("keeps the next time on a rename, moves it with the time, and refuses what is no time", async () => {
		const every = await create(owner, shop, { ...DAILY, when: { kind: "every", minutes: 60 } });
		const update = (change: object) =>
			at(owner, shop, (schedules, ctx) => schedules.update({ schedule: every.schedule, ...change }, ctx));
		const renamed = await update({ name: "Hourly", when: every.when });
		assert.deepEqual([renamed.name, renamed.nextAt], ["Hourly", every.nextAt]);
		const moved = await update({ when: { kind: "every", minutes: 5 } });
		assert.ok((moved.nextAt ?? 0) < (every.nextAt ?? 0));
		await refused(update({ timeZone: "Mars/Olympus" }), /no time zone/);
		await refused(update({ when: { kind: "daily", time: "24:00" } }), /no time of day/);
		await refused(update({ when: { kind: "once", date: "2020-01-01", time: "09:00" } }), /has passed/);
		await refused(update({ when: { kind: "every", minutes: 4 } }), /minutes/);
		await refused(update({ name: "  " }), /can't be empty/);
		await at(owner, shop, (schedules, ctx) => schedules.remove({ schedule: every.schedule }, ctx));
	});

	it("holds at most 20 schedules a place", async () => {
		const place = await project("Full");
		for (let count = 0; count < 20; count += 1) await create(owner, place, { ...DAILY, on: false });
		await refused(create(owner, place, DAILY), /at most 20/);
	});

	it("turns itself off, saying why, once its owner lost the role or its place is archived", async () => {
		const place = await project("Leaving");
		const ann = await person(t, { name: "Ann", in: [place] }, context);
		const lost = await create(ann, place, DAILY);
		await role(place, ann, "viewer");
		await due(lost);
		const off = await stored(lost, (row) => !row.on);
		assert.deepEqual([off.problem, off.runs[0]?.outcome, off.runs[0]?.session], ["noAccess", "failed", null]);
		await refused(
			at(ann, place, (schedules, ctx) => schedules.setOn({ schedule: lost.schedule, on: true }, ctx)),
			/may not start sessions/,
		);

		const kept = await create(owner, place, DAILY);
		await store.setArchived({ parent: store.pi, workspace: place, archived: true }, context);
		await due(kept);
		assert.equal((await stored(kept, (row) => !row.on)).problem, "placeGone");
	});
});

describe("the agents' tools in a session", () => {
	it("acts with the agents' own access at the session's place", { timeout: 300_000 }, async () => {
		const h = await testHarness(t, { plugins: [COPY] }, context);
		/** What a script of the agent's returned, parsed; its text when it failed. */
		const script = async (code: string): Promise<unknown> => {
			h.respond([
				fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
				fauxAssistantMessage([fauxText("ok")]),
			]);
			assert.equal((await h.ask("Go on.", context)).status, "done");
			const text = h.results().at(-1)?.text ?? "";
			const json = text.slice(text.indexOf("{"));
			try {
				return JSON.parse(json);
			} catch {
				return text;
			}
		};
		const tool = (name: string, args: object) =>
			script(`return await tools.atlas__schedule__tools__${name}(${JSON.stringify(args)});`);
		try {
			const theirs = await create(owner, store.pi, DAILY);
			// By default a session's agents have no role at its place.
			assert.match(String(await tool("create", DAILY)), /no role at this place/);
			assert.match(String(await tool("list", {})), /no role at this place/);
			await role(store.pi, h.session, "viewer");
			assert.match(String(await tool("create", DAILY)), /may not start sessions/);
			await role(store.pi, h.session, "editor");
			const made = (await tool("create", { ...DAILY, name: "Agent's" })) as {
				schedule: Schedule["schedule"];
				mine: boolean;
				next: string;
			};
			assert.equal(made.mine, true);
			assert.match(made.next, /^\d{4}-\d\d-\d\d 07:30 Europe\/Berlin$/);
			const { schedules } = (await tool("list", {})) as { schedules: { name: string; mine: boolean }[] };
			assert.deepEqual(
				schedules.map(({ name, mine }) => [name, mine]),
				[
					["Morning check", false],
					["Agent's", true],
				],
			);
			const changed = (await tool("update", {
				schedule: made.schedule,
				when: { kind: "daily", time: "08:00" },
				on: false,
			})) as { on: boolean; next: string };
			assert.deepEqual([changed.on, changed.next], [false, ""]);
			// A person's schedule runs with the person's access: not the agents' to change, start or stop.
			for (const args of [{ prompt: "Mine now." }, { on: false }])
				assert.match(String(await tool("update", { schedule: theirs.schedule, ...args })), /only its owner/);
			assert.match(String(await tool("delete", { schedule: theirs.schedule })), /only its owner/);

			const on = (await tool("update", { schedule: made.schedule, on: true })) as { on: boolean };
			assert.equal(on.on, true);
			const agents = { ...theirs, schedule: made.schedule };
			await role(store.pi, h.session, "viewer");
			await due(agents);
			assert.equal((await stored(agents, (row) => !row.on)).problem, "noAccess");
			await role(store.pi, h.session, "editor");
			assert.deepEqual(await tool("delete", { schedule: made.schedule }), { removed: true });
		} finally {
			await h.close(context);
		}
	});
});

describe("a restart", () => {
	it("catches up once under 12 hours, records older times, never runs a cut off run again", async () => {
		const [late, old, cut] = await Promise.all([
			create(owner, shop, { ...DAILY, name: "Late", model }),
			create(owner, shop, { ...DAILY, name: "Old", model }),
			create(owner, shop, { ...DAILY, name: "Cut", model }),
		]);
		// What a server stopped while a run was starting leaves.
		const starting: Run = {
			at: Date.now() as EpochMs,
			startedAt: Date.now() as EpochMs,
			trigger: "schedule",
			outcome: "starting",
			session: null,
			skipped: 0,
			detail: "",
		};
		await t.host.root(async (ctx) => {
			const schedules = await ctx.get(ScheduleStore, {});
			await schedules.claimNow({ place: shop, schedule: cut.schedule, run: starting }, ctx);
		}, context);
		// Should the running loop's tick (30 s) take one before the stop, the outcome is the same.
		await due(late, 3 * HOUR);
		await due(old, 13 * HOUR);
		t = await t.restart(context);
		store = await thingsStore(t.host, context);
		const ran = await stored(late, ended);
		assert.deepEqual([ran.runs[0]?.outcome, ran.runs[0]?.trigger, ran.runs.length], ["started", "catchUp", 1]);
		const missed = await stored(old, ended);
		assert.deepEqual([missed.on, missed.runs[0]?.outcome, missed.runs[0]?.session], [true, "missed", null]);
		const failed = await stored(cut, ended);
		assert.deepEqual([failed.on, failed.runs[0]?.outcome, failed.runs.length], [true, "failed", 1]);
		assert.deepEqual(t.errors, []);
	});
});
