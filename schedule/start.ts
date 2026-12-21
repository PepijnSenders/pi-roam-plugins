// A run's start on the server, as the schedule's owner may now: the place still there (not archived or removed), the
// owner still allowed to start sessions there (their answer's `makes` offers the session kind: an Editor's right; for
// an agents' schedule, its session neither archived nor removed, and the agents' own answer), then the session made
// for the owner (`by`: they are its maker, as for their own make: a person its Admin; the session kind's `requires`
// checks their Use of the start machine and the model there), named from the schedule and its time, and the prompt
// sent as its first message through `SessionControl`, as this plugin naming the schedule (a person is an input's
// author only on their own signed-in call). The send carries a request id of the run, so a retry places it once.

import {
	type Context,
	type Ctx,
	callerKeyOf,
	forbidden,
	isChordError,
	type MessageData,
	mayMake,
	type P4Principal,
	type PersonId,
	type Reference,
	type SessionId,
	sessionOf,
	sleep,
	type WorkspaceId,
} from "@earendil-works/p4/v1";
import { makeWorkspace, type ServerRuntime, type Things } from "@earendil-works/p4/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/p4/v1/sessions";
import type { Owner, Run, Schedule } from "./contract.ts";
import { type Made, type Started, words } from "./loop.ts";
import { messages } from "./messages.ts";
import { schedulePlugin } from "./plugin.ts";
import { wallText } from "./when.ts";

/** What a start reaches: the World, and the server's host (to reach the session's worker). */
export type Reach = { readonly things: Reference<typeof Things>; readonly runtime: { readonly value: ServerRuntime } };

/** How often a send is tried, and how long apart: the session's worker may take a moment to start. */
const SEND_TRIES = 3;
const SEND_PAUSE_MS = 3000;

/** Why the owner may not start a session at the place now; `undefined` when they may. */
export async function accessLost(
	things: Reference<typeof Things>,
	place: WorkspaceId,
	owner: Owner,
	context: Context,
): Promise<{ readonly problem: "placeGone" | "noAccess"; readonly detail: string } | undefined> {
	const session = owner.kind === "agent" ? owner.session : undefined;
	const archived = await things.archivedOf(
		{ workspaces: session === undefined ? [place] : [place, session] },
		context,
	);
	const placeNow = archived.find((each) => each.workspace === place);
	if (placeNow === undefined || placeNow.archived)
		return { problem: "placeGone", detail: "its place is archived or removed" };
	if (session !== undefined) {
		const own = archived.find((each) => each.workspace === session);
		if (own === undefined || own.archived)
			return { problem: "noAccess", detail: "the session whose agents made it is archived or removed" };
	}
	const answer = await things.answerOf(
		{ workspace: place, thing: place, callerKey: callerKeyOf(callerOf(owner)) },
		context,
	);
	if (answer === null || !mayMake(answer.makes ?? [], SessionWorkspace))
		return {
			problem: "noAccess",
			detail:
				owner.kind === "person"
					? "its owner may no longer start sessions at its place"
					: "the agents that made it may no longer start sessions at its place",
		};
	return undefined;
}

/** The key of the message people read of refusal `error`; `undefined` when it carries none. */
function refusalKey(error: { readonly details?: unknown }): string | undefined {
	return (error.details as { readonly message?: MessageData } | undefined)?.message?.key;
}

/** The caller a schedule's owner is, as the things layer reads access. */
export function callerOf(owner: Owner): { kind: "person"; person: PersonId } | { kind: "agent"; session: SessionId } {
	return owner.kind === "person"
		? { kind: "person", person: owner.person }
		: { kind: "agent", session: owner.session };
}

/** The refusal of a caller who may not start sessions at a place: English for agents and logs, a message for people. */
export function mayNotStart(): Error {
	return forbidden(
		"schedule: you may not start sessions at this place (an Editor's right there); a session's agents have no role at " +
			"its place unless a person gives them one in Share",
		{ message: messages.message("mayNotStart") },
	);
}

/** The session a run makes is named so: the schedule's name and the run's time on its clock. */
export function sessionName(schedule: Pick<Schedule, "name" | "timeZone">, at: number): string {
	return `${schedule.name} · ${wallText(at, schedule.timeZone)}`.slice(0, 200);
}

/** Starts run `run` of `schedule` (see the file's head). */
export async function startRun(
	reach: Reach,
	schedule: Schedule,
	run: Run,
	told: Made,
	context: Context,
): Promise<Started> {
	const lost = await accessLost(reach.things, schedule.place, schedule.owner, context);
	if (lost !== undefined) return { kind: "lost", ...lost };
	const by =
		schedule.owner.kind === "person"
			? ({ kind: "person", person: schedule.owner.person } as const)
			: ({ kind: "agent", session: schedule.owner.session } as const);
	let session: SessionId;
	try {
		const made = await makeWorkspace(
			reach.things,
			SessionWorkspace,
			{
				workspace: schedule.place,
				name: sessionName(schedule, run.at),
				input: schedule.model === null ? {} : { model: schedule.model },
				by,
			},
			context,
		);
		session = sessionOf(made.workspace);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		// Refused for want of a right (a Private session's Admin, device policy): the owner can't, so it stops. A model not
		// offered now (its provider signed out or gone) may be back tomorrow: that run failed, the schedule stays on.
		if (isChordError(error, "forbidden") && refusalKey(error) !== "modelNotOfferedHere")
			return { kind: "lost", problem: "noAccess", detail: `the session could not be made: ${words(error)}` };
		return { kind: "failed", session: null, detail: `the session could not be made: ${words(error)}` };
	}
	await told(session);
	let failure = "";
	for (let tries = 0; tries < SEND_TRIES; tries += 1) {
		if (tries > 0) await sleep(SEND_PAUSE_MS, context);
		try {
			await send(reach.runtime.value, session, schedule, run, context);
			return { kind: "started", session };
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			failure = words(error);
			// Refused for good: the session's work ended, or it is gone.
			if (isChordError(error, "forbidden") || isChordError(error, "gone")) break;
		}
	}
	return { kind: "failed", session, detail: `the prompt could not be sent: ${failure}` };
}

/** Sends the prompt of `schedule` to `session`'s main conversation as this plugin, as the server. */
async function send(runtime: ServerRuntime, session: SessionId, schedule: Schedule, run: Run, context: Context) {
	await runtime.host.root(
		async (root: Ctx<P4Principal>) =>
			(await root.get(SessionControl, { session })).send(
				{
					text: schedule.prompt,
					author: { kind: "plugin", plugin: schedulePlugin.name, name: schedule.name },
					requestId: `atlas.schedule:${schedule.schedule}:${run.startedAt}`,
					whenBusy: "followUp",
				},
				root,
			),
		context,
	);
}
