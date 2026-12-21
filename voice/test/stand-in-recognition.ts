// A stand-in for the browser's `SpeechRecognition`, as a test plays the engine: each recognition the page makes is
// kept in order with what the page set and called on it; the test makes it hear words (interim or final, the whole run's
// results each time, as an engine reports them), fail with an engine's code, and end.

import type { RecognitionResultEvent, Recognizer } from "../recognition.ts";

/** One result as a test writes it: its words, and whether they are final. */
export type Heard = readonly [words: string, final: boolean];

/** A recognition the page made. */
export class StandInRecognition implements Recognizer {
	/** Every recognition made since the last `reset`, oldest first. */
	static made: StandInRecognition[] = [];

	lang = "";
	continuous = false;
	interimResults = false;
	maxAlternatives = 0;
	onresult: Recognizer["onresult"] = null;
	onerror: Recognizer["onerror"] = null;
	onend: Recognizer["onend"] = null;
	/** What the page called, in order. */
	readonly calls: ("start" | "stop" | "abort")[] = [];

	constructor() {
		StandInRecognition.made.push(this);
	}

	start(): void {
		this.calls.push("start");
	}

	stop(): void {
		this.calls.push("stop");
	}

	abort(): void {
		this.calls.push("abort");
	}

	/** The engine reports the run's results: `heard`, all of them so far, those from `from` on new or changed. */
	hear(heard: readonly Heard[], from = 0): void {
		const results = heard.map(([words, final]) => ({ isFinal: final, length: 1, 0: { transcript: words } }));
		const event: RecognitionResultEvent = { resultIndex: from, results };
		this.onresult?.(event);
	}

	/** The engine fails with `code` (an engine then ends: call `end`). */
	fail(code: string): void {
		this.onerror?.({ error: code });
	}

	/** The engine ends. */
	end(): void {
		this.onend?.();
	}

	/** Forgets the recognitions made. */
	static reset(): void {
		StandInRecognition.made = [];
	}

	/** The newest recognition. */
	static get last(): StandInRecognition {
		const last = StandInRecognition.made.at(-1);
		if (last === undefined) throw new Error("no recognition made");
		return last;
	}
}
