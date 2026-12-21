// A session on the server, as this plugin acts on it: where its main conversation works, moving it, whether its agents
// are at work; the places above it; whether it is open, archived or removed; what a caller holds on it. Read and moved
// as the server through the server runtime's host, after the plugin's own checks (the move's own check still runs: the
// machine rule for the session's agents).

import {
	type Caller,
	type Context,
	type Ctx,
	callerKeyOf,
	invalid,
	type P4Principal,
	type Reference,
	type SessionId,
	until,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/p4/v1";
import type { Location } from "@earendil-works/p4/v1/harness";
import { type ServerRuntime, SessionAccess, type Things } from "@earendil-works/p4/v1/server";
import { AgentKind } from "@earendil-works/p4/v1/sessions";
import { messages } from "./messages.ts";

/** The base's host, as the server runtime gives it. */
export type Host = ServerRuntime["host"];

/** What `caller` holds on session `session`'s agent thing: its ticks; none when not let in, archived or removed. */
export async function ticksOn(
	host: Host,
	session: SessionId,
	caller: Caller,
	context: Context,
): Promise<readonly string[]> {
	return host.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf(caller) });
		try {
			return access.answer.value?.ticks ?? [];
		} finally {
			access.release();
		}
	}, context);
}

/** A session's agent thing as this plugin holds it: with Configure. */
const configured = (held: Reference<typeof AgentKind.contract>) => withTicks(held, "configure");
type Agent = NonNullable<ReturnType<typeof configured>>;

/** Runs `act` with session `session`'s agent thing held as the server; refused in words when it has none. */
async function withAgent<T>(
	host: Host,
	session: SessionId,
	act: (agent: Agent, root: Ctx<P4Principal>) => Promise<T>,
	context: Context,
): Promise<T> {
	return host.root(async (root) => {
		const access = await root.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "agent", session }) });
		const own = access.answer.value;
		access.release();
		if (own === null) throw noSession(session);
		const held = await root.get(AgentKind.contract, { workspace: session, thing: own.agentThing });
		try {
			const agent = configured(held);
			if (agent === undefined) throw noSession(session);
			return await act(agent, root);
		} finally {
			held.release();
		}
	}, context);
}

/** The refusal of a session with no agent thing (archived, removed). */
function noSession(session: SessionId) {
	return invalid("args", `worktrees: session ${session} has no agents now`, {
		message: messages.message("noSession"),
	});
}

/** Where session `session`'s main conversation works: its own location, else the session's; `null`: nowhere. */
export function mainLocation(host: Host, session: SessionId, context: Context): Promise<Location | null> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = await until(agent.main, (key) => key !== null, root);
			// The choices are sent only while followed: one look, then let go.
			const listed = await agent.settings.watch(root);
			const own = listed.value.rows.find(({ conversation }) => conversation === main)?.location;
			await listed.stop();
			return own === undefined ? agent.location.value : own;
		},
		context,
	);
}

/** Moves session `session`'s main conversation, and so its default, to `location`; answers it as the machine spells it. */
export function moveSession(host: Host, session: SessionId, location: Location, context: Context): Promise<Location> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const main = (await until(agent.main, (key) => key !== null, root))!;
			return (await agent.moveLocation({ conversation: main, location }, root)) ?? location;
		},
		context,
	);
}

/** Whether any of session `session`'s agents (the main one, a subagent) is at work now. */
export function isWorking(host: Host, session: SessionId, context: Context): Promise<boolean> {
	return withAgent(
		host,
		session,
		async (agent, root) => {
			const listed = await agent.conversations.watch(root);
			await listed.stop();
			return listed.value.rows.some(({ run }) => run.kind === "busy");
		},
		context,
	);
}

/** The places above session `session`, its parent first and Pi last. */
export async function placesAbove(host: Host, session: SessionId, context: Context): Promise<string[]> {
	return host.root(async (root) => {
		const above: string[] = [];
		let at: WorkspaceId | null = session;
		while (at !== null) {
			const place: Reference<typeof Workspace> = await root.get(Workspace, { workspace: at });
			at = place.info.value.parent;
			place.release();
			if (at !== null) above.push(at);
		}
		return above;
	}, context);
}

/** How a session stands: open, archived, or removed (none of the World's any more). */
export type SessionState = "open" | "archived" | "removed";

/** How each of `sessions` stands now. */
export async function sessionStates(
	things: Reference<typeof Things>,
	sessions: readonly SessionId[],
	context: Context,
): Promise<ReadonlyMap<string, SessionState>> {
	const states = new Map<string, SessionState>();
	if (sessions.length === 0) return states;
	for (const session of sessions) states.set(session, "removed");
	for (const { workspace, archived } of await things.archivedOf({ workspaces: [...states.keys()] as never }, context))
		states.set(workspace, archived ? "archived" : "open");
	return states;
}
