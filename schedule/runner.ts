// The runs on the server (`ScheduleRunner`), one object that lives as long as the server: it follows whether any
// schedule is on and, while one is, runs the loop (`loop.ts`); a Run now is a job of its own, so it goes on when the
// page that pressed it closes. Each run starts as its owner may now (`start.ts`). Whether a run's session still works
// is read from the World's row facts of the session (`attention`: no worker started for it). Runs a stopped server left
// `starting` are marked failed as it starts, never run again: a time runs at most once. With no schedule on, nothing
// runs.

import {
	type Context,
	type EpochMs,
	type FacetHost,
	invalid,
	type JobHandle,
	method,
	obj,
	type P4Principal,
	type SessionId,
	type Static,
	sleep,
	WorkspaceId,
} from "@earendil-works/p4/v1";
import { ServerRuntime, Things } from "@earendil-works/p4/v1/server";
import { Run, ScheduleId } from "./contract.ts";
import { type LoopDeps, runOnce, runWhileOn, stillWorking } from "./loop.ts";
import { messages } from "./messages.ts";
import { schedulePlugin } from "./plugin.ts";
import { startRun } from "./start.ts";
import { ScheduleStore } from "./store.ts";

/** A schedule, by its key. */
const Which = { place: WorkspaceId, schedule: ScheduleId };

/** The schedules' runs, for this plugin's server code: it checks no caller (`Schedules` does). */
export const ScheduleRunner = schedulePlugin.local("runner", {
	version: 1,
	params: {},
	members: {
		/** Runs a schedule once now, on or off; refused while a run of it still works. Answers how it went. */
		runNow: method(obj(Which), Run),
	},
});

/** What a Run now's job runs: a run claimed already. */
const RunNowArgs = obj({ ...Which, run: Run });

/** A Run now (see the file's head). In memory: one a stop cuts off is marked failed at the next start. */
const RunNow = schedulePlugin.job("run-now", { version: 1, args: RunNowArgs, result: Run });

/** Serves `ScheduleRunner` on `host` (see the file's head). */
export function serveRunner(host: FacetHost<P4Principal>): void {
	host.serve(ScheduleRunner, (_params, self) => {
		const store = self.get(ScheduleStore, {});
		const things = self.get(Things, {});
		const runtime = self.registry(ServerRuntime);
		const startedAt = Date.now() as EpochMs;
		/** What a run and the loop work with, under `ctx`. */
		const depsOf = (ctx: Context): LoopDeps => ({
			now: () => Date.now(),
			sleep: (ms) => sleep(ms, ctx),
			list: () => store.listOn({}, ctx),
			claim: ({ next, ...claim }) => store.claim({ ...claim, next: next as EpochMs | null }, ctx),
			start: (schedule, run, made) => startRun({ things, runtime }, schedule, run, made, ctx),
			settle: async ({ place, schedule }, run, off) => {
				await store.settle({ place, schedule, run, ...(off === undefined ? {} : off) }, ctx);
			},
			busy: async (session: SessionId) =>
				(await things.factsOf({ rows: [session] }, ctx))[0]?.attention === "working",
			report: (what, error) => {
				if (ctx.abortSignal?.aborted !== true) console.error(`${what}: ${String(error)}`);
			},
		});
		self.onLive(async (ctx) => void (await store.recover({ before: startedAt }, ctx)));
		// Whether any schedule is on: a write that turns the first one on calls the routine, which ticks until none is.
		self.on(self.liveQuery(store.schedules.on, {}, { first: 1 }), async ({ value }, ctx) => {
			if (value.rows.length > 0) await runWhileOn(depsOf(ctx));
		});
		const job: JobHandle<Static<typeof RunNowArgs>, Run, unknown> = self.job(RunNow, {
			run: async ({ place, schedule, run }, ctx) => {
				const row = await store.get({ place, schedule }, ctx);
				return row === null ? run : runOnce(depsOf(ctx), row, run);
			},
		});
		return {
			runNow: async (which, ctx) => {
				const row = await store.get(which, ctx);
				if (row === null)
					throw invalid("args", `schedule: no schedule ${which.schedule} here`, {
						message: messages.message("gone"),
					});
				const at = Date.now() as EpochMs;
				const run: Run = {
					at,
					startedAt: at,
					trigger: "manual",
					outcome: "starting",
					session: null,
					skipped: 0,
					detail: "",
				};
				if ((await stillWorking(depsOf(ctx), row)) || (await store.claimNow({ ...which, run }, ctx)) === null)
					throw invalid("args", "schedule: a run of it still works", { message: messages.message("working") });
				const outcome = await (await job.start({ ...which, run }, ctx)).outcome(ctx);
				if (outcome.kind === "failed")
					throw invalid("args", "schedule: the run was cut off", { message: messages.message("cutOff") });
				return outcome.result;
			},
		};
	});
}
