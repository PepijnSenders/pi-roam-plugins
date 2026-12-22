// What the plugin does with git on a machine, each a sequence of commands (`git-run.ts`) answering what it made or why
// it refused: where a folder is (`whereIs`), a session's new worktree on a new branch from the default branch
// (`makeNew`), a worktree on an existing branch or a pull request's (`makeOnBranch`), a worktree's state on disk
// (`diskState`) and its removal (`removeWorktree`). A make writes its worktree in the `Ledger` before git touches the
// disk and marks it ready after: one that fails takes back what it made (the folder, git's record of it, a branch it
// made), and one cut off (the server stopped, the machine's connection broke) is taken back by the next make in that
// repository, unless someone has worked in it since: that one is listed instead. So no half-made worktree stays. A
// machine lost on the way ends every sequence here with `MachineLost`. Nothing else here removes a worktree but
// `removeWorktree`, which a person asks for and which refuses one with changes or unpushed commits.

import { type Context, invalid } from "@earendil-works/p4/v1";
import type { ExecutionEnv } from "@earendil-works/p4/v1/server";
import type { DiskState, Refusal, Refused, Removed, Worktree, WorktreeId } from "./contract.ts";
import {
	ADD_TIMEOUT_MS,
	GIT_TIMEOUT_MS,
	onDisk,
	type Ran,
	REMOTE_TIMEOUT_MS,
	run,
	succeeded,
	whyNot,
} from "./git-run.ts";
import { messages } from "./messages.ts";
import { baseName, branchOf, folderOfBranch, joinPath, type NamedRef, parentOf, worktreesFolderOf } from "./names.ts";

/** A worktree about to be made: what its row holds beside its session and machine. */
export type Making = Pick<Worktree, "repository" | "path" | "branch" | "base" | "note" | "made"> & {
	/** Whether the make makes the branch too (a new one, or a local one for a branch only on the remote). */
	readonly newBranch: boolean;
};

/** Where the makes on one machine for one session are written down, and what serializes them (`ledger.ts`). */
export type Ledger = {
	/** Runs `work` alone among the changes of `repository` on the machine (two sessions starting at once). */
	lock<T>(repository: string, work: () => Promise<T>): Promise<T>;
	/** The makes in `repository` that never ended; read under the lock, so none is under way. */
	unfinished(repository: string): Promise<readonly (Making & { readonly worktree: WorktreeId })[]>;
	/** Writes a make down, before git runs. */
	begin(making: Making): Promise<WorktreeId>;
	/** The make ended well: its worktree is listed from here on. */
	finish(worktree: WorktreeId): Promise<Worktree>;
	/** The make was taken back: its row goes. */
	drop(worktree: WorktreeId): Promise<void>;
};

/** A refusal (see `Refused`). */
function refused(reason: Refusal, detail = ""): Refused {
	return { kind: "refused", reason, detail: detail.slice(0, 1000) };
}

/** Where a folder is in git: the repository's main folder, the worktree's top folder and the folder's path below it. */
export type InRepository = {
	readonly kind: "repository";
	/** The main worktree's folder: where the repository's `.git` is. */
	readonly repository: string;
	/** The top folder of the worktree the folder is in (the repository's own, or a linked worktree's). */
	readonly top: string;
	/** The folder's path below `top` (`""`: `top` itself). */
	readonly prefix: string;
	/** The branch checked out there (`""`: detached). */
	readonly branch: string;
};

/** Where `folder` is in git on `env` (see `InRepository`), or why it is in none git reads. */
export async function whereIs(env: ExecutionEnv, folder: string, context: Context): Promise<InRepository | Refused> {
	const asked = await run(
		env,
		["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir", "--show-prefix"],
		folder,
		GIT_TIMEOUT_MS,
		context,
	);
	if (asked.kind === "missing") return refused("gitMissing");
	if (!succeeded(asked)) {
		const words = whyNot(asked, "git rev-parse");
		return /not a git repository|must be run in a work tree/i.test(words)
			? refused("notRepository")
			: refused("failed", words);
	}
	// Lines as they are: a folder's name may end in a space (only Windows' line ends go).
	const [top = "", common = "", prefix = ""] = asked.stdout.split("\n").map((line) => line.replace(/\r$/, ""));
	if (top === "" || common === "") return refused("failed", "git rev-parse answered no folder");
	// A git older than 2.31 echoes the option it does not know.
	if (top.startsWith("--")) return refused("failed", "git 2.31 or newer is needed");
	// The main worktree's `.git` folder: a bare repository's or a submodule's common folder is another, which this
	// plugin does not place worktrees beside.
	if (baseName(common) !== ".git") return refused("layout", common);
	const head = await run(env, ["git", "symbolic-ref", "--quiet", "--short", "HEAD"], folder, GIT_TIMEOUT_MS, context);
	return {
		kind: "repository",
		repository: parentOf(common),
		top,
		prefix: prefix.replace(/\/+$/, ""),
		branch: succeeded(head) ? head.stdout.trim() : "",
	};
}

/** A worktree made, and `folder`: the asked folder's counterpart in it. */
export type MadeWorktree = { readonly kind: "made"; readonly worktree: Worktree; readonly folder: string };

/** Runs git in `cwd` (the quick bound). */
function git(env: ExecutionEnv, cwd: string, args: readonly string[], context: Context): Promise<Ran> {
	return run(env, ["git", ...args], cwd, GIT_TIMEOUT_MS, context);
}

/** Whether `ref` names a commit in the repository at `cwd`. */
async function hasRef(env: ExecutionEnv, cwd: string, ref: string, context: Context): Promise<boolean> {
	return succeeded(await git(env, cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], context));
}

/** Whether `path` is there on `env` (a failure to tell counts as there: nothing is made over it). */
async function there(env: ExecutionEnv, path: string, context: Context): Promise<boolean> {
	return (await onDisk(env, path, context)) !== false;
}

/**
 * The remote's default branch: `origin/HEAD` as the repository knows it, else as `git ls-remote` reads it now;
 * `undefined` with why when neither tells (no remote `origin`, or it can't be reached).
 */
async function remoteDefault(
	env: ExecutionEnv,
	repository: string,
	context: Context,
): Promise<{ readonly branch: string } | { readonly branch: undefined; readonly why: string }> {
	const known = await git(
		env,
		repository,
		["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
		context,
	);
	if (succeeded(known) && known.stdout.trim().startsWith("origin/"))
		return { branch: known.stdout.trim().slice("origin/".length) };
	const asked = await run(
		env,
		["git", "ls-remote", "--symref", "origin", "HEAD"],
		repository,
		REMOTE_TIMEOUT_MS,
		context,
	);
	const line = succeeded(asked) ? /^ref:\s+refs\/heads\/(\S+)\s+HEAD$/m.exec(asked.stdout) : null;
	if (line?.[1] !== undefined) return { branch: line[1] };
	return { branch: undefined, why: whyNot(asked, "git ls-remote origin") };
}

/** Fetches branch `branch` of `origin` into `origin/<branch>` (its own bound); answers why it failed, if it did. */
async function fetchBranch(
	env: ExecutionEnv,
	repository: string,
	branch: string,
	context: Context,
): Promise<string | undefined> {
	const fetched = await run(
		env,
		[
			"git",
			"fetch",
			"--quiet",
			"--no-tags",
			"--no-recurse-submodules",
			"origin",
			`+refs/heads/${branch}:refs/remotes/origin/${branch}`,
		],
		repository,
		REMOTE_TIMEOUT_MS,
		context,
	);
	return succeeded(fetched) ? undefined : whyNot(fetched, "git fetch");
}

/** The commits on `refs` that are on no remote branch, nor on local branch `base` (`""`: none); why, if unreadable. */
async function unpushedOn(
	env: ExecutionEnv,
	cwd: string,
	refs: readonly string[],
	base: string,
	context: Context,
): Promise<number | string> {
	// A worktree made from a local branch (the remote could not be read): what was there before it is not its own.
	const local = base !== "" && !base.startsWith("origin/") && (await hasRef(env, cwd, `refs/heads/${base}`, context));
	const counted = await git(
		env,
		cwd,
		["rev-list", "--count", ...refs, "--not", "--remotes", ...(local ? [`refs/heads/${base}`] : [])],
		context,
	);
	const count = succeeded(counted) ? Number.parseInt(counted.stdout, 10) : Number.NaN;
	return Number.isNaN(count) ? whyNot(counted, "git rev-list") : count;
}

/**
 * Takes back a make: the worktree (git's record and its folder, neither there before the make; with `force` whatever is
 * in it), and the branch when the make made it and nothing was committed on it since. Best effort: each step runs
 * whatever the one before answered.
 */
async function takeBack(env: ExecutionEnv, making: Making, force: boolean, context: Context): Promise<void> {
	const { repository, path, branch, base } = making;
	await git(env, repository, ["worktree", "remove", ...(force ? ["--force", "--force"] : []), path], context);
	await git(env, repository, ["worktree", "prune"], context);
	const ref = `refs/heads/${branch}`;
	if (!making.newBranch || !(await hasRef(env, repository, ref, context))) return;
	if ((await unpushedOn(env, repository, [ref], base, context)) === 0)
		await git(env, repository, ["branch", "-D", branch], context);
}

/**
 * Takes back every make in `repository` that never ended. One git itself did not finish (it keeps a new worktree locked
 * as `initializing` until its files are there) goes with what is in it. Of another git finished everything, so changes
 * in it are someone's: it stays and is listed from here on, for a person to decide.
 */
async function takeBackUnfinished(
	env: ExecutionEnv,
	repository: string,
	ledger: Ledger,
	context: Context,
): Promise<void> {
	const unfinished = await ledger.unfinished(repository);
	if (unfinished.length === 0) return;
	const listed = await git(env, repository, ["worktree", "list", "--porcelain"], context);
	const records = succeeded(listed) ? listed.stdout.split("\n\n").map((record) => record.split("\n")) : [];
	for (const making of unfinished) {
		const record = records.find((lines) => lines[0] === `worktree ${making.path}`);
		const halfMade = record?.includes("locked initializing") === true;
		await takeBack(env, making, halfMade, context);
		if (!(await there(env, making.path, context))) await ledger.drop(making.worktree);
		else if (!halfMade) await ledger.finish(making.worktree);
	}
}

/** Makes the worktree `making` says with `git worktree add <args>`, written in `ledger` first (see the file's head). */
async function add(
	env: ExecutionEnv,
	making: Making,
	args: readonly string[],
	prefix: string,
	ledger: Ledger,
	context: Context,
): Promise<MadeWorktree | Refused> {
	const id = await ledger.begin(making);
	const added = await run(
		env,
		["git", "worktree", "add", "--quiet", ...args],
		making.repository,
		ADD_TIMEOUT_MS,
		context,
	);
	if (succeeded(added)) {
		const folder = await counterpart(env, making.path, prefix, context);
		return { kind: "made", worktree: await ledger.finish(id), folder };
	}
	const why = whyNot(added, "git worktree add");
	// Someone else made that folder or branch since it was looked for: theirs, not this make's to take back.
	const theirs = /^fatal: .*already exists/.test(why);
	if (!theirs) await takeBack(env, making, true, context);
	// A folder that could not be taken back keeps its row: the next make tries again.
	if (theirs || !(await there(env, making.path, context))) await ledger.drop(id);
	return refused("failed", why);
}

/** The asked folder's counterpart in worktree `path`: the same sub-folder when it is there, else the worktree's top. */
async function counterpart(env: ExecutionEnv, path: string, prefix: string, context: Context): Promise<string> {
	if (prefix === "") return path;
	const folder = joinPath(path, prefix);
	return (await onDisk(env, folder, context)) === true ? folder : path;
}

/**
 * Session `slug`'s new worktree for the repository `folder` is in: `<parent>/<name>.worktrees/<slug>` on new branch
 * `pi/<slug>`, from the remote's default branch fetched now (`origin/<default>`), or the local default branch when the
 * fetch fails (`note` says why). Refused when the folder is in no repository, git is missing, the folder or the branch
 * is there already, or neither base can be had.
 */
export async function makeNew(
	env: ExecutionEnv,
	folder: string,
	slug: string,
	ledger: Ledger,
	context: Context,
): Promise<MadeWorktree | Refused> {
	const where = await whereIs(env, folder, context);
	if (where.kind !== "repository") return where;
	const { repository, prefix } = where;
	const path = joinPath(worktreesFolderOf(repository), slug);
	const branch = branchOf(slug);
	return ledger.lock(repository, async () => {
		await takeBackUnfinished(env, repository, ledger, context);
		if (await there(env, path, context)) return refused("pathExists", path);
		if (await hasRef(env, repository, `refs/heads/${branch}`, context)) return refused("branchExists", branch);
		const remote = await remoteDefault(env, repository, context);
		let base: { readonly ref: string; readonly label: string } | undefined;
		let note = "";
		if (remote.branch !== undefined) {
			const failed = await fetchBranch(env, repository, remote.branch, context);
			if (failed === undefined)
				base = { ref: `refs/remotes/origin/${remote.branch}`, label: `origin/${remote.branch}` };
			else note = failed;
		} else note = remote.why;
		if (base === undefined) {
			// The local default branch: the remote's default's name when known, else main or master.
			const names = remote.branch === undefined ? ["main", "master"] : [remote.branch];
			for (const name of names)
				if (await hasRef(env, repository, `refs/heads/${name}`, context)) {
					base = { ref: `refs/heads/${name}`, label: name };
					break;
				}
			if (base === undefined) return refused("noBase", note);
		}
		return add(
			env,
			{ repository, path, branch, base: base.label, note, made: true, newBranch: true },
			["--no-track", "-b", branch, path, base.ref],
			prefix,
			ledger,
			context,
		);
	});
}

/** The branch a pull request's head is on, through gh in `repository`; refused for a fork's, or why gh could not tell. */
async function pullRequestBranch(
	env: ExecutionEnv,
	repository: string,
	number: number,
	context: Context,
): Promise<{ readonly branch: string } | Refused> {
	const asked = await run(
		env,
		["gh", "pr", "view", String(number), "--json", "headRefName,isCrossRepository"],
		repository,
		REMOTE_TIMEOUT_MS,
		context,
	);
	if (asked.kind === "missing") return refused("ghMissing");
	if (!succeeded(asked)) return refused("noPullRequest", whyNot(asked, "gh pr view"));
	let answer: unknown;
	try {
		answer = JSON.parse(asked.stdout);
	} catch {
		return refused("noPullRequest", "gh answered no pull request");
	}
	const head = (answer as { headRefName?: unknown }).headRefName;
	const fork = (answer as { isCrossRepository?: unknown }).isCrossRepository;
	if (typeof head !== "string" || head === "") return refused("noPullRequest", "gh answered no branch");
	if (fork === true) return refused("fork", head);
	return { branch: head };
}

/** The worktree branch `branch` is checked out in, from `git worktree list --porcelain`; none when it is in none. */
async function checkedOutAt(
	env: ExecutionEnv,
	repository: string,
	branch: string,
	context: Context,
): Promise<string | undefined | Refused> {
	const listed = await git(env, repository, ["worktree", "list", "--porcelain"], context);
	if (!succeeded(listed)) return refused("failed", whyNot(listed, "git worktree list"));
	let path = "";
	for (const line of listed.stdout.split("\n")) {
		if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
		else if (line === `branch refs/heads/${branch}`) return path;
	}
	return undefined;
}

/**
 * A worktree for an existing branch, or for pull request `#n`'s branch (read with gh), of the repository `folder` is
 * in: `<parent>/<name>.worktrees/<branch, / as ->`. A local branch is checked out as it is; one only on `origin` is
 * fetched and made a local branch that tracks it. Refused when the branch is checked out in another worktree
 * (`detail`: where; never forced), is nowhere, is no branch name, or the pull request is a fork's; also as `makeNew`
 * refuses. `already`: `folder` is in that branch's checkout.
 */
export async function makeOnBranch(
	env: ExecutionEnv,
	folder: string,
	ref: NamedRef,
	ledger: Ledger,
	context: Context,
): Promise<MadeWorktree | { readonly kind: "already"; readonly branch: string } | Refused> {
	if (ref.kind === "bad") return refused("badRef");
	const where = await whereIs(env, folder, context);
	if (where.kind !== "repository") return where;
	const { repository, prefix } = where;
	let branch = ref.kind === "branch" ? ref.name : "";
	if (ref.kind === "pullRequest") {
		const head = await pullRequestBranch(env, repository, ref.number, context);
		if ("kind" in head) return head;
		branch = head.branch;
	}
	const valid = await git(env, repository, ["check-ref-format", "--branch", branch], context);
	if (!succeeded(valid)) return refused("badRef", branch);
	if (where.branch === branch) return { kind: "already", branch };
	const path = joinPath(worktreesFolderOf(repository), folderOfBranch(branch));
	return ledger.lock(repository, async () => {
		await takeBackUnfinished(env, repository, ledger, context);
		const at = await checkedOutAt(env, repository, branch, context);
		if (typeof at === "object") return at;
		if (at !== undefined) return refused("checkedOut", at);
		if (await there(env, path, context)) return refused("pathExists", path);
		const newBranch = !(await hasRef(env, repository, `refs/heads/${branch}`, context));
		if (newBranch) {
			const missing = await fetchBranch(env, repository, branch, context);
			if (missing !== undefined) return refused("noBranch", `${branch}: ${missing}`);
		}
		return add(
			env,
			{ repository, path, branch, base: "", note: "", made: false, newBranch },
			newBranch ? ["--track", "-b", branch, path, `refs/remotes/origin/${branch}`] : [path, branch],
			prefix,
			ledger,
			context,
		);
	});
}

/** What the state on disk and the removal read of a worktree. */
type OnDisk = Pick<Worktree, "repository" | "path" | "branch" | "base" | "made">;

/** `worktree`'s state on disk now (see `DiskState`): the commits of what is checked out there and of its branch. */
export async function diskState(env: ExecutionEnv, worktree: OnDisk, context: Context): Promise<DiskState> {
	const { path, branch, base } = worktree;
	const found = await onDisk(env, path, context);
	if (typeof found === "string") return { kind: "failed", detail: found.slice(0, 1000) };
	if (!found) return { kind: "gone" };
	const status = await git(env, path, ["status", "--porcelain=v1", "--untracked-files=normal"], context);
	if (!succeeded(status)) return { kind: "failed", detail: whyNot(status, "git status") };
	const own = `refs/heads/${branch}`;
	const refs = (await hasRef(env, path, own, context)) ? ["HEAD", own] : ["HEAD"];
	const unpushed = await unpushedOn(env, path, refs, base, context);
	if (typeof unpushed === "string") return { kind: "failed", detail: unpushed };
	const changes = status.stdout.split("\n").filter((line) => line.trim() !== "").length;
	return { kind: "read", changes, unpushed };
}

/**
 * Removes `worktree`, a person's ask: refused in words while it has uncommitted changes or unpushed commits (read anew
 * here), or when it is gone; `git worktree remove` without force (git refuses changes too, a locked worktree and one
 * with submodules). Then a branch the plugin made is deleted: every commit on it is on a remote branch, as just read;
 * an existing branch it checked out stays.
 */
export async function removeWorktree(env: ExecutionEnv, worktree: OnDisk, context: Context): Promise<Removed> {
	const { repository, path, branch } = worktree;
	const state = await diskState(env, worktree, context);
	if (state.kind === "gone")
		throw invalid("args", `worktrees: ${path} is gone`, { message: messages.message("removeGone") });
	if (state.kind === "failed") throw gitRefused(state.detail);
	if (state.changes > 0)
		throw invalid("args", `worktrees: ${path} has ${state.changes} uncommitted changes`, {
			message: messages.message("removeChanges", state.changes),
		});
	if (state.unpushed > 0)
		throw invalid("args", `worktrees: ${path} has ${state.unpushed} unpushed commits`, {
			message: messages.message("removeUnpushed", state.unpushed),
		});
	const removed = await git(env, repository, ["worktree", "remove", path], context);
	if (!succeeded(removed)) throw gitRefused(whyNot(removed, "git worktree remove"));
	if (!worktree.made) return { branch: "kept" };
	const deleted = await git(env, repository, ["branch", "-D", branch], context);
	return succeeded(deleted) ? { branch: "deleted" } : { branch: "failed", detail: whyNot(deleted, "git branch -D") };
}

/** A removal git would not do, in its words. */
function gitRefused(detail: string) {
	return invalid("args", `worktrees: git failed: ${detail}`, { message: messages.message("gitFailed", detail) });
}
