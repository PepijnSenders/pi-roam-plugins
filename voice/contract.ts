// The voice plugin's contract (`atlas-voice/contract`): the person's dictation language, a preference of their own
// (stored by the preferences plugin, following them to every browser they sign in on). Data only: the server facet
// registers it, the page reads and edits it.

import { nul, str, union } from "@earendil-works/p4/v1";
import { voicePlugin } from "./plugin.ts";

/**
 * The language dictation listens for (`atlas.voice.language`): a BCP 47 tag (`en-US`, `de-DE`), or `null`, the default:
 * Pi's language, with the browser's region, or the browser's language (`language.ts`, `automaticLanguage`).
 */
export const DictationLanguage = voicePlugin.preference("language", {
	version: 1,
	schema: union([str({ max: 35, pattern: "^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$" }), nul()]),
	default: null,
});
