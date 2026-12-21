// The pull request memory on the server (`PrMemory`): the pull request each read found where a session works, one row
// per (session, machine, folder), so a person finds a session by its pull request without asking GitHub. A read of the
// pane or the chip, and a watch started for the branch, write its row (`remember`); a read saying the branch has no
// pull request drops it (`forget`); the watch loop's reads refresh the rows of the pull request it watches (`refresh`);
// a session removed for good loses its rows (`forgetSession`, from `SessionRemoved`). It checks no caller: the server
// writes it after its own checks, and `PullRequestFinder` checks each answer's session. Table version 1; a change of a
// column is a new version with a migration and a test that opens a table version 1 wrote.

import {
	arr,
	EpochMs,
	eq,
	type FacetHost,
	int,
	method,
	obj,
	type P4Principal,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
} from "@earendil-works/p4/v1";
import { ChecksMark, PrState } from "./contract.ts";
import { githubPlugin } from "./plugin.ts";
import { matching } from "./pr-match.ts";

/** A remembered pull request: where it was read (session, machine, folder), what it is, and when it was read. */
export const RememberedPr = obj({
	session: SessionId,
	machine: str(),
	folder: str(),
	repository: str(),
	number: int(),
	title: str(),
	head: str(),
	state: PrState,
	checks: ChecksMark,
	url: str(),
	readAt: EpochMs,
});

/** A remembered pull request (see `RememberedPr`). */
export type RememberedPr = Static<typeof RememberedPr>;

/** Where a session works: a row's key. */
const At = obj({ session: SessionId, machine: str(), folder: str() });

/** Every session's remembered pull requests, and every write. */
export const PrMemory = githubPlugin.local("pr-memory", {
	version: 1,
	params: {},
	members: {
		/** The pull request read where `session` works at `machine` and `folder` now (replacing what was there). */
		remember: method(RememberedPr),
		/** The branch at that place has no pull request (any more): its row goes. Safe to repeat. */
		forget: method(At),
		/**
		 * Pull request `number` of `repository` read again for `session` (a watch's read): its rows in that session take
		 * what was read. Makes no row.
		 */
		refresh: method(
			obj({
				session: SessionId,
				repository: str(),
				number: int(),
				title: str(),
				head: str(),
				state: PrState,
				checks: ChecksMark,
				readAt: EpochMs,
			}),
		),
		/** Session `session` was removed for good: its rows go. Safe to repeat. */
		forgetSession: method(obj({ session: SessionId })),
		/** The rows `query` matches with their scores, best first, one per session and pull request (`matching`). */
		matching: method(obj({ query: str() }), arr(obj({ row: RememberedPr, score: int() }))),
	},
});

/** One row per place a session works at. */
const Remembered = githubPlugin.table("pull-requests", {
	version: 1,
	columns: {
		session: SessionId,
		machine: str(),
		folder: str(),
		repository: str(),
		number: int(),
		title: str(),
		head: str(),
		// Only this file writes them, each a `PrState` and a `ChecksMark`.
		state: str<Static<typeof PrState>>(),
		checks: str<Static<typeof ChecksMark>>(),
		url: str(),
		readAt: EpochMs,
	},
	key: ["session", "machine", "folder"],
});

/** Serves `PrMemory` on `host`. */
export function servePrMemory(host: FacetHost<P4Principal>): void {
	host.serve(PrMemory, (_params, self) => {
		const table = self.table(Remembered);
		/** The rows of `session` (the key's start). */
		const rowsOf = async (tx: Tx, session: SessionId) => {
			const found: RememberedPr[] = [];
			for await (const row of tx.rows(
				table,
				query(Remembered).where((r) => eq(r.session, session)),
			))
				found.push(row);
			return found;
		};
		return {
			remember: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(table, row);
					return null;
				}, ctx),
			forget: (at, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(table, at)) !== undefined) tx.delete(table, at);
					return null;
				}, ctx),
			refresh: ({ session, repository, number, ...read }, ctx) =>
				self.tx(async (tx) => {
					for (const row of await rowsOf(tx, session)) {
						if (row.repository !== repository || row.number !== number) continue;
						tx.update(table, { session, machine: row.machine, folder: row.folder }, read);
					}
					return null;
				}, ctx),
			forgetSession: ({ session }, ctx) =>
				self.tx(async (tx) => {
					for (const row of await rowsOf(tx, session))
						tx.delete(table, { session, machine: row.machine, folder: row.folder });
					return null;
				}, ctx),
			// Every row (a Pi's sessions with pull requests: hundreds at most), matched here.
			matching: ({ query: asked }, ctx) =>
				self.tx(async (tx) => {
					const rows: RememberedPr[] = [];
					for await (const row of tx.rows(table, query(Remembered))) rows.push(row);
					return matching(rows, asked);
				}, ctx),
		};
	});
}
