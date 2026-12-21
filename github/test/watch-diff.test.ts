// A watch's comparison (`watch-diff.ts`): gh's answers read as a snapshot, the events between what a watch saw and a new
// snapshot (each kind of news, each once), the guards (the agent's own comments, comments in a row), and the message
// the agent reads.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	COMMENT_WAKES_MAX,
	type CommentGuard,
	diffWatch,
	firstSeen,
	type Seen,
	type Snapshot,
	WAKE_CLOSING,
	type WatchEvent,
	wakeRequestId,
	wakeText,
} from "../watch-diff.ts";
import { ghComment, ghReview, ghThread } from "./fixtures.ts";
import { ghCheck, type Now, snapshot } from "./watch-fixtures.ts";

const QUIET: CommentGuard = { commentWakes: 0, muted: false };

/** The events of going from `before` (as first seen) to `after`. */
function eventsOf(before: Now, after: Now, guard: CommentGuard = QUIET): readonly WatchEvent[] {
	return diffWatch(firstSeen(snapshot(before)), snapshot(after), guard).events;
}

/** The kinds of `events`. */
function kinds(events: readonly WatchEvent[]): string[] {
	return events.map((event) => event.kind);
}

describe("snapshotOf", () => {
	it("reads the head, whether the branch is behind, the viewer and every item with its id", () => {
		const read: Snapshot = snapshot({
			head: "abc",
			mergeState: "BEHIND",
			viewer: "me",
			reviews: [
				ghReview("r1", "ann", "APPROVED", ""),
				ghReview("r2", "bob", "COMMENTED", ""),
				ghReview("r3", "cyd", "PENDING", "draft"),
			],
			threads: [
				ghThread("t1", { path: "a.ts", line: 4 }, [
					ghComment("c1", "cyd", "Why?"),
					ghComment("c2", "me", "Because."),
				]),
			],
			comments: [ghComment("c3", "dan", "Ship it")],
		});
		assert.equal(read.head, "abc");
		assert.equal(read.behind, true);
		assert.equal(read.viewer, "me");
		assert.deepEqual(
			read.items.map((item) => [item.id, item.kind, item.author, item.where]),
			[
				["r1", "review", "ann", ""],
				["c1", "thread", "cyd", "a.ts:4"],
				["c2", "reply", "me", "a.ts:4"],
				["c3", "comment", "dan", ""],
			],
			"a commented review without words and a pending one are no items",
		);
	});
});

describe("diffWatch", () => {
	it("tells nothing when nothing changed", () => {
		const now: Now = { checks: [ghCheck("build", "running")], comments: [ghComment("c1", "ann", "hi")] };
		assert.deepEqual(eventsOf(now, now), []);
	});

	it("tells a check that failed, with its link", () => {
		const events = eventsOf(
			{ checks: [ghCheck("build", "running"), ghCheck("test", "running")] },
			{ checks: [ghCheck("build", "running"), ghCheck("test", "fail")] },
		);
		assert.deepEqual(kinds(events), ["checksFailed"]);
		const [event] = events;
		assert.ok(event?.kind === "checksFailed");
		assert.deepEqual(
			event.checks.map((check) => [check.name, check.url]),
			[["CI / test", "https://github.com/acme/shop/actions/runs/1/job/test"]],
		);
	});

	it("tells all checks passed once per head commit", () => {
		const running: Now = { checks: [ghCheck("build", "pass"), ghCheck("test", "running")] };
		const passed: Now = { checks: [ghCheck("build", "pass"), ghCheck("test", "pass"), ghCheck("docs", "skipped")] };
		const first = diffWatch(firstSeen(snapshot(running)), snapshot(passed), QUIET);
		assert.deepEqual(kinds(first.events), ["checksPassed"]);
		assert.ok(first.events[0]?.kind === "checksPassed" && first.events[0].total === 3);
		assert.deepEqual(diffWatch(first.seen, snapshot(passed), QUIET).events, [], "told once");
		// A new push: its checks run again and finish again.
		const pushed = diffWatch(first.seen, snapshot({ ...running, head: "sha2" }), QUIET);
		assert.deepEqual(pushed.events, []);
		assert.deepEqual(kinds(diffWatch(pushed.seen, snapshot({ ...passed, head: "sha2" }), QUIET).events), [
			"checksPassed",
		]);
	});

	it("tells all checks finished with failures as one event, not also as a failed check", () => {
		const events = eventsOf(
			{ checks: [ghCheck("build", "running"), ghCheck("test", "running")] },
			{ checks: [ghCheck("build", "pass"), ghCheck("test", "fail")] },
		);
		assert.deepEqual(kinds(events), ["checksFinishedFailing"]);
		assert.ok(events[0]?.kind === "checksFinishedFailing");
		assert.deepEqual(
			events[0].failed.map((check) => check.name),
			["CI / test"],
		);
	});

	it("tells nothing about checks that had finished when the watch started", () => {
		const done: Now = { checks: [ghCheck("build", "fail")] };
		assert.deepEqual(eventsOf(done, done), []);
	});

	it("tells a check failing again on a new head commit", () => {
		const seen = firstSeen(snapshot({ checks: [ghCheck("a", "fail"), ghCheck("b", "running")] }));
		const events = diffWatch(
			seen,
			snapshot({ head: "sha2", checks: [ghCheck("a", "fail"), ghCheck("b", "running")] }),
			QUIET,
		).events;
		assert.deepEqual(kinds(events), ["checksFailed"]);
	});

	it("tells each new review, review thread, reply and comment, and none that were there at the start", () => {
		const before: Now = {
			reviews: [ghReview("r1", "ann", "APPROVED", "ok")],
			threads: [ghThread("t1", { path: "a.ts", line: 4 }, [ghComment("c1", "cyd", "Why?")])],
			comments: [ghComment("c2", "dan", "old")],
		};
		const after: Now = {
			reviews: [ghReview("r1", "ann", "APPROVED", "ok"), ghReview("r2", "bob", "CHANGES_REQUESTED", "Split it.")],
			threads: [
				ghThread("t1", { path: "a.ts", line: 4 }, [ghComment("c1", "cyd", "Why?"), ghComment("c4", "cyd", "Ping")]),
				ghThread("t2", { path: "b.ts", line: 9 }, [ghComment("c5", "eve", `Rename${" this".repeat(80)}`)]),
			],
			comments: [ghComment("c2", "dan", "old"), ghComment("c6", "dan", "new")],
		};
		const events = eventsOf(before, after);
		assert.deepEqual(
			events.map((event) =>
				event.kind === "item" ? [event.item.kind, event.item.author, event.item.where] : event.kind,
			),
			// As gh answers them: reviews, then each thread's comments, then the conversation's comments.
			[
				["review", "bob", ""],
				["reply", "cyd", "a.ts:4"],
				["thread", "eve", "b.ts:9"],
				["comment", "dan", ""],
			],
		);
		const thread = events.find((event) => event.kind === "item" && event.item.kind === "thread");
		assert.ok(thread?.kind === "item" && thread.item.excerpt.length === 200);
	});

	it("never tells the signed-in gh user's own comments, nor a resolved thread's", () => {
		const events = eventsOf(
			{ viewer: "me" },
			{
				viewer: "me",
				comments: [ghComment("c1", "me", "Fixed in abc.")],
				threads: [
					ghThread("t1", { path: "a.ts", line: 1 }, [ghComment("c2", "me", "Done")]),
					ghThread("t2", { path: "a.ts", line: 2 }, [ghComment("c3", "ann", "nit")], { resolved: true }),
				],
			},
		);
		assert.deepEqual(events, []);
	});

	it("keeps the viewer it saw when the details answer none", () => {
		const seen: Seen = { ...firstSeen(snapshot({})), viewer: "me" };
		const after = { ...snapshot({ comments: [ghComment("c1", "me", "mine")] }), viewer: null };
		assert.deepEqual(diffWatch(seen, after, QUIET).events, []);
	});

	it("tells conflicts and a branch behind its base, each once", () => {
		const first = diffWatch(
			firstSeen(snapshot({})),
			snapshot({ mergeable: "CONFLICTING", mergeState: "DIRTY" }),
			QUIET,
		);
		assert.deepEqual(kinds(first.events), ["conflicting"]);
		assert.deepEqual(diffWatch(first.seen, snapshot({ mergeable: "CONFLICTING" }), QUIET).events, []);
		assert.deepEqual(kinds(eventsOf({}, { mergeState: "BEHIND" })), ["behind"]);
	});

	it("tells a merge or a close, and ends the watch", () => {
		const merged = diffWatch(firstSeen(snapshot({})), snapshot({ state: "MERGED" }), QUIET);
		assert.deepEqual(kinds(merged.events), ["ended"]);
		assert.ok(merged.ended && merged.events[0]?.kind === "ended" && merged.events[0].merged);
		const closed = diffWatch(firstSeen(snapshot({})), snapshot({ state: "CLOSED" }), QUIET);
		assert.ok(closed.ended && closed.events[0]?.kind === "ended" && !closed.events[0].merged);
	});

	it(`stops waking for comments after ${COMMENT_WAKES_MAX} comment-only wakes in a row; other news resets the count`, () => {
		let seen = firstSeen(snapshot({}));
		let guard = QUIET;
		const comments: ReturnType<typeof ghComment>[] = [];
		for (let wake = 1; wake <= COMMENT_WAKES_MAX; wake++) {
			comments.push(ghComment(`c${wake}`, "ann", `comment ${wake}`));
			const diff = diffWatch(seen, snapshot({ comments }), guard);
			assert.deepEqual(kinds(diff.events), ["item"], `wake ${wake}`);
			({ seen, guard } = diff);
		}
		assert.deepEqual(guard, { commentWakes: COMMENT_WAKES_MAX, muted: false });
		comments.push(ghComment("c11", "ann", "one too many"));
		const muted = diffWatch(seen, snapshot({ comments }), guard);
		assert.deepEqual(muted.events, []);
		assert.deepEqual(muted.guard, { commentWakes: COMMENT_WAKES_MAX, muted: true });
		// Muted: comments are seen, never told; other news still is.
		comments.push(ghComment("c12", "ann", "and more"));
		const later = diffWatch(muted.seen, snapshot({ comments, state: "MERGED" }), muted.guard);
		assert.deepEqual(kinds(later.events), ["ended"]);
		// Before muting, a wake with other news resets the count.
		const mixed = diffWatch(
			firstSeen(snapshot({})),
			snapshot({ comments: [ghComment("x", "ann", "hi")], mergeState: "BEHIND" }),
			{ commentWakes: 7, muted: false },
		);
		assert.deepEqual(kinds(mixed.events), ["behind", "item"]);
		assert.equal(mixed.guard.commentWakes, 0);
	});
});

describe("wakeText", () => {
	it("lists each pull request's news and ends with the closing instructions", () => {
		const events = eventsOf(
			{ checks: [ghCheck("test", "running")] },
			{ checks: [ghCheck("test", "fail")], comments: [ghComment("c1", "ann", "Please look")] },
		);
		const text = wakeText([
			{ repository: "acme/shop", number: 123, title: "Pane", url: "https://github.com/acme/shop/pull/123", events },
		]);
		assert.ok(
			text.startsWith('<github-watch>\nPull request acme/shop#123 "Pane" (https://github.com/acme/shop/pull/123):'),
		);
		assert.match(
			text,
			/- All 1 checks finished; 1 failed: CI \/ test \(https:\/\/github.com\/acme\/shop\/actions\/runs\/1\/job\/test\)\./,
		);
		assert.match(text, /- New comment by ann: "Please look" https:\/\/github.com\/acme\/shop\/pull\/123#c1/);
		assert.ok(text.endsWith(WAKE_CLOSING));
		assert.match(WAKE_CLOSING, /end your turn/);
		assert.match(WAKE_CLOSING, /atlas__github__tools__unwatch/);
		assert.match(WAKE_CLOSING, /Do not start another watch/);
	});

	it("names a delivery by its events: the same news, the same id", () => {
		const events = eventsOf({}, { mergeState: "BEHIND" });
		const id = wakeRequestId([{ watch: "w1", events }]);
		assert.equal(id, wakeRequestId([{ watch: "w1", events: [...events] }]));
		assert.notEqual(id, wakeRequestId([{ watch: "w2", events }]));
		assert.ok(id.length <= 200);
	});
});
