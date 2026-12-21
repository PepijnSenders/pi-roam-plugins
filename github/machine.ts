// A machine's host as the server reaches it in a session now (`reachMachine`), for a read and for the watch loop: reached
// anew for each use, never kept. A refusal that is final (the session or the machine gone: `forbidden`, `gone`) passes
// as it is, so the loop can stop a watch; any other failure is refused in words.

import { type Context, invalid, isChordError, type Reference, type SessionId } from "@earendil-works/p4/v1";
import type { MachineId } from "@earendil-works/p4/v1/environments";
import type { Things } from "@earendil-works/p4/v1/server";
import { type MachineHost, type MachineKeep, reachMachine } from "@earendil-works/p4/v1/server/environments";
import { messages } from "./messages.ts";

/** The host of `machine` as the server reaches it in `session` now; refused when it can't (see the file's head). */
export async function reached(
	things: Reference<typeof Things>,
	keep: MachineKeep,
	session: SessionId,
	machine: MachineId,
	context: Context,
): Promise<MachineHost> {
	let host: MachineHost | undefined;
	try {
		host = await reachMachine(things, keep, session, machine, context);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		if (isChordError(error, "forbidden") || isChordError(error, "gone")) throw error;
		throw invalid("args", `github: machine ${machine} can't be reached: ${String(error)}`, {
			message: messages.message("unreachable"),
		});
	}
	if (host === undefined)
		throw invalid("args", `github: no machine ${machine}`, { message: messages.message("unreachable") });
	return host;
}
