// The agents' schedule tools, behind code mode in the namespace `atlas__schedule__tools`: make, list, change and remove
// the schedules of the place the agent's session is in (its parent, read from the session's own workspace). Each call
// holds `Schedules { place }` as the session's worker, so the server decides with the agents' own access there: a
// schedule an agent makes is the agents' of this session, and runs only while they may start sessions at the place.

import {
	agentTool,
	arr,
	bool,
	type Context,
	type Ctx,
	described,
	invalid,
	nul,
	obj,
	opt,
	type P4Principal,
	type SessionId,
	str,
	union,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/p4/v1";
import { ModelChoice } from "@earendil-works/p4/v1/harness";
import { chord } from "@earendil-works/p4/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/p4/v1/worker/harness";
import {
	MAX_PER_PLACE,
	MIN_EVERY_MINUTES,
	NAME_MAX,
	PROMPT_MAX,
	type Schedule,
	ScheduleId,
	Schedules,
	ScheduleToolsKind,
	When,
} from "./contract.ts";
import { wallText } from "./when.ts";

/** How a schedule's times are given, for the tools' descriptions. */
const WHEN_WORDS =
	'`when` is one of: { kind: "daily", time: "07:30" }; { kind: "weekly", days: ["mon", "wed"], time: "18:00" } ' +
	`(days: mon tue wed thu fri sat sun); { kind: "every", minutes: 120 } (at least ${MIN_EVERY_MINUTES}, counted from ` +
	'now); { kind: "once", date: "2026-12-24", time: "09:00" }. Times are HH:MM, 24 hours, on the clock of `timeZone` ' +
	"(an IANA name such as Europe/Berlin; left out: the server's).";

/** A schedule as the tools answer it. */
const ToolSchedule = obj({
	schedule: ScheduleId,
	name: str(),
	prompt: str(),
	when: When,
	timeZone: str(),
	model: union([ModelChoice, nul()]),
	on: bool(),
	mine: bool(),
	next: str(),
	note: str(),
	lastRun: str(),
});

/** The four tools for session `session`'s agents. */
export function scheduleTools(session: SessionId): readonly CodeModeTool[] {
	return [createTool(session), listTool(session), updateTool(session), deleteTool(session)];
}

/** The place session `session` is in: its parent workspace, as its own workspace says. */
async function placeOf(session: SessionId, ctx: Ctx<P4Principal>): Promise<WorkspaceId> {
	const own = await ctx.get(Workspace, { workspace: session });
	const info = await until(own.info, (value) => value !== undefined, ctx);
	if (info.parent === null) throw invalid("args", "schedule: this session is in no place");
	return info.parent;
}

/** `Schedules` of `place`, held as the session's worker. */
function schedulesAt(place: WorkspaceId, ctx: Ctx<P4Principal>) {
	return ctx.get(Schedules, { place });
}

/** What the tools call: `Schedules` as the worker holds it. */
type SchedulesRef = Awaited<ReturnType<typeof schedulesAt>>;

/** Runs `fn` with `Schedules` of the place session `session` is in, as its worker. */
function atPlace<T>(
	session: SessionId,
	context: Context,
	fn: (schedules: SchedulesRef, ctx: Ctx<P4Principal>) => Promise<T>,
): Promise<T> {
	return chord(async (ctx) => fn(await schedulesAt(await placeOf(session, ctx), ctx), ctx), context);
}

/** A schedule as the tools answer it, read by session `session`'s agents. */
function toolSchedule(schedule: Schedule, session: SessionId) {
	const last = schedule.runs[0];
	return {
		schedule: schedule.schedule,
		name: schedule.name,
		prompt: schedule.prompt,
		when: schedule.when,
		timeZone: schedule.timeZone,
		model: schedule.model,
		on: schedule.on,
		mine: schedule.owner.kind === "agent" && schedule.owner.session === session,
		next: schedule.nextAt === null ? "" : `${wallText(schedule.nextAt, schedule.timeZone)} ${schedule.timeZone}`,
		note:
			schedule.problem === null
				? ""
				: `it turned itself off: ${schedule.detail === "" ? schedule.problem : schedule.detail}`,
		lastRun:
			last === undefined
				? ""
				: `${wallText(last.at, schedule.timeZone)}: ${last.outcome}` +
					(last.session === null ? "" : ` (session ${last.session})`) +
					(last.detail === "" ? "" : `: ${last.detail}`),
	};
}

/** The refusal words every tool shares: what the agent tells the person when the place refuses it. */
const ACCESS_NOTE =
	"Schedules you make are this session's agents' and run only while they may start sessions at its place, as an " +
	"Editor there may. By default a session's agents have no role at its place: a refusal means a person must give " +
	"them one there (Share), or set the schedule up themselves in the Scheduled tasks pane.";

/** `atlas__schedule__tools__create`: a new schedule at the place. */
function createTool(session: SessionId) {
	return defineTool({
		name: agentTool(ScheduleToolsKind.name, "create"),
		description:
			"Make a scheduled task at the place this session is in: at each time it starts a new session there, named " +
			"`name` and the date, and sends it `prompt` as its first message, so an agent does the work unattended. " +
			`${WHEN_WORDS} \`model\` ({ provider, model, thinking }) left out: the place's session defaults. At most ` +
			`${MAX_PER_PLACE} schedules a place. ${ACCESS_NOTE} Answers the schedule ({ schedule, next, ... }).`,
		parameters: obj({
			name: described(str({ min: 1, max: NAME_MAX }), "A short name; each run's session is named with it."),
			prompt: described(str({ min: 1, max: PROMPT_MAX }), "The first message of each run's session."),
			when: When,
			timeZone: opt(described(str({ min: 1, max: 100 }), "An IANA time zone; left out: the server's.")),
			model: opt(ModelChoice),
			on: opt(described(bool(), "Left out: on.")),
		}),
		structuredOutputSchema: ToolSchedule,
		execute: async (input, _api, context) => {
			const made = await atPlace(session, context, (schedules, ctx) => schedules.create(input, ctx));
			return answered(toolSchedule(made, session));
		},
	});
}

/** `atlas__schedule__tools__list`: the place's schedules. */
function listTool(session: SessionId) {
	return defineTool({
		name: agentTool(ScheduleToolsKind.name, "list"),
		description:
			"The scheduled tasks of the place this session is in, oldest first: { schedules: [{ schedule, name, prompt, " +
			"when, timeZone, model, on, mine, next, note, lastRun }] }. `mine`: made by this session's agents (only those " +
			'you may change); `next`: the next run on its clock ("": off); `note`: why it turned itself off; `lastRun`: ' +
			"its newest run.",
		parameters: obj({}),
		structuredOutputSchema: obj({ schedules: arr(ToolSchedule) }),
		execute: async (_args, _api, context) => {
			const listed = await atPlace(session, context, (schedules, ctx) => schedules.list({}, ctx));
			return answered({ schedules: listed.map((each) => toolSchedule(each, session)) });
		},
	});
}

/** `atlas__schedule__tools__update`: changes one of this session's agents' schedules. */
function updateTool(session: SessionId) {
	return defineTool({
		name: agentTool(ScheduleToolsKind.name, "update"),
		description:
			"Change a scheduled task this session's agents made (`mine` in the list): each field given replaces it " +
			`(\`model: null\`: the place's defaults again); \`on\` turns it on or off. ${WHEN_WORDS} Answers the schedule.`,
		parameters: obj({
			schedule: ScheduleId,
			name: opt(str({ min: 1, max: NAME_MAX })),
			prompt: opt(str({ min: 1, max: PROMPT_MAX })),
			when: opt(When),
			timeZone: opt(str({ min: 1, max: 100 })),
			model: opt(union([ModelChoice, nul()])),
			on: opt(bool()),
		}),
		structuredOutputSchema: ToolSchedule,
		execute: async ({ on, ...change }, _api, context) => {
			const updated = await atPlace(session, context, async (schedules, ctx) => {
				// The fields first, then on or off (turning on reads the new times): off alone changes no field.
				const fields = Object.values(change).filter((value) => value !== undefined).length > 1;
				const changed = fields || on === undefined ? await schedules.update(change, ctx) : undefined;
				return on === undefined && changed !== undefined
					? changed
					: schedules.setOn({ schedule: change.schedule, on: on ?? true }, ctx);
			});
			return answered(toolSchedule(updated, session));
		},
	});
}

/** `atlas__schedule__tools__delete`: removes one of this session's agents' schedules. */
function deleteTool(session: SessionId) {
	return defineTool({
		name: agentTool(ScheduleToolsKind.name, "delete"),
		description: "Remove a scheduled task this session's agents made (`mine` in the list). Answers { removed }.",
		parameters: obj({ schedule: ScheduleId }),
		structuredOutputSchema: obj({ removed: bool() }),
		execute: async ({ schedule }, _api, context) => {
			const answer = await atPlace(session, context, (schedules, ctx) => schedules.remove({ schedule }, ctx));
			return answered(answer);
		},
	});
}
