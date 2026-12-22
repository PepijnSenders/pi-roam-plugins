// `SessionWorktree { session }` on the server, for a person or an agent present in the session. `begin` (the session's
// own worker, once per session, before its agent's first turn): a new worktree for where the session works, recorded,
// and the session moved there; a refusal leaves the session where it is and stays as its start, for the page to say.
// `checkout`: a worktree on an existing branch or a pull request's, for the agents or a person with Configure on the
// session's agents. `where`: where a location is in git. Each checks the machine rule for its caller first (Use, or
// Work for the agents). The folder a worktree is made for is the one the server knows the session works in, never one
// the caller names, so nobody acts outside the session's repository here. A make runs to its end as the server,
// whoever waited for it: a caller that leaves never cuts one in half.

import {
	type Admission,
	type AdmitSelf,
	allow,
	awaitWithContext,
	BACKGROUND_CONTEXT,
	type Caller,
	type Ctx,
	deny,
	type FacetHost,
	forbidden,
	isChordError,
	type P4Principal,
	type Reference,
	type SessionId,
	type Watchable,
} from "@earendil-works/p4/v1";
import type { Location } from "@earendil-works/p4/v1/harness";
import { callerOfPrincipal, type ExecutionEnv, givesTo, ServerRuntime, Things } from "@earendil-works/p4/v1/server";
import { MachineConnections } from "@earendil-works/p4/v1/server/environments";
import {
	type CheckoutAnswer,
	type Made,
	type Refused,
	SessionWorktree,
	type Start,
	type StartAnswer,
	type WhereAnswer,
} from "./contract.ts";
import { firstLine, MachineLost } from "./git-run.ts";
import type { Jobs } from "./jobs.ts";
import { answering, placed, type Reaching, reachedFor } from "./machine.ts";
import { messages } from "./messages.ts";
import { namedRef, slugOf } from "./names.ts";
import { type Host, mainLocation, moveSession, placesAbove, ticksOn } from "./session.ts";
import { publicOf, WorktreeStore } from "./store.ts";
import { type Ledger, type MadeWorktree, makeNew, makeOnBranch, whereIs } from "./worktree-git.ts";

/** A refusal (see `Refused`). */
function refused(reason: Refused["reason"], detail = ""): Refused {
	return { kind: "refused", reason, detail: detail.slice(0, 1000) };
}

/** A failure's words for a refusal's detail: a refusal's own text, else the error's first line. */
function wordsOf(error: unknown): string {
	return firstLine(isChordError(error) ? error.message : String(error));
}

/** What a make works with: the machines, the store, the server's host and the work in flight. */
type Making = {
	readonly session: SessionId;
	readonly caller: Caller;
	readonly reaching: Reaching;
	readonly store: Reference<typeof WorktreeStore>;
	readonly host: Host;
	readonly jobs: Jobs;
};

/** Serves `SessionWorktree` on `host`, its work in flight in `jobs`. */
export function serveSessionWorktree(host: FacetHost<P4Principal>, jobs: Jobs): void {
	host.serve(
		SessionWorktree,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const reaching: Reaching = { things: self.get(Things, {}), keep: self.registry(MachineConnections).value };
			const store = self.get(WorktreeStore, {});
			const runtime = self.registry(ServerRuntime);
			const started = self.liveQuery(store.starts.ofSession, { session }, { first: 1 });
			const making = (): Making => ({ session, caller, reaching, store, host: runtime.value.host, jobs });
			return {
				start: self.derive([started], ([{ rows }]): Start => rows[0] ?? { kind: "none" }),
				worktrees: self.list("worktrees", [[store.worktrees.ofSession, { session }]]).value,
				begin: async ({ fresh }, ctx) => {
					// Only the session's own worker starts it: the place's switch is its to read, before its first turn.
					if (principal.kind !== "worker" || principal.session !== session)
						throw forbidden("worktrees: only the session's own worker begins it", {
							message: messages.message("workerOnly"),
						});
					const work = making();
					const begun = jobs.start(session, () => alone(work, (root) => begin(work, fresh, root)));
					return awaitWithContext(begun, ctx);
				},
				checkout: async ({ ref }, ctx) => {
					const work = making();
					if (caller.kind === "person" && !(await ticksOn(work.host, session, caller, ctx)).includes("configure"))
						throw forbidden("worktrees: no Configure on the session's agents", {
							message: messages.message("needsConfigure"),
						});
					return awaitWithContext(
						alone(work, (root) => checkout(work, ref, root)),
						ctx,
					);
				},
				where: async ({ at }, ctx): Promise<WhereAnswer> => {
					const env = await reachedFor(reaching, session, at.machine, caller, ctx);
					const where = await answering(whereIs(env, await placed(env, at.folder, ctx), ctx));
					if (where.kind === "refused")
						return where.reason === "notRepository" || where.reason === "gitMissing"
							? { kind: where.reason }
							: { kind: "failed", detail: where.detail };
					const ours = (await store.all({}, ctx)).find(
						(row) => row.machine === at.machine && row.path === where.top,
					);
					return {
						kind: "repository",
						repository: where.repository,
						folder: where.top,
						branch: where.branch,
						worktree: ours === undefined ? null : publicOf(ours),
					};
				},
			};
		},
		{ admit: admitPresent },
	);
}

/** Runs `make` as the server to its end, one make of a session at a time (its start, a start on a branch). */
function alone<T>({ session, host, jobs }: Making, make: (root: Ctx<P4Principal>) => Promise<T>): Promise<T> {
	return jobs.lock(`session\n${session}`, () => host.root(make, BACKGROUND_CONTEXT));
}

/**
 * A session's start, once: one made or refused before is answered as it is (`skipped`), and a session whose agent has
 * answered something (`fresh` false) keeps its folder. One cut off by a stopped server is made again while the agent
 * has answered nothing. Every outcome is the session's start in the store.
 */
async function begin(work: Making, fresh: boolean, ctx: Ctx<P4Principal>): Promise<StartAnswer> {
	const { session, store, host } = work;
	const before = await store.start({ session }, ctx);
	if (before.kind === "made" || before.kind === "refused" || (before.kind === "none" && !fresh))
		return { kind: "skipped", start: before };
	const answer = fresh ? await make() : refused("interrupted");
	const start: Start = answer.kind === "made" ? { kind: "made", worktree: answer.worktree.worktree } : answer;
	await store.settle({ session, start }, ctx);
	return answer;

	async function make(): Promise<Made | Refused> {
		await store.settle({ session, start: { kind: "making" } }, ctx);
		try {
			const at = await mainLocation(host, session, ctx);
			if (at === null) return refused("nowhere");
			return await makeAndMove(
				work,
				at,
				(env, folder, ledger) => makeNew(env, folder, slugOf(session), ledger, ctx),
				ctx,
			);
		} catch (error) {
			return refused("failed", wordsOf(error));
		}
	}
}

/**
 * A worktree on the branch or pull request `ref` names, for the repository the session works in, and the session moved
 * there. Made before the session's first message, it is the session's start: no other worktree is made for it.
 */
async function checkout(work: Making, ref: string, ctx: Ctx<P4Principal>): Promise<CheckoutAnswer> {
	const { session, store, host } = work;
	const at = await mainLocation(host, session, ctx);
	if (at === null) return refused("nowhere");
	const answer = await makeAndMove(
		work,
		at,
		(env, folder, ledger) => makeOnBranch(env, folder, namedRef(ref), ledger, ctx),
		ctx,
	);
	if (answer.kind === "already") return { ...answer, location: at };
	if (answer.kind === "made" && (await store.start({ session }, ctx)).kind === "none")
		await store.settle({ session, start: { kind: "made", worktree: answer.worktree.worktree } }, ctx);
	return answer;
}

/** The pauses before a make whose machine stopped answering is tried again: a connection that breaks is often back soon. */
const AGAIN_MS = [2_000, 5_000, 10_000, 15_000] as const;

/**
 * Reaches the machine of `at` for the caller, makes a worktree there with `make` and moves the session to it; what
 * `make` answers besides one made is answered as it is. A machine lost in the make is reached anew and the make done
 * again (it first takes back what the one before left), a few times (`AGAIN_MS`): else one broken connection would
 * leave the session at work in its place's folder.
 */
async function makeAndMove<Other extends Refused | { readonly kind: "already" }>(
	work: Making,
	at: Location,
	make: (env: ExecutionEnv, folder: string, ledger: Ledger) => Promise<MadeWorktree | Other>,
	ctx: Ctx<P4Principal>,
): Promise<Made | Refused | Other> {
	const { session, caller, reaching, host } = work;
	let made: MadeWorktree | Other | undefined;
	for (let tried = 0; made === undefined; tried++) {
		let reached = false;
		try {
			const env = await reachedFor(reaching, session, at.machine, caller, ctx);
			const folder = await placed(env, at.folder, ctx);
			reached = true;
			made = await make(env, folder, ledgerOf(work, at, ctx));
		} catch (error) {
			if (reached && !(error instanceof MachineLost)) throw error;
			const pause = AGAIN_MS[tried];
			// Not there at the first reach: refused at once, nothing was begun.
			if (pause === undefined || (tried === 0 && !reached)) return refused("unreachable", wordsOf(error));
			await new Promise((resolve) => setTimeout(resolve, pause));
		}
	}
	if (made.kind !== "made") return made;
	try {
		const location = await moveSession(host, session, { machine: at.machine, folder: made.folder as never }, ctx);
		return { kind: "made", worktree: made.worktree, location };
	} catch (error) {
		return refused("moveFailed", `${made.worktree.path}: ${wordsOf(error)}`);
	}
}

/** The ledger of a session's makes on the machine of `at`: the store's rows, and the locks of `jobs`. */
function ledgerOf({ session, store, host, jobs }: Making, at: Location, ctx: Ctx<P4Principal>): Ledger {
	const { machine, folder: home } = at;
	return {
		lock: (repository, work) => jobs.lock(`${machine}\n${repository}`, work),
		unfinished: (repository) => store.unfinished({ machine, repository }, ctx),
		begin: async (making) =>
			store.add({ session, machine, home, above: await placesAbove(host, session, ctx), ...making }, ctx),
		finish: (worktree) => store.finish({ worktree }, ctx),
		drop: async (worktree) => {
			await store.forget({ worktree }, ctx);
		},
	};
}

/** The denial of a caller not present in the session. */
const NOT_HERE: Admission<never> = deny("worktrees: not present in this session", messages.message("notPresent"));

/** A present caller's admission: one value, so an unchanged one re-admits nobody. */
const PRESENT: Admission<Record<string, never>> = allow({});

/**
 * The admission of a person or an agent present in session `session` (a row of its own in the answers, live; `session`
 * is the caller's text, so an inherited property of the answers is no row).
 */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: P4Principal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
