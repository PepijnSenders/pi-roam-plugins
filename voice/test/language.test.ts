// Which language automatic dictation listens for, from Pi's language and the browser's: the browser's tag of Pi's
// language (its region kept), else Pi's, but for English (its fallback): then the browser's first; else none.

import assert from "node:assert/strict";
import { it } from "node:test";
import { automaticLanguage, languageName } from "../language.ts";

it("takes the browser's tag of Pi's language, its region kept", () => {
	assert.equal(automaticLanguage("en", ["cs-CZ", "en-GB", "en-US"]), "en-GB");
	assert.equal(automaticLanguage("de", ["de-AT", "de"]), "de-AT");
	assert.equal(automaticLanguage("de-DE", ["en-US", "de-CH"]), "de-CH");
});

it("else a language picked in Pi that the browser doesn't have", () => {
	assert.equal(automaticLanguage("de", ["en-US"]), "de");
});

it("else the browser's first language: Pi's English may be its fallback", () => {
	assert.equal(automaticLanguage("en", ["cs-CZ", "sk"]), "cs-CZ");
});

it("else Pi's language, else none", () => {
	assert.equal(automaticLanguage("de", []), "de");
	assert.equal(automaticLanguage(undefined, []), "");
	assert.equal(automaticLanguage(undefined, ["nl-NL"]), "nl-NL");
});

it("names a language in the page's language, a tag Intl refuses as itself", () => {
	assert.equal(languageName("de-DE", "en"), "German (Germany)");
	assert.equal(languageName("de-DE", "de"), "Deutsch (Deutschland)");
	assert.equal(languageName("x", "en"), "x");
});
