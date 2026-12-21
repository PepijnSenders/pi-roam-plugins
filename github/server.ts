// The GitHub plugin on the server: `PullRequest { session }` for a person or an agent present in the session, the
// watch store, the watch loop and the GitHub tools' switches. Each read or new watch checks what the caller reaches on
// the machine at the session first (`placeReachNow`: Use reaches all of it, Read only the session's folders, Work for
// an agent), reaches the machine anew, places the folder and runs gh there (`gh-run.ts`). A watch is checked so when
// it starts; the loop then reads it as the server (`watcher.ts`). No token is kept: gh's own sign-in on the machine is
// used. Each read's pull request is remembered where the session works (`pr-memory.ts`), for a person's find of a
// session by its pull request (`PullRequestFinder`, `pr-find.ts`), which reads only that memory.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Caller,
	type Ctx,
	defineFacet,
	deny,
	epochNow,
	epochPlus,
	type FacetHost,
	forbidden,
	invalid,
	type P4Principal,
	type Reference,
	type SessionId,
	type Watchable,
} from "@earendil-works/p4/v1";
import { type LocationInput, switchesValue } from "@earendil-works/p4/v1/harness";
import { callerOfPrincipal, type ExecutionEnv, givesTo, placedFolder, Things } from "@earendil-works/p4/v1/server";
import { MachineConnections, type MachineKeep } from "@earendil-works/p4/v1/server/environments";
import { placeReachNow, reachablePath } from "@earendil-works/p4/v1/server/files";
import { serveToolSwitches } from "@earendil-works/p4/v1/server/harness";
import { SessionRemoved } from "@earendil-works/p4/v1/server/sessions";
import { checksMark } from "./checks.ts";
import { GithubToolsKind, type PrRead, PullRequest, WATCH_SWITCHES, type WatchAnswer } from "./contract.ts";
import { repositoryName, repositoryOf } from "./gh-parse.ts";
import { readPullRequest, readSnapshot } from "./gh-run.ts";
import { reached } from "./machine.ts";
import { messages } from "./messages.ts";
import { githubPlugin } from "./plugin.ts";
import { servePullRequestFinder } from "./pr-find.ts";
import { PrMemory, servePrMemory } from "./pr-memory.ts";
import { serveStore, WatchStore } from "./store.ts";
import { firstSeen } from "./watch-diff.ts";
import { TICK_MS } from "./watch-loop.ts";
import { serveWatcher } from "./watcher.ts";

/** The GitHub tools' switches, a value per thing (`switchesValue`). */
const GithubSwitches = githubPlugin.thingValue(GithubToolsKind, "switches", switchesValue(WATCH_SWITCHES));

export default defineFacet((host, self) => {
	serveToolSwitches(host, GithubToolsKind, WATCH_SWITCHES, GithubSwitches);
	serveStore(host);
	servePrMemory(host);
	servePullRequest(host);
	servePullRequestFinder(host);
	serveWatcher(host);
	// A session removed for good keeps no remembered pull request.
	self.contribute(SessionRemoved, async (session, ctx) => {
		await (await ctx.get(PrMemory, {})).forgetSession({ session }, ctx);
	});
});

/** Serves `PullRequest` on `host`: for a person or an agent present in the session. */
function servePullRequest(host: FacetHost<P4Principal>): void {
	host.serve(
		PullRequest,
		({ session }, principal, _admitted, self) => {
			const caller = callerOfPrincipal(principal);
			const things = self.get(Things, {});
			const keep = self.registry(MachineConnections);
			const store = self.get(WatchStore, {});
			const memory = self.get(PrMemory, {});
			/** The machine and the placed folder at `at`, for this caller. */
			const where = async (at: LocationInput, ctx: Ctx) =>
				placedAt({ things, keep: keep.value }, session, at, caller, ctx);
			return {
				watches: self.list("watches", [[store.watches.ofSession, { session }]]).value,
				read: async ({ at, details }, ctx): Promise<PrRead> => {
					const { env, folder } = await where(at, ctx);
					const read = await readPullRequest(env, folder, details, ctx);
					await remember(memory, { session, machine: at.machine, folder }, read, ctx);
					return read;
				},
				watch: async ({ at, conversation, number }, ctx): Promise<WatchAnswer> => {
					const { env, folder } = await where(at, ctx);
					const read = await readSnapshot(env, folder, number, ctx);
					// The branch's own pull request is what the place works on; another one asked by number is not.
					if (number === undefined)
						await remember(
							memory,
							{ session, machine: at.machine, folder },
							read.kind === "read" ? { kind: "pr", pr: read.snapshot.pr } : read,
							ctx,
						);
					if (read.kind !== "read") return read;
					const { pr } = read.snapshot;
					if (pr.state === "merged" || pr.state === "closed")
						return { kind: "notOpen", number: pr.number, state: pr.state };
					const repository = repositoryOf(pr.url);
					if (repository === undefined)
						return { kind: "failed", detail: "the pull request's address names no repository" };
					const { watch, already } = await store.add(
						{
							session,
							conversation: conversation ?? "",
							machine: at.machine,
							folder,
							repository: repositoryName(repository),
							number: pr.number,
							title: pr.title,
							url: pr.url ?? "",
							seen: firstSeen(read.snapshot),
							nextAt: epochPlus(epochNow(), TICK_MS),
						},
						ctx,
					);
					return { kind: "watching", watch, already, pr };
				},
				watching: async (_args, ctx) => store.ofSession({ session }, ctx),
				unwatch: async ({ watch, number, conversation }, ctx) =>
					store.remove(
						{
							session,
							...(watch === undefined ? {} : { watch }),
							...(number === undefined ? {} : { number }),
							...(conversation === undefined ? {} : { conversation }),
						},
						ctx,
					),
			};
		},
		{ admit: admitPresent },
	);
}

/**
 * Keeps what `read` found at `at` in the memory: the pull request, or none when the branch has no pull request (any
 * more); other answers (gh missing, a failure) leave it. A failure to write is reported, never the read's.
 */
async function remember(
	memory: Reference<typeof PrMemory>,
	at: { readonly session: SessionId; readonly machine: string; readonly folder: string },
	read: PrRead,
	ctx: Ctx,
): Promise<void> {
	try {
		if (read.kind === "noPullRequest") {
			await memory.forget(at, ctx);
			return;
		}
		if (read.kind !== "pr") return;
		const repository = repositoryOf(read.pr.url);
		if (repository === undefined) return;
		const { pr } = read;
		await memory.remember(
			{
				...at,
				repository: repositoryName(repository),
				number: pr.number,
				title: pr.title,
				head: pr.head,
				state: pr.state,
				checks: checksMark(pr.checks),
				url: pr.url ?? "",
				readAt: epochNow(),
			},
			ctx,
		);
	} catch (error) {
		ctx.abortSignal?.throwIfAborted();
		console.error(`github: remembering the pull request of session ${at.session}: ${String(error)}`);
	}
}

/** What a read reaches the machine through: the World and the machines' keeper. */
type Reaching = { readonly things: Reference<typeof Things>; readonly keep: MachineKeep };

/**
 * The machine at `at` and its folder for `caller` in `session`: the machine rule checked first, then the folder placed
 * in the machine's spelling (for Read, inside the session's folders).
 */
async function placedAt(
	{ things, keep }: Reaching,
	session: SessionId,
	at: LocationInput,
	caller: Caller,
	ctx: Ctx,
): Promise<{ readonly env: ExecutionEnv; readonly folder: string }> {
	const reach = await placeReachNow(things, { workspace: session, machine: at.machine }, caller, ctx);
	if (reach.kind === "none") throw forbidden(reach.denial.text, { message: reach.denial.message });
	const on = await reached(things, keep, session, at.machine, ctx);
	const folder = reach.kind === "read" ? await reachablePath(on, reach, session, at.folder, ctx) : at.folder;
	const placed = await placedFolder(on.env, folder, ctx);
	if (!placed.ok)
		throw invalid("args", `github: ${at.folder} can't be read: ${placed.error.message}`, {
			message: messages.message("noFolder", at.folder),
		});
	return { env: on.env, folder: placed.value };
}

/** The denial of a caller not present in the session. */
const NOT_HERE: Admission<never> = deny("github: not present in this session", messages.message("notPresent"));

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
