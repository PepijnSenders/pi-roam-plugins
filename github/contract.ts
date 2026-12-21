// The GitHub plugin's contract (`atlas-github/contract`): a session's pull request as gh reads it on the machine a
// conversation works on; `PullRequest { session }`, the object people and agents present in the session read it and
// watch it through; `PullRequestFinder`, a person's find of a session by the pull request it works on; and the GitHub
// tools kind (the agents' watch tools, one switch each). Data only: every facet imports it.

import {
	arr,
	type Brand,
	bool,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	PersonId,
	QUERY_MAX,
	Server,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/p4/v1";
import { ConversationKey, LocationInput, toolSwitches } from "@earendil-works/p4/v1/harness";
import { githubPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** A web address gh answered: only http(s) ones reach the page, the rest are dropped (`null`). */
const Url = union([str({ max: 2048 }), nul()]);

/** A pull request's state as people read it: a draft is an open one marked so. */
export const PrState = oneOf("open", "draft", "merged", "closed");

/** Whether the pull request merges cleanly into its base. */
export const Mergeable = oneOf("mergeable", "conflicting", "unknown");

/** The review decision GitHub keeps for the pull request (`none`: the repository asks for none, or none yet). */
export const ReviewDecision = oneOf("approved", "changesRequested", "reviewRequired", "none");

/** A check's state: a run going on or queued is `running`; neutral and skipped runs are `skipped`. */
export const CheckState = oneOf("pass", "fail", "running", "skipped");

/** A check (a GitHub Actions job or a commit status): its name, state and the page that shows it. */
export const Check = obj({ name: str({ max: 500 }), state: CheckState, url: Url });

/** A check (see `Check`). */
export type Check = Static<typeof Check>;

/** A review's verdict. */
export const ReviewState = oneOf("approved", "changesRequested", "commented", "dismissed");

/** A submitted review: who, its verdict, the start of what it says and its page. */
export const Review = obj({ author: str({ max: 200 }), state: ReviewState, excerpt: str({ max: 400 }), url: Url });

/** A review (see `Review`). */
export type Review = Static<typeof Review>;

/** An unresolved review thread: its first comment's author, where it is, the start of what it says and its page. */
export const Thread = obj({
	author: str({ max: 200 }),
	path: str({ max: 2000 }),
	line: union([int(), nul()]),
	outdated: bool(),
	excerpt: str({ max: 400 }),
	url: Url,
});

/** A thread (see `Thread`). */
export type Thread = Static<typeof Thread>;

/**
 * The reviews and unresolved threads (`read`), each list with whether GitHub holds more than it answered (`more`), or
 * why they could not be read (`failed`: gh's own words); `skipped` when the caller asked for the summary alone.
 */
export const PrDetails = union([
	obj({
		kind: lit("read"),
		reviews: arr(Review),
		reviewsMore: bool(),
		threads: arr(Thread),
		threadsMore: bool(),
	}),
	obj({ kind: lit("failed"), detail: str({ max: 500 }) }),
	obj({ kind: lit("skipped") }),
]);

/** The details (see `PrDetails`). */
export type PrDetails = Static<typeof PrDetails>;

/** A pull request as the pane shows it. */
export const PullRequestInfo = obj({
	number: int({ min: 1 }),
	title: str({ max: 1000 }),
	url: Url,
	state: PrState,
	head: str({ max: 500 }),
	base: str({ max: 500 }),
	mergeable: Mergeable,
	review: ReviewDecision,
	checks: arr(Check),
	details: PrDetails,
});

/** A pull request (see `PullRequestInfo`). */
export type PullRequestInfo = Static<typeof PullRequestInfo>;

/**
 * What a read found at a location: the branch's pull request, or why there is none to show, each its own state.
 * `failed` carries gh's first line of error output, shown as gh wrote it.
 */
export const PrRead = union([
	obj({ kind: lit("pr"), pr: PullRequestInfo }),
	obj({ kind: lit("ghMissing") }),
	obj({ kind: lit("notSignedIn") }),
	obj({ kind: lit("notRepository") }),
	obj({ kind: lit("noRemote") }),
	obj({ kind: lit("noPullRequest"), branch: str({ max: 500 }) }),
	obj({ kind: lit("failed"), detail: str({ max: 500 }) }),
]);

/** A read (see `PrRead`). */
export type PrRead = Static<typeof PrRead>;

/** A watch's id. */
export type WatchId = Brand<string, "atlas.github.watch">;
export const WatchId = str<WatchId>({ min: 1, max: 100 });

/**
 * A watched pull request as people and agents see it: where it is, who is told (the conversation, the main one when
 * ""), and how the watch fares: `failures` reads in a row that failed (from 3 on it reads every 5 minutes, `problem`
 * and `detail` saying why), `muted` once it stopped waking the agent for reviews and comments (too many in a row).
 */
export const Watch = obj({
	watch: WatchId,
	conversation: str({ max: 20 }),
	repository: str({ max: 500 }),
	number: int({ min: 1 }),
	title: str({ max: 1000 }),
	url: Url,
	startedAt: EpochMs,
	failures: int({ min: 0 }),
	problem: str({ max: 100 }),
	detail: str({ max: 500 }),
	muted: bool(),
});

/** A watch (see `Watch`). */
export type Watch = Static<typeof Watch>;

/**
 * What starting a watch answered: the watch and the pull request as read now (`already`: it was watched before, the
 * same watch answered), `notOpen` for one merged or closed, or why there is none to watch (a read's empty states).
 */
export const WatchAnswer = union([
	obj({ kind: lit("watching"), watch: Watch, already: bool(), pr: PullRequestInfo }),
	obj({ kind: lit("notOpen"), number: int({ min: 1 }), state: PrState }),
	obj({ kind: lit("ghMissing") }),
	obj({ kind: lit("notSignedIn") }),
	obj({ kind: lit("notRepository") }),
	obj({ kind: lit("noRemote") }),
	obj({ kind: lit("noPullRequest"), branch: str({ max: 500 }) }),
	obj({ kind: lit("failed"), detail: str({ max: 500 }) }),
]);

/** What starting a watch answered (see `WatchAnswer`). */
export type WatchAnswer = Static<typeof WatchAnswer>;

/**
 * A session's pull request, for a person or an agent present in the session. `read` runs gh anew on the machine `at`
 * names, where the caller may reach it (the machine rule: Use, or Read inside the session's folders, for a person;
 * Work for an agent). `details: false` answers the summary alone (no reviews or threads: one gh call less), as the chip
 * needs. `watches` are the session's watched pull requests; `watch` starts one (the branch's pull request at `at`, or
 * pull request `number` of its repository), told to `conversation` (the main one when left out); `unwatch` stops
 * `watch`, or every watch of pull request `number`, or every watch told to `conversation`, answering how many stopped.
 */
export const PullRequest = githubPlugin.remote("pull-request", {
	// 2: watches.
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	// A present caller's admission carries no data.
	admission: obj({}),
	state: { watches: listOf(Watch) },
	methods: {
		/** The pull request of the branch checked out at `at`, read now. */
		read: method(obj({ at: LocationInput, details: bool() }), PrRead),
		watch: method(
			obj({ at: LocationInput, conversation: opt(ConversationKey), number: opt(int({ min: 1 })) }),
			WatchAnswer,
		),
		/** The session's watches now, oldest first (what `watches` shows, for an agent's tool). */
		watching: method(obj({}), arr(Watch)),
		unwatch: method(
			obj({ watch: opt(WatchId), number: opt(int({ min: 1 })), conversation: opt(ConversationKey) }),
			obj({ stopped: int({ min: 0 }) }),
		),
	},
});

/** The one mark of a pull request's checks: any failing wins, then any running, then passing; `none` without checks. */
export const ChecksMark = oneOf("failing", "running", "passing", "none");

/** The most pull requests a find answers. */
export const FIND_MAX = 20;

/**
 * A remembered pull request a find answered: the session working on it (its name now, `sessionName`), the pull request
 * as the server last read it there (`readAt`), and how well it matched the query (`score`, on the mention ranking's
 * scale: 100 the same, 80 a prefix, 60 words, 50 a substring).
 */
export const FoundPullRequest = obj({
	session: SessionId,
	sessionName: str({ max: 1000 }),
	repository: str({ max: 500 }),
	number: int({ min: 1 }),
	title: str({ max: 1000 }),
	head: str({ max: 500 }),
	state: PrState,
	checks: ChecksMark,
	url: Url,
	readAt: EpochMs,
	score: int({ min: 0, max: 100 }),
});

/** A found pull request (see `FoundPullRequest`). */
export type FoundPullRequest = Static<typeof FoundPullRequest>;

/**
 * The person's find of a session by its pull request: `find` answers the pull requests the server remembers reading
 * (pane, chip, watch) that match `query` (a number, with or without `#`, exactly or as its start; else words of the
 * title, the branch or the repository), best first, at most `FIND_MAX`, each only where the person may read its session
 * now. It asks GitHub nothing. People only.
 */
export const PullRequestFinder = githubPlugin.remote("pull-request-finder", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ person: PersonId }),
	methods: {
		find: method(obj({ query: str({ min: 1, max: QUERY_MAX }) }), arr(FoundPullRequest, { max: FIND_MAX })),
	},
});

/** The agents' watch tools' switches, in the order Settings shows them: each the last part of its tool's name. */
export const WATCH_SWITCHES = ["watch", "unwatch", "watches"] as const;

/**
 * The GitHub tools (`atlas.github.tools`): one switch per tool, seeded in Pi with every tool on; Use gives the agents
 * those switched on (`toolSwitches`). Their namespace is `atlas__github__tools`.
 */
export const GithubToolsKind = githubPlugin.thing("tools", toolSwitches(WATCH_SWITCHES, "GitHub"));
