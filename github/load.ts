// When the page reads the pull request again on its own, and how: a read per key through the caller's action, in a
// context aborted when the key changes or the caller leaves (an answer for a key no longer shown is dropped), the
// answer before kept while the next loads so a refresh never blinks; and the count of the agent's turn ends, the
// conversation's run going from busy to anything else (as the version control plugin's Changes pane counts them).

import { type Context, type SessionId, withAbortSignal } from "@earendil-works/p4/v1";
import type { ConversationKey } from "@earendil-works/p4/v1/harness";
import { useAction } from "@earendil-works/p4/v1/web";
import { useSessionAgent } from "@earendil-works/p4/v1/web/sessions";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

/** What a load answered: not yet, its value (`stale`: one for an earlier key while the next loads), or its failure. */
export type Loaded<T> =
	| { readonly kind: "loading" }
	| { readonly kind: "ready"; readonly value: T; readonly stale: boolean }
	| { readonly kind: "failed"; readonly error: string };

/** Nothing asked or answered yet. */
const LOADING = { kind: "loading" } as const;

/** What `load` answers for `key` (`undefined`: nothing to ask), asked again when the key changes. */
export function useLoad<Key, T>(key: Key | undefined, load: (key: Key, ctx: Context) => Promise<T>): Loaded<T> {
	const action = useAction();
	const [answer, setAnswer] = useState<{ readonly key: Key; readonly loaded: Loaded<T> }>();
	const ask = useEffectEvent((request: Key, signal: AbortSignal) =>
		action.overlap((ctx) => load(request, withAbortSignal(signal, ctx))),
	);
	useEffect(() => {
		if (key === undefined) return;
		const aborted = new AbortController();
		void ask(key, aborted.signal).then((result) => {
			if (aborted.signal.aborted) return;
			setAnswer({
				key,
				loaded:
					result.kind === "done"
						? { kind: "ready", value: result.value, stale: false }
						: result.kind === "failed"
							? { kind: "failed", error: result.error }
							: LOADING,
			});
		});
		return () => aborted.abort();
	}, [key]);
	return useMemo((): Loaded<T> => {
		if (answer === undefined || key === undefined) return LOADING;
		if (answer.key === key) return answer.loaded;
		return answer.loaded.kind === "ready" ? { ...answer.loaded, stale: true } : LOADING;
	}, [answer, key]);
}

/** What the count reads of the session's agent thing: its conversations and their runs. */
const CONVERSATIONS = ["conversations"] as const;

/** How many turns of `session`'s conversation `conversation` ended since the caller mounted. */
export function useTurnEnds(session: SessionId, conversation: ConversationKey): number {
	const agent = useSessionAgent(session, CONVERSATIONS);
	const rows = agent.kind === "ready" ? agent.held.data.conversations.rows : undefined;
	const busy = rows?.find((row) => row.conversation === conversation)?.run.kind === "busy";
	const [ends, setEnds] = useState(0);
	const was = useRef(busy);
	useEffect(() => {
		if (was.current && !busy) setEnds((count) => count + 1);
		was.current = busy;
	}, [busy]);
	return ends;
}
