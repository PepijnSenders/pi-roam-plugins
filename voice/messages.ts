// The plugin's texts people read: the microphone button's name and hints, what it says while listening, each reason
// dictation stopped by itself, the command's title, and the dictation language's row in the person's settings.

import { voicePlugin } from "./plugin.ts";

export const messages = voicePlugin.messages({
	en: {
		dictate: "Dictate",
		searchVoice: "Voice input",
		searchSpeech: "Speech to text",
		withKey: (action: string, key: string) => `${action} (${key})`,
		stopHint: "Stop dictating",
		listening: "Listening…",
		listeningStatus: "Listening. Press Dictate again or Escape to stop.",
		stoppedStatus: "Stopped dictating.",
		denied:
			"The microphone is blocked for this site. Allow it in the browser's site settings, then press Dictate again.",
		insecure: "Browsers allow the microphone only on secure pages. Open Pi over https to dictate.",
		noMicrophone: "No microphone was found, or another app is using it.",
		network: "The browser's speech service could not be reached. Check the connection and try again.",
		refused:
			"The browser refused speech recognition. On a Mac, iPhone or iPad, turn on Dictation in the system settings; if it is on, pick another dictation language in your Pi settings.",
		language: (name: string) =>
			`The browser can't recognize ${name}. Pick another dictation language in your settings.`,
		silence: "Stopped dictating: no speech was heard.",
		silenceTouch:
			"Stopped dictating: no speech was heard. If you did speak, close this app completely and open it again, or use the microphone on the keyboard.",
		failed: (code: string) => `Dictation stopped: the browser's speech recognition failed (${code}).`,
		failedPlain: "Dictation stopped: the browser's speech recognition failed.",
		languageTitle: "Dictation language",
		languageGroup: "Voice",
		languageHint: "The language the browser listens for when you dictate in the composer.",
		automatic: (name: string) => `Automatic (${name})`,
		automaticPlain: "Automatic",
	},
	de: {
		dictate: "Diktieren",
		searchVoice: "Spracheingabe",
		searchSpeech: "Sprache zu Text",
		withKey: (action: string, key: string) => `${action} (${key})`,
		stopHint: "Diktat beenden",
		listening: "Hört zu…",
		listeningStatus: "Hört zu. Drücke erneut Diktieren oder Escape, um aufzuhören.",
		stoppedStatus: "Diktat beendet.",
		denied:
			"Das Mikrofon ist für diese Seite gesperrt. Erlaube es in den Website-Einstellungen des Browsers und drücke dann erneut Diktieren.",
		insecure: "Browser erlauben das Mikrofon nur auf sicheren Seiten. Öffne Pi über https, um zu diktieren.",
		noMicrophone: "Es wurde kein Mikrofon gefunden, oder eine andere App verwendet es.",
		network: "Der Sprachdienst des Browsers war nicht erreichbar. Prüfe die Verbindung und versuche es erneut.",
		refused:
			"Der Browser hat die Spracherkennung abgelehnt. Schalte auf Mac, iPhone oder iPad in den Systemeinstellungen die Diktierfunktion ein; ist sie an, wähle in deinen Pi-Einstellungen eine andere Diktiersprache.",
		language: (name: string) =>
			`Der Browser kann ${name} nicht erkennen. Wähle in deinen Einstellungen eine andere Diktiersprache.`,
		silence: "Diktat beendet: Es war keine Sprache zu hören.",
		silenceTouch:
			"Diktat beendet: Es war keine Sprache zu hören. Falls du gesprochen hast, schließe diese App ganz und öffne sie neu, oder nutze das Mikrofon der Tastatur.",
		failed: (code: string) => `Diktat beendet: Die Spracherkennung des Browsers ist fehlgeschlagen (${code}).`,
		failedPlain: "Diktat beendet: Die Spracherkennung des Browsers ist fehlgeschlagen.",
		languageTitle: "Diktiersprache",
		languageGroup: "Spracheingabe",
		languageHint: "Die Sprache, auf die der Browser hört, wenn du im Eingabefeld diktierst.",
		automatic: (name: string) => `Automatisch (${name})`,
		automaticPlain: "Automatisch",
	},
});
