// The schedule store on the server (`ScheduleStore`): every place's schedules, keyed by (place, schedule), each with its
// next time and its newest runs. It checks no caller: `Schedules` admits them, the loop (`runner.ts`) runs as the
// server. It keeps three rules of its own in its transactions: at most `MAX_PER_PLACE` schedules a place, a time
// claimed once (`claim` compares the next time the loop read), and one run of a schedule starting at a time. Version 1; a change of a column or of a JSON column's schema
// is a new version with a migration and a test that opens a store version 1 wrote.

import {
	arr,
	bool,
	EpochMs,
	eq,
	type FacetHost,
	int,
	invalid,
	json,
	method,
	nul,
	obj,
	opt,
	type P4Principal,
	queries,
	query,
	str,
	type Tx,
	union,
	uuidv7,
	WorkspaceId,
} from "@earendil-works/p4/v1";
import { ModelChoice } from "@earendil-works/p4/v1/harness";
import { MAX_PER_PLACE, Owner, Problem, RUNS_KEPT, Run, Schedule, ScheduleId, When } from "./contract.ts";
import { messages } from "./messages.ts";
import { schedulePlugin } from "./plugin.ts";

/** A schedule's fields people and agents set, and the state that follows from them. */
const Fields = {
	name: str(),
	prompt: str(),
	when: When,
	timeZone: str(),
	model: union([ModelChoice, nul()]),
	on: bool(),
	nextAt: union([EpochMs, nul()]),
	problem: union([Problem, nul()]),
	detail: str(),
};

/** A schedule's key. */
const Key = obj({ place: WorkspaceId, schedule: ScheduleId });

/** Every place's schedules; their named queries and every write. */
export const ScheduleStore = schedulePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Place `place`'s schedules, oldest first; `on`: every schedule that is on (the loop's: whether any is). */
		schedules: queries(Schedule, { ofPlace: obj({ place: WorkspaceId }), on: obj({}) }),
		/** A new schedule at `place` owned by `owner`; refused past `MAX_PER_PLACE` at the place. */
		add: method(obj({ place: WorkspaceId, owner: Owner, ...Fields }), Schedule),
		/** One schedule; `null` once it is gone. */
		get: method(Key, union([Schedule, nul()])),
		/** Place `place`'s schedules now, oldest first. */
		ofPlace: method(obj({ place: WorkspaceId }), arr(Schedule)),
		/** Every schedule that is on, oldest first (tens: the loop reads them each tick). */
		listOn: method(obj({}), arr(Schedule)),
		/** Writes the fields given; `null` for a schedule gone. */
		update: method(
			obj({
				place: WorkspaceId,
				schedule: ScheduleId,
				name: opt(str()),
				prompt: opt(str()),
				when: opt(When),
				timeZone: opt(str()),
				model: opt(union([ModelChoice, nul()])),
				on: opt(bool()),
				nextAt: opt(union([EpochMs, nul()])),
				problem: opt(union([Problem, nul()])),
				detail: opt(str()),
			}),
			union([Schedule, nul()]),
		),
		/**
		 * Claims a time: while the schedule is on, its next time is `expected` and (for a run to start) none of its runs
		 * is `starting`, its next time becomes `next` (`null`: none, and it turns off) and `run` goes first among its
		 * runs (`withRun`). Answers the schedule as written, what the run starts from; `null` when it wrote nothing.
		 */
		claim: method(
			obj({
				place: WorkspaceId,
				schedule: ScheduleId,
				expected: int(),
				next: union([EpochMs, nul()]),
				run: Run,
			}),
			union([Schedule, nul()]),
		),
		/** Puts `run` (a Run now's) first among the runs, unless one is `starting`: the schedule as written, or `null`. */
		claimNow: method(obj({ place: WorkspaceId, schedule: ScheduleId, run: Run }), union([Schedule, nul()])),
		/**
		 * Writes how run `run` goes, in the place of the run started at its `startedAt`; with `problem`, the schedule
		 * turns off saying why. Nothing for a schedule gone or a run no longer kept.
		 */
		settle: method(
			obj({ place: WorkspaceId, schedule: ScheduleId, run: Run, problem: opt(Problem), detail: opt(str()) }),
		),
		/** Marks every run still `starting` that started before `before` as failed (a server stopped under it). */
		recover: method(obj({ before: EpochMs })),
		/** Removes a schedule; whether it was there. Safe to repeat. */
		remove: method(Key, bool()),
	},
});

/** One row per schedule. `nextAt` 0: none. Index `by_place`: a place's in the order made; `by_on`: those on. */
const Schedules = schedulePlugin.table("schedules", {
	version: 1,
	columns: {
		place: WorkspaceId,
		schedule: str<ScheduleId>(),
		name: str(),
		prompt: str(),
		when: json(When, { version: 1 }),
		timeZone: str(),
		model: json(union([ModelChoice, nul()]), { version: 1 }),
		on: bool(),
		owner: json(Owner, { version: 1 }),
		createdAt: EpochMs,
		nextAt: int(),
		problem: str(),
		detail: str(),
		runs: json(arr(Run), { version: 1 }),
	},
	key: ["place", "schedule"],
	indexes: { by_place: ["place", "createdAt"], by_on: ["on", "createdAt"] },
});

/** A stored row (see `Schedules`). */
type Row = {
	readonly place: WorkspaceId;
	readonly schedule: ScheduleId;
	readonly name: string;
	readonly prompt: string;
	readonly when: When;
	readonly timeZone: string;
	readonly model: Schedule["model"];
	readonly on: boolean;
	readonly owner: Owner;
	readonly createdAt: EpochMs;
	readonly nextAt: number;
	readonly problem: string;
	readonly detail: string;
	readonly runs: Run[];
};

/** A stored row as people, agents and the loop see it. */
function publicOf(row: Row): Schedule {
	return {
		schedule: row.schedule,
		place: row.place,
		name: row.name,
		prompt: row.prompt,
		when: row.when,
		timeZone: row.timeZone,
		model: row.model,
		on: row.on,
		owner: row.owner,
		createdAt: row.createdAt,
		// Off: none, also where a change of its times raced the write that turned it off.
		nextAt: !row.on || row.nextAt === 0 ? null : (row.nextAt as EpochMs),
		problem: row.problem === "placeGone" || row.problem === "noAccess" ? row.problem : null,
		detail: row.detail,
		runs: [...row.runs],
	};
}

/**
 * `runs` with `run` first, at most `RUNS_KEPT`. A time skipped or missed right after another one of its kind takes that
 * one's place, counting it: a run that works for long is never pushed out by the times skipped meanwhile.
 */
export function withRun(runs: readonly Run[], run: Run): Run[] {
	const [last, ...before] = runs;
	const same = last !== undefined && last.outcome === run.outcome;
	return same && (run.outcome === "skipped" || run.outcome === "missed")
		? [{ ...run, skipped: run.skipped + last.skipped + 1 }, ...before]
		: [run, ...runs].slice(0, RUNS_KEPT);
}

/** Whether a run of `runs` is being made and told now. */
function starting(runs: readonly Run[]): boolean {
	return runs.some((run) => run.outcome === "starting");
}

/** The columns `publicOf` reads: all of them. */
const READS = [
	"place",
	"schedule",
	"name",
	"prompt",
	"when",
	"timeZone",
	"model",
	"on",
	"owner",
	"createdAt",
	"nextAt",
	"problem",
	"detail",
	"runs",
] as const;

/** Serves `ScheduleStore` on `host`. */
export function serveStore(host: FacetHost<P4Principal>): void {
	host.serve(ScheduleStore, (_params, self) => {
		const table = self.table(Schedules);
		// Index `by_place`: the place fixed, then `createdAt`.
		const ofPlace = ({ place }: { place: WorkspaceId }) =>
			query(Schedules)
				.where((s) => eq(s.place, place))
				.orderBy((s) => s.createdAt, "asc");
		// Index `by_on`: those on, in the order made.
		const on = (_args: Record<never, never>) =>
			query(Schedules)
				.where((s) => eq(s.on, true))
				.orderBy((s) => s.createdAt, "asc");
		// The key's order: every schedule (a place holds at most `MAX_PER_PLACE`).
		const all = () => query(Schedules);
		/** The rows `rows` reads, in its order. */
		const rowsOf = async (tx: Tx, rows: ReturnType<typeof all>) => {
			const found: Row[] = [];
			for await (const row of tx.rows(table, rows)) found.push(row);
			return found;
		};
		/** Changes row `key` by `change` in `tx`; `undefined` for a row gone. */
		const changed = async (tx: Tx, key: { place: WorkspaceId; schedule: ScheduleId }, change: (row: Row) => Row) => {
			const row = await tx.get(table, key);
			if (row === undefined) return undefined;
			const next = change(row);
			tx.put(table, next);
			return next;
		};
		return {
			schedules: self.queries(table, { map: publicOf, reads: [...READS] }, { ofPlace, on }),
			add: ({ place, owner, nextAt, problem, ...fields }, ctx) =>
				self.tx(async (tx) => {
					if ((await rowsOf(tx, ofPlace({ place }))).length >= MAX_PER_PLACE)
						throw invalid("args", `schedule: a place holds at most ${MAX_PER_PLACE} schedules`, {
							message: messages.message("tooMany", MAX_PER_PLACE),
						});
					const row: Row = {
						place,
						schedule: uuidv7() as ScheduleId,
						owner,
						createdAt: Date.now() as EpochMs,
						nextAt: nextAt ?? 0,
						problem: problem ?? "",
						...fields,
						runs: [],
					};
					tx.put(table, row);
					return publicOf(row);
				}, ctx),
			get: (key, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, key);
					return row === undefined ? null : publicOf(row);
				}, ctx),
			ofPlace: ({ place }, ctx) => self.tx(async (tx) => (await rowsOf(tx, ofPlace({ place }))).map(publicOf), ctx),
			listOn: (_args, ctx) => self.tx(async (tx) => (await rowsOf(tx, on({}))).map(publicOf), ctx),
			update: ({ place, schedule, nextAt, problem, ...fields }, ctx) =>
				self.tx(async (tx) => {
					const given = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
					const row = await changed(tx, { place, schedule }, (row) => ({
						...row,
						...given,
						...(nextAt === undefined ? {} : { nextAt: nextAt ?? 0 }),
						...(problem === undefined ? {} : { problem: problem ?? "" }),
					}));
					return row === undefined ? null : publicOf(row);
				}, ctx),
			claim: ({ place, schedule, expected, next, run }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { place, schedule });
					if (row === undefined || !row.on || row.nextAt !== expected) return null;
					if (run.outcome === "starting" && starting(row.runs)) return null;
					const claimed = { ...row, nextAt: next ?? 0, on: next !== null, runs: withRun(row.runs, run) };
					tx.put(table, claimed);
					return publicOf(claimed);
				}, ctx),
			claimNow: ({ place, schedule, run }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(table, { place, schedule });
					if (row === undefined || starting(row.runs)) return null;
					const claimed = { ...row, runs: withRun(row.runs, run) };
					tx.put(table, claimed);
					return publicOf(claimed);
				}, ctx),
			settle: ({ place, schedule, run, problem, detail }, ctx) =>
				self.tx(async (tx) => {
					await changed(tx, { place, schedule }, (row) => ({
						...row,
						runs: row.runs.map((each) => (each.startedAt === run.startedAt ? run : each)),
						...(problem === undefined ? {} : { on: false, nextAt: 0, problem, detail: detail ?? "" }),
					}));
					return null;
				}, ctx),
			recover: ({ before }, ctx) =>
				self.tx(async (tx) => {
					for (const row of await rowsOf(tx, all())) {
						if (!row.runs.some((run) => run.outcome === "starting" && run.startedAt < before)) continue;
						tx.put(table, {
							...row,
							runs: row.runs.map((run) =>
								run.outcome === "starting" && run.startedAt < before
									? { ...run, outcome: "failed" as const, detail: "the server stopped while it started" }
									: run,
							),
						});
					}
					return null;
				}, ctx),
			remove: (key, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, key)) === undefined) return false;
					tx.delete(table, key);
					return true;
				}, ctx),
		};
	});
}
