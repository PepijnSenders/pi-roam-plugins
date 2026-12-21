// gh's answers as the tests feed them: `gh pr view --json …` for an open pull request with mixed checks, a draft and a
// merged one; the details query's answer; and the error output of each case without a pull request. Shapes as gh
// 2.x prints them (field names from `gh pr view --help` and GitHub's GraphQL schema); not recorded from a live
// repository.

/** An open pull request: two passing checks, one failing, one running, one skipped, one commit status pending. */
export const OPEN_VIEW = {
	number: 123,
	title: "Add the pull request pane",
	url: "https://github.com/acme/shop/pull/123",
	state: "OPEN",
	isDraft: false,
	headRefName: "feature/pane",
	headRefOid: "aaaa111",
	mergeStateStatus: "DIRTY",
	baseRefName: "main",
	mergeable: "CONFLICTING",
	reviewDecision: "CHANGES_REQUESTED",
	statusCheckRollup: [
		{
			__typename: "CheckRun",
			name: "build",
			workflowName: "CI",
			status: "COMPLETED",
			conclusion: "SUCCESS",
			detailsUrl: "https://github.com/acme/shop/actions/runs/1/job/11",
		},
		{
			__typename: "CheckRun",
			name: "lint",
			workflowName: "CI",
			status: "COMPLETED",
			conclusion: "SUCCESS",
			detailsUrl: "https://github.com/acme/shop/actions/runs/1/job/12",
		},
		{
			__typename: "CheckRun",
			name: "test",
			workflowName: "CI",
			status: "COMPLETED",
			conclusion: "FAILURE",
			detailsUrl: "https://github.com/acme/shop/actions/runs/1/job/13",
		},
		{
			__typename: "CheckRun",
			name: "e2e",
			workflowName: "CI",
			status: "IN_PROGRESS",
			conclusion: "",
			detailsUrl: "https://github.com/acme/shop/actions/runs/1/job/14",
		},
		{
			__typename: "CheckRun",
			name: "deploy-preview",
			workflowName: "",
			status: "COMPLETED",
			conclusion: "SKIPPED",
			detailsUrl: "javascript:alert(1)",
		},
		{
			__typename: "StatusContext",
			context: "ci/legacy",
			state: "PENDING",
			targetUrl: "https://ci.acme.example/build/9",
		},
	],
};

/** A draft: no checks yet, mergeability unknown, no review decision. */
export const DRAFT_VIEW = {
	number: 7,
	title: "WIP: try the new parser",
	url: "https://github.com/acme/shop/pull/7",
	state: "OPEN",
	isDraft: true,
	headRefName: "wip/parser",
	baseRefName: "main",
	mergeable: "UNKNOWN",
	reviewDecision: "",
	statusCheckRollup: [],
};

/** A merged pull request, approved, every check passed. */
export const MERGED_VIEW = {
	number: 42,
	title: "Fix the cart total",
	url: "https://github.com/acme/shop/pull/42",
	state: "MERGED",
	isDraft: false,
	headRefName: "fix/cart",
	baseRefName: "main",
	mergeable: "UNKNOWN",
	reviewDecision: "APPROVED",
	statusCheckRollup: [
		{ __typename: "StatusContext", context: "ci/legacy", state: "SUCCESS", targetUrl: "https://ci.acme.example/b/1" },
	],
};

/** A comment as the details query answers it. */
export function ghComment(id: string, login: string | null, body: string) {
	return {
		id,
		author: login === null ? null : { login },
		body,
		url: `https://github.com/acme/shop/pull/123#${id}`,
	};
}

/** A review thread as the details query answers it: its opening comment and its newest replies (the opening among them). */
export function ghThread(
	id: string,
	at: { readonly path: string; readonly line: number | null; readonly originalLine?: number },
	comments: readonly ReturnType<typeof ghComment>[],
	flags: { readonly resolved?: boolean; readonly outdated?: boolean } = {},
) {
	return {
		id,
		isResolved: flags.resolved === true,
		isOutdated: flags.outdated === true,
		path: at.path,
		line: at.line,
		originalLine: at.originalLine ?? at.line,
		opening: { nodes: comments.slice(0, 1) },
		recent: { nodes: comments.slice(-20) },
	};
}

/** A review as the details query answers it. */
export function ghReview(id: string, login: string, state: string, body: string) {
	return { id, author: { login }, state, body, url: `https://github.com/acme/shop/pull/123#${id}` };
}

/** The details query's answer: `viewer` signed in, these reviews, threads and conversation comments. */
export function ghDetails(parts: {
	readonly viewer?: string;
	readonly reviews?: readonly ReturnType<typeof ghReview>[];
	readonly reviewsTotal?: number;
	readonly threads?: readonly ReturnType<typeof ghThread>[];
	readonly threadsTotal?: number;
	readonly comments?: readonly ReturnType<typeof ghComment>[];
}) {
	const reviews = parts.reviews ?? [];
	const threads = parts.threads ?? [];
	return {
		data: {
			viewer: { login: parts.viewer ?? "pi-bot" },
			repository: {
				pullRequest: {
					reviews: { totalCount: parts.reviewsTotal ?? reviews.length, nodes: reviews },
					reviewThreads: { totalCount: parts.threadsTotal ?? threads.length, nodes: threads },
					comments: { nodes: parts.comments ?? [] },
				},
			},
		},
	};
}

/** The details query's answer for #123: three reviews (one only a thread holder), three threads (one resolved). */
export const DETAILS = ghDetails({
	reviews: [
		ghReview("pullrequestreview-1", "ann", "APPROVED", "Looks good."),
		ghReview("pullrequestreview-2", "bob", "COMMENTED", ""),
		ghReview("pullrequestreview-3", "cyd", "CHANGES_REQUESTED", `Please split this.\n\n${"x".repeat(300)}`),
	],
	threads: [
		ghThread("t1", { path: "src/pane.tsx", line: 40, originalLine: 38 }, [
			ghComment("discussion_r1", "cyd", "Why   not\nreuse the hook?"),
		]),
		ghThread("t2", { path: "src/done.ts", line: 1 }, [ghComment("discussion_r2", "ann", "ok")], { resolved: true }),
		ghThread(
			"t3",
			{ path: "src/old.ts", line: null, originalLine: 12 },
			[ghComment("discussion_r3", null, "Typo here.")],
			{
				outdated: true,
			},
		),
	],
	threadsTotal: 120,
});

/** gh's error output when the machine's gh has no sign-in (exit code 4). */
export const NOT_SIGNED_IN =
	"To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n";

/** gh's error output outside a git repository. */
export const NOT_A_REPOSITORY =
	"failed to run git: fatal: not a git repository (or any of the parent directories): .git\n";

/** gh's error output in a repository without remotes. */
export const NO_REMOTES = "no git remotes found\n";

/** gh's error output when no remote points at a GitHub host it knows (it names `gh auth login` too). */
export const NO_GITHUB_REMOTE =
	"none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`\n";

/** gh's error output for a branch without a pull request. */
export const NO_PULL_REQUEST = 'no pull requests found for branch "feature/pane"\n';
