// gh's answers read into the pane's state (`gh-parse.ts`): an open pull request with mixed checks, a draft, a merged one,
// the details query's reviews and unresolved threads, and each failure's empty state.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checksMark, countChecks } from "../checks.ts";
import type { PrDetails } from "../contract.ts";
import {
	checksOf,
	detailsOf,
	EXCERPT_MAX,
	excerptOf,
	failureOf,
	pullRequestOf,
	repositoryOf,
	webUrl,
} from "../gh-parse.ts";
import {
	DETAILS,
	DRAFT_VIEW,
	MERGED_VIEW,
	NO_GITHUB_REMOTE,
	NO_PULL_REQUEST,
	NO_REMOTES,
	NOT_A_REPOSITORY,
	NOT_SIGNED_IN,
	OPEN_VIEW,
} from "./fixtures.ts";

const SKIPPED: PrDetails = { kind: "skipped" };

describe("pullRequestOf", () => {
	it("reads an open pull request with mixed checks", () => {
		const pr = pullRequestOf(OPEN_VIEW, SKIPPED);
		assert.ok(pr !== undefined);
		assert.equal(pr.number, 123);
		assert.equal(pr.title, "Add the pull request pane");
		assert.equal(pr.url, "https://github.com/acme/shop/pull/123");
		assert.equal(pr.state, "open");
		assert.equal(pr.head, "feature/pane");
		assert.equal(pr.base, "main");
		assert.equal(pr.mergeable, "conflicting");
		assert.equal(pr.review, "changesRequested");
		assert.deepEqual(
			pr.checks.map((check) => [check.name, check.state]),
			[
				["CI / build", "pass"],
				["CI / lint", "pass"],
				["CI / test", "fail"],
				["CI / e2e", "running"],
				["deploy-preview", "skipped"],
				["ci/legacy", "running"],
			],
		);
		assert.equal(pr.checks[0]?.url, "https://github.com/acme/shop/actions/runs/1/job/11");
		assert.equal(pr.checks[4]?.url, null, "a javascript: address is no link");
		assert.deepEqual(countChecks(pr.checks), { failing: 1, running: 2, passing: 2, skipped: 1 });
		assert.equal(checksMark(pr.checks), "failing");
	});

	it("reads a draft without checks", () => {
		const pr = pullRequestOf(DRAFT_VIEW, SKIPPED);
		assert.ok(pr !== undefined);
		assert.equal(pr.state, "draft");
		assert.equal(pr.mergeable, "unknown");
		assert.equal(pr.review, "none");
		assert.deepEqual(pr.checks, []);
		assert.equal(checksMark(pr.checks), "none");
	});

	it("reads a merged pull request", () => {
		const pr = pullRequestOf(MERGED_VIEW, SKIPPED);
		assert.ok(pr !== undefined);
		assert.equal(pr.state, "merged");
		assert.equal(pr.review, "approved");
		assert.equal(checksMark(pr.checks), "passing");
	});

	it("reads a closed one, and a draft's flag never hides that", () => {
		assert.equal(pullRequestOf({ ...DRAFT_VIEW, state: "CLOSED" }, SKIPPED)?.state, "closed");
	});

	it("answers none for an answer without a number", () => {
		assert.equal(pullRequestOf({}, SKIPPED), undefined);
		assert.equal(pullRequestOf(null, SKIPPED), undefined);
		assert.equal(pullRequestOf([OPEN_VIEW], SKIPPED), undefined);
		assert.equal(pullRequestOf({ ...OPEN_VIEW, number: "123" }, SKIPPED), undefined);
	});

	it("reads odd fields as absent", () => {
		const pr = pullRequestOf({ number: 5, title: 7, statusCheckRollup: "no", url: "file:///etc/passwd" }, SKIPPED);
		assert.ok(pr !== undefined);
		assert.equal(pr.title, "");
		assert.equal(pr.url, null);
		assert.deepEqual(pr.checks, []);
	});
});

describe("checksOf", () => {
	const run = (name: string, conclusion: string, startedAt: string) => ({
		__typename: "CheckRun",
		name,
		workflowName: "PR Metadata",
		status: "COMPLETED",
		conclusion,
		startedAt,
		detailsUrl: "https://github.com/acme/app/actions/runs/1",
	});

	it("keeps a check's newest run: a re-run replaces the failed or cancelled one before it", () => {
		const checks = checksOf([
			run("metadata-passed", "FAILURE", "2026-12-21T09:38:50Z"),
			run("checks", "CANCELLED", "2026-12-21T09:38:38Z"),
			run("metadata-passed", "SUCCESS", "2026-12-21T09:40:02Z"),
			run("checks", "SUCCESS", "2026-12-21T09:39:16Z"),
		]);
		assert.deepEqual(
			checks.map((check) => [check.name, check.state]),
			[
				["PR Metadata / metadata-passed", "pass"],
				["PR Metadata / checks", "pass"],
			],
		);
		assert.deepEqual(countChecks(checks), { failing: 0, running: 0, passing: 2, skipped: 0 });
	});

	it("keeps the newest run whatever the listed order, and the later listed of two started together", () => {
		const newerFirst = checksOf([
			run("a", "FAILURE", "2026-12-21T10:00:00Z"),
			run("a", "SUCCESS", "2026-12-21T09:00:00Z"),
		]);
		assert.equal(newerFirst[0]?.state, "fail");
		const together = checksOf([run("a", "FAILURE", ""), run("a", "SUCCESS", "")]);
		assert.equal(together[0]?.state, "pass");
	});
});

describe("detailsOf", () => {
	it("keeps submitted reviews with text, newest first, and the unresolved threads", () => {
		const details = detailsOf(DETAILS);
		assert.equal(details.kind, "read");
		if (details.kind !== "read") return;
		assert.deepEqual(
			details.reviews.map((review) => [review.author, review.state]),
			[
				["cyd", "changesRequested"],
				["ann", "approved"],
			],
		);
		assert.equal(details.reviews[0]?.excerpt.length, EXCERPT_MAX);
		assert.ok(details.reviews[0]?.excerpt.startsWith("Please split this. xxx"));
		assert.equal(details.reviewsMore, false);
		assert.deepEqual(details.threads, [
			{
				author: "cyd",
				path: "src/pane.tsx",
				line: 40,
				outdated: false,
				excerpt: "Why not reuse the hook?",
				url: "https://github.com/acme/shop/pull/123#discussion_r1",
			},
			{
				author: "ghost",
				path: "src/old.ts",
				line: 12,
				outdated: true,
				excerpt: "Typo here.",
				url: "https://github.com/acme/shop/pull/123#discussion_r3",
			},
		]);
		assert.equal(details.threadsMore, true, "120 threads, 3 read");
	});

	it("says it failed when GitHub answered no pull request", () => {
		assert.equal(detailsOf({ data: { repository: { pullRequest: null } } }).kind, "failed");
		assert.equal(detailsOf({ errors: [{ message: "x" }] }).kind, "failed");
	});
});

describe("failureOf", () => {
	it("tells gh missing", () => {
		assert.deepEqual(failureOf(127, "sh: gh: not found"), { kind: "ghMissing" });
	});
	it("tells gh not signed in", () => {
		assert.deepEqual(failureOf(4, NOT_SIGNED_IN), { kind: "notSignedIn" });
		assert.deepEqual(failureOf(1, NOT_SIGNED_IN), { kind: "notSignedIn" });
	});
	it("tells a folder that is no repository", () => {
		assert.deepEqual(failureOf(1, NOT_A_REPOSITORY), { kind: "notRepository" });
	});
	it("tells a repository without a GitHub remote, though gh's words name gh auth login", () => {
		assert.deepEqual(failureOf(1, NO_REMOTES), { kind: "noRemote" });
		assert.deepEqual(failureOf(1, NO_GITHUB_REMOTE), { kind: "noRemote" });
	});
	it("tells a branch without a pull request, and a detached head", () => {
		assert.deepEqual(failureOf(1, NO_PULL_REQUEST), { kind: "noPullRequest", branch: "feature/pane" });
		assert.deepEqual(failureOf(1, "could not determine current branch: not on any branch"), {
			kind: "noPullRequest",
			branch: "",
		});
	});
	it("passes anything else on in gh's first words", () => {
		assert.deepEqual(failureOf(1, "\n  HTTP 502: Bad gateway\nmore"), {
			kind: "failed",
			detail: "HTTP 502: Bad gateway",
		});
		assert.deepEqual(failureOf(2, ""), { kind: "failed", detail: "gh exited with 2" });
	});
});

describe("helpers", () => {
	it("cuts an excerpt to one line of at most EXCERPT_MAX characters", () => {
		assert.equal(excerptOf("  a\n\n b\tc  "), "a b c");
		const long = excerptOf("y".repeat(500));
		assert.equal(long.length, EXCERPT_MAX);
		assert.ok(long.endsWith("…"));
	});
	it("lets only http(s) addresses through", () => {
		assert.equal(webUrl("https://github.com/a"), "https://github.com/a");
		assert.equal(webUrl("http://ghe.local/a"), "http://ghe.local/a");
		assert.equal(webUrl("javascript:alert(1)"), null);
		assert.equal(webUrl("data:text/html,x"), null);
		assert.equal(webUrl("not a url"), null);
		assert.equal(webUrl(5), null);
	});
	it("reads a pull request's repository from its address", () => {
		assert.deepEqual(repositoryOf("https://github.com/acme/shop/pull/123"), {
			host: "github.com",
			owner: "acme",
			name: "shop",
		});
		assert.deepEqual(repositoryOf("https://ghe.acme.example/team/app/pull/9")?.host, "ghe.acme.example");
		assert.equal(repositoryOf("https://github.com/acme"), undefined);
		assert.equal(repositoryOf(null), undefined);
	});
});
