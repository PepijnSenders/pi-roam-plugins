// The voice plugin's web contract (`atlas-voice/contract.web`): its command, so a person's keys (Settings → Keyboard
// shortcuts) and another plugin name it.

import type { Command } from "@earendil-works/p4/v1/web";
import { MicIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { voicePlugin } from "./plugin.ts";

/**
 * Dictate (`atlas.voice.dictate`, default Mod+Shift+E: Mod+Shift+D is the browsers' bookmarks): starts dictating into the composer the focus is in (with none
 * focused, the composer of the view shown), or stops. Handled by each composer's microphone button while it shows.
 */
export const Dictate: Command = {
	id: voicePlugin.id("dictate"),
	title: messages.message("dictate"),
	searchTerms: [messages.message("searchVoice"), messages.message("searchSpeech")],
	icon: MicIcon,
	keys: ["mod+shift+e"],
};
