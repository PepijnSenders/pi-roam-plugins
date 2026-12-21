// The watch loop's work, apart from Pi Roam: while any watch is there, a tick every minute reads each watch that is due,
// one at a time (gh on its machine), compares it with what it saw (`diffWatch`), and tells each session its news in
// one message; then it stores what it saw, or stops the watch (merged or closed, or the session's work ended). A watch
// whose reads failed 3 times in a row is read every 5 minutes until one succeeds. With no watch left it returns: no
// polling. Everything it touches comes in `LoopDeps`, so the tests run it on a fake clock and a fake table.

import type { WatchRecord } from "./store.ts";
import {
	type CommentGuard,
	type Diff,
	diffWatch,
	type Snapshot,
	type WatchNews,
	wakeRequestId,
	wakeText,
} from "./watch-diff.ts";

/** How often the loop ticks while any watch is there. */
export const TICK_MS = 60_000;

/** How often a watch whose reads keep failing is read. */
export const SLOW_MS = 5 * 60_000;

/** Failed reads in a row after which a watch is read every `SLOW_MS`. */
export const FAILURES_SLOW = 3;

/** A tick reads a watch due within this much of now (a tick runs a little after the one before plus `TICK_MS`). */
const DUE_SLACK_MS = 5_000;

/** A watch's read: gh's answer, or why it failed (`problem`: a read's empty state's kind or `failed`; gh's words). */
export type WatchRead =
	| { readonly kind: "read"; readonly snapshot: Snapshot }
	| { readonly kind: "failed"; readonly problem: string; readonly detail: string }
	/** The session or its machine is gone for good: the watch stops. */
	| { readonly kind: "gone" };

/** A delivery: placed, refused for good (the session's work ended: the watches stop), or failed (tried next tick). */
export type Sent = "sent" | "ended" | "failed";

/** What the loop works with. */
export type LoopDeps = {
	readonly now: () => number;
	/** Waits `ms` (rejects when the loop must stop). */
	readonly sleep: (ms: number) => Promise<void>;
	readonly list: () => Promise<readonly WatchRecord[]>;
	readonly update: (update: WatchUpdate) => Promise<void>;
	readonly remove: (watch: Pick<WatchRecord, "session" | "watch">) => Promise<void>;
	readonly read: (watch: WatchRecord) => Promise<WatchRead>;
	readonly send: (
		session: WatchRecord["session"],
		conversation: string,
		text: string,
		requestId: string,
	) => Promise<Sent>;
	readonly report: (what: string, error: unknown) => void;
};

/** What the loop writes back for a watch. */
export type WatchUpdate = {
	readonly session: WatchRecord["session"];
	readonly watch: WatchRecord["watch"];
	readonly title?: string;
	readonly seen?: WatchRecord["seen"];
	readonly failures: number;
	readonly nextAt: WatchRecord["nextAt"];
	readonly commentWakes: number;
	readonly muted: boolean;
	readonly problem: string;
	readonly detail: string;
};

/** Ticks while any watch is there; returns once none is left. */
export async function runWhileWatched(deps: LoopDeps): Promise<void> {
	for (;;) {
		const watches = await deps.list();
		if (watches.length === 0) return;
		await tick(deps, watches);
		await deps.sleep(TICK_MS);
	}
}

/** A watch read this tick and what its comparison found. */
type Compared = { readonly row: WatchRecord; readonly diff: Diff; readonly snapshot: Snapshot };

/** One tick over `watches` (see the file's head). */
export async function tick(deps: LoopDeps, watches: readonly WatchRecord[]): Promise<void> {
	const now = deps.now();
	const bySession = new Map<string, Compared[]>();
	for (const row of watches) {
		if (row.nextAt > now + DUE_SLACK_MS) continue;
		let read: WatchRead;
		try {
			read = await deps.read(row);
		} catch (error) {
			read = { kind: "failed", problem: "failed", detail: String(error instanceof Error ? error.message : error) };
		}
		if (read.kind === "gone") {
			await deps.remove({ session: row.session, watch: row.watch });
			continue;
		}
		if (read.kind === "failed") {
			await saveFailure(deps, row, read, now);
			continue;
		}
		const guard: CommentGuard = { commentWakes: row.commentWakes, muted: row.muted };
		const diff = diffWatch(row.seen, read.snapshot, guard);
		const compared = { row, diff, snapshot: read.snapshot };
		const list = bySession.get(row.session);
		if (list === undefined) bySession.set(row.session, [compared]);
		else list.push(compared);
	}
	for (const compared of bySession.values()) await tell(deps, compared, now);
}

/** Stores a failed read: one more in a row; from `FAILURES_SLOW` on, the next read in `SLOW_MS`. */
async function saveFailure(
	deps: LoopDeps,
	row: WatchRecord,
	read: Extract<WatchRead, { kind: "failed" }>,
	now: number,
): Promise<void> {
	const failures = row.failures + 1;
	await deps.update({
		session: row.session,
		watch: row.watch,
		failures,
		nextAt: at(now + (failures >= FAILURES_SLOW ? SLOW_MS : TICK_MS)),
		commentWakes: row.commentWakes,
		muted: row.muted,
		problem: read.problem,
		detail: read.detail.slice(0, 500),
	});
}

/** A time as the store keeps it. */
function at(ms: number): WatchRecord["nextAt"] {
	return ms as WatchRecord["nextAt"];
}

/** Tells one session the news of its watches read this tick, then stores what each saw or stops it. */
async function tell(deps: LoopDeps, compared: readonly Compared[], now: number): Promise<void> {
	const news = compared.filter((each) => each.diff.events.length > 0);
	let sent: Sent = "sent";
	if (news.length > 0) {
		const first = news[0]!.row;
		const told: WatchNews[] = news.map(({ row, diff, snapshot }) => ({
			repository: row.repository,
			number: row.number,
			title: snapshot.pr.title,
			url: snapshot.pr.url,
			events: diff.events,
		}));
		const requestId = wakeRequestId(news.map(({ row, diff }) => ({ watch: row.watch, events: diff.events })));
		try {
			// One message to the conversation the oldest watch with news tells (a session's watches usually tell one).
			sent = await deps.send(first.session, first.conversation, wakeText(told), requestId);
		} catch (error) {
			deps.report(`github: telling session ${first.session} its watches' news`, error);
			sent = "failed";
		}
	}
	for (const { row, diff, snapshot } of compared) {
		const hadNews = diff.events.length > 0;
		if (sent === "ended" || (sent === "sent" && diff.ended)) {
			await deps.remove({ session: row.session, watch: row.watch });
			continue;
		}
		// News not delivered is compared again next tick: what was seen stays as it was.
		const keep = hadNews && sent === "failed";
		await deps.update({
			session: row.session,
			watch: row.watch,
			title: snapshot.pr.title,
			...(keep ? {} : { seen: diff.seen }),
			failures: 0,
			nextAt: at(now + TICK_MS),
			commentWakes: keep ? row.commentWakes : diff.guard.commentWakes,
			muted: keep ? row.muted : diff.guard.muted,
			problem: "",
			detail: "",
		});
	}
}
