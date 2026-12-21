// A watch's comparison: what gh answered for a watched pull request (`snapshotOf`), what the watch saw last (`Seen`,
// stored with the watch), and the events between the two (`diffWatch`), told to the agent in one message per session
// and tick (`wakeText`). Pure: the loop (`watch-loop.ts`) reads and stores, the tests feed it answers.

import { arr, bool, obj, type Static, str } from "@earendil-works/p4/v1";
import type { Check, PullRequestInfo } from "./contract.ts";
import { excerptOf, field, list, loginOf, pullRequestOf, text, webUrl } from "./gh-parse.ts";

/** The most item ids a watch keeps as seen: the oldest go first (gh answers the newest only). */
export const SEEN_ITEMS_MAX = 3000;

/** How many wakes in a row may hold only new reviews and comments before the watch stops waking for them. */
export const COMMENT_WAKES_MAX = 10;

/** A review, a thread's opening comment, a reply in a thread or a conversation comment, as a watch compares it. */
export type Item = {
	readonly id: string;
	readonly kind: "review" | "thread" | "reply" | "comment";
	readonly author: string;
	/** Where in the code (`path:line`), or "" for a review or a conversation comment. */
	readonly where: string;
	/** A review's verdict in words (`approved`), else "". */
	readonly verdict: string;
	readonly excerpt: string;
	readonly url: string | null;
	/** Whether it is news when new: a resolved thread's comments are seen, never told. */
	readonly live: boolean;
};

/** A watched pull request as gh answered it now. */
export type Snapshot = {
	readonly pr: PullRequestInfo;
	/** The head commit. */
	readonly head: string;
	/** Whether the branch is behind its base and must be brought up to date before it merges (`BEHIND`). */
	readonly behind: boolean;
	readonly items: readonly Item[];
	/** Who gh is signed in as, when the details query answered it. */
	readonly viewer: string | null;
};

/** What a watch saw last, stored with it (`json(Seen, { version: 1 })`). */
export const Seen = obj({
	/** The head commit the checks below belong to. */
	head: str(),
	checks: arr(obj({ name: str(), state: str() })),
	/** The head commit whose checks' end was told (all finished), or "". */
	settled: str(),
	/** The ids of the items seen, oldest first. */
	items: arr(str()),
	conflicting: bool(),
	behind: bool(),
	/** gh's signed-in login on the watch's machine, cached ("" until known). */
	viewer: str(),
});

/** What a watch saw last (see `Seen`). */
export type Seen = Static<typeof Seen>;

/** Something a watch tells the agent; `id` is stable, so a retried delivery is placed once. */
export type WatchEvent =
	| { readonly kind: "checksFailed"; readonly id: string; readonly checks: readonly Check[] }
	| { readonly kind: "checksPassed"; readonly id: string; readonly total: number }
	| {
			readonly kind: "checksFinishedFailing";
			readonly id: string;
			readonly failed: readonly Check[];
			readonly total: number;
	  }
	| { readonly kind: "item"; readonly id: string; readonly item: Item }
	| { readonly kind: "conflicting"; readonly id: string }
	| { readonly kind: "behind"; readonly id: string }
	| { readonly kind: "ended"; readonly id: string; readonly merged: boolean };

/** A review's verdict in words; `undefined` for one not submitted (its author's draft). */
function verdictOf(state: string): string | undefined {
	if (state === "APPROVED") return "approved";
	if (state === "CHANGES_REQUESTED") return "requested changes";
	if (state === "COMMENTED") return "commented";
	if (state === "DISMISSED") return "dismissed";
	return undefined;
}

/** A comment node as an item of `kind` at `where`. */
function commentItem(node: unknown, kind: Item["kind"], where: string, live: boolean): Item | undefined {
	const id = text(field(node, "id"));
	if (id === "") return undefined;
	return {
		id,
		kind,
		author: loginOf(field(node, "author")),
		where,
		verdict: "",
		excerpt: excerptOf(text(field(node, "body"))),
		url: webUrl(field(node, "url")),
		live,
	};
}

/** The items of the details query's answer: reviews with words of their own, threads' comments, conversation comments. */
function itemsOf(answer: unknown): Item[] {
	const pull = field(field(field(answer, "data"), "repository"), "pullRequest");
	const items: Item[] = [];
	for (const node of list(field(field(pull, "reviews"), "nodes"))) {
		const id = text(field(node, "id"));
		const verdict = verdictOf(text(field(node, "state")));
		const body = text(field(node, "body"));
		// A commented review without words only holds thread comments, which are items of their own.
		if (id === "" || verdict === undefined || (verdict === "commented" && body.trim() === "")) continue;
		items.push({
			id,
			kind: "review",
			author: loginOf(field(node, "author")),
			where: "",
			verdict,
			excerpt: excerptOf(body),
			url: webUrl(field(node, "url")),
			live: true,
		});
	}
	for (const node of list(field(field(pull, "reviewThreads"), "nodes"))) {
		const line = field(node, "line") ?? field(node, "originalLine");
		const path = text(field(node, "path"));
		const where = typeof line === "number" ? `${path}:${line}` : path;
		const live = field(node, "isResolved") !== true;
		const opening = list(field(field(node, "opening"), "nodes"))[0];
		const first = commentItem(opening, "thread", where, live);
		if (first !== undefined) items.push(first);
		for (const reply of list(field(field(node, "recent"), "nodes"))) {
			const item = commentItem(reply, "reply", where, live);
			if (item !== undefined && item.id !== first?.id) items.push(item);
		}
	}
	for (const node of list(field(field(pull, "comments"), "nodes"))) {
		const item = commentItem(node, "comment", "", true);
		if (item !== undefined) items.push(item);
	}
	return items;
}

/**
 * gh's two answers for a watched pull request (`gh pr view <n> --json VIEW_FIELDS` and the details query) as a
 * snapshot; `undefined` when the first holds no pull request.
 */
export function snapshotOf(view: unknown, answer: unknown): Snapshot | undefined {
	const pr = pullRequestOf(view, { kind: "skipped" });
	if (pr === undefined) return undefined;
	const viewer = text(field(field(field(answer, "data"), "viewer"), "login"));
	return {
		pr,
		head: text(field(view, "headRefOid")),
		behind: text(field(view, "mergeStateStatus")) === "BEHIND",
		items: itemsOf(answer),
		viewer: viewer === "" ? null : viewer,
	};
}

/** What a watch sees first: everything there now, so only what comes after is news. */
export function firstSeen(snapshot: Snapshot): Seen {
	const done = snapshot.pr.checks.length > 0 && snapshot.pr.checks.every((check) => check.state !== "running");
	return {
		head: snapshot.head,
		checks: snapshot.pr.checks.map(({ name, state }) => ({ name, state })),
		settled: done ? snapshot.head : "",
		items: snapshot.items.map((item) => item.id).slice(-SEEN_ITEMS_MAX),
		conflicting: snapshot.pr.mergeable === "conflicting",
		behind: snapshot.behind,
		viewer: snapshot.viewer ?? "",
	};
}

/** The comment guard a watch keeps beside what it saw. */
export type CommentGuard = {
	/** Wakes in a row that held only new reviews and comments. */
	readonly commentWakes: number;
	/** Whether the watch stopped waking for reviews and comments (past `COMMENT_WAKES_MAX`). */
	readonly muted: boolean;
};

/** What a comparison found: the events to tell, what is seen now, the guard now, and whether the watch ends. */
export type Diff = {
	readonly events: readonly WatchEvent[];
	readonly seen: Seen;
	readonly guard: CommentGuard;
	readonly ended: boolean;
};

/**
 * The events between what a watch saw (`seen`) and gh's answer now (`snapshot`): a check that failed, all checks
 * finished (passed, or some failed: once per head commit), each new review or comment not by gh's own signed-in user
 * (the agent's), conflicts or a branch behind its base, and the pull request merged or closed (the watch ends). Past
 * `COMMENT_WAKES_MAX` wakes in a row of only reviews and comments, those are no longer told.
 */
export function diffWatch(seen: Seen, snapshot: Snapshot, guard: CommentGuard): Diff {
	const { pr, head } = snapshot;
	const viewer = snapshot.viewer ?? seen.viewer;
	const events: WatchEvent[] = [];
	// A new head commit starts its checks afresh.
	const before = new Map(head === seen.head ? seen.checks.map((check) => [check.name, check.state]) : []);
	const failed = pr.checks.filter((check) => check.state === "fail");
	const newlyFailed = failed.filter((check) => before.get(check.name) !== "fail");
	const done = pr.checks.length > 0 && pr.checks.every((check) => check.state !== "running");
	let settled = head === seen.head ? seen.settled : "";
	if (done && settled !== head) {
		settled = head;
		events.push(
			failed.length > 0
				? { kind: "checksFinishedFailing", id: `finished:${head}`, failed, total: pr.checks.length }
				: { kind: "checksPassed", id: `passed:${head}`, total: pr.checks.length },
		);
	} else if (newlyFailed.length > 0) {
		const names = newlyFailed.map((check) => check.name).sort();
		events.push({ kind: "checksFailed", id: `failed:${head}:${names.join(",")}`, checks: newlyFailed });
	}
	const conflicting = pr.mergeable === "conflicting";
	if (conflicting && !seen.conflicting) events.push({ kind: "conflicting", id: `conflicting:${head}` });
	if (snapshot.behind && !seen.behind) events.push({ kind: "behind", id: `behind:${head}` });
	const known = new Set(seen.items);
	const items: WatchEvent[] = [];
	for (const item of snapshot.items) {
		if (known.has(item.id)) continue;
		known.add(item.id);
		if (item.live && item.author !== viewer) items.push({ kind: "item", id: `item:${item.id}`, item });
	}
	const ended = pr.state === "merged" || pr.state === "closed";
	if (ended) events.push({ kind: "ended", id: `ended:${pr.state}`, merged: pr.state === "merged" });
	let { commentWakes, muted } = guard;
	if (items.length > 0 && !muted) {
		if (events.length > 0) commentWakes = 0;
		else if (commentWakes >= COMMENT_WAKES_MAX) muted = true;
		else commentWakes += 1;
		if (!muted) events.push(...items);
	} else if (events.length > 0) commentWakes = 0;
	return {
		events,
		seen: {
			head,
			checks: pr.checks.map(({ name, state }) => ({ name, state })),
			settled,
			items: [...known].slice(-SEEN_ITEMS_MAX),
			conflicting,
			behind: snapshot.behind,
			viewer,
		},
		guard: { commentWakes, muted },
		ended,
	};
}

/** One watch's news in a wake: the pull request and its events. */
export type WatchNews = {
	readonly repository: string;
	readonly number: number;
	readonly title: string;
	readonly url: string | null;
	readonly events: readonly WatchEvent[];
};

/** The tools' names the message points at. */
export const UNWATCH_TOOL = "atlas__github__tools__unwatch";

/** The closing every wake message ends with. */
export const WAKE_CLOSING =
	"Handle each item above. Do not start another watch for the same pull request: it is still watched (unless it ended " +
	`above). When you are done, end your turn: a message comes when something changes again. Call ${UNWATCH_TOOL} ` +
	"before you hand the work back to the person.";

/** A check as a line's part: its name and its page. */
function checkText(check: Check): string {
	return check.url === null ? check.name : `${check.name} (${check.url})`;
}

/** An event as one line of the message. */
function eventLine(event: WatchEvent): string {
	switch (event.kind) {
		case "checksFailed":
			return `- Checks failed: ${event.checks.map(checkText).join(", ")}.`;
		case "checksPassed":
			return `- All ${event.total} checks finished and passed.`;
		case "checksFinishedFailing":
			return `- All ${event.total} checks finished; ${event.failed.length} failed: ${event.failed.map(checkText).join(", ")}.`;
		case "conflicting":
			return "- The pull request now has merge conflicts with its base branch.";
		case "behind":
			return "- The branch is behind its base branch and must be updated (rebase or merge the base) before it can merge.";
		case "ended":
			return event.merged
				? "- The pull request was merged. Its watch has ended."
				: "- The pull request was closed without merging. Its watch has ended.";
		case "item": {
			const { item } = event;
			const said = item.excerpt === "" ? "" : `: "${item.excerpt}"`;
			const link = item.url === null ? "" : ` ${item.url}`;
			if (item.kind === "review") return `- New review by ${item.author} (${item.verdict})${said}${link}`;
			if (item.kind === "comment") return `- New comment by ${item.author}${said}${link}`;
			const noun = item.kind === "thread" ? "review thread" : "reply";
			return `- New ${noun} by ${item.author} on ${item.where}${said}${link}`;
		}
	}
}

/** One message for a session's news in a tick: each pull request's events, then the closing. */
export function wakeText(news: readonly WatchNews[]): string {
	const parts = news.map((each) => {
		const link = each.url === null ? "" : ` (${each.url})`;
		const head = `Pull request ${each.repository}#${each.number} "${each.title}"${link}:`;
		return [head, ...each.events.map(eventLine)].join("\n");
	});
	return `<github-watch>\n${parts.join("\n\n")}\n</github-watch>\n${WAKE_CLOSING}`;
}

/** The request id of a session's wake: its watches' event ids, so a retried delivery of the same news is placed once. */
export function wakeRequestId(
	news: readonly { readonly watch: string; readonly events: readonly WatchEvent[] }[],
): string {
	const ids = news.flatMap((each) => each.events.map((event) => `${each.watch}:${event.id}`)).sort();
	return `watch:${digest(ids.join("\n"))}`;
}

/** A short stable digest of `value` (FNV-1a, two lanes): request ids are at most 200 characters. */
function digest(value: string): string {
	let a = 0x811c9dc5;
	let b = 0x01000193;
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		a = Math.imul(a ^ code, 0x01000193) >>> 0;
		b = Math.imul(b ^ code, 0x811c9dc5) >>> 0;
	}
	return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}${value.length.toString(16)}`;
}
