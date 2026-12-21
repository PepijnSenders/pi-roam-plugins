// The microphone button in a real composer on page stand-ins (`/v1/testing/page`): the transcript's `Composer` with
// this plugin's page facet, the browser's speech recognition played by `StandInRecognition`. A press starts a
// continuous recognition in the dictation language and a second press stops it; interim words show before the button,
// never in the field, and final words go in at the caret, typed words around them kept; the engine's own end starts a
// new recognition until 3 in a row heard nothing; each engine failure says why in the person's words; Escape in the
// composer and the command's key stop it; without the API there is no button; nothing is ever sent.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { collectedByKey, BACKGROUND_CONTEXT as context, defineFacet, PI_WORKSPACE } from "@earendil-works/p4/v1";
import type { MentionWhere } from "@earendil-works/p4/v1/mentions";
import type { SendPart } from "@earendil-works/p4/v1/sessions";
import { DESKTOP, PHONE, type Viewport } from "@earendil-works/p4/v1/testing";
import {
	insertText,
	type PageStandIns,
	pageStandIns,
	type StandInPreference,
} from "@earendil-works/p4/v1/testing/page";
import { type MentionTypeEntry, MentionTypes } from "@earendil-works/p4/v1/web/mentions";
import { Composer } from "@earendil-works/p4/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { DictationLanguage } from "../contract.ts";
import { LanguagePicker } from "../language-picker.tsx";
import { QUIET_RUNS } from "../recognition.ts";
import voiceWeb from "../web.tsx";
import { StandInRecognition } from "./stand-in-recognition.ts";

/**
 * The mentions plugin's registry of mention types, which the composer reads, as a page facet of the test's own (plugin
 * name `mentions`, as the GitHub plugin's tests serve it): the mentions plugin's own page facet needs lists the
 * stand-ins don't serve.
 */
const mentionTypesFacet = {
	name: "mentions",
	facet: defineFacet((host) => {
		host.serve(MentionTypes, {
			compose: (table, { report }) => collectedByKey<MentionTypeEntry>(table, (entry) => entry.type.name, report),
		});
	}),
};

/** What the browser's globals hold of speech recognition and the page's security, as a test sets them. */
type SpeechGlobals = { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };

let page: PageStandIns | undefined;
/** What the composer sent: never anything. */
let sent: (readonly SendPart[])[] = [];

afterEach(async () => {
	const opened = page;
	page = undefined;
	const speech = globalThis as SpeechGlobals;
	delete speech.SpeechRecognition;
	delete speech.webkitSpeechRecognition;
	StandInRecognition.reset();
	secure(true);
	try {
		assert.deepEqual(sent, [], "nothing sent");
		assert.deepEqual(opened?.errors ?? [], [], "the page reported nothing");
	} finally {
		await opened?.close(context);
	}
});

/** Makes the page a secure context or not. */
function secure(value: boolean): void {
	Object.defineProperty(globalThis, "isSecureContext", { value, configurable: true });
}

/**
 * A composer with this plugin, at `viewport`; the browser's recognition `api` (`webkit`: only its prefixed name;
 * `none`: neither), the person's `preferences`.
 */
async function opened({
	api = "standard",
	viewport = DESKTOP,
	preferences = [],
}: {
	readonly api?: "standard" | "webkit" | "none";
	readonly viewport?: Viewport;
	readonly preferences?: readonly StandInPreference[];
} = {}): Promise<PageStandIns> {
	sent = [];
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "preferences"],
			facets: [mentionTypesFacet, { name: "atlas.voice", facet: voiceWeb }],
			preferences,
			viewport,
		},
		context,
	);
	const speech = globalThis as SpeechGlobals;
	if (api === "standard") speech.SpeechRecognition = StandInRecognition;
	if (api === "webkit") speech.webkitSpeechRecognition = StandInRecognition;
	secure(true);
	page.render(composer());
	await field();
	return page;
}

/** The composer under test, writing in Pi's workspace and `where`. */
function composer(where: Partial<MentionWhere> = {}) {
	return (
		<Composer
			draft="voice"
			send={async (parts) => {
				sent.push(parts);
				return null;
			}}
			where={{ workspace: PI_WORKSPACE, ...where }}
		/>
	);
}

/** The composer's field, once drawn. */
function field(): Promise<HTMLElement> {
	return waitFor(() => {
		const found = document.querySelector<HTMLElement>("[data-message]");
		assert.ok(found !== null, "the field");
		return found;
	});
}

/** The field's text, its spaces folded. */
function fieldText(): string {
	return (document.querySelector("[data-message]")?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** Puts the caret in `field` right after the first `words`, as a person's click there would (the editor follows it). */
function caretAfter(field: HTMLElement, words: string): void {
	const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const at = node.textContent?.indexOf(words) ?? -1;
		if (at < 0) continue;
		document.getSelection()?.collapse(node, at + words.length);
		document.dispatchEvent(new Event("selectionchange"));
		return;
	}
	throw new Error(`no ${words} in the field`);
}

/** The microphone button, once drawn. */
function mic(): Promise<HTMLButtonElement> {
	return waitFor(() => {
		const found = document.querySelector<HTMLButtonElement>("[data-voice-dictate]");
		assert.ok(found !== null, "the microphone button");
		return found;
	});
}

/** Presses the microphone button and waits for its state to be `on` or `off`. */
async function press(at: PageStandIns, then: "on" | "off"): Promise<HTMLButtonElement> {
	await at.user.click(await mic());
	return waitFor(async () => {
		const button = await mic();
		assert.equal(button.dataset.voiceDictate, then);
		return button;
	});
}

/** The line saying why dictation stopped, once there. */
function problem(): Promise<HTMLElement> {
	return waitFor(() => {
		const found = document.querySelector<HTMLElement>("[data-voice-problem]");
		assert.ok(found !== null, "a problem said");
		return found;
	});
}

describe("the microphone button", () => {
	it("is not there where the browser has no speech recognition", async () => {
		await opened({ api: "none" });
		// The composer drew its own controls: Send is there, the microphone is not.
		await waitFor(() => assert.ok(document.querySelector("[data-composer-send]") !== null, "Send"));
		assert.equal(document.querySelector("[data-voice-dictate]"), null);
	});

	for (const viewport of [DESKTOP, PHONE])
		it(`starts a continuous recognition on a press and stops it on the next (${viewport.phone ? "phone" : "desktop"})`, async () => {
			const at = await opened({ viewport });
			const button = await mic();
			assert.equal(button.getAttribute("aria-label"), "Dictate");
			assert.equal(button.getAttribute("aria-pressed"), "false");
			assert.ok(button.closest("[data-composer-field]") !== null, "beside Send, in the field's frame");
			await press(at, "on");
			const recognition = StandInRecognition.last;
			assert.deepEqual(recognition.calls, ["start"]);
			assert.equal(recognition.continuous, true);
			assert.equal(recognition.interimResults, true);
			assert.equal(button.getAttribute("aria-pressed"), "true");
			assert.equal(button.getAttribute("aria-label"), "Dictate", "the same name, pressed");
			assert.ok(document.querySelector("output")?.textContent?.startsWith("Listening."), "said");
			await waitFor(() => assert.equal(document.querySelector("[data-voice-interim]")?.textContent, "Listening…"));
			await press(at, "off");
			assert.deepEqual(recognition.calls, ["start", "stop"]);
			assert.equal(document.querySelector("output")?.textContent, "Stopped dictating.");
			assert.equal(document.querySelector("[data-voice-interim]"), null);
			// The engine's end after a stop starts nothing.
			recognition.end();
			assert.equal(StandInRecognition.made.length, 1);
		});

	it("works with the prefixed webkitSpeechRecognition alone (Safari)", async () => {
		const at = await opened({ api: "webkit" });
		await press(at, "on");
		assert.deepEqual(StandInRecognition.last.calls, ["start"]);
		await press(at, "off");
	});

	it("shows interim words before the button, not in the field, and puts the final words in", async () => {
		const at = await opened();
		await press(at, "on");
		const recognition = StandInRecognition.last;
		recognition.hear([["hello wor", false]]);
		await waitFor(() =>
			assert.equal(document.querySelector("[data-voice-interim]")?.getAttribute("data-voice-interim"), "hello wor"),
		);
		assert.equal(fieldText(), "", "nothing in the field yet");
		recognition.hear([["hello world", true]]);
		await waitFor(() => assert.equal(fieldText(), "hello world"));
		await waitFor(() => assert.equal(document.querySelector("[data-voice-interim]")?.textContent, "Listening…"));
		// The next result: the first stays in, once.
		recognition.hear(
			[
				["hello world", true],
				[" how are", false],
			],
			1,
		);
		await waitFor(() =>
			assert.equal(document.querySelector("[data-voice-interim]")?.getAttribute("data-voice-interim"), "how are"),
		);
		recognition.hear(
			[
				["hello world", true],
				[" how are you", true],
			],
			1,
		);
		await waitFor(() => assert.equal(fieldText(), "hello world how are you"));
		await press(at, "off");
	});

	it("puts words in at the caret, keeping what was typed before and meanwhile", async () => {
		const at = await opened();
		const text = await field();
		await at.user.click(text);
		insertText(text, "Please");
		await press(at, "on");
		const recognition = StandInRecognition.last;
		recognition.hear([["fix the", false]]);
		// Typed while the words are still interim: they stay, and the final words go in after them, at the caret.
		insertText(text, " now");
		await waitFor(() => assert.equal(fieldText(), "Please now"));
		recognition.hear([["fix the login", true]]);
		await waitFor(() => assert.equal(fieldText(), "Please now fix the login"));
		insertText(text, " thanks");
		await waitFor(() => assert.equal(fieldText(), "Please now fix the login thanks"));
		await press(at, "off");
	});

	it("puts words in at a caret inside the text, the text on both sides kept", async () => {
		const at = await opened();
		const text = await field();
		await at.user.click(text);
		insertText(text, "Please now");
		await waitFor(() => assert.equal(fieldText(), "Please now"));
		caretAfter(text, "Please");
		await press(at, "on");
		StandInRecognition.last.hear([["fix the login", true]]);
		await waitFor(() => assert.equal(fieldText(), "Please fix the login now"));
		await press(at, "off");
	});

	it("puts in the last words a stop brings, and what was interim when the engine ended", async () => {
		const at = await opened();
		await press(at, "on");
		const recognition = StandInRecognition.last;
		recognition.hear([["one", false]]);
		await press(at, "off");
		// After the stop, the engine makes the words final, then ends.
		recognition.hear([["one two", true]]);
		recognition.end();
		await waitFor(() => assert.equal(fieldText(), "one two"));
		// An engine ending with words still interim (Safari): they go in too.
		await press(at, "on");
		StandInRecognition.last.hear([["three", false]]);
		await press(at, "off");
		StandInRecognition.last.end();
		await waitFor(() => assert.equal(fieldText(), "one two three"));
	});

	it("starts a new recognition when the engine ends by itself, until 3 in a row heard nothing", async () => {
		const at = await opened();
		await press(at, "on");
		StandInRecognition.last.hear([["one", true]]);
		await waitFor(() => assert.equal(fieldText(), "one"));
		StandInRecognition.last.end();
		await waitFor(() => assert.equal(StandInRecognition.made.length, 2));
		assert.deepEqual(StandInRecognition.last.calls, ["start"]);
		assert.equal((await mic()).getAttribute("aria-pressed"), "true", "still listening");
		// A run that heard words starts the count of quiet runs again; the 3rd quiet run in a row stops.
		StandInRecognition.last.hear([["two", true]]);
		await waitFor(() => assert.equal(fieldText(), "one two"));
		StandInRecognition.last.end();
		for (let quiet = 1; quiet <= QUIET_RUNS; quiet++) {
			assert.equal((await mic()).getAttribute("aria-pressed"), "true", `listening after ${quiet - 1} quiet runs`);
			StandInRecognition.last.fail("no-speech");
			StandInRecognition.last.end();
		}
		assert.equal(StandInRecognition.made.length, 2 + QUIET_RUNS);
		assert.equal((await problem()).textContent, "Stopped dictating: no speech was heard.");
		assert.equal((await mic()).getAttribute("aria-pressed"), "false");
		// A press starts again, the problem gone.
		await press(at, "on");
		assert.equal(document.querySelector("[data-voice-problem]"), null);
		await press(at, "off");
	});

	const FAILURES: readonly (readonly [code: string, words: string, insecure?: true])[] = [
		[
			"not-allowed",
			"The microphone is blocked for this site. Allow it in the browser's site settings, then press Dictate again.",
		],
		["not-allowed", "Browsers allow the microphone only on secure pages. Open Pi over https to dictate.", true],
		[
			"service-not-allowed",
			"The browser refused speech recognition. On a Mac, iPhone or iPad, turn on Dictation in the system settings; if it is on, pick another dictation language in your Pi settings.",
		],
		["audio-capture", "No microphone was found, or another app is using it."],
		["network", "The browser's speech service could not be reached. Check the connection and try again."],
		[
			"language-not-supported",
			"The browser can't recognize German (Germany). Pick another dictation language in your settings.",
		],
		["bad-grammar", "Dictation stopped: the browser's speech recognition failed (bad-grammar)."],
	];
	for (const [code, words, insecure] of FAILURES)
		it(`says why it stopped on ${code}${insecure ? " (not a secure page)" : ""}, and starts nothing again`, async () => {
			const at = await opened({ preferences: [[DictationLanguage, "de-DE"]] });
			if (insecure) secure(false);
			await press(at, "on");
			// No `end` follows: WebKit sends none after a refused permission.
			StandInRecognition.last.fail(code);
			const said = await problem();
			assert.equal(said.textContent, words);
			assert.equal(said.getAttribute("role"), "alert");
			assert.equal((await mic()).getAttribute("aria-pressed"), "false");
			assert.equal(StandInRecognition.made.length, 1, "no new recognition");
		});

	it("puts a failure away on Escape in the composer", async () => {
		const at = await opened();
		await press(at, "on");
		StandInRecognition.last.fail("network");
		await problem();
		await at.user.click(await field());
		await at.user.keyboard("{Escape}");
		await waitFor(() => assert.equal(document.querySelector("[data-voice-problem]"), null));
	});

	it("stops on Escape in the composer", async () => {
		const at = await opened();
		await at.user.click(await field());
		await press(at, "on");
		await at.user.keyboard("{Escape}");
		await waitFor(async () => assert.equal((await mic()).dataset.voiceDictate, "off"));
		assert.deepEqual(StandInRecognition.last.calls, ["start", "stop"]);
	});

	it("stops on Escape with nothing focused, as after a press of the button on a page just opened", async () => {
		const at = await opened();
		await press(at, "on");
		(document.activeElement as HTMLElement | null)?.blur();
		await at.user.keyboard("{Escape}");
		await waitFor(async () => assert.equal((await mic()).dataset.voiceDictate, "off"));
	});

	it("stops when the page goes out of sight", async () => {
		const at = await opened();
		await press(at, "on");
		Object.defineProperty(document, "hidden", { value: true, configurable: true });
		try {
			document.dispatchEvent(new Event("visibilitychange"));
			await waitFor(async () => assert.equal((await mic()).dataset.voiceDictate, "off"));
		} finally {
			Reflect.deleteProperty(document, "hidden");
		}
	});

	it("drops what a run hears once its composer shows another conversation", async () => {
		const at = await opened();
		await press(at, "on");
		const recognition = StandInRecognition.last;
		recognition.hear([["for the first one", false]]);
		at.render(composer({ conversation: "another" as NonNullable<MentionWhere["conversation"]> }));
		await waitFor(() => assert.equal(recognition.calls.at(-1), "abort"));
		assert.equal((await mic()).dataset.voiceDictate, "off");
		recognition.end();
		assert.equal(fieldText(), "");
	});

	it("starts and stops on the command's key (Mod+Shift+E)", async () => {
		const at = await opened();
		await at.user.click(await field());
		assert.equal((await mic()).title, "Dictate (Ctrl+Shift+E)");
		await at.user.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
		await waitFor(async () => assert.equal((await mic()).dataset.voiceDictate, "on"));
		await at.user.keyboard("{Control>}{Shift>}e{/Shift}{/Control}");
		await waitFor(async () => assert.equal((await mic()).dataset.voiceDictate, "off"));
		assert.deepEqual(StandInRecognition.last.calls, ["start", "stop"]);
	});

	it("listens in the person's dictation language, else the browser's language that is Pi's", async () => {
		const at = await opened();
		await press(at, "on");
		assert.equal(StandInRecognition.last.lang, navigator.languages[0], "automatic: the browser's English");
		await press(at, "off");
		at.behavior.setPreference(DictationLanguage, "nl-NL");
		await waitFor(async () => assert.equal((await mic()).dataset.voiceLang, "nl-NL"));
		await press(at, "on");
		assert.equal(StandInRecognition.last.lang, "nl-NL");
		await press(at, "off");
	});
});

describe("the dictation language's row", () => {
	/** The row, once its text holds `words`. */
	function rowWith(words: string): Promise<HTMLElement> {
		return waitFor(() => {
			const found = document.querySelector<HTMLElement>(`[data-preference-choice="${DictationLanguage.name}"]`);
			assert.ok(found !== null, "the row");
			assert.ok(found.textContent?.includes(words), found.textContent ?? "");
			return found;
		});
	}

	it("offers Automatic, naming the language it means here, and saves a pick", async () => {
		const at = await opened();
		at.render(<LanguagePicker description="How" label="Dictation language" />);
		await at.user.click(await rowWith("Automatic (American English)"));
		await at.user.click(await at.screen.findByText("Dutch (Netherlands)"));
		await rowWith("Dutch (Netherlands)");
		const saved = at.log.calls.find((call) => call.method === "set");
		assert.equal((saved?.args as { readonly value?: unknown } | undefined)?.value, "nl-NL");
	});
});
