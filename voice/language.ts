// Which language dictation listens for: the person's pick (`DictationLanguage`), else one chosen for them from Pi's
// language and the browser's; and the languages the pick offers.

/**
 * The languages the preference offers, besides Automatic: common ones the browsers' engines know, one region each
 * where the region changes the words (English, Portuguese, Spanish).
 */
export const OFFERED = [
	"en-US",
	"en-GB",
	"de-DE",
	"nl-NL",
	"fr-FR",
	"es-ES",
	"es-MX",
	"it-IT",
	"pt-BR",
	"pt-PT",
	"pl-PL",
	"cs-CZ",
	"sv-SE",
	"da-DK",
	"uk-UA",
	"ja-JP",
	"zh-CN",
] as const;

/** A tag's language alone (`en` of `en-US`), lowered. */
function languageOf(tag: string): string {
	return (tag.split("-")[0] ?? "").toLowerCase();
}

/**
 * The language of automatic dictation: the first of the browser's languages (`browser`, its `navigator.languages`)
 * that is Pi's language `page` (its region kept: `en-GB`, not `en`); else Pi's, which the person then picked in Pi; but
 * for English, which Pi also falls back to where it has no translation: then the browser's first language; else none
 * (the engine's own choice).
 */
export function automaticLanguage(page: string | undefined, browser: readonly string[]): string {
	if (page !== undefined) {
		const same = browser.find((tag) => languageOf(tag) === languageOf(page));
		if (same !== undefined) return same;
	}
	if (page !== undefined && languageOf(page) !== "en") return page;
	return browser[0] ?? page ?? "";
}

/** The browser's languages, most wanted first; none outside a browser. */
export function browserLanguages(): readonly string[] {
	const found = (globalThis as { readonly navigator?: { readonly languages?: readonly string[] } }).navigator;
	return found?.languages ?? [];
}

/** `tag`'s name in language `locale` ("British English"), the tag itself where the browser has none. */
export function languageName(tag: string, locale: string | undefined): string {
	try {
		return new Intl.DisplayNames(locale === undefined ? [] : [locale], { type: "language" }).of(tag) ?? tag;
	} catch {
		// A tag Intl refuses (one stored by hand): the tag is a usable name.
		return tag;
	}
}
