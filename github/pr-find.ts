// `PullRequestFinder` on the server: a person's find of a session by its pull request. It matches the remembered pull
// requests (`PrMemory`), then answers each only where the person may read its session now, as the session search does
// (`pi.search`'s `session-search.ts`): Read on the session's agent thing through `SessionAccess`, checked again while
// the session's name is read (`Locate`), at every find, nothing cached across finds. It asks GitHub nothing and starts
// no worker.

import {
	allow,
	type Ctx,
	callerKeyOf,
	constant,
	deny,
	type FacetHost,
	isChordError,
	Locate,
	NOT_ASKED,
	type P4Principal,
	type PersonId,
	type Reference,
	type SessionId,
	type ThingId,
} from "@earendil-works/p4/v1";
import { SessionAccess } from "@earendil-works/p4/v1/server";
import { FIND_MAX, type FoundPullRequest, PullRequestFinder } from "./contract.ts";
import { messages } from "./messages.ts";
import { PrMemory } from "./pr-memory.ts";

/** How many sessions are checked at once. */
const ACCESS_BATCH = 16;

/** Serves `PullRequestFinder` on `host`: for people; no method takes a caller or a session from the wire. */
export function servePullRequestFinder(host: FacetHost<P4Principal>): void {
	host.serve(
		PullRequestFinder,
		(_params, _principal, { person }, self) => {
			const memory = self.get(PrMemory, {});
			return { find: ({ query }, ctx) => find(memory, person, query, ctx) };
		},
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "person"
						? allow({ person: principal.person })
						: deny("github: people only", messages.message("peopleOnly")),
				),
		},
	);
}

/** The remembered pull requests `query` matches, best first, those whose session `person` may read now; `FIND_MAX`. */
async function find(
	memory: Reference<typeof PrMemory>,
	person: PersonId,
	query: string,
	ctx: Ctx<P4Principal>,
): Promise<FoundPullRequest[]> {
	const candidates = await memory.matching({ query }, ctx);
	/** Each session checked so far: its name now, or `null` where the person may not read it. */
	const names = new Map<SessionId, string | null>();
	const found: FoundPullRequest[] = [];
	for (let at = 0; at < candidates.length && found.length < FIND_MAX; at += ACCESS_BATCH) {
		ctx.abortSignal?.throwIfAborted();
		const batch = candidates.slice(at, at + ACCESS_BATCH);
		const unchecked = [...new Set(batch.map(({ row }) => row.session))].filter((session) => !names.has(session));
		const named = await Promise.all(unchecked.map((session) => readableName(person, session, ctx)));
		for (const [i, name] of named.entries()) names.set(unchecked[i]!, name);
		for (const { row, score } of batch) {
			const sessionName = names.get(row.session);
			if (sessionName === null || sessionName === undefined || found.length >= FIND_MAX) continue;
			found.push({
				session: row.session,
				sessionName,
				repository: row.repository,
				number: row.number,
				title: row.title,
				head: row.head,
				state: row.state,
				checks: row.checks,
				url: row.url === "" ? null : row.url,
				readAt: row.readAt,
				score,
			});
		}
	}
	return found;
}

/** Session `session`'s name, where `person` may read it now (Read on its agent thing, live); else `null`. */
async function readableName(person: PersonId, session: SessionId, ctx: Ctx<P4Principal>): Promise<string | null> {
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKeyOf({ kind: "person", person }) });
	try {
		const given = hasRead(access);
		if (given === null) return null;
		const located = await locateSession(session, given.agentThing, ctx);
		// Read again after the wait: a role taken away meanwhile answers nothing.
		if (located === null || hasRead(access) === null) return null;
		return located.path.at(-1)?.name ?? null;
	} finally {
		access.release();
	}
}

/** What `access` gives, where it is live and holds Read; else `null`. */
function hasRead(access: Reference<typeof SessionAccess>) {
	const given = access.state.value.kind === "live" ? access.answer.value : null;
	return given?.ticks.includes("read") === true ? given : null;
}

/** Where session `session`'s agent thing `thing` is (its path, the session last), or `null` where it can't be read. */
async function locateSession(session: SessionId, thing: ThingId, ctx: Ctx<P4Principal>) {
	try {
		const locate = await ctx.get(Locate, { ...NOT_ASKED, workspace: session, thing });
		try {
			const located = locate.state.value.kind === "live" ? locate.located.value : null;
			return located?.kind === "ready" ? located : null;
		} finally {
			locate.release();
		}
	} catch (error) {
		if (isChordError(error, "forbidden")) return null;
		throw error;
	}
}
