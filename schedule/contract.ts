// The schedule plugin's contract (`atlas-schedule/contract`): a scheduled task (`Schedule`): at a place (a workspace),
// a prompt, when it runs (`When`) in a time zone, an optional model, on or off, its owner and its newest runs;
// `Schedules { place }`, the object people and agents present at the place list, make and change them through; and the
// schedule tools kind (the agents' tools, one switch each). The limits against runaway cost are here too. Data only:
// every facet imports it.

import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/p4/v1";
import { ModelChoice, toolSwitches } from "@earendil-works/p4/v1/harness";
import { schedulePlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** The shortest interval of an "every N minutes" schedule. */
export const MIN_EVERY_MINUTES = 5;

/** The longest interval of an "every N minutes" schedule: a week (longer ones are weekly). */
export const MAX_EVERY_MINUTES = 7 * 24 * 60;

/** The most schedules one place holds. */
export const MAX_PER_PLACE = 20;

/** How late a missed time may still run once (after a restart, a time the server was down for); older: missed. */
export const CATCH_UP_MS = 12 * 60 * 60_000;

/** The runs a schedule keeps, newest first. */
export const RUNS_KEPT = 10;

/** The longest name and prompt. */
export const NAME_MAX = 100;
export const PROMPT_MAX = 20_000;

/** A day of the week, as a weekly schedule names it. */
export const Weekday = oneOf("mon", "tue", "wed", "thu", "fri", "sat", "sun");

/** A day of the week (see `Weekday`). */
export type Weekday = Static<typeof Weekday>;

/** The days in the order people read them, Monday first. */
export const WEEKDAYS: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** A time of day on the wall clock of the schedule's time zone: `HH:MM`, 24 hours. */
const Time = str({ min: 5, max: 5 });

/**
 * When a schedule runs, in its time zone: every day at `time` (`daily`); on `days` at `time` (`weekly`); every
 * `minutes` minutes from when it was made or last changed (`every`, real minutes whatever the clock does); once on
 * `date` (`YYYY-MM-DD`) at `time` (`once`). A time the clocks skip (a change to daylight saving time) runs right after
 * the gap; a time the clocks show twice runs the first time.
 */
export const When = union([
	obj({ kind: lit("daily"), time: Time }),
	obj({ kind: lit("weekly"), days: arr(Weekday, { min: 1, max: 7 }), time: Time }),
	obj({ kind: lit("every"), minutes: int({ min: MIN_EVERY_MINUTES, max: MAX_EVERY_MINUTES }) }),
	obj({ kind: lit("once"), date: str({ min: 10, max: 10 }), time: Time }),
]);

/** When a schedule runs (see `When`). */
export type When = Static<typeof When>;

/** A schedule's id. */
export type ScheduleId = Brand<string, "atlas.schedule.schedule">;
export const ScheduleId = str<ScheduleId>({ min: 1, max: 100 });

/**
 * Who a schedule belongs to, and so whose access its runs have: a person (their name when they made it), or the agents
 * of a session (a schedule an agent made).
 */
export const Owner = union([
	obj({ kind: lit("person"), person: PersonId, name: str({ max: 200 }) }),
	obj({ kind: lit("agent"), session: SessionId }),
]);

/** Who a schedule belongs to (see `Owner`). */
export type Owner = Static<typeof Owner>;

/** What started a run: its time came (`schedule`), a time missed while the server was down (`catchUp`), Run now. */
export const RunTrigger = oneOf("schedule", "catchUp", "manual");

/**
 * How a run went: `starting` (the session being made and told), `started` (the session got the prompt), `failed`
 * (`detail` says why; `session` when it was made), `missed` (its time is more than 12 hours past: not run), `skipped`
 * (the session of the run before still worked).
 */
export const RunOutcome = oneOf("starting", "started", "failed", "missed", "skipped");

/**
 * One run of a schedule: the time it was for (`at`; a Run now's: when it was pressed), when it started, why, how it
 * went, its session, and how many earlier times this record also stands for (`skipped`: times passed over while the
 * server was down, or skipped or missed right before this one was).
 */
export const Run = obj({
	at: EpochMs,
	startedAt: EpochMs,
	trigger: RunTrigger,
	outcome: RunOutcome,
	session: union([SessionId, nul()]),
	skipped: int({ min: 0 }),
	detail: str({ max: 500 }),
});

/** A run (see `Run`). */
export type Run = Static<typeof Run>;

/**
 * Why a schedule turned itself off: its place is gone or archived (`placeGone`), or its owner may no longer start
 * sessions there (`noAccess`: lost the role, removed, the agents' session archived).
 */
export const Problem = oneOf("placeGone", "noAccess");

/** Why a schedule turned itself off (see `Problem`). */
export type Problem = Static<typeof Problem>;

/**
 * A scheduled task: at `place`, `prompt` as the first message of a new session named `name` and the date, `when` in
 * `timeZone` (IANA), on `model` (`null`: the place's session defaults). `nextAt` is the next time it runs (`null`: off,
 * or a once that ran); `problem` and `detail` say why it turned itself off; `runs` are the newest first, at most
 * `RUNS_KEPT`.
 */
export const Schedule = obj({
	schedule: ScheduleId,
	place: WorkspaceId,
	name: str({ max: NAME_MAX }),
	prompt: str({ max: PROMPT_MAX }),
	when: When,
	timeZone: str({ max: 100 }),
	model: union([ModelChoice, nul()]),
	on: bool(),
	owner: Owner,
	createdAt: EpochMs,
	nextAt: union([EpochMs, nul()]),
	problem: union([Problem, nul()]),
	detail: str({ max: 500 }),
	runs: arr(Run, { max: RUNS_KEPT }),
});

/** A scheduled task (see `Schedule`). */
export type Schedule = Static<typeof Schedule>;

/** Who holds `Schedules`: a person, or a session's agents. */
export const Caller = union([
	obj({ kind: lit("person"), person: PersonId }),
	obj({ kind: lit("agent"), session: SessionId }),
]);

/** Who holds `Schedules` (see `Caller`). */
export type Caller = Static<typeof Caller>;

/** What a new schedule takes: left out, `timeZone` is the server's, `model` the place's defaults, `on` true. */
export const NewSchedule = obj({
	name: str({ min: 1, max: NAME_MAX }),
	prompt: str({ min: 1, max: PROMPT_MAX }),
	when: When,
	timeZone: opt(str({ min: 1, max: 100 })),
	model: opt(union([ModelChoice, nul()])),
	on: opt(bool()),
});

/** What a new schedule takes (see `NewSchedule`). */
export type NewSchedule = Static<typeof NewSchedule>;

/** A change of a schedule: each field given replaces it (`model: null`: the place's defaults again). */
export const ScheduleChange = obj({
	schedule: ScheduleId,
	name: opt(str({ min: 1, max: NAME_MAX })),
	prompt: opt(str({ min: 1, max: PROMPT_MAX })),
	when: opt(When),
	timeZone: opt(str({ min: 1, max: 100 })),
	model: opt(union([ModelChoice, nul()])),
});

/** A change of a schedule (see `ScheduleChange`). */
export type ScheduleChange = Static<typeof ScheduleChange>;

/**
 * A place's schedules, for a person or a session's agents present there. `schedules` lists them, oldest first; `me` is
 * the caller, `mayStart` whether they may start sessions here now (an Editor's right: what making a schedule needs).
 * `create` makes one owned by the caller (refused without `mayStart`, past `MAX_PER_PLACE`, or with a time that is
 * no time); `update`, `setOn` with `on: true` and `runNow` are the owner's (a person, or the agents of the session
 * that made it); `setOn` with `on: false` and `remove` are the owner's or any person's with `mayStart`. `runNow`
 * starts one run now, outside the schedule's times (refused while a run of it still works), and answers it once the
 * session got the prompt or failed; the run goes on when the caller leaves. `timeZone` is the server's.
 */
export const Schedules = schedulePlugin.remote("schedules", {
	version: 1,
	params: { place: WorkspaceId },
	hostAddress: () => Server(),
	// A present caller's admission carries no data.
	admission: obj({}),
	state: { schedules: listOf(Schedule), me: Caller, mayStart: bool(), timeZone: str({ max: 100 }) },
	methods: {
		/** The place's schedules now, oldest first (what `schedules` shows, for an agent's tool). */
		list: method(obj({}), arr(Schedule)),
		create: method(NewSchedule, Schedule),
		update: method(ScheduleChange, Schedule),
		setOn: method(obj({ schedule: ScheduleId, on: bool() }), Schedule),
		runNow: method(obj({ schedule: ScheduleId }), Run),
		remove: method(obj({ schedule: ScheduleId }), obj({ removed: bool() })),
	},
});

/** The view of a project showing its scheduled tasks (`?view=`), opened from its menu in the coding rail. */
export const SchedulesView = schedulePlugin.view("tasks");

/** The agents' schedule tools' switches, in the order Settings shows them: each the last part of its tool's name. */
export const TOOL_SWITCHES = ["create", "list", "update", "delete"] as const;

/**
 * The schedule tools (`atlas.schedule.tools`): one switch per tool, seeded in Pi with every tool on; Use gives the
 * agents those switched on (`toolSwitches`). Their namespace is `atlas__schedule__tools`.
 */
export const ScheduleToolsKind = schedulePlugin.thing("tools", toolSwitches(TOOL_SWITCHES, "Scheduled tasks"));
