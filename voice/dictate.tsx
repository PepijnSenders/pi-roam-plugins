// The microphone button beside a composer's Send (`ComposerParts`, slot `controls`), and the command Dictate it
// handles while it shows. A press starts dictation in the person's dictation language; a press, Dictate's key, Escape,
// or the page going out of sight (another tab, a locked phone) stops it. Final words go in at the field's caret through
// the composer's own insert (a person's insert: spaced where the text needs it, one undo step each), so what the person
// typed meanwhile stays where it is; the words not final yet show before the button, provisional, never in the field (a
// composer part can insert, not take back). Nothing is ever sent: the person edits and sends as with typed words. Where
// the browser has no speech recognition, there is no button.

import { IconButton } from "@earendil-works/elanor-react";
import { StopCircleIcon, useCommand, useCommandKeys, useMessages } from "@earendil-works/p4/v1/web";
import { usePreference } from "@earendil-works/p4/v1/web/preferences";
import type { ComposerButtonProps } from "@earendil-works/p4/v1/web/transcript";
import { useEffect, useLayoutEffect, useReducer, useRef } from "react";
import { DictationLanguage } from "./contract.ts";
import { Dictate } from "./contract.web.ts";
import { MicIcon } from "./icons.tsx";
import { automaticLanguage, browserLanguages, languageName } from "./language.ts";
import { messages } from "./messages.ts";
import { browserRecognizer, Dictation, type DictationState, IDLE, type RecognizerClass } from "./recognition.ts";
import styles from "./voice.module.css";

/**
 * The microphone button, where the browser has speech recognition; nothing where it has none. One per conversation: words
 * spoken for one never land in another a composer goes on to show.
 */
export function DictateButton({ insert, where }: ComposerButtonProps) {
	const make = browserRecognizer();
	if (make === undefined) return null;
	return <Dictating insert={insert} key={`${where.session}/${where.conversation}`} make={make} />;
}

/** What the button shows: dictation's state, and what a screen reader was last told (a change is said). */
type Shown = { readonly state: DictationState; readonly said: "" | "listening" | "stopped" };

/** Nothing heard, nothing said. */
const NOTHING_SHOWN: Shown = { state: IDLE, said: "" };

/** `shown` once dictation's state is `state`: its start and its stop by the person are said. */
function shownAfter(shown: Shown, state: DictationState): Shown {
	const said =
		state.kind === "listening"
			? "listening"
			: state.kind === "idle" && shown.state.kind === "listening"
				? "stopped"
				: "";
	return { state, said };
}

/** How many characters of the words heard so far show: their end, where the person is speaking. */
const SHOWN_WORDS = 80;

/** The button with `make`'s engine, inserting through `insert`. */
function Dictating({
	insert,
	make,
}: {
	readonly insert: ComposerButtonProps["insert"];
	readonly make: RecognizerClass;
}) {
	const { t, locale } = useMessages(messages);
	const [choice] = usePreference(DictationLanguage);
	const lang = choice ?? automaticLanguage(locale, browserLanguages());
	const keys = useCommandKeys(Dictate);
	const [shown, show] = useReducer(shownAfter, NOTHING_SHOWN);
	// The composer's latest insert, read when words arrive; none once the composer went (a stopped run's last words).
	const inserts = useRef<ComposerButtonProps["insert"] | undefined>(undefined);
	useLayoutEffect(() => {
		inserts.current = insert;
		return () => {
			inserts.current = undefined;
		};
	});
	// One dictation per button, made at the first press, ended when the button goes (the composer left).
	const dictation = useRef<Dictation | null>(null);
	useEffect(
		() => () => {
			dictation.current?.dispose();
			dictation.current = null;
		},
		[],
	);
	const toggle = () => {
		dictation.current ??= new Dictation(
			make,
			{ insert: (words) => inserts.current?.(words), changed: show },
			globalThis.isSecureContext !== false,
		);
		if (dictation.current.state.kind === "listening") dictation.current.stop();
		else dictation.current.start(lang);
	};
	useCommand(Dictate, toggle);
	const { kind } = shown.state;
	const listening = kind === "listening";
	// Escape in this composer, or with the focus on the page or an area around it (a press of the button moves no
	// focus), while listening, stops dictation and nothing else (not a working agent, as Escape in an empty field
	// would): taken before the composer's own handler sees it. After a failure it puts the failure away and goes on to
	// the composer. An open list at the caret keeps its own Escape.
	const button = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		if (kind === "idle") return;
		const panel = button.current?.closest("[data-composer]") ?? null;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || panel === null) return;
			const target = event.target as Element | null;
			if (target === null || !(panel.contains(target) || target.contains(panel))) return;
			if (target.closest("[data-popup-open]") !== null) return;
			if (kind === "failed") {
				dictation.current?.dismiss();
				return;
			}
			event.preventDefault();
			dictation.current?.stop();
		};
		document.addEventListener("keydown", onKey, true);
		return () => document.removeEventListener("keydown", onKey, true);
	}, [kind]);
	useEffect(() => {
		if (!listening) return;
		const onHidden = () => {
			if (document.hidden) dictation.current?.stop();
		};
		document.addEventListener("visibilitychange", onHidden);
		return () => document.removeEventListener("visibilitychange", onHidden);
	}, [listening]);
	const action = listening ? t("stopHint") : t("dictate");
	return (
		<>
			<Line lang={lang} locale={locale} state={shown.state} />
			{/* An `output` is a polite live region (role `status`): each change is said once. */}
			<output className={styles.unseen}>
				{shown.said === "listening" ? t("listeningStatus") : shown.said === "stopped" ? t("stoppedStatus") : ""}
			</output>
			<IconButton
				aria-label={t("dictate")}
				aria-pressed={listening}
				className={styles.button}
				density="default"
				hierarchy="tertiary"
				data-voice-dictate={listening ? "on" : "off"}
				data-voice-lang={lang}
				onClick={toggle}
				ref={button}
				title={keys === null ? action : t("withKey", action, keys)}
			>
				{listening ? <StopCircleIcon /> : <MicIcon />}
			</IconButton>
		</>
	);
}

/** Whether this is an iPhone or iPad (`standalone` is Safari's own), whose engine can go deaf until Pi is opened anew. */
function touchApple(): boolean {
	return "standalone" in navigator && navigator.maxTouchPoints > 0;
}

/** The line before the button: the words heard so far while listening, why dictation stopped after a failure. */
function Line({
	state,
	lang,
	locale,
}: {
	readonly state: DictationState;
	readonly lang: string;
	readonly locale: string | undefined;
}) {
	const { t } = useMessages(messages);
	switch (state.kind) {
		case "idle":
			return null;
		case "listening": {
			const words = state.interim;
			const end = words.length > SHOWN_WORDS ? `…${words.slice(-SHOWN_WORDS)}` : words;
			// Provisional: they go into the field once the engine makes them final. Not read out at each change.
			return (
				<span aria-hidden="true" className={styles.interim} data-voice-interim={words}>
					<span className={styles.words}>{end === "" ? t("listening") : end}</span>
				</span>
			);
		}
		case "failed": {
			const text =
				state.problem === "language"
					? t("language", languageName(lang, locale))
					: state.problem === "failed"
						? state.detail === ""
							? t("failedPlain")
							: t("failed", state.detail)
						: state.problem === "silence" && touchApple()
							? t("silenceTouch")
							: t(state.problem);
			return (
				<span className={styles.problem} data-voice-problem={state.problem} role="alert">
					{text}
				</span>
			);
		}
	}
}
