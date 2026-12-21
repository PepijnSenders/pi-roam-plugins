// The watch store on the server (`WatchStore`): every session's watched pull requests, keyed by (session, watch), each
// with what it saw last (`Seen`) and how its reads fare. It checks no caller: `PullRequest` admits them, the loop
// (`watcher.ts`) runs as the server. Version 1; a change of a column or of `Seen` is a new version with a migration and
// a test that opens a store version 1 wrote.

import {
	arr,
	bool,
	EpochMs,
	epochNow,
	eq,
	type FacetHost,
	int,
	json,
	method,
	obj,
	opt,
	type P4Principal,
	queries,
	query,
	SessionId,
	type Static,
	str,
	type Tx,
	uuidv7,
} from "@earendil-works/p4/v1";
import { Watch, WatchId } from "./contract.ts";
import { githubPlugin } from "./plugin.ts";
import { Seen } from "./watch-diff.ts";

/** A watch as the loop reads and writes it: the public `Watch` with where it reads and what it saw. */
export const WatchRecord = obj({
	session: SessionId,
	watch: WatchId,
	conversation: str(),
	machine: str(),
	folder: str(),
	repository: str(),
	number: int(),
	title: str(),
	url: str(),
	startedAt: EpochMs,
	seen: Seen,
	failures: int(),
	nextAt: EpochMs,
	commentWakes: int(),
	muted: bool(),
	problem: str(),
	detail: str(),
});

/** A watch as the loop reads and writes it (see `WatchRecord`). */
export type WatchRecord = Static<typeof WatchRecord>;

/** What the loop writes back after a read: the watch's state now. */
const WatchUpdate = obj({
	session: SessionId,
	watch: WatchId,
	title: opt(str()),
	seen: opt(Seen),
	failures: int(),
	nextAt: EpochMs,
	commentWakes: int(),
	muted: bool(),
	problem: str(),
	detail: str(),
});

/** Every session's watches; their named queries and every write. */
export const WatchStore = githubPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** Session `session`'s watches, oldest first; `all`: every watch (the loop's: whether any is there). */
		watches: queries(Watch, { ofSession: obj({ session: SessionId }), all: obj({}) }),
		/**
		 * A new watch of pull request `number` of `repository` in `session`; the one there already when the session
		 * watches it (`already`), left as it is.
		 */
		add: method(
			obj({
				session: SessionId,
				conversation: str(),
				machine: str(),
				folder: str(),
				repository: str(),
				number: int(),
				title: str(),
				url: str(),
				seen: Seen,
				nextAt: EpochMs,
			}),
			obj({ watch: Watch, already: bool() }),
		),
		/** Session `session`'s watches now, oldest first. */
		ofSession: method(obj({ session: SessionId }), arr(Watch)),
		/** Every watch with what it saw, oldest first (tens: the loop reads them each tick). */
		list: method(obj({}), arr(WatchRecord)),
		/** A watch's state after a read; nothing for one stopped meanwhile. */
		update: method(WatchUpdate),
		/**
		 * Stops watches of `session`: `watch`, or those of pull request `number`, or those told to `conversation`, or
		 * every one; answers how many. Safe to repeat.
		 */
		remove: method(
			obj({ session: SessionId, watch: opt(WatchId), number: opt(int()), conversation: opt(str()) }),
			obj({ stopped: int() }),
		),
	},
});

/** One row per watch. Index `by_time`: a session's watches in the order they started. */
const Watches = githubPlugin.table("watches", {
	version: 1,
	columns: {
		session: SessionId,
		watch: str<WatchId>(),
		conversation: str(),
		machine: str(),
		folder: str(),
		repository: str(),
		number: int(),
		title: str(),
		url: str(),
		startedAt: EpochMs,
		seen: json(Seen, { version: 1 }),
		failures: int(),
		nextAt: EpochMs,
		commentWakes: int(),
		muted: bool(),
		problem: str(),
		detail: str(),
	},
	key: ["session", "watch"],
	indexes: { by_time: ["session", "startedAt"] },
});

/** A stored row as people and agents see it. */
function publicOf(row: {
	readonly watch: WatchId;
	readonly conversation: string;
	readonly repository: string;
	readonly number: number;
	readonly title: string;
	readonly url: string;
	readonly startedAt: EpochMs;
	readonly failures: number;
	readonly problem: string;
	readonly detail: string;
	readonly muted: boolean;
}): Watch {
	return {
		watch: row.watch,
		conversation: row.conversation,
		repository: row.repository,
		number: row.number,
		title: row.title,
		url: row.url === "" ? null : row.url,
		startedAt: row.startedAt,
		failures: row.failures,
		problem: row.problem,
		detail: row.detail,
		muted: row.muted,
	};
}

/** The columns `publicOf` reads. */
const PUBLIC_READS = [
	"watch",
	"conversation",
	"repository",
	"number",
	"title",
	"url",
	"startedAt",
	"failures",
	"problem",
	"detail",
	"muted",
] as const;

/** Serves `WatchStore` on `host`. */
export function serveStore(host: FacetHost<P4Principal>): void {
	host.serve(WatchStore, (_params, self) => {
		const watches = self.table(Watches);
		// Index `by_time`: the session fixed, then `startedAt`.
		const ofSession = ({ session }: { session: SessionId }) =>
			query(Watches)
				.where((w) => eq(w.session, session))
				.orderBy((w) => w.startedAt, "asc");
		// The key's order: every watch (tens).
		const all = (_args: Record<never, never>) => query(Watches);
		/** The watches of `session`, oldest first. */
		const rowsOf = async (tx: Tx, session: SessionId) => {
			const found = [];
			for await (const row of tx.rows(watches, ofSession({ session }))) found.push(row);
			return found;
		};
		return {
			watches: self.queries(watches, { map: publicOf, reads: [...PUBLIC_READS] }, { ofSession, all }),
			add: ({ session, ...input }, ctx) =>
				self.tx(async (tx) => {
					const there = (await rowsOf(tx, session)).find(
						(row) => row.repository === input.repository && row.number === input.number,
					);
					if (there !== undefined) return { watch: publicOf(there), already: true };
					const row = {
						session,
						watch: uuidv7() as WatchId,
						...input,
						startedAt: epochNow(),
						failures: 0,
						commentWakes: 0,
						muted: false,
						problem: "",
						detail: "",
					};
					tx.put(watches, row);
					return { watch: publicOf(row), already: false };
				}, ctx),
			ofSession: ({ session }, ctx) => self.tx(async (tx) => (await rowsOf(tx, session)).map(publicOf), ctx),
			list: (_args, ctx) =>
				self.tx(async (tx) => {
					const found: WatchRecord[] = [];
					for await (const row of tx.rows(watches, all({}))) found.push(row);
					return found.sort((a, b) => a.startedAt - b.startedAt);
				}, ctx),
			update: ({ session, watch, title, seen, ...state }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(watches, { session, watch })) === undefined) return null;
					tx.update(
						watches,
						{ session, watch },
						{
							...state,
							...(title === undefined ? {} : { title }),
							...(seen === undefined ? {} : { seen }),
						},
					);
					return null;
				}, ctx),
			remove: ({ session, watch, number, conversation }, ctx) =>
				self.tx(async (tx) => {
					const gone = (await rowsOf(tx, session)).filter(
						(row) =>
							(watch === undefined || row.watch === watch) &&
							(number === undefined || row.number === number) &&
							(conversation === undefined || row.conversation === conversation),
					);
					for (const row of gone) tx.delete(watches, { session, watch: row.watch });
					return { stopped: gone.length };
				}, ctx),
		};
	});
}
