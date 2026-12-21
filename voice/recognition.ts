// Dictation on the browser's own speech recognition (`SpeechRecognition`, `webkitSpeechRecognition` in Safari and
// Chrome): one run from a person's start to their stop. The engine listens continuously with interim results; each
// final result goes to `insert` once, the words not final yet are the state's `interim`. The engine ends by itself
// after a silence or a time limit: while the person has not stopped, a new recognition starts, until 3 in a row heard
// nothing or no word came for 30 seconds (iOS 27 can listen on without hearing and without an event:
// https://bugs.webkit.org/show_bug.cgi?id=321436). A stop lets the engine deliver its last final words (they still go
// in); what was interim when the engine ended goes in too (Safari can end without making it final). A failure ends the
// run at once: WebKit reports a refused permission as an error with no `end` after it. One dictation listens at a time
// on a page, as engines do: a second start stops the first. Nothing is stored and nothing is sent by this module: the
// browser's engine does the listening, wherever its vendor runs it.

/** One result's best guess. */
type Alternative = { readonly transcript: string };

/** One result of the engine: final or not, its alternatives (the first is the best). */
type Result = { readonly isFinal: boolean; readonly length: number; readonly [index: number]: Alternative };

/** The engine's results since its start, those from `resultIndex` on changed by this event. */
export type RecognitionResultEvent = {
	readonly resultIndex: number;
	readonly results: { readonly length: number; readonly [index: number]: Result };
};

/** The engine's failure: its code (`not-allowed`, `no-speech`, …). */
export type RecognitionErrorEvent = { readonly error: string };

/** What this module uses of a `SpeechRecognition`. */
export type Recognizer = {
	lang: string;
	continuous: boolean;
	interimResults: boolean;
	maxAlternatives: number;
	onresult: ((event: RecognitionResultEvent) => void) | null;
	onerror: ((event: RecognitionErrorEvent) => void) | null;
	onend: (() => void) | null;
	start(): void;
	stop(): void;
	abort(): void;
};

/** A `SpeechRecognition` class. */
export type RecognizerClass = new () => Recognizer;

/** The browser's speech recognition, if it has one. */
export function browserRecognizer(): RecognizerClass | undefined {
	const found = globalThis as unknown as {
		readonly SpeechRecognition?: RecognizerClass;
		readonly webkitSpeechRecognition?: RecognizerClass;
	};
	return found.SpeechRecognition ?? found.webkitSpeechRecognition;
}

/** Why dictation stopped by itself, each said in the person's words (`messages.ts`). */
export type Problem =
	/** The microphone is blocked for this site (the person refused, or the browser's settings). */
	| "denied"
	/** The page is not on https (or localhost), where browsers allow no microphone. */
	| "insecure"
	/** No microphone, or another app holds it. */
	| "noMicrophone"
	/** The browser's speech service could not be reached. */
	| "network"
	/** The browser or the system refuses speech recognition here (Dictation off, an app that did not declare it). */
	| "refused"
	/** The engine does not know the language asked for. */
	| "language"
	/** It heard nothing: `QUIET_RUNS` recognitions in a row, or for `SILENCE_MS`. */
	| "silence"
	/** Anything else: its code in `detail`. */
	| "failed";

/** Where dictation stands. */
export type DictationState =
	| { readonly kind: "idle" }
	| { readonly kind: "listening"; readonly interim: string }
	| { readonly kind: "failed"; readonly problem: Problem; readonly detail: string };

/** Not listening, nothing to say. */
export const IDLE: DictationState = { kind: "idle" };

/** How many recognitions in a row may end having heard nothing before dictation stops. */
export const QUIET_RUNS = 3;

/** How long dictation goes on without a word before it stops. */
export const SILENCE_MS = 30_000;

/** What dictation does with what it hears, and whom it tells about its state. */
export type DictationSink = {
	/** Puts final words in (trimmed, never empty). */
	readonly insert: (words: string) => void;
	/** The state changed. */
	readonly changed: (state: DictationState) => void;
};

/** One recognition: from its start to its end. */
type Run = {
	readonly recognizer: Recognizer;
	/** Results below this index went in already. */
	committed: number;
	interim: string;
	heard: boolean;
};

/** Why an engine failed: the problem, and the engine's code where that is all there is to say. */
type Failure = { readonly problem: Problem; readonly detail: string };

/** Dictation into one composer: `start`, `stop`, and `dispose` when the composer goes. */
export class Dictation {
	/** The page's dictation that listens now. */
	static #listening: Dictation | undefined;

	readonly #make: RecognizerClass;
	readonly #sink: DictationSink;
	readonly #secure: boolean;
	#state: DictationState = IDLE;
	/** The run listening for the person now; none once they stopped. */
	#current: Run | undefined;
	/** Whether the person wants to go on listening. */
	#wanted = false;
	#lang = "";
	/** Runs in a row that heard nothing. */
	#quiet = 0;
	/** Runs out `SILENCE_MS` after the start or the last word. */
	#silence: ReturnType<typeof setTimeout> | undefined;

	/** Dictation with `make`'s engine into `sink`; `secure`: whether the page is a secure context. */
	constructor(make: RecognizerClass, sink: DictationSink, secure: boolean) {
		this.#make = make;
		this.#sink = sink;
		this.#secure = secure;
	}

	get state(): DictationState {
		return this.#state;
	}

	/** Starts listening in `lang` (a BCP 47 tag, empty: the engine's own choice); nothing while listening. */
	start(lang: string): void {
		if (this.#wanted) return;
		Dictation.#listening?.stop();
		Dictation.#listening = this;
		this.#wanted = true;
		this.#lang = lang;
		this.#quiet = 0;
		this.#awaitWords();
		this.#begin();
	}

	/** Stops listening: the engine's last final words still go in. */
	stop(): void {
		if (!this.#wanted) return;
		const run = this.#over();
		this.#set(IDLE);
		try {
			run?.recognizer.stop();
		} catch {
			// Already ended: its `end` came or comes.
		}
	}

	/** Forgets a failure shown. */
	dismiss(): void {
		if (this.#state.kind === "failed") this.#set(IDLE);
	}

	/** Ends everything at once, what was not final dropped: the composer went. */
	dispose(): void {
		const run = this.#over();
		if (run !== undefined) abandon(run);
	}

	/** Listens no longer: answers the run that did, still going. */
	#over(): Run | undefined {
		const run = this.#current;
		this.#current = undefined;
		this.#wanted = false;
		clearTimeout(this.#silence);
		if (Dictation.#listening === this) Dictation.#listening = undefined;
		return run;
	}

	/** Ends the run at once and says why; its words not final yet go in. */
	#fail(failure: Failure): void {
		const run = this.#over();
		if (run !== undefined) {
			abandon(run);
			this.#insertInterim(run);
		}
		this.#set({ kind: "failed", ...failure });
	}

	/** Gives the person `SILENCE_MS` from now to say a word. */
	#awaitWords(): void {
		clearTimeout(this.#silence);
		this.#silence = setTimeout(() => this.#fail({ problem: "silence", detail: "" }), SILENCE_MS);
	}

	/** Starts one recognition for the person's run. */
	#begin(): void {
		const recognizer = new this.#make();
		recognizer.lang = this.#lang;
		recognizer.continuous = true;
		recognizer.interimResults = true;
		recognizer.maxAlternatives = 1;
		const run: Run = { recognizer, committed: 0, interim: "", heard: false };
		recognizer.onresult = (event) => this.#result(run, event);
		recognizer.onerror = (event) => this.#error(run, event.error);
		recognizer.onend = () => this.#end(run);
		this.#current = run;
		this.#set({ kind: "listening", interim: "" });
		try {
			recognizer.start();
		} catch (error) {
			// The engine refused to start (a policy): said as a failure, nothing restarted.
			this.#fail({ problem: "failed", detail: error instanceof Error ? error.message : "" });
		}
	}

	/** New results of `run`: each final one in once, the rest its interim words. */
	#result(run: Run, event: RecognitionResultEvent): void {
		// The results list holds the whole run: those below `committed` went in already, whatever `resultIndex` says.
		const { results } = event;
		let interim = "";
		for (let at = run.committed; at < results.length; at++) {
			const result = results[at];
			if (result === undefined) continue;
			const words = (result[0]?.transcript ?? "").trim();
			if (words !== "") run.heard = true;
			// A final result goes in only right after the last one in, so the words keep their order.
			if (result.isFinal && interim === "") {
				run.committed = at + 1;
				if (words !== "") this.#sink.insert(words);
				continue;
			}
			if (words !== "") interim = interim === "" ? words : `${interim} ${words}`;
		}
		run.interim = interim;
		if (run !== this.#current) return;
		if (run.heard) this.#awaitWords();
		this.#set({ kind: "listening", interim });
	}

	/** The engine failed `run` with `code`: dictation stops at once, or goes on where the code ends nothing by itself. */
	#error(run: Run, code: string): void {
		if (run !== this.#current) return;
		const failure = problemOf(code, this.#secure);
		if (failure !== undefined) this.#fail(failure);
		// Another window took the engine: a restart would take it back from the person there.
		else if (code === "aborted" && globalThis.document?.hasFocus() === false) this.stop();
	}

	/** `run` ended: its interim words in, then a restart while the person has not stopped. */
	#end(run: Run): void {
		this.#insertInterim(run);
		if (run !== this.#current) return;
		this.#quiet = run.heard ? 0 : this.#quiet + 1;
		if (this.#quiet >= QUIET_RUNS) this.#fail({ problem: "silence", detail: "" });
		else this.#begin();
	}

	/** Puts the words of `run` not final yet in, once. */
	#insertInterim(run: Run): void {
		const words = run.interim;
		run.interim = "";
		if (words !== "") this.#sink.insert(words);
	}

	#set(state: DictationState): void {
		this.#state = state;
		this.#sink.changed(state);
	}
}

/** Ends `run` without hearing from it again. */
function abandon({ recognizer }: Run): void {
	recognizer.onresult = null;
	recognizer.onerror = null;
	recognizer.onend = null;
	try {
		recognizer.abort();
	} catch {
		// Already ended.
	}
}

/**
 * The problem an engine's error code means, `undefined` for one that ends nothing by itself (`no-speech`: the run ends
 * and counts as quiet; `aborted`: a stop or another start ended it, or WebKit heard no speech).
 */
export function problemOf(code: string, secure: boolean): Failure | undefined {
	switch (code) {
		case "no-speech":
		case "aborted":
			return undefined;
		case "not-allowed":
			return { problem: secure ? "denied" : "insecure", detail: "" };
		case "service-not-allowed":
			return { problem: "refused", detail: "" };
		case "audio-capture":
			return { problem: "noMicrophone", detail: "" };
		case "network":
			return { problem: "network", detail: "" };
		case "language-not-supported":
			return { problem: "language", detail: "" };
		default:
			return { problem: "failed", detail: code };
	}
}
