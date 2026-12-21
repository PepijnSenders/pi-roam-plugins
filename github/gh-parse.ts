// gh's answers read into the pane's state: `gh pr view --json …` into a pull request, `gh api graphql` into its reviews
// and unresolved threads, and a failed `gh pr view` into the empty state it means. gh's output is a program's output
// on another machine: every field is checked here, a missing or odd one read as absent, never trusted as typed.
// Pure: the server runs gh (`gh-run.ts`), the tests feed this recorded answers.

import type { Check, PrDetails, PrRead, PullRequestInfo, Review, Thread } from "./contract.ts";

/** The most characters of a review's or a thread's text the pane shows. */
export const EXCERPT_MAX = 200;

/** The fields `gh pr view` is asked for. */
export const VIEW_FIELDS = [
	"number",
	"title",
	"url",
	"state",
	"isDraft",
	"headRefName",
	"baseRefName",
	"mergeable",
	"reviewDecision",
	"statusCheckRollup",
	// What a watch compares (`watch-diff.ts`): the head commit and whether the branch is behind its base.
	"headRefOid",
	"mergeStateStatus",
].join(",");

/** The newest reviews and the first review threads the details query asks for; GitHub's `totalCount` says if more. */
export const REVIEWS_ASKED = 50;
export const THREADS_ASKED = 100;

/** The newest replies of each thread and the newest conversation comments a watch compares. */
export const REPLIES_ASKED = 20;
export const COMMENTS_ASKED = 50;

/**
 * The details query: who gh is signed in as (`viewer`: a watch never wakes the agent for its own words), the pull
 * request's newest reviews, its review threads (each thread's opening comment and its newest replies) and its newest
 * conversation comments, each with its id.
 */
export const DETAILS_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviews(last: ${REVIEWS_ASKED}) { totalCount nodes { id author { login } state body url } }
      reviewThreads(first: ${THREADS_ASKED}) {
        totalCount
        nodes {
          id isResolved isOutdated path line originalLine
          opening: comments(first: 1) { nodes { id author { login } body url } }
          recent: comments(last: ${REPLIES_ASKED}) { nodes { id author { login } body url } }
        }
      }
      comments(last: ${COMMENTS_ASKED}) { nodes { id author { login } body url } }
    }
  }
}`;

/** A JSON object's own field `key`, `undefined` for anything else. */
export function field(value: unknown, key: string): unknown {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	return Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

/** `value` if it is a string, else `fallback`. */
export function text(value: unknown, fallback = ""): string {
	return typeof value === "string" ? value : fallback;
}

/** `value` if it is an array, else none. */
export function list(value: unknown): readonly unknown[] {
	return Array.isArray(value) ? value : [];
}

/** `value` cut to `max` characters, an ellipsis marking the cut. */
function cut(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/** The start of `body` as one line: its whitespace runs as one space, at most `EXCERPT_MAX` characters. */
export function excerptOf(body: string): string {
	return cut(body.replace(/\s+/g, " ").trim(), EXCERPT_MAX);
}

/** `value` when it is an http(s) address (what a link may open), else `null`: no `javascript:` reaches the page. */
export function webUrl(value: unknown): string | null {
	if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value)) return null;
	const protocol = new URL(value).protocol;
	return protocol === "https:" || protocol === "http:" ? value : null;
}

/** A login, or the word gh uses for a deleted account. */
export function loginOf(author: unknown): string {
	return cut(text(field(author, "login"), "ghost"), 200);
}

/** One entry of `statusCheckRollup`: a check run (Actions, apps) or a commit status, as a check. */
function checkOf(entry: unknown): Check {
	if (field(entry, "__typename") === "StatusContext") {
		const state = text(field(entry, "state"));
		return {
			name: cut(text(field(entry, "context"), "status"), 500),
			state: state === "SUCCESS" ? "pass" : state === "FAILURE" || state === "ERROR" ? "fail" : "running",
			url: webUrl(field(entry, "targetUrl")),
		};
	}
	const name = text(field(entry, "name"), "check");
	const workflow = text(field(entry, "workflowName"));
	const status = text(field(entry, "status"));
	const conclusion = text(field(entry, "conclusion"));
	return {
		name: cut(workflow === "" || workflow === name ? name : `${workflow} / ${name}`, 500),
		state: status !== "COMPLETED" ? "running" : conclusionState(conclusion),
		url: webUrl(field(entry, "detailsUrl")),
	};
}

/** When a rollup entry started (a check run's `startedAt`, a status's `createdAt`); 0 when it says neither. */
function startedOf(entry: unknown): number {
	const at = Date.parse(text(field(entry, "startedAt")) || text(field(entry, "createdAt")));
	return Number.isNaN(at) ? 0 : at;
}

/**
 * The rollup's entries as checks, one per name: GitHub lists every run of a check on the head commit, a cancelled or
 * failed one beside the re-run that replaced it, and a check's state is its newest run's (as GitHub's own page shows).
 * Of two runs started at the same time the later listed wins. The order is each check's first place in the rollup.
 */
export function checksOf(entries: readonly unknown[]): Check[] {
	const newest = new Map<string, { readonly check: Check; readonly started: number }>();
	for (const entry of entries) {
		const check = checkOf(entry);
		const started = startedOf(entry);
		const held = newest.get(check.name);
		if (held === undefined || started >= held.started) newest.set(check.name, { check, started });
	}
	return [...newest.values()].map((held) => held.check);
}

/** A completed check run's conclusion as a state: success passes, neutral and skipped skip, the rest fail. */
function conclusionState(conclusion: string): Check["state"] {
	if (conclusion === "SUCCESS") return "pass";
	if (conclusion === "NEUTRAL" || conclusion === "SKIPPED") return "skipped";
	return "fail";
}

/** gh's state and draft flag as one state. */
function stateOf(state: string, draft: boolean): PullRequestInfo["state"] {
	if (state === "MERGED") return "merged";
	if (state === "CLOSED") return "closed";
	return draft ? "draft" : "open";
}

/** gh's `mergeable`. */
function mergeableOf(value: string): PullRequestInfo["mergeable"] {
	return value === "MERGEABLE" ? "mergeable" : value === "CONFLICTING" ? "conflicting" : "unknown";
}

/** gh's `reviewDecision` (empty when the repository asks for no review). */
function decisionOf(value: string): PullRequestInfo["review"] {
	if (value === "APPROVED") return "approved";
	if (value === "CHANGES_REQUESTED") return "changesRequested";
	if (value === "REVIEW_REQUIRED") return "reviewRequired";
	return "none";
}

/**
 * `gh pr view --json VIEW_FIELDS`'s answer as a pull request with `details`; `undefined` when it holds no pull request
 * (no number), which the caller reports as gh's failure.
 */
export function pullRequestOf(view: unknown, details: PrDetails): PullRequestInfo | undefined {
	const number = field(view, "number");
	if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 1) return undefined;
	return {
		number,
		title: cut(text(field(view, "title")), 1000),
		url: webUrl(field(view, "url")),
		state: stateOf(text(field(view, "state")), field(view, "isDraft") === true),
		head: cut(text(field(view, "headRefName")), 500),
		base: cut(text(field(view, "baseRefName")), 500),
		mergeable: mergeableOf(text(field(view, "mergeable"))),
		review: decisionOf(text(field(view, "reviewDecision"))),
		checks: checksOf(list(field(view, "statusCheckRollup"))),
		details,
	};
}

/** A review's state; `undefined` for one not submitted (pending: its author's draft). */
function reviewStateOf(value: string): Review["state"] | undefined {
	if (value === "APPROVED") return "approved";
	if (value === "CHANGES_REQUESTED") return "changesRequested";
	if (value === "COMMENTED") return "commented";
	if (value === "DISMISSED") return "dismissed";
	return undefined;
}

/**
 * The details query's answer (`gh api graphql`) as the reviews and the unresolved threads. A review that only holds
 * thread comments (commented, no text of its own) is left out: its threads show. Newest review first.
 */
export function detailsOf(answer: unknown): PrDetails {
	const pull = field(field(field(answer, "data"), "repository"), "pullRequest");
	if (pull === undefined || pull === null) return { kind: "failed", detail: "GitHub answered no pull request" };
	const reviewsField = field(pull, "reviews");
	const reviewNodes = list(field(reviewsField, "nodes"));
	const reviews: Review[] = [];
	for (const node of reviewNodes) {
		const state = reviewStateOf(text(field(node, "state")));
		const body = text(field(node, "body"));
		if (state === undefined || (state === "commented" && body.trim() === "")) continue;
		reviews.push({
			author: loginOf(field(node, "author")),
			state,
			excerpt: excerptOf(body),
			url: webUrl(field(node, "url")),
		});
	}
	reviews.reverse();
	const threadsField = field(pull, "reviewThreads");
	const threadNodes = list(field(threadsField, "nodes"));
	const threads: Thread[] = [];
	for (const node of threadNodes) {
		if (field(node, "isResolved") === true) continue;
		const first = list(field(field(node, "opening"), "nodes"))[0];
		const line = field(node, "line") ?? field(node, "originalLine");
		threads.push({
			author: loginOf(field(first, "author")),
			path: cut(text(field(node, "path")), 2000),
			line: typeof line === "number" && Number.isSafeInteger(line) ? line : null,
			outdated: field(node, "isOutdated") === true,
			excerpt: excerptOf(text(field(first, "body"))),
			url: webUrl(field(first, "url")),
		});
	}
	return {
		kind: "read",
		reviews,
		reviewsMore: countOf(reviewsField) > reviewNodes.length,
		threads,
		threadsMore: countOf(threadsField) > threadNodes.length,
	};
}

/** A connection's `totalCount`, 0 when absent. */
function countOf(connection: unknown): number {
	const count = field(connection, "totalCount");
	return typeof count === "number" ? count : 0;
}

/** Where a pull request lives, from its address: the host gh asks and the repository's owner and name. */
export type RepositoryRef = { readonly host: string; readonly owner: string; readonly name: string };

/** The repository of pull request address `url` (`https://<host>/<owner>/<name>/pull/<n>`); `undefined` for another. */
export function repositoryOf(url: string | null): RepositoryRef | undefined {
	if (url === null) return undefined;
	const address = new URL(url);
	const [owner, name, pull] = address.pathname.split("/").filter((part) => part !== "");
	if (owner === undefined || name === undefined || pull !== "pull") return undefined;
	return { host: address.host, owner, name };
}

/** A repository as people name it: `owner/name` on github.com, `host/owner/name` elsewhere. */
export function repositoryName(repository: RepositoryRef): string {
	const name = `${repository.owner}/${repository.name}`;
	return repository.host === "github.com" ? name : `${repository.host}/${name}`;
}

/** gh's first line of error output worth showing, at most 300 characters. */
export function firstLine(stderr: string): string {
	const line = stderr
		.split(/\r?\n/)
		.map((each) => each.trim())
		.find((each) => each !== "");
	return cut(line ?? "", 300);
}

/**
 * What a `gh pr view` that did not answer a pull request means, by its exit code and error output: each empty state
 * gh tells apart, else `failed` with its words. The remote's case comes before the sign-in's, as gh's words for it
 * also name `gh auth login`.
 */
export function failureOf(exitCode: number, stderr: string): PrRead {
	if (exitCode === 127) return { kind: "ghMissing" };
	if (/not a git repository/i.test(stderr)) return { kind: "notRepository" };
	if (/no git remotes found|none of the git remotes configured|no GitHub remotes? found/i.test(stderr))
		return { kind: "noRemote" };
	const branch = /no pull requests found for branch "([^"]*)"/i.exec(stderr);
	if (branch !== null) return { kind: "noPullRequest", branch: cut(branch[1] ?? "", 500) };
	if (/could not determine current branch|not on any branch/i.test(stderr))
		return { kind: "noPullRequest", branch: "" };
	if (exitCode === 4 || /gh auth login|not logged in|authentication required/i.test(stderr))
		return { kind: "notSignedIn" };
	return { kind: "failed", detail: firstLine(stderr) || `gh exited with ${exitCode}` };
}
