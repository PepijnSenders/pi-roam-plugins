// The schedule loop's work, apart from Pi Roam: while any schedule is on, a tick at most every 30 seconds runs each
// schedule whose next time came, one at a time. A time is claimed before its run starts (the schedule's next time moved
// past now in the same write, compared with the one read), so a time runs at most once, also across a restart or a
// second loop. After the server was down, a schedule runs once for its newest time passed, and only if that is under 12
// hours old (`CATCH_UP_MS`); else that time is recorded `missed`; the times before it are counted with it, never run.
// Runs of one schedule never overlap: while the session of the run before still works, however long, a time is recorded
// `skipped`; a schedule's last time (a `once`) waits for it instead. A run whose owner lost access turns the schedule
// off, saying why. With no schedule on, the loop returns: no polling.
// Everything it touches comes in `LoopDeps`, so the tests run it on a fake clock and a fake table.

import { CATCH_UP_MS, type Problem, type Run, type Schedule } from "./contract.ts";
import { newestDue, nextAfter } from "./when.ts";

/** The longest a tick waits for the next: a schedule made or turned on meanwhile runs at most this late. */
export const TICK_MS = 30_000;

/** A run this late after its time is a catch-up (the server was down, or busy). */
export const LATE_MS = 5 * 60_000;

/** What a run's start came to: the session got the prompt, it failed (`session` when it was made), or access is gone. */
export type Started =
	| { readonly kind: "started"; readonly session: NonNullable<Run["session"]> }
	| { readonly kind: "failed"; readonly session: Run["session"]; readonly detail: string }
	| { readonly kind: "lost"; readonly problem: Problem; readonly detail: string };

/** Told a run's session once it is made, before the prompt is sent: a server stopping in between leaves it recorded. */
export type Made = (session: NonNullable<Run["session"]>) => Promise<void>;

/** Why a schedule turns off: the problem and its words. */
export type Off = { readonly problem: Problem; readonly detail: string };

/**
 * A time claimed: the schedule still waits for `expected` (else nothing is written: another loop took it), its next
 * time becomes `next` (`null`: none, the schedule turns off), and `run` is put first among its runs.
 */
export type Claim = {
	readonly place: Schedule["place"];
	readonly schedule: Schedule["schedule"];
	readonly expected: number;
	readonly next: number | null;
	readonly run: Run;
};

/** What the loop works with. */
export type LoopDeps = {
	readonly now: () => number;
	/** Waits `ms` (rejects when the loop must stop). */
	readonly sleep: (ms: number) => Promise<void>;
	/** Every schedule that is on. */
	readonly list: () => Promise<readonly Schedule[]>;
	/** Claims a time (see `Claim`): the schedule as it is then, `null` when nothing was written. */
	readonly claim: (claim: Claim) => Promise<Schedule | null>;
	/** Makes the run's session (told to `made` at once) and gives it the prompt, as the schedule's owner may now. */
	readonly start: (schedule: Schedule, run: Run, made: Made) => Promise<Started>;
	/** Writes how run `run` (by its `startedAt`) goes; with `off`, the schedule turns off. */
	readonly settle: (schedule: Schedule, run: Run, off: Off | undefined) => Promise<void>;
	/** Whether session `session`'s agent works now. */
	readonly busy: (session: NonNullable<Run["session"]>) => Promise<boolean>;
	readonly report: (what: string, error: unknown) => void;
};

/** What a schedule's next time asks now: nothing yet, a run, or a time too old to run. */
export type Decision =
	| { readonly kind: "wait" }
	| {
			readonly kind: "run" | "missed";
			readonly at: number;
			readonly next: number | null;
			readonly skipped: number;
			readonly trigger: Run["trigger"];
	  };

/** What `schedule`'s next time asks at `now` (see the file's head). */
export function decide(schedule: Schedule, now: number): Decision {
	const due = schedule.nextAt;
	if (due === null || due > now) return { kind: "wait" };
	const { at, skipped } = newestDue(schedule.when, schedule.timeZone, due, now);
	const next = nextAfter(schedule.when, schedule.timeZone, now, at) ?? null;
	const late = now - at;
	return {
		kind: late > CATCH_UP_MS ? "missed" : "run",
		at,
		next,
		skipped,
		trigger: late > LATE_MS ? "catchUp" : "schedule",
	};
}

/** Ticks while any schedule is on; returns once none is. */
export async function runWhileOn(deps: LoopDeps): Promise<void> {
	for (;;) {
		const schedules = await deps.list();
		if (schedules.length === 0) return;
		const now = deps.now();
		await tick(deps, schedules);
		const soonest = Math.min(
			...schedules.map((each) => (each.nextAt !== null && each.nextAt > now ? each.nextAt : Infinity)),
		);
		await deps.sleep(Math.max(1000, Math.min(TICK_MS, soonest - deps.now())));
	}
}

/** One tick over `schedules` (see the file's head); one that fails before its claim is looked at again next tick. */
export async function tick(deps: LoopDeps, schedules: readonly Schedule[]): Promise<void> {
	for (const schedule of schedules) {
		const now = deps.now();
		const decision = decide(schedule, now);
		if (decision.kind === "wait") continue;
		try {
			await handle(deps, schedule, decision, now);
		} catch (error) {
			deps.report(`schedule: running schedule ${schedule.schedule}`, error);
		}
	}
}

/** A run record for `decision`, started at `now`. */
function runOf(decision: Exclude<Decision, { kind: "wait" }>, outcome: Run["outcome"], now: number): Run {
	return {
		at: decision.at as Run["at"],
		startedAt: now as Run["startedAt"],
		trigger: decision.trigger,
		outcome,
		session: null,
		skipped: decision.skipped,
		detail: "",
	};
}

/** Claims the due time of `schedule` and runs it, skips it, or records it missed. */
async function handle(
	deps: LoopDeps,
	schedule: Schedule,
	decision: Exclude<Decision, { kind: "wait" }>,
	now: number,
): Promise<void> {
	const claim = (run: Run) =>
		deps.claim({
			place: schedule.place,
			schedule: schedule.schedule,
			expected: schedule.nextAt ?? 0,
			next: decision.next,
			run,
		});
	if (decision.kind === "missed") {
		await claim(runOf(decision, "missed", now));
		return;
	}
	if (await stillWorking(deps, schedule)) {
		// Its last time is never skipped: looked at again next tick (after 12 hours: missed).
		if (decision.next !== null) await claim(runOf(decision, "skipped", now));
		return;
	}
	const run = runOf(decision, "starting", now);
	const claimed = await claim(run);
	// Started as it is at the claim: a change since the tick's read counts.
	if (claimed !== null) await runOnce(deps, claimed, run);
}

/**
 * Whether the newest run of `schedule` that has a session still works (one still `starting` does too): what keeps the
 * next from starting.
 */
export async function stillWorking(deps: Pick<LoopDeps, "busy">, schedule: Pick<Schedule, "runs">): Promise<boolean> {
	if (schedule.runs.some((run) => run.outcome === "starting")) return true;
	const session = schedule.runs.find((run) => run.session !== null)?.session ?? null;
	return session !== null && deps.busy(session);
}

/**
 * Starts run `run` of `schedule` (claimed already) and writes how it went: started, failed (the schedule stays on), or
 * access lost (the schedule turns off). Answers the run as written.
 */
export async function runOnce(deps: Pick<LoopDeps, "start" | "settle">, schedule: Schedule, run: Run): Promise<Run> {
	let started: Started;
	let session: Run["session"] = null;
	try {
		started = await deps.start(schedule, run, async (made) => {
			session = made;
			await deps.settle(schedule, { ...run, session: made }, undefined);
		});
	} catch (error) {
		started = { kind: "failed", session, detail: words(error) };
	}
	switch (started.kind) {
		case "started": {
			const done: Run = { ...run, outcome: "started", session: started.session };
			await deps.settle(schedule, done, undefined);
			return done;
		}
		case "failed": {
			const done: Run = {
				...run,
				outcome: "failed",
				session: started.session,
				detail: started.detail.slice(0, 500),
			};
			await deps.settle(schedule, done, undefined);
			return done;
		}
		case "lost": {
			const done: Run = { ...run, outcome: "failed", detail: started.detail.slice(0, 500) };
			await deps.settle(schedule, done, { problem: started.problem, detail: started.detail.slice(0, 500) });
			return done;
		}
	}
}

/** An error's words. */
export function words(error: unknown): string {
	return String(error instanceof Error ? error.message : error);
}
