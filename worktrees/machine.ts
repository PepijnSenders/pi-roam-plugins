// A machine as the server reaches it for a caller now: the machine rule checked first (`placeReachNow`: Use for a
// person, Work for an agent: git changes files anywhere in the repository, so Read is not enough), then the host
// reached anew for each use, never kept, then a folder placed in the machine's own spelling. A refusal names what is
// missing in words the caller reads.

import { type Caller, type Ctx, forbidden, invalid, type Reference, type WorkspaceId } from "@earendil-works/p4/v1";
import type { MachineId } from "@earendil-works/p4/v1/environments";
import { type ExecutionEnv, placedFolder, type Things } from "@earendil-works/p4/v1/server";
import { type MachineKeep, reachMachine } from "@earendil-works/p4/v1/server/environments";
import { placeReachNow } from "@earendil-works/p4/v1/server/files";
import { MachineLost } from "./git-run.ts";
import { messages } from "./messages.ts";

/** What a reach goes through: the World and the machines' keeper. */
export type Reaching = { readonly things: Reference<typeof Things>; readonly keep: MachineKeep };

/**
 * Machine `machine`'s environment as the server reaches it at `workspace`, for `caller` (who must have Use there, or
 * Work for an agent): refused in words when the caller may not, or the machine can't be reached.
 */
export async function reachedFor(
	{ things, keep }: Reaching,
	workspace: WorkspaceId,
	machine: MachineId,
	caller: Caller,
	ctx: Ctx,
): Promise<ExecutionEnv> {
	const reach = await placeReachNow(things, { workspace, machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	if (reach.kind !== "use")
		throw forbidden(`worktrees: ${machine} needs Use here`, { message: messages.message("needsUse") });
	let host: Awaited<ReturnType<typeof reachMachine>>;
	try {
		host = await reachMachine(things, keep, workspace, machine, ctx);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		throw invalid("args", `worktrees: machine ${machine} can't be reached: ${String(error)}`, {
			message: messages.message("unreachableMachine"),
		});
	}
	if (host === undefined)
		throw invalid("args", `worktrees: no machine ${machine}`, { message: messages.message("unreachableMachine") });
	return host.env;
}

/** What `work` answers; a machine lost in it is refused in words. */
export async function answering<T>(work: Promise<T>): Promise<T> {
	try {
		return await work;
	} catch (error) {
		if (!(error instanceof MachineLost)) throw error;
		throw invalid("args", `worktrees: the machine stopped answering: ${error.message}`, {
			message: messages.message("unreachableMachine"),
		});
	}
}

/** `folder` placed on `env` (links followed, the machine's spelling); refused in words when it isn't there. */
export async function placed(env: ExecutionEnv, folder: string, ctx: Ctx): Promise<string> {
	const answer = await placedFolder(env, folder, ctx);
	if (!answer.ok)
		throw invalid("args", `worktrees: ${folder} can't be read: ${answer.error.message}`, {
			message: messages.message("noFolder", folder),
		});
	return answer.value;
}
