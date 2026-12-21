// The plugin's store on the server (`WorktreeStore`): every worktree the plugin made (table `worktrees`: its session,
// machine, repository, path, branch, base, when, the folder the session worked in before, and the places above its
// session then, so a place lists those made below it; written before git makes it and `ready` once it is made, so one
// cut off is known), and what it did at each session's start (table `starts`, one row per session: being made, made, refused;
// what makes a start happen once). It checks no caller: `SessionWorktree` and the place kind do. Version 1 each; a
// change of a column is a new version with a migration and a test that opens a store version 1 wrote.

import {
	and,
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	json,
	method,
	obj,
	type P4Principal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/p4/v1";
import { REFUSALS, type Refusal, Start, Worktree, WorktreeId } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";

/** The places above a session when its worktree was made, its parent first. */
const Above = arr(str());

/**
 * A worktree as the store keeps it: the public `Worktree`, the folder its session worked in before (`home`), the places
 * above its session, whether git made it whole (`ready`; every reader but `unfinished` sees only those), and whether
 * its make makes its branch too (`newBranch`).
 */
export const WorktreeRecord = obj({
	worktree: WorktreeId,
	session: SessionId,
	machine: str(),
	repository: str(),
	path: str(),
	branch: str(),
	base: str(),
	note: str(),
	made: bool(),
	createdAt: EpochMs,
	home: str(),
	above: Above,
	ready: bool(),
	newBranch: bool(),
});

/** A worktree as the store keeps it (see `WorktreeRecord`). */
export type WorktreeRecord = Static<typeof WorktreeRecord>;

/** What a new worktree's row holds (its id and time the store gives). */
const NewWorktree = obj({
	session: SessionId,
	machine: str(),
	repository: str(),
	path: str(),
	branch: str(),
	base: str(),
	note: str(),
	made: bool(),
	home: str(),
	above: Above,
	newBranch: bool(),
});

/** Every worktree and every session's start; their named queries and every write. */
export const WorktreeStore = worktreesPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Session `session`'s worktrees, oldest first. */
		worktrees: queries(Worktree, { ofSession: obj({ session: SessionId }) }),
		/** Session `session`'s start, a row or none. */
		starts: queries(Start, { ofSession: obj({ session: SessionId }) }),
		/** Session `session`'s start now (`none`: nothing done). */
		start: method(obj({ session: SessionId }), Start),
		/** Session `session`'s start: being made, made or refused. */
		settle: method(obj({ session: SessionId, start: Start })),
		/** A new worktree's row, before git makes it (not `ready`). */
		add: method(NewWorktree, WorktreeId),
		/** Git made worktree `worktree`. */
		finish: method(obj({ worktree: WorktreeId }), Worktree),
		/** The makes in `repository` on `machine` that never ended. */
		unfinished: method(obj({ machine: str(), repository: str() }), arr(WorktreeRecord)),
		/** Every worktree with the places above it, oldest first (tens: a place's list reads them). */
		all: method(obj({}), arr(WorktreeRecord)),
		/** Forgets worktree `worktree` (its row only). Safe to repeat. */
		forget: method(obj({ worktree: WorktreeId })),
	},
});

/** One row per worktree. Index `by_session`: a session's worktrees in the order they were made. */
const Worktrees = worktreesPlugin.table("worktrees", {
	version: 1,
	columns: {
		worktree: str<WorktreeId>(),
		session: SessionId,
		machine: str(),
		repository: str(),
		path: str(),
		branch: str(),
		base: str(),
		note: str(),
		made: bool(),
		createdAt: EpochMs,
		home: str(),
		above: json(Above, { version: 1 }),
		ready: bool(),
		newBranch: bool(),
	},
	key: ["worktree"],
	indexes: { by_session: ["session", "createdAt"] },
});

/** One row per session whose start the plugin handled: being made, made (`worktree`), refused (`reason`, `detail`). */
const Starts = worktreesPlugin.table("starts", {
	version: 1,
	columns: {
		session: SessionId,
		state: str(),
		worktree: str(),
		reason: str(),
		detail: str(),
		at: EpochMs,
	},
	key: ["session"],
});

/** A stored worktree as people and agents see it. */
export function publicOf(row: WorktreeRecord): Worktree {
	return {
		worktree: row.worktree,
		session: row.session,
		machine: row.machine,
		repository: row.repository,
		path: row.path,
		branch: row.branch,
		base: row.base,
		note: row.note,
		made: row.made,
		createdAt: row.createdAt,
	};
}

/** The columns `publicOf` reads. */
const PUBLIC_READS = [
	"worktree",
	"session",
	"machine",
	"repository",
	"path",
	"branch",
	"base",
	"note",
	"made",
	"createdAt",
] as const;

/** Whether `text` is one of the refusals (a stored row's, written from one). */
function refusalOf(text: string): Refusal {
	return (REFUSALS as readonly string[]).includes(text) ? (text as Refusal) : "failed";
}

/** A stored start as people and agents see it. */
function startOf(row: {
	readonly state: string;
	readonly worktree: string;
	readonly reason: string;
	readonly detail: string;
}): Start {
	switch (row.state) {
		case "making":
			return { kind: "making" };
		case "made":
			return { kind: "made", worktree: row.worktree as WorktreeId };
		default:
			return { kind: "refused", reason: refusalOf(row.reason), detail: row.detail };
	}
}

/** A start's columns. */
function columnsOf(start: Start): { state: string; worktree: string; reason: string; detail: string } {
	switch (start.kind) {
		case "none": // Never written: a session with nothing done has no row.
		case "making":
			return { state: "making", worktree: "", reason: "", detail: "" };
		case "made":
			return { state: "made", worktree: start.worktree, reason: "", detail: "" };
		case "refused":
			return { state: "refused", worktree: "", reason: start.reason, detail: start.detail };
	}
}

/** Serves `WorktreeStore` on `host`. */
export function serveStore(host: FacetHost<P4Principal>): void {
	host.serve(WorktreeStore, (_params, self) => {
		const worktrees = self.table(Worktrees);
		const starts = self.table(Starts);
		// Index `by_session`: the session fixed, then `createdAt`.
		const worktreesOf = ({ session }: { session: SessionId }) =>
			query(Worktrees)
				.where((w) => and(eq(w.session, session), eq(w.ready, true)))
				.orderBy((w) => w.createdAt, "asc");
		// The key: one row or none.
		const startsOf = ({ session }: { session: SessionId }) => query(Starts).where((s) => eq(s.session, session));
		/** Every row, oldest first. */
		const allRows = async (tx: Tx) => {
			const found: WorktreeRecord[] = [];
			for await (const row of tx.rows(worktrees, query(Worktrees))) found.push(row);
			return found.sort((a, b) => a.createdAt - b.createdAt);
		};
		return {
			worktrees: self.queries(worktrees, { map: publicOf, reads: [...PUBLIC_READS] }, { ofSession: worktreesOf }),
			starts: self.queries(
				starts,
				{ map: startOf, reads: ["state", "worktree", "reason", "detail"] },
				{ ofSession: startsOf },
			),
			start: ({ session }, ctx) =>
				self.tx(async (tx) => {
					const there = await tx.get(starts, { session });
					return there === undefined ? { kind: "none" as const } : startOf(there);
				}, ctx),
			settle: ({ session, start }, ctx) =>
				self.tx(async (tx) => {
					tx.put(starts, { session, ...columnsOf(start), at: epochNow() });
					return null;
				}, ctx),
			add: (input, ctx) =>
				self.tx(async (tx) => {
					const row = { ...input, worktree: uuidv7() as WorktreeId, createdAt: epochNow(), ready: false };
					tx.put(worktrees, row);
					return row.worktree;
				}, ctx),
			finish: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					const row = await tx.get(worktrees, { worktree });
					if (row === undefined) throw new Error(`worktrees: no row ${worktree}`);
					tx.put(worktrees, { ...row, ready: true });
					return publicOf(row);
				}, ctx),
			unfinished: ({ machine, repository }, ctx) =>
				self.tx(
					async (tx) =>
						(await allRows(tx)).filter(
							(row) => !row.ready && row.machine === machine && row.repository === repository,
						),
					ctx,
				),
			all: (_args, ctx) => self.tx(async (tx) => (await allRows(tx)).filter((row) => row.ready), ctx),
			forget: ({ worktree }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(worktrees, { worktree })) !== undefined) tx.delete(worktrees, { worktree });
					return null;
				}, ctx),
		};
	});
}
