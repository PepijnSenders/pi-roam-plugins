// The schedule loop (`loop.ts`) on a fake clock and a fake table: a due time runs once and the next time moves on; two
// loops over one table (a restart, a reload) run a time once; after a stop one catch-up run for the newest time, only
// under 12 hours late, else `missed`; a run still working skips the next times, however long it works, and holds back a
// once; a lost access turns the schedule off; a failed start keeps it on; a once turns off after it ran; a run starts as
// the schedule is at its claim, and its session is recorded before the prompt is sent; a daily time across both changes of daylight saving time runs once a day, ticking every 30 seconds; with nothing on the
// loop returns.

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import type { SessionId, WorkspaceId } from "@earendil-works/p4/v1";
import { CATCH_UP_MS, type Run, type Schedule, type When } from "../contract.ts";
import { type LoopDeps, runWhileOn, type Started, TICK_MS, tick } from "../loop.ts";
import { withRun } from "../store.ts";
import { nextAfter, wallText } from "../when.ts";

/** A fake world: the table, the clock, what a start answers, the sessions working, what started. */
type World = {
	table: Map<string, Schedule>;
	now: number;
	answer: (schedule: Schedule) => Started;
	working: Set<string>;
	started: { schedule: string; at: number }[];
};

let world: World;
let sessions = 0;
beforeEach(() => {
	world = {
		table: new Map(),
		now: Date.parse("2026-12-21T06:00:00Z"),
		answer: () => ({ kind: "started", session: `s${++sessions}` as SessionId }),
		working: new Set(),
		started: [],
	};
});

/** A loop's dependencies over `world`: a new value per "process" (the table and the clock are the world's). */
function deps(): LoopDeps {
	return {
		now: () => world.now,
		sleep: async (ms) => {
			world.now += ms;
		},
		list: async () => [...world.table.values()].filter((each) => each.on),
		claim: async ({ schedule, expected, next, run }) => {
			const row = world.table.get(schedule);
			if (row === undefined || !row.on || (row.nextAt ?? 0) !== expected) return null;
			const claimed = {
				...row,
				nextAt: next as Schedule["nextAt"],
				on: next !== null,
				runs: withRun(row.runs, run),
			};
			world.table.set(schedule, claimed);
			return claimed;
		},
		start: async (schedule, run, made) => {
			world.started.push({ schedule: schedule.schedule, at: run.at });
			const answer = world.answer(schedule);
			if (answer.kind === "started") await made(answer.session);
			return answer;
		},
		settle: async (schedule, run, off) => {
			const row = world.table.get(schedule.schedule);
			if (row === undefined) return;
			world.table.set(schedule.schedule, {
				...row,
				runs: row.runs.map((each) => (each.startedAt === run.startedAt ? run : each)),
				...(off === undefined ? {} : { on: false, nextAt: null, problem: off.problem, detail: off.detail }),
			});
		},
		busy: async (session) => world.working.has(session),
		report: (what, error) => assert.fail(`${what}: ${String(error)}`),
	};
}

/** A schedule `schedule` that is on, its next time the first of `when` after `from` (default: the world's now). */
function scheduled(schedule: string, when: When, from = world.now, timeZone = "Europe/Berlin"): Schedule {
	const row: Schedule = {
		schedule: schedule as Schedule["schedule"],
		place: "p1" as WorkspaceId,
		name: "Morning check",
		prompt: "Check the shop.",
		when,
		timeZone,
		model: null,
		on: true,
		owner: { kind: "person", person: "ann" as Extract<Schedule["owner"], { kind: "person" }>["person"], name: "Ann" },
		createdAt: from as Schedule["createdAt"],
		nextAt: (nextAfter(when, timeZone, from, from) ?? null) as Schedule["nextAt"],
		problem: null,
		detail: "",
		runs: [],
	};
	world.table.set(schedule, row);
	return row;
}

/** Schedule `schedule` as the table holds it. */
function row(schedule: string): Schedule {
	const found = world.table.get(schedule);
	assert.ok(found !== undefined, `schedule ${schedule}`);
	return found;
}

/** One tick of a loop over the table now. */
async function tickNow(loop: LoopDeps = deps()): Promise<void> {
	await tick(loop, [...world.table.values()]);
}

const DAILY: When = { kind: "daily", time: "07:30" };
/** 07:30 in Berlin on 21 December 2026. */
const AT_0730 = Date.parse("2026-12-21T06:30:00Z");

describe("a due time", () => {
	it("runs once when it comes, and the next time moves to tomorrow", async () => {
		scheduled("a", DAILY);
		await tickNow();
		assert.equal(world.started.length, 0, "not yet at 07:00");
		world.now = AT_0730 + 10_000;
		await tickNow();
		await tickNow();
		assert.deepEqual(world.started, [{ schedule: "a", at: AT_0730 }], "once");
		const [run] = row("a").runs;
		assert.deepEqual(run && [run.outcome, run.trigger, run.at, run.session, run.skipped], [
			"started",
			"schedule",
			AT_0730,
			"s1",
			0,
		]);
		assert.equal(row("a").nextAt, AT_0730 + 24 * 3600_000);
	});

	it("runs once though two loops tick it at the same moment (a restart, a reload)", async () => {
		scheduled("a", DAILY);
		world.now = AT_0730 + 1000;
		const rows = [...world.table.values()];
		await Promise.all([tick(deps(), rows), tick(deps(), rows)]);
		assert.equal(world.started.length, 1);
		assert.equal(row("a").runs.length, 1);
	});
});

describe("after the server was down", () => {
	it("runs a missed time once, as a catch-up, when it is under 12 hours old", async () => {
		scheduled("a", DAILY);
		world.now = AT_0730 + 3 * 3600_000;
		await tickNow();
		await tickNow();
		assert.equal(world.started.length, 1);
		const [run] = row("a").runs;
		assert.deepEqual(run && [run.trigger, run.at, run.skipped], ["catchUp", AT_0730, 0]);
	});

	it("runs only the newest of several missed times, counting the others", async () => {
		scheduled("a", DAILY);
		const fourthDay = AT_0730 + 3 * 24 * 3600_000;
		world.now = fourthDay + 90 * 60_000;
		await tickNow();
		assert.deepEqual(world.started, [{ schedule: "a", at: fourthDay }]);
		assert.equal(row("a").runs[0]?.skipped, 3);
		assert.equal(row("a").nextAt, fourthDay + 24 * 3600_000);
	});

	it("records a time over 12 hours old as missed and runs nothing", async () => {
		scheduled("a", DAILY);
		world.now = AT_0730 + CATCH_UP_MS + 60_000;
		await tickNow();
		assert.equal(world.started.length, 0);
		const [run] = row("a").runs;
		assert.deepEqual(run && [run.outcome, run.at], ["missed", AT_0730]);
		assert.equal(row("a").nextAt, AT_0730 + 24 * 3600_000, "tomorrow's runs");
		assert.equal(row("a").on, true);
	});

	it("records a run's session before its prompt is sent, so one cut off in between keeps it", async () => {
		scheduled("a", DAILY);
		world.now = AT_0730;
		const loop = deps();
		await tickNow({
			...loop,
			start: async (_schedule, _run, made) => {
				await made("s-cut" as SessionId);
				const [run] = row("a").runs;
				assert.deepEqual([run?.outcome, run?.session], ["starting", "s-cut"]);
				throw new Error("cut off");
			},
		});
		const [run] = row("a").runs;
		assert.deepEqual([run?.outcome, run?.session, run?.detail], ["failed", "s-cut", "cut off"]);
	});
});

describe("runs that overlap", () => {
	const EVERY: When = { kind: "every", minutes: 10 };

	it("skips every time while the run before still works, however long, as one record that counts them", async () => {
		scheduled("a", EVERY);
		world.now += 10 * 60_000;
		await tickNow();
		const [first] = row("a").runs;
		world.working.add(first?.session ?? "");
		for (let times = 0; times < 30; times += 1) {
			world.now += 10 * 60_000;
			await tickNow();
		}
		assert.equal(world.started.length, 1);
		assert.deepEqual(
			row("a").runs.map((run) => [run.outcome, run.skipped]),
			[
				["skipped", 29],
				["started", 0],
			],
		);
		world.working.clear();
		world.now += 10 * 60_000;
		await tickNow();
		assert.equal(world.started.length, 2, "it finished its turn: the next runs");
	});

	it("skips a time while a Run now is still starting", async () => {
		const made = scheduled("a", EVERY);
		const run: Run = {
			at: world.now as Run["at"],
			startedAt: world.now as Run["startedAt"],
			trigger: "manual",
			outcome: "starting",
			session: null,
			skipped: 0,
			detail: "",
		};
		world.table.set("a", { ...made, runs: [run] });
		world.now += 10 * 60_000;
		await tickNow();
		assert.equal(world.started.length, 0);
		assert.equal(row("a").runs[0]?.outcome, "skipped");
	});

	it("holds a once back until the run before ends, never skips it", async () => {
		const made = scheduled("a", { kind: "once", date: "2026-12-21", time: "07:30" });
		const run: Run = {
			at: world.now as Run["at"],
			startedAt: world.now as Run["startedAt"],
			trigger: "manual",
			outcome: "started",
			session: "s-now" as SessionId,
			skipped: 0,
			detail: "",
		};
		world.table.set("a", { ...made, runs: [run] });
		world.working.add("s-now");
		world.now = AT_0730;
		await tickNow();
		assert.deepEqual([world.started.length, row("a").on, row("a").runs.length], [0, true, 1]);
		world.working.clear();
		world.now += TICK_MS;
		await tickNow();
		assert.deepEqual([world.started.length, row("a").on], [1, false]);
	});

	it("leaves a time unclaimed when it can't tell whether the run before works", async () => {
		scheduled("a", EVERY);
		world.now += 10 * 60_000;
		await tickNow();
		world.now += 10 * 60_000;
		const reports: string[] = [];
		await tickNow({
			...deps(),
			busy: async () => {
				throw new Error("not now");
			},
			report: (what) => void reports.push(what),
		});
		assert.deepEqual([world.started.length, reports.length], [1, 1]);
		await tickNow();
		assert.equal(world.started.length, 2, "the next tick runs it");
	});
});

describe("a change between the tick's read and the claim", () => {
	it("runs the schedule as it is now", async () => {
		const read = scheduled("a", DAILY);
		world.table.set("a", { ...read, prompt: "Check the other shop." });
		world.now = AT_0730;
		let prompt = "";
		const loop = deps();
		await tick(
			{
				...loop,
				start: (schedule, run, made) => {
					prompt = schedule.prompt;
					return loop.start(schedule, run, made);
				},
			},
			[read],
		);
		assert.equal(prompt, "Check the other shop.");
	});

	it("runs nothing for one turned off or removed meanwhile", async () => {
		const read = scheduled("a", DAILY);
		world.now = AT_0730;
		world.table.set("a", { ...read, on: false });
		await tick(deps(), [read]);
		world.table.delete("a");
		await tick(deps(), [read]);
		assert.equal(world.started.length, 0);
	});
});

describe("how a run ends", () => {
	it("turns the schedule off, saying why, when its owner lost access", async () => {
		scheduled("a", DAILY);
		world.answer = () => ({ kind: "lost", problem: "noAccess", detail: "its owner may no longer start sessions" });
		world.now = AT_0730;
		await tickNow();
		const now = row("a");
		assert.deepEqual([now.on, now.nextAt, now.problem, now.runs[0]?.outcome], [false, null, "noAccess", "failed"]);
	});

	it("keeps the schedule on when a start fails otherwise", async () => {
		scheduled("a", DAILY);
		world.answer = () => ({ kind: "failed", session: null, detail: "no model" });
		world.now = AT_0730;
		await tickNow();
		const now = row("a");
		assert.deepEqual([now.on, now.runs[0]?.outcome, now.runs[0]?.detail], [true, "failed", "no model"]);
	});

	it("runs a once and turns it off", async () => {
		scheduled("a", { kind: "once", date: "2026-12-21", time: "07:30" });
		world.now = AT_0730;
		await tickNow();
		const now = row("a");
		assert.deepEqual([world.started.length, now.on, now.nextAt, now.runs[0]?.outcome], [1, false, null, "started"]);
	});
});

describe("the loop", () => {
	it("returns at once with nothing on", async () => {
		await runWhileOn(deps());
		assert.equal(world.started.length, 0);
	});

	/** Runs the loop over `days` from `from`, ticking at most every 30 seconds; the local dates of the runs. */
	async function runDays(when: When, from: string, days: number): Promise<string[]> {
		world.now = Date.parse(from);
		scheduled("a", when);
		const end = world.now + days * 24 * 3600_000;
		const loop = deps();
		await runWhileOn({
			...loop,
			sleep: async (ms) => {
				assert.ok(ms <= TICK_MS);
				world.now += ms;
				if (world.now > end) world.table.set("a", { ...row("a"), on: false });
			},
		});
		return world.started.map((each) => wallText(each.at, "Europe/Berlin"));
	}

	it("runs a daily 02:30 once a day across the change to summer time", async () => {
		assert.deepEqual(await runDays({ kind: "daily", time: "02:30" }, "2026-03-27T12:00:00Z", 4), [
			"2026-03-28 02:30",
			"2026-03-29 03:30",
			"2026-03-30 02:30",
			"2026-03-31 02:30",
		]);
		assert.ok(row("a").runs.every((run: Run) => run.trigger === "schedule"));
	});

	it("runs a daily 02:30 once a day across the change back to winter time", async () => {
		assert.deepEqual(await runDays({ kind: "daily", time: "02:30" }, "2026-10-23T12:00:00Z", 4), [
			"2026-10-24 02:30",
			"2026-10-25 02:30",
			"2026-10-26 02:30",
			"2026-10-27 02:30",
		]);
	});
});
