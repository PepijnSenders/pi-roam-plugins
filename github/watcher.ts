// The watch loop on the server: a host-lifetime object (`contribute`) that follows whether any watch is stored and,
// while one is, runs the loop (`watch-loop.ts`) as the server: gh through the machine's host reached anew for each
// read, the news placed in the session through `SessionControl` (author: this plugin), each delivery with a request id
// of its events, so a retried one is placed once. A session whose work ended refuses the send: its watches stop. With
// no watch stored, nothing runs. Each successful read refreshes the remembered rows of its pull request (`PrMemory`).

import {
	type Context,
	type Ctx,
	contribute,
	epochNow,
	type FacetHost,
	isChordError,
	type P4Principal,
	type Reference,
	type SessionId,
} from "@earendil-works/p4/v1";
import type { MachineId } from "@earendil-works/p4/v1/environments";
import { ServerRuntime, Things } from "@earendil-works/p4/v1/server";
import { MachineConnections } from "@earendil-works/p4/v1/server/environments";
import { SessionControl } from "@earendil-works/p4/v1/sessions";
import { checksMark } from "./checks.ts";
import { readSnapshot } from "./gh-run.ts";
import { reached } from "./machine.ts";
import { githubPlugin } from "./plugin.ts";
import { PrMemory } from "./pr-memory.ts";
import { type WatchRecord, WatchStore } from "./store.ts";
import type { Snapshot } from "./watch-diff.ts";
import { type LoopDeps, runWhileWatched, type Sent, type WatchRead } from "./watch-loop.ts";

/** Who the agent reads a watch's message from. */
const AUTHOR = { kind: "plugin", plugin: githubPlugin.name, name: "GitHub" } as const;

/** Serves the watch loop on `host` (see the file's head). */
export function serveWatcher(host: FacetHost<P4Principal>): void {
	contribute(host, githubPlugin.id("watcher"), (self) => {
		const store = self.get(WatchStore, {});
		const memory = self.get(PrMemory, {});
		const things = self.get(Things, {});
		const keep = self.registry(MachineConnections);
		const runtime = self.registry(ServerRuntime);
		// Whether any watch is stored: a write that adds the first one calls the routine, which ticks until none is left.
		const any = self.liveQuery(store.watches.all, {}, { first: 1 });
		self.on(any, async ({ value }, ctx) => {
			if (value.rows.length === 0) return;
			const deps: LoopDeps = {
				now: () => Date.now(),
				sleep: (ms) => sleep(ms, ctx),
				list: () => store.list({}, ctx),
				update: async (update) => {
					await store.update(update, ctx);
				},
				remove: async ({ session, watch }) => {
					await store.remove({ session, watch }, ctx);
				},
				read: async (row): Promise<WatchRead> => {
					let env: Awaited<ReturnType<typeof reached>>["env"];
					try {
						env = (await reached(things, keep.value, row.session, row.machine as MachineId, ctx)).env;
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						// The session or its machine is gone for good: the watch stops.
						if (isChordError(error, "forbidden") || isChordError(error, "gone")) return { kind: "gone" };
						throw error;
					}
					const read = await readSnapshot(env, row.folder, row.number, ctx);
					if (read.kind === "read") {
						await refreshMemory(memory, row, read.snapshot, ctx);
						return read;
					}
					return { kind: "failed", problem: read.kind, detail: "detail" in read ? read.detail : "" };
				},
				send: (session, conversation, text, requestId) =>
					sendNews(runtime.value, session, conversation, text, requestId, ctx),
				report: (what, error) => console.error(`${what}: ${String(error)}`),
			};
			await runWhileWatched(deps);
		});
	});
}

/** Gives the remembered rows of watch `row`'s pull request what its read found; a failure to write is only reported. */
async function refreshMemory(
	memory: Reference<typeof PrMemory>,
	row: WatchRecord,
	snapshot: Snapshot,
	context: Ctx,
): Promise<void> {
	const { pr } = snapshot;
	try {
		await memory.refresh(
			{
				session: row.session,
				repository: row.repository,
				number: row.number,
				title: pr.title,
				head: pr.head,
				state: pr.state,
				checks: checksMark(pr.checks),
				readAt: epochNow(),
			},
			context,
		);
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		console.error(`github: remembering watch ${row.watch}'s pull request: ${String(error)}`);
	}
}

/** Places `text` in `session`'s conversation `conversation` (the main one when "") as this plugin, as the server. */
async function sendNews(
	runtime: ServerRuntime,
	session: SessionId,
	conversation: string,
	text: string,
	requestId: string,
	context: Ctx,
): Promise<Sent> {
	try {
		await runtime.host.root(
			async (root) =>
				(await root.get(SessionControl, { session })).send(
					{
						...(conversation === "" ? {} : { conversation: conversation as never }),
						text,
						author: AUTHOR,
						requestId,
						// A busy agent reads it once its turn ends, as a person's next message.
						whenBusy: "followUp",
					},
					root,
				),
			context,
		);
		return "sent";
	} catch (error) {
		context.abortSignal?.throwIfAborted();
		// Refused for good: the session's work ended, or the session is gone.
		if (isChordError(error, "forbidden") || isChordError(error, "gone")) return "ended";
		console.error(`github: telling session ${session}: ${String(error)}`);
		return "failed";
	}
}

/** Waits `ms`, or rejects when `context` aborts. */
function sleep(ms: number, context: Context): Promise<void> {
	return new Promise((resolve, reject) => {
		const signal = context.abortSignal;
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", stop);
			resolve();
		}, ms);
		const stop = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		signal?.addEventListener("abort", stop, { once: true });
	});
}
