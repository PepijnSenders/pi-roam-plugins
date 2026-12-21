// Matching a find's query against remembered pull requests (`pr-match.ts`): a number with or without `#` exactly and as
// a prefix, else words of the title, the branch or the repository, case folded, never letters merely in order; one
// answer per session and pull request; the best first, the newest read among equal scores.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Matchable, matching, scoreOf } from "../pr-match.ts";

/** A remembered pull request of session `session`. */
function row(over: Partial<Matchable> = {}): Matchable {
	return {
		session: "s1",
		repository: "acme/shop",
		number: 6091,
		title: "Demo: proposed agent process",
		head: "feature/agent-process",
		readAt: 1,
		...over,
	};
}

describe("a find's score", () => {
	it("matches a number exactly, with or without #, and as the start of a number", () => {
		assert.equal(scoreOf("6091", row()), 100);
		assert.equal(scoreOf("#6091", row()), 100);
		assert.equal(scoreOf(" #6091 ", row()), 100);
		assert.equal(scoreOf("609", row()), 80);
		assert.equal(scoreOf("#60", row()), 80);
		assert.equal(scoreOf("091", row()), 0, "not a number's middle");
		assert.equal(scoreOf("6092", row()), 0);
		assert.equal(scoreOf("#", row()), 0);
		assert.equal(scoreOf("#0", row()), 0);
	});

	it("matches words of the title, the branch or the repository, case folded", () => {
		assert.ok(scoreOf("proposed agent", row()) >= 60);
		assert.ok(scoreOf("DEMO", row()) >= 80);
		assert.ok(scoreOf("feature/agent", row()) >= 80, "the branch");
		assert.ok(scoreOf("acme/shop", row()) === 100, "the repository");
		assert.ok(scoreOf("shop demo", row()) >= 50, "words across the repository and the title");
		assert.equal(scoreOf("dmpr", row()), 0, "letters merely in order");
		assert.equal(scoreOf("billing", row()), 0);
		assert.equal(scoreOf("", row()), 0);
	});
});

describe("a find's matches", () => {
	it("answers the best first, the newest read among equal scores, one per session and pull request", () => {
		const rows = [
			row({ session: "s1", number: 6091, readAt: 1 }),
			row({ session: "s2", number: 6091, readAt: 5 }),
			row({ session: "s1", number: 6091, readAt: 9, title: "Demo, renamed" }),
			row({ session: "s3", number: 60, readAt: 3 }),
			row({ session: "s4", number: 7000, readAt: 4 }),
		];
		const found = matching(rows, "#60");
		assert.deepEqual(
			found.map(({ row: each, score }) => [each.session, each.number, score]),
			[
				["s3", 60, 100],
				["s1", 6091, 80],
				["s2", 6091, 80],
			],
		);
		assert.equal(found[1]?.row.title, "Demo, renamed", "the newest read of s1's #6091");
	});
});
