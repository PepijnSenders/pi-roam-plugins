// The dictation language's row in the person's own settings (Preferences, under Voice): Automatic, naming the
// language it means on this browser, then the offered languages, each in the page's language; a saved one not offered
// (written elsewhere) stays listed so it can be changed back.

import { useMessages } from "@earendil-works/p4/v1/web";
import { PreferenceChoice, type PreferenceControlProps, usePreference } from "@earendil-works/p4/v1/web/preferences";
import { DictationLanguage } from "./contract.ts";
import { automaticLanguage, browserLanguages, languageName, OFFERED } from "./language.ts";
import { messages } from "./messages.ts";

/** Automatic's value in the choice: the preference's `null`. */
const AUTOMATIC = "";

/** The dictation language's choice, saved at once, a refusal under it. */
export function LanguagePicker(named: PreferenceControlProps) {
	const [language, set] = usePreference(DictationLanguage);
	const { t, locale } = useMessages(messages);
	const automatic = automaticLanguage(locale, browserLanguages());
	const options = [
		{
			value: AUTOMATIC,
			label: automatic === "" ? t("automaticPlain") : t("automatic", languageName(automatic, locale)),
		},
		...OFFERED.map((tag) => ({ value: tag as string, label: languageName(tag, locale) })),
	];
	if (language !== null && !options.some(({ value }) => value === language))
		options.push({ value: language, label: languageName(language, locale) });
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": DictationLanguage.name }}
			onPick={(next, ctx) => set(next === AUTOMATIC ? null : next, ctx)}
			options={options}
			value={language ?? AUTOMATIC}
			{...named}
		/>
	);
}
