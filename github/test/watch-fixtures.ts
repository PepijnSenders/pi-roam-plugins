// gh's answers for a watched pull request, built per case: `gh pr view <n> --json …` with the checks, state and head
// asked, and the details query's reviews, threads and comments; and a snapshot of both as the watch reads them.

import assert from "node:assert/strict";
import { type Snapshot, snapshotOf } from "../watch-diff.ts";
import { type ghComment, ghDetails, type ghReview, type ghThread } from "./fixtures.ts";

/** A check run as `statusCheckRollup` lists it: `pass`, `fail`, `running` or `skipped`. */
export function ghCheck(name: string, state: "pass" | "fail" | "running" | "skipped") {
	return {
		__typename: "CheckRun",
		name,
		workflowName: "CI",
		status: state === "running" ? "IN_PROGRESS" : "COMPLETED",
		conclusion: state === "pass" ? "SUCCESS" : state === "fail" ? "FAILURE" : state === "skipped" ? "SKIPPED" : "",
		detailsUrl: `https://github.com/acme/shop/actions/runs/1/job/${name}`,
	};
}

/** What a case's pull request is like now. */
export type Now = {
	readonly head?: string;
	readonly state?: "OPEN" | "MERGED" | "CLOSED";
	readonly mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
	readonly mergeState?: string;
	readonly checks?: readonly ReturnType<typeof ghCheck>[];
	readonly reviews?: readonly ReturnType<typeof ghReview>[];
	readonly threads?: readonly ReturnType<typeof ghThread>[];
	readonly comments?: readonly ReturnType<typeof ghComment>[];
	readonly viewer?: string;
};

/** `gh pr view 123 --json …`'s answer for `now`. */
export function ghView(now: Now) {
	return {
		number: 123,
		title: "Add the pull request pane",
		url: "https://github.com/acme/shop/pull/123",
		state: now.state ?? "OPEN",
		isDraft: false,
		headRefName: "feature/pane",
		baseRefName: "main",
		headRefOid: now.head ?? "sha1",
		mergeable: now.mergeable ?? "MERGEABLE",
		mergeStateStatus: now.mergeState ?? "CLEAN",
		reviewDecision: "",
		statusCheckRollup: now.checks ?? [],
	};
}

/** The details query's answer for `now`. */
export function ghNowDetails(now: Now) {
	return ghDetails({
		viewer: now.viewer ?? "pi-bot",
		reviews: now.reviews ?? [],
		threads: now.threads ?? [],
		comments: now.comments ?? [],
	});
}

/** The snapshot a watch reads for `now`. */
export function snapshot(now: Now): Snapshot {
	const read = snapshotOf(ghView(now), ghNowDetails(now));
	assert.ok(read !== undefined);
	return read;
}
