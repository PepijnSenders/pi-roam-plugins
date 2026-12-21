// The schedule plugin on the server: `Schedules { place }` for a person or a session's agents present at the place, the
// schedule store, the loop and the schedule tools' switches. Making a schedule, changing it, turning it on and Run now
// each check first that the caller (the owner: whose access its runs have) may start sessions at the place now
// (`accessLost`: an Editor's right; for agents, what their own answer there gives, never more than their session has);
// each run checks the owner again (`start.ts`). Turning a schedule off and removing it are also any person's who may
// start sessions there: neither gives anyone more access.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Context,
	constant,
	defineFacet,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	mayMake,
	type P4Principal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/p4/v1";
import { switchesValue } from "@earendil-works/p4/v1/harness";
import { callerOfPrincipal, givesTo, Things } from "@earendil-works/p4/v1/server";
import { serveToolSwitches } from "@earendil-works/p4/v1/server/harness";
import { SessionWorkspace } from "@earendil-works/p4/v1/sessions";
import {
	type Caller,
	type Owner,
	type Schedule,
	type ScheduleId,
	Schedules,
	ScheduleToolsKind,
	TOOL_SWITCHES,
	WEEKDAYS,
	type When,
} from "./contract.ts";
import { messages } from "./messages.ts";
import { schedulePlugin } from "./plugin.ts";
import { ScheduleRunner, serveRunner } from "./runner.ts";
import { accessLost, callerOf, mayNotStart } from "./start.ts";
import { ScheduleStore, serveStore } from "./store.ts";
import { isTimeZone, localTimeZone, nextAfter, parseDate, parseTime } from "./when.ts";

/** The schedule tools' switches, a value per thing (`switchesValue`). */
const ScheduleSwitches = schedulePlugin.thingValue(ScheduleToolsKind, "switches", switchesValue(TOOL_SWITCHES));

export default defineFacet((host) => {
	serveToolSwitches(host, ScheduleToolsKind, TOOL_SWITCHES, ScheduleSwitches);
	serveStore(host);
	serveSchedules(host);
	serveRunner(host);
});

/** Serves `Schedules` on `host`: for a person or a session's agents present at the place. */
function serveSchedules(host: FacetHost<P4Principal>): void {
	host.serve(
		Schedules,
		({ place }, principal, _admitted, self) => {
			const owner = ownerOf(principal);
			const me = callerOf(owner);
			const store = self.get(ScheduleStore, {});
			const things = self.get(Things, {});
			const runner = self.get(ScheduleRunner, {});
			const given = givesTo(self, place, me);
			/** Refuses unless the caller may start sessions at the place now. */
			const mustStart = async (ctx: Context) => {
				if ((await accessLost(things, place, owner, ctx)) !== undefined) throw mayNotStart();
			};
			/** Schedule `schedule` of the place; refused once it is gone. */
			const one = async (schedule: ScheduleId, ctx: Context): Promise<Schedule> => {
				const found = await store.get({ place, schedule }, ctx);
				if (found === null)
					throw invalid("args", `schedule: no schedule ${schedule} here`, { message: messages.message("gone") });
				return found;
			};
			/** Refuses unless the caller owns `schedule`. */
			const mustOwn = (schedule: Schedule) => {
				if (!owns(me, schedule.owner))
					throw forbidden("schedule: only its owner may change or run this schedule", {
						message: messages.message("notOwner"),
					});
			};
			/** Refuses unless the caller owns `schedule` or is a person who may start sessions here (turning off, removing). */
			const mustOwnOrStart = async (schedule: Schedule, ctx: Context) => {
				if (owns(me, schedule.owner)) return;
				if (principal.kind === "person" && (await accessLost(things, place, owner, ctx)) === undefined) return;
				throw forbidden("schedule: only its owner, or a person who may start sessions here, may do that", {
					message: messages.message("notOwner"),
				});
			};
			return {
				schedules: self.list("schedules", [[store.schedules.ofPlace, { place }]]).value,
				me: constant(me),
				mayStart: self.derive([given], ([answers]) =>
					Object.hasOwn(answers, place) ? mayMake(answers[place]?.makes ?? [], SessionWorkspace) : false,
				),
				timeZone: constant(localTimeZone()),
				list: (_args, ctx) => store.ofPlace({ place }, ctx),
				create: async (input, ctx) => {
					await mustStart(ctx);
					const timeZone = input.timeZone ?? localTimeZone();
					const on = input.on ?? true;
					const nextAt = firstTime(input.when, timeZone);
					return store.add(
						{
							place,
							owner,
							name: said(input.name),
							prompt: said(input.prompt),
							when: input.when,
							timeZone,
							model: input.model ?? null,
							on,
							nextAt: on ? nextAt : null,
							problem: null,
							detail: "",
						},
						ctx,
					);
				},
				update: async ({ schedule, ...change }, ctx) => {
					const now = await one(schedule, ctx);
					mustOwn(now);
					await mustStart(ctx);
					const when = change.when ?? now.when;
					const timeZone = change.timeZone ?? now.timeZone;
					// Only a change of its times moves its next one: a rename neither restarts an interval nor passes a time due.
					const moved = timeZone !== now.timeZone || JSON.stringify(when) !== JSON.stringify(now.when);
					const updated = await store.update(
						{
							place,
							schedule,
							...(change.name === undefined ? {} : { name: said(change.name) }),
							...(change.prompt === undefined ? {} : { prompt: said(change.prompt) }),
							...(change.model === undefined ? {} : { model: change.model }),
							...(moved ? { when, timeZone, nextAt: firstTime(when, timeZone) } : {}),
						},
						ctx,
					);
					return updated ?? one(schedule, ctx);
				},
				setOn: async ({ schedule, on }, ctx) => {
					const now = await one(schedule, ctx);
					if (on) {
						mustOwn(now);
						await mustStart(ctx);
					} else await mustOwnOrStart(now, ctx);
					// On already: its next time stays.
					if (on === now.on) return now;
					const updated = await store.update(
						{
							place,
							schedule,
							on,
							nextAt: on ? firstTime(now.when, now.timeZone) : null,
							problem: null,
							detail: "",
						},
						ctx,
					);
					return updated ?? one(schedule, ctx);
				},
				runNow: async ({ schedule }, ctx) => {
					const now = await one(schedule, ctx);
					mustOwn(now);
					await mustStart(ctx);
					return runner.runNow({ place, schedule }, ctx);
				},
				remove: async ({ schedule }, ctx) => {
					const now = await store.get({ place, schedule }, ctx);
					if (now === null) return { removed: false };
					await mustOwnOrStart(now, ctx);
					return { removed: await store.remove({ place, schedule }, ctx) };
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** The owner of what a principal makes (the server holds nothing here: its admission is refused). */
function ownerOf(principal: P4Principal): Owner {
	if (principal.kind === "person") return { kind: "person", person: principal.person, name: principal.name };
	if (principal.kind === "worker") return { kind: "agent", session: principal.session };
	throw forbidden("schedule: only people and agents hold schedules");
}

/** A name or prompt without the space around it; refused when nothing is left. */
function said(text: string): string {
	const trimmed = text.trim();
	if (trimmed === "")
		throw invalid("args", "schedule: a name and a prompt can't be empty", { message: messages.message("needsName") });
	return trimmed;
}

/** Whether `me` owns a schedule of `owner`'s. */
function owns(me: Caller, owner: Owner): boolean {
	return me.kind === "person"
		? owner.kind === "person" && owner.person === me.person
		: owner.kind === "agent" && owner.session === me.session;
}

/**
 * The first time of `when` in `timeZone` from now: refused with why for a time zone, time or date that is none, the
 * same day twice, or a once that passed.
 */
function firstTime(when: When, timeZone: string): Schedule["nextAt"] {
	const refuse = (english: string, message: ReturnType<typeof messages.message>) => {
		throw invalid("args", `schedule: ${english}`, { message });
	};
	if (!isTimeZone(timeZone))
		refuse(`${timeZone} is no time zone (an IANA name: Europe/Berlin)`, messages.message("badZone"));
	if (when.kind !== "every" && parseTime(when.time) === undefined)
		refuse(`${when.time} is no time of day (HH:MM, 24 hours)`, messages.message("badTime"));
	if (when.kind === "once" && parseDate(when.date) === undefined)
		refuse(`${when.date} is no date (YYYY-MM-DD)`, messages.message("badDate"));
	if (when.kind === "weekly" && new Set(when.days).size !== when.days.length)
		refuse(`days names a day twice (each of ${WEEKDAYS.join(", ")} once)`, messages.message("badDays"));
	const now = Date.now();
	const next = nextAfter(when, timeZone, now, now);
	if (next === undefined) return refuse("that time has passed", messages.message("passed"));
	return next as NonNullable<Schedule["nextAt"]>;
}

/** The denial of a caller not present at the place: English for agents and logs, a message for people. */
const NOT_HERE: Admission<never> = deny(
	"schedule: you have no role at this place (a person can give this session's agents one there, in Share)",
	messages.message("notPresent"),
);

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/**
 * The admission of a person or a session's agents present at `place` (a row of its own in the answers, live; `place`
 * is the caller's text, so an inherited property of the answers is no row).
 */
function admitPresent(
	{ place }: { readonly place: WorkspaceId },
	principal: P4Principal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, place, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, place) ? PRESENT : NOT_HERE));
}
