// The plugin's catalogs: every English key renders a text through the plugin's translator, and German has the same
// keys, each of the same type and arguments, each with a text of its own. A third party's own version of the built-ins'
// catalog check (`apps/p4/test/things/catalog.ts` is not part of the API).

import assert from "node:assert/strict";
import { it } from "node:test";
import type { Catalog } from "@earendil-works/p4/v1";
import { messages } from "../messages.ts";

/** The catalog for `locale`. */
function catalog(locale: string): Catalog {
	const found = messages.translations.find((each) => each.locale === locale);
	assert.ok(found !== undefined, `a ${locale} catalog`);
	return found.messages;
}

/** Arguments for `value`: one per parameter (a number renders in every message's place). */
function argsOf(value: Catalog[string] | undefined): number[] {
	return Array.from({ length: typeof value === "function" ? value.length : 0 }, () => 1);
}

/** A catalog entry's text for arguments `args`. */
function textOf(value: Catalog[string] | undefined, args: readonly number[]): string {
	if (typeof value === "function") return (value as (...each: readonly number[]) => string)(...args);
	return value ?? "";
}

it("renders a text for every English key", () => {
	const en = catalog("en");
	// The translator outside a page renders the first catalog, English.
	const t = messages as unknown as (key: string, ...args: unknown[]) => string;
	const keys = Object.keys(en);
	assert.ok(keys.length > 0);
	for (const key of keys) {
		const text = t(key, ...argsOf(en[key]));
		// Its own text, not the key a missing message renders as (`outdated`'s text is its key, so compare the text).
		assert.ok(text.trim().length > 0, `en.${key} has a text`);
		assert.equal(text, textOf(en[key], argsOf(en[key])), `en.${key} renders its own text`);
	}
});

it("has German for every key, with the same arguments and a text of its own", () => {
	const en = catalog("en");
	const de = catalog("de");
	assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
	for (const key of Object.keys(en)) {
		assert.equal(typeof de[key], typeof en[key], `de.${key} is a ${typeof en[key]}`);
		assert.equal(argsOf(de[key]).length, argsOf(en[key]).length, `de.${key} takes the same arguments`);
		assert.ok(textOf(de[key], argsOf(de[key])).trim().length > 0, `de.${key} has a text`);
	}
});
