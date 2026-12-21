// The voice plugin's web facet: the microphone button beside every composer's Send, the command Dictate (Mod+Shift+E)
// it handles, the dictation language's row in the person's settings, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/p4/v1";
import { command } from "@earendil-works/p4/v1/web";
import { preferenceView } from "@earendil-works/p4/v1/web/preferences";
import { composerPart } from "@earendil-works/p4/v1/web/transcript";
import { DictationLanguage } from "./contract.ts";
import { Dictate } from "./contract.web.ts";
import { DictateButton } from "./dictate.tsx";
import { LanguagePicker } from "./language-picker.tsx";
import { messages } from "./messages.ts";
import { voicePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: voicePlugin.id("dictate"), component: DictateButton });
	command(self, Dictate);
	preferenceView(self, {
		preference: DictationLanguage,
		title: messages.message("languageTitle"),
		group: messages.message("languageGroup"),
		description: messages.message("languageHint"),
		component: LanguagePicker,
	});
	self.contribute(Translations, messages.translations);
});
