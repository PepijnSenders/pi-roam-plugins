// The place switch on the server (`PlaceKind`): its `on`, a value per thing the base stores and retires with it, made on
// unless the make says otherwise (Pi's seeded one off); and, for people with Worktrees, the worktrees the plugin made
// for sessions below the thing's place: listed only on machines the person may use there (Use), an open session's only
// for a person who may read that session; read on disk on demand; removed on a person's ask only; forgotten once gone
// from disk. Removing an open session's also needs Configure on its agents, and moves the session back to the folder it
// worked in before.

import {
	awaitWithContext,
	BACKGROUND_CONTEXT,
	bool,
	type Caller,
	type Ctx,
	type FacetHost,
	forbidden,
	invalid,
	type P4Principal,
	type Reference,
	type SessionId,
	type WorkspaceId,
} from "@earendil-works/p4/v1";
import type { MachineId } from "@earendil-works/p4/v1/environments";
import { ServerRuntime, Things, thingServer } from "@earendil-works/p4/v1/server";
import { MachineConnections } from "@earendil-works/p4/v1/server/environments";
import { placeReachNow } from "@earendil-works/p4/v1/server/files";
import { PlaceKind, type WorktreeId } from "./contract.ts";
import type { Jobs } from "./jobs.ts";
import { answering, type Reaching, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { below } from "./names.ts";
import { worktreesPlugin } from "./plugin.ts";
import {
	type Host,
	isWorking,
	mainLocation,
	moveSession,
	type SessionState,
	sessionStates,
	ticksOn,
} from "./session.ts";
import { publicOf, type WorktreeRecord, WorktreeStore } from "./store.ts";
import { diskState, removeWorktree } from "./worktree-git.ts";

/** A place switch's `on`: off until written (a make writes its own). */
const On = worktreesPlugin.thingValue(PlaceKind, "on", { version: 1, schema: bool(), empty: false });

/** Serves `PlaceKind` on `host`, its work in flight in `jobs`. */
export function servePlace(host: FacetHost<P4Principal>, jobs: Jobs): void {
	thingServer(host, PlaceKind, {
		values: [On],
		implement: ({ thing, workspace, caller, self }) => {
			const on = On.at(self, thing);
			const things = self.get(Things, {});
			const reaching: Reaching = { things, keep: self.registry(MachineConnections).value };
			const store = self.get(WorktreeStore, {});
			const runtime = self.registry(ServerRuntime);
			/** Worktree `worktree` when `caller` may tend it here (as it is listed), and its machine reached for them. */
			const tended = async (worktree: WorktreeId, ctx: Ctx) => {
				const row = (await listed(reaching, runtime.value.host, store, workspace, caller, ctx)).find(
					(each) => each.worktree === worktree,
				);
				if (row === undefined)
					throw invalid("args", `worktrees: no worktree ${worktree} here`, {
						message: messages.message("noWorktree"),
					});
				return { row, env: await reachedFor(reaching, workspace, row.machine as MachineId, caller, ctx) };
			};
			return {
				on: () => on.value,
				setOn: async ({ on: value }, ctx) => {
					await on.update(() => value, ctx);
					return null;
				},
				worktrees: async (_args, ctx) =>
					(await listed(reaching, runtime.value.host, store, workspace, caller, ctx)).map(
						({ sessionState, ...row }) => ({ ...publicOf(row), sessionState }),
					),
				disk: async ({ worktree }, ctx) => {
					const { row, env } = await tended(worktree, ctx);
					return answering(diskState(env, row, ctx));
				},
				remove: async ({ worktree }, ctx) => {
					const { row, env } = await tended(worktree, ctx);
					const { host } = runtime.value;
					const open = row.sessionState === "open";
					if (open) {
						if (!(await ticksOn(host, row.session, caller, ctx)).includes("configure"))
							throw forbidden("worktrees: no Configure on the session's agents", {
								message: messages.message("needsConfigure"),
							});
						if (await isWorking(host, row.session, ctx))
							throw invalid("args", `worktrees: session ${row.session} is running`, {
								message: messages.message("removeRunning"),
							});
					}
					// To its end even if the caller leaves, and never beside a make in the same repository.
					const work = jobs.lock(`${row.machine}\n${row.repository}`, async () => {
						const removed = await removeWorktree(env, row, BACKGROUND_CONTEXT);
						await host.root(async (root) => {
							await (await root.get(WorktreeStore, {})).forget({ worktree }, root);
							if (!open) return;
							const at = await mainLocation(host, row.session, root);
							if (at?.machine === row.machine && below(row.path, at.folder) !== undefined)
								await moveSession(host, row.session, { machine: at.machine, folder: row.home as never }, root);
						}, BACKGROUND_CONTEXT);
						return removed;
					});
					return awaitWithContext(answering(work), ctx);
				},
				forget: async ({ worktree }, ctx) => {
					const { row, env } = await tended(worktree, ctx);
					const state = await answering(diskState(env, row, ctx));
					if (state.kind !== "gone")
						throw invalid("args", `worktrees: ${row.path} is still there`, {
							message: messages.message("forgetThere", row.path),
						});
					await store.forget({ worktree }, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await On.start(thing, input.on ?? true, ctx);
		},
	});
}

/**
 * The worktrees made for sessions below `workspace` that `caller` may see here, oldest first, each with how its session
 * stands now: on a machine they may use here, and, while its session is open, with Read on it (a Private session's
 * branch and folder stay its own).
 */
async function listed(
	reaching: Reaching,
	host: Host,
	store: Reference<typeof WorktreeStore>,
	workspace: WorkspaceId,
	caller: Caller,
	ctx: Ctx,
): Promise<(WorktreeRecord & { readonly sessionState: SessionState })[]> {
	const here = (await store.all({}, ctx)).filter((row) => row.above.includes(workspace));
	const usable = new Set<string>();
	for (const machine of new Set(here.map((row) => row.machine))) {
		const reach = await placeReachNow(reaching.things, { workspace, machine: machine as MachineId }, caller, ctx);
		if (reach.kind === "use") usable.add(machine);
	}
	const states = await sessionStates(
		reaching.things,
		here.map((row) => row.session),
		ctx,
	);
	const readable = new Set<string>();
	for (const [session, state] of states)
		if (state !== "open" || (await ticksOn(host, session as SessionId, caller, ctx)).includes("read"))
			readable.add(session);
	return here
		.filter((row) => usable.has(row.machine) && readable.has(row.session))
		.map((row) => ({ ...row, sessionState: states.get(row.session) ?? "removed" }));
}
