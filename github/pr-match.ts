// Which remembered pull requests a find's query matches, and how well: a number (with or without `#`) matches its pull
// request exactly (100) or as the start of its number (80); any other query matches words of the title, the branch or
// the repository, case and accents folded (`rankLabel`: the same 100, a prefix 80, the starts of words 60, a substring
// 50; never letters merely in order). A session working on one pull request in several places is one answer, the newest
// read. Pure: the store runs it, the tests feed it rows.

import { rankLabel } from "@earendil-works/p4/v1/mentions";

/** What matching reads of a remembered pull request. */
export type Matchable = {
	readonly session: string;
	readonly repository: string;
	readonly number: number;
	readonly title: string;
	readonly head: string;
	readonly readAt: number;
};

/** A query that names a number: digits, after an optional `#`. */
const NUMBER = /^#?(\d{1,15})$/;

/** The lowest score a word query lists: a substring (`rankLabel`'s 50), a word or a prefix; not letters in order. */
const MATCH_MIN = 50;

/** Words found across fields (the title's and the repository's, say) score as the starts of words at most. */
const ACROSS_MAX = 60;

/** How well `query` matches pull request `row`, from 0 (no match) to 100 (see the file's head). */
export function scoreOf(query: string, row: Matchable): number {
	const wanted = query.trim();
	if (wanted === "") return 0;
	const number = NUMBER.exec(wanted);
	if (number !== null) {
		const digits = (number[1] ?? "").replace(/^0+/, "");
		const own = String(row.number);
		if (digits === "") return 0;
		return own === digits ? 100 : own.startsWith(digits) ? 80 : 0;
	}
	const best = Math.max(
		rankLabel(wanted, row.title),
		rankLabel(wanted, row.head),
		rankLabel(wanted, row.repository),
		Math.min(ACROSS_MAX, rankLabel(wanted, `${row.repository} ${row.head} ${row.title}`)),
	);
	return best >= MATCH_MIN ? best : 0;
}

/**
 * The rows `query` matches with their scores, best first, the newest read first among equal scores; one per session
 * and pull request (the newest read).
 */
export function matching<R extends Matchable>(
	rows: readonly R[],
	query: string,
): { readonly row: R; readonly score: number }[] {
	const best = new Map<string, { readonly row: R; readonly score: number }>();
	for (const row of rows) {
		const score = scoreOf(query, row);
		if (score === 0) continue;
		const key = `${row.session}\n${row.repository}\n${row.number}`;
		const held = best.get(key);
		if (held === undefined || row.readAt > held.row.readAt) best.set(key, { row, score });
	}
	return [...best.values()].sort(
		(a, b) => b.score - a.score || b.row.readAt - a.row.readAt || b.row.number - a.row.number,
	);
}
