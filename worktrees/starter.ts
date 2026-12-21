// A new session's worktree on its worker, made before its agent's first turn. The place switch's part (`worker.ts`)
// gives the harness two moments:
// - `ready` (`ensure`): every input waits for the parts' readiness before it is placed (`OpenHarness.submit`: a
//   person's first message, another session's or a plugin's send), so the worktree is made and the session moved before
//   the first input is. The harness waits at most its bound (10 s) for that;
// - `beforeRequest` (`gate`): a make that takes longer (a big checkout, a slow fetch) holds the first model request,
//   which waits as long as the make needs. The agent so does nothing in the place's folder: no turn starts before the
//   make ended, and tool calls follow a turn. That request's prompt was written before the move and still names the
//   place's folder, so it is told the new one.
// Once per worker and only while the main conversation holds no answer (an older session switched on later, a fork or a
// duplicate keep their folder); the server makes it once per session whatever asks again.

import { awaitWithContext, BACKGROUND_CONTEXT, type Context, until, withAbortSignal } from "@earendil-works/p4/v1";
import { conversationId, type Location } from "@earendil-works/p4/v1/harness";
import {
	AssistantEntry,
	CompactionEntry,
	chord,
	GenerationTask,
	type HookRegistration,
	hook,
	type Message,
	ResetEntry,
	type WorkerRuntime,
	withChordHost,
} from "@earendil-works/p4/v1/worker";
import type { OpenHarness, SessionSettings } from "@earendil-works/p4/v1/worker/harness";
import { SessionWorktree } from "./contract.ts";

/** How long the start waits for the worker to follow the move, once the server made it. */
const FOLLOW_MS = 10_000;

/** How often the server is asked again when a call breaks off (it restarts), and the pause between. */
const TRIES = 5;
const PAUSE_MS = 2_000;

/** How many of the main conversation's entries are read to tell whether its agent answered: a new one has fewer. */
const FIRST_ENTRIES = 50;

/** The settings of the worker's session as a watchable (`until`'s source). */
type Follow = Parameters<typeof until<SessionSettings | undefined | null>>[0];

/** The open harness as a watchable. */
type Opening = Parameters<typeof until<OpenHarness | undefined>>[0];

/** The entries that say a conversation's agent has worked: an answer, or what replaces older ones. */
const WORKED: ReadonlySet<string> = new Set([AssistantEntry.kind, CompactionEntry.kind, ResetEntry.kind]);

/** A session's start on its worker (see the file's head). */
export class Starter {
	readonly #runtime: WorkerRuntime;
	readonly #harness: Opening;
	readonly #settings: Follow;
	/** The start, once asked for; kept, so this worker asks once. */
	#start: Promise<void> | undefined;
	/** Where the start moved the session, until a request's prompt names it. */
	#moved: Location | undefined;

	constructor(runtime: WorkerRuntime, harness: Opening, settings: Follow) {
		this.#runtime = runtime;
		this.#harness = harness;
		this.#settings = settings;
	}

	/**
	 * Makes the session's worktree, once (see the file's head). The start runs in a context of its own: the move changes
	 * the settings, which ends the readiness that asked for it. Rejects only when `context` is cancelled.
	 */
	ensure(context: Context): Promise<void> {
		this.#start ??= this.#begin(withChordHost(this.#runtime.host, BACKGROUND_CONTEXT)).catch((error: unknown) => {
			// The server keeps why it could not; here the session starts where it is.
			console.error(`worktrees: session ${this.#runtime.session}'s start: ${String(error)}`);
		});
		return awaitWithContext(this.#start, context);
	}

	/** Holds each model request until the start ended (see the file's head); asked for here too while the switch is `on`. */
	gate(on: boolean): readonly HookRegistration[] {
		return [
			hook(GenerationTask, {
				beforeRequest: async ({ messages }, api, context) => {
					if (on) await this.ensure(context);
					else if (this.#start !== undefined) await awaitWithContext(this.#start, context);
					if (this.#moved === undefined) return undefined;
					const { folder } = this.#moved;
					if (names(messages, folder)) {
						this.#moved = undefined;
						return undefined;
					}
					const text = `This session now has a git worktree of its own: tools run in ${folder}, not in the folder named before.`;
					return { messages: [...messages, { role: "user", content: text, timestamp: api.now() }] };
				},
			}),
		];
	}

	async #begin(context: Context): Promise<void> {
		const settings = await until(this.#settings, (now) => now !== undefined, context);
		if (settings === undefined || settings === null || !settings.known || settings.ended) return;
		const harness = (await until(this.#harness, (now) => now !== undefined, context))!;
		const page = await harness.durable.commit(
			(tx) => tx.scanEntries({ conversationId: conversationId(settings.main), order: "ascending" }, FIRST_ENTRIES),
			context,
		);
		const fresh = page.next === undefined && !page.items.some((entry) => WORKED.has(entry.kind));
		const answer = await this.#ask(fresh, context);
		if (answer.kind !== "made") return;
		const { folder } = answer.location;
		this.#moved = answer.location;
		// The server moved the session; the worker follows its agent thing a moment later.
		await until(
			this.#settings,
			(now) => {
				if (now === undefined || now === null || !now.known) return false;
				const own = now.conversations.get(now.main)?.location;
				return (own === undefined ? now.location : own)?.folder === folder;
			},
			withAbortSignal(AbortSignal.timeout(FOLLOW_MS), context),
		);
	}

	/** Asks the server for the start; asked again when the call breaks off: a make under way there is joined. */
	async #ask(fresh: boolean, context: Context) {
		const { session } = this.#runtime;
		for (let tried = 1; ; tried++) {
			try {
				return await chord(
					async (ctx) => (await ctx.get(SessionWorktree, { session })).begin({ fresh }, ctx),
					context,
				);
			} catch (error) {
				if (tried === TRIES || this.#runtime.ending) throw error;
				await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
			}
		}
	}
}

/** Whether the system prompt in `messages` names `folder`. */
function names(messages: readonly Message[], folder: string): boolean {
	return messages.some(
		(message) =>
			message.role === "system" &&
			Object.values(message.sections ?? {}).some((section) => section?.includes(folder) === true),
	);
}
