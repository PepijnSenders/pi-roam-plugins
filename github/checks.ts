// A pull request's checks counted: the pane's one-line total and the chip's one mark. Pure: the page and the tests use
// it.

import type { Check } from "./contract.ts";

/** How many checks are in each state. */
export type CheckCounts = {
	readonly failing: number;
	readonly running: number;
	readonly passing: number;
	readonly skipped: number;
};

/** `checks` counted by state. */
export function countChecks(checks: readonly Check[]): CheckCounts {
	let failing = 0;
	let running = 0;
	let passing = 0;
	let skipped = 0;
	for (const check of checks) {
		if (check.state === "fail") failing++;
		else if (check.state === "running") running++;
		else if (check.state === "pass") passing++;
		else skipped++;
	}
	return { failing, running, passing, skipped };
}

/** The one mark the chip shows: any failing check wins, then any running, then passing; `none` without checks. */
export type ChecksMark = "failing" | "running" | "passing" | "none";

/** The mark of `checks` (see `ChecksMark`). */
export function checksMark(checks: readonly Check[]): ChecksMark {
	const counts = countChecks(checks);
	if (counts.failing > 0) return "failing";
	if (counts.running > 0) return "running";
	if (counts.passing > 0) return "passing";
	return "none";
}
