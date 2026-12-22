// The git sequences on real repositories in a temporary folder (`repositories.ts`), through the environment a machine
// runs commands with: a session's new worktree and its fallbacks, a start on an existing branch or a pull request (gh a
// stand-in), every refusal, what a failed or cut-off make leaves behind (nothing), and the removal's refusals.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, isChordError } from "@earendil-works/p4/v1";
import type { ExecutionEnv } from "@earendil-works/p4/v1/server";
import { NodeExecutionEnv } from "@earendil-works/p4/v1/worker";
import type { Worktree, WorktreeId } from "../contract.ts";
import { MachineLost, run } from "../git-run.ts";
import { Jobs } from "../jobs.ts";
import { namedRef } from "../names.ts";
import { diskState, type Ledger, type Making, makeNew, makeOnBranch, removeWorktree } from "../worktree-git.ts";
import { commit, git, pushElsewhere, type Repositories, repositories } from "./repositories.ts";

/** A ledger in memory: the rows a store would hold, by id. */
class Rows implements Ledger {
	readonly rows = new Map<WorktreeId, Making & { ready: boolean }>();
	readonly #jobs = new Jobs();
	lock<T>(repository: string, work: () => Promise<T>): Promise<T> {
		return this.#jobs.lock(repository, work);
	}
	async unfinished(repository: string) {
		return [...this.rows]
			.filter(([, row]) => !row.ready && row.repository === repository)
			.map(([worktree, row]) => ({ ...row, worktree }));
	}
	async begin(making: Making): Promise<WorktreeId> {
		const id = `w${this.rows.size + 1}` as WorktreeId;
		this.rows.set(id, { ...making, ready: false });
		return id;
	}
	async finish(id: WorktreeId): Promise<Worktree> {
		const row = this.rows.get(id)!;
		row.ready = true;
		return { ...row, worktree: id, session: "s1", machine: "m1", createdAt: 1 } as unknown as Worktree;
	}
	async drop(id: WorktreeId): Promise<void> {
		this.rows.delete(id);
	}
}

let at: Repositories;
let env: ExecutionEnv;
let ledger: Rows;
const path = process.env.PATH;

beforeEach(async () => {
	at = await repositories();
	env = new NodeExecutionEnv({ cwd: at.dir }) as unknown as ExecutionEnv;
	ledger = new Rows();
});
afterEach(async () => {
	process.env.PATH = path;
	await at.remove();
});

/** A new worktree for `folder`, which must be made. */
async function made(folder = at.shop, slug = "7a8b9c0d") {
	const answer = await makeNew(env, folder, slug, ledger, context);
	assert.equal(answer.kind, "made", JSON.stringify(answer));
	return answer as Extract<typeof answer, { kind: "made" }>;
}

/** The environment, its connection broken after `git <command>` or `git worktree <command>` ran: that and all later calls. */
function lostAfter(command: string): ExecutionEnv {
	const lost = { ok: false, error: { code: "unknown", message: "connection lost" } };
	let gone = false;
	return {
		exec: async (...args: Parameters<ExecutionEnv["exec"]>) => {
			if (gone) return lost;
			const ran = await env.exec(...args);
			gone = args[0].slice(1, 3).includes(command);
			return gone ? lost : ran;
		},
		exists: async (...args: Parameters<ExecutionEnv["exists"]>) => (gone ? lost : env.exists(...args)),
	} as unknown as ExecutionEnv;
}

/** The reason and detail `answer` was refused with. */
function refusal(answer: { readonly kind: string }): { readonly reason: string; readonly detail: string } {
	assert.equal(answer.kind, "refused", JSON.stringify(answer));
	return answer as unknown as { reason: string; detail: string };
}

/** The folders git has worktrees at, the repository's own first. */
function worktrees(): string[] {
	return git(at.shop, "worktree", "list", "--porcelain")
		.split("\n")
		.filter((line) => line.startsWith("worktree "))
		.map((line) => line.slice("worktree ".length));
}

/** Puts stand-in program `name` (a shell script) first on PATH. */
async function standIn(name: string, script: string): Promise<void> {
	const bin = join(at.dir, "bin");
	await mkdir(bin, { recursive: true });
	await writeFile(join(bin, name), `#!/bin/sh\n${script}\n`);
	await chmod(join(bin, name), 0o755);
	process.env.PATH = `${bin}:${path}`;
}

describe("a session's new worktree", () => {
	it("starts a branch of its own at origin's default branch as it is now", async () => {
		const newest = await pushElsewhere(at, "main", "later");
		const { worktree, folder } = await made();
		assert.equal(worktree.path, join(at.dir, "shop.worktrees", "7a8b9c0d"));
		assert.equal(folder, worktree.path);
		assert.deepEqual(
			[worktree.branch, worktree.base, worktree.note, worktree.made],
			["pi/7a8b9c0d", "origin/main", "", true],
		);
		assert.equal(git(folder, "rev-parse", "HEAD"), newest, "what was pushed since the clone");
		assert.equal(git(folder, "branch", "--show-current"), "pi/7a8b9c0d");
		// The person's own checkout is as it was.
		assert.equal(git(at.shop, "branch", "--show-current"), "main");
		assert.notEqual(git(at.shop, "rev-parse", "HEAD"), newest);
	});

	it("works at the same sub-folder, and at the top when the base has none", async () => {
		assert.equal((await made(join(at.shop, "app"))).folder, join(at.dir, "shop.worktrees", "7a8b9c0d", "app"));
		await mkdir(join(at.shop, "notes"));
		assert.equal((await made(join(at.shop, "notes"), "b")).folder, join(at.dir, "shop.worktrees", "b"));
	});

	it("goes beside the repository, not into a worktree, for a folder in a linked worktree", async () => {
		const first = await made();
		assert.equal((await made(first.folder, "b")).worktree.path, join(at.dir, "shop.worktrees", "b"));
	});

	it("falls back to the local default branch when the fetch fails, and says why", async () => {
		git(at.shop, "remote", "set-url", "origin", join(at.dir, "away.git"));
		const { worktree } = await made();
		assert.equal(worktree.base, "main");
		assert.match(worktree.note, /away\.git/);
	});

	it("starts at the local main without a remote", async () => {
		git(at.shop, "remote", "remove", "origin");
		const { worktree } = await made();
		assert.equal(worktree.base, "main");
		assert.notEqual(worktree.note, "");
	});

	it("makes two at once, one after the other", async () => {
		const [a, b] = await Promise.all([made(at.shop, "a"), made(at.shop, "b")]);
		assert.deepEqual(worktrees(), [at.shop, a.worktree.path, b.worktree.path]);
	});
});

describe("a new worktree refused", () => {
	it("outside a repository, and in one it does not handle", async () => {
		assert.equal(refusal(await makeNew(env, at.dir, "a", ledger, context)).reason, "notRepository");
		const bare = refusal(await makeNew(env, at.origin, "a", ledger, context));
		assert.ok(["notRepository", "layout"].includes(bare.reason), bare.reason);
	});

	it("without git", async () => {
		process.env.PATH = join(at.dir, "nothing");
		assert.equal(refusal(await makeNew(env, at.shop, "a", ledger, context)).reason, "gitMissing");
	});

	it("when the folder is there, which stays as it is", async () => {
		const there = join(at.dir, "shop.worktrees", "a");
		await mkdir(there, { recursive: true });
		await writeFile(join(there, "mine"), "mine");
		assert.deepEqual(refusal(await makeNew(env, at.shop, "a", ledger, context)), {
			kind: "refused",
			reason: "pathExists",
			detail: there,
		});
		assert.ok(existsSync(join(there, "mine")));
	});

	it("when the branch is there, which stays", async () => {
		git(at.shop, "branch", "pi/a");
		assert.equal(refusal(await makeNew(env, at.shop, "a", ledger, context)).reason, "branchExists");
		assert.notEqual(git(at.shop, "rev-parse", "--verify", "pi/a"), "");
	});

	it("when neither base is there", async () => {
		git(at.shop, "checkout", "--quiet", "-b", "work");
		git(at.shop, "branch", "-D", "main");
		git(at.shop, "remote", "set-url", "origin", join(at.dir, "away.git"));
		assert.equal(refusal(await makeNew(env, at.shop, "a", ledger, context)).reason, "noBase");
		assert.deepEqual(worktrees(), [at.shop]);
	});
});

describe("a command", () => {
	it("is stopped at its bound", async () => {
		const began = Date.now();
		assert.deepEqual(await run(env, ["sleep", "20"], at.dir, 300, context), { kind: "timeout" });
		assert.ok(Date.now() - began < 5_000);
	});
});

describe("a make that does not end well", () => {
	it("takes back the folder and the branch when git fails half-way", async () => {
		const hook = join(at.shop, ".git", "hooks", "post-checkout");
		await writeFile(hook, "#!/bin/sh\necho 'no room' >&2\nexit 1\n");
		await chmod(hook, 0o755);
		const { reason, detail } = refusal(await makeNew(env, at.shop, "a", ledger, context));
		assert.deepEqual([reason, detail], ["failed", "no room"]);
		assert.deepEqual(worktrees(), [at.shop]);
		assert.ok(!existsSync(join(at.dir, "shop.worktrees", "a")));
		assert.equal(git(at.shop, "branch", "--list", "pi/a"), "");
		assert.equal(ledger.rows.size, 0);
	});

	it("is taken back by the next make when the server stopped in it", async () => {
		const { worktree } = await made(at.shop, "a");
		// As a server that stopped before it wrote the end down.
		ledger.rows.get(worktree.worktree)!.ready = false;
		await made(at.shop, "b");
		assert.deepEqual(worktrees(), [at.shop, join(at.dir, "shop.worktrees", "b")]);
		assert.equal(git(at.shop, "branch", "--list", "pi/a"), "");
		assert.equal(ledger.rows.size, 1);
	});

	it("is taken back by the next make when the machine was lost in it", async () => {
		await assert.rejects(makeNew(lostAfter("add"), at.shop, "a", ledger, context), MachineLost);
		assert.equal(worktrees().length, 2, "git made it, nobody heard");
		await made(at.shop, "b");
		assert.deepEqual(worktrees(), [at.shop, join(at.dir, "shop.worktrees", "b")]);
		assert.equal(git(at.shop, "branch", "--list", "pi/a"), "");
		assert.equal(ledger.rows.size, 1);
	});

	it("is made again under the same name after the machine was lost", async () => {
		await assert.rejects(makeNew(lostAfter("add"), at.shop, "a", ledger, context), MachineLost);
		await made(at.shop, "a");
		assert.deepEqual(worktrees(), [at.shop, join(at.dir, "shop.worktrees", "a")]);
		assert.equal(ledger.rows.size, 1);
	});

	it("is no local base's when the machine was lost in the fetch", async () => {
		await assert.rejects(makeNew(lostAfter("fetch"), at.shop, "a", ledger, context), MachineLost);
		assert.deepEqual([worktrees(), ledger.rows.size], [[at.shop], 0]);
	});

	it("is taken back with its files when git was killed in the checkout", async () => {
		const { worktree } = await made(at.shop, "a");
		// As git leaves it: still locked, a part of the files there, the index not written.
		ledger.rows.get(worktree.worktree)!.ready = false;
		await writeFile(join(at.shop, ".git", "worktrees", "a", "locked"), "initializing");
		await rm(join(at.shop, ".git", "worktrees", "a", "index"));
		await rm(join(worktree.path, "readme"));
		await made(at.shop, "b");
		assert.deepEqual(worktrees(), [at.shop, join(at.dir, "shop.worktrees", "b")]);
		assert.ok(!existsSync(worktree.path));
	});

	it("keeps and lists one that someone has worked in since", async () => {
		const { worktree } = await made(at.shop, "a");
		ledger.rows.get(worktree.worktree)!.ready = false;
		await writeFile(join(worktree.path, "draft"), "draft");
		await made(at.shop, "b");
		assert.ok(existsSync(join(worktree.path, "draft")));
		assert.equal(ledger.rows.get(worktree.worktree)?.ready, true);
	});

	it("keeps the branch of one that someone committed on since", async () => {
		const { worktree } = await made(at.shop, "a");
		ledger.rows.get(worktree.worktree)!.ready = false;
		const work = await commit(worktree.path, "work");
		await made(at.shop, "b");
		assert.equal(git(at.shop, "rev-parse", "pi/a"), work);
	});

	it("never takes back commits on a branch someone else made meanwhile", async () => {
		git(at.shop, "checkout", "--quiet", "-b", "feature/x");
		await commit(at.shop, "work");
		git(at.shop, "checkout", "--quiet", "main");
		await ledger.begin({
			repository: at.shop,
			path: join(at.dir, "shop.worktrees", "feature-x"),
			branch: "feature/x",
			base: "",
			note: "",
			made: false,
			newBranch: true,
		});
		await made(at.shop, "b");
		assert.notEqual(git(at.shop, "branch", "--list", "feature/x"), "");
	});
});

describe("a start on an existing branch", () => {
	/** The start `text` names, from the person's checkout. */
	const start = (text: string, folder = at.shop) => makeOnBranch(env, folder, namedRef(text), ledger, context);

	it("checks a local branch out as it is", async () => {
		git(at.shop, "branch", "feature/login");
		const answer = await start("feature/login");
		assert.equal(answer.kind, "made");
		const folder = join(at.dir, "shop.worktrees", "feature-login");
		assert.equal(git(folder, "branch", "--show-current"), "feature/login");
		assert.equal(answer.kind === "made" && answer.worktree.made, false);
	});

	it("fetches a branch that is only on origin, and tracks it", async () => {
		const newest = await pushElsewhere(at, "feature/login", "login");
		assert.equal((await start("feature/login")).kind, "made");
		const folder = join(at.dir, "shop.worktrees", "feature-login");
		assert.equal(git(folder, "rev-parse", "HEAD"), newest);
		assert.equal(git(folder, "rev-parse", "--abbrev-ref", "@{upstream}"), "origin/feature/login");
	});

	it("finds a pull request's branch with gh", async () => {
		await pushElsewhere(at, "feature/login", "login");
		await standIn(
			"gh",
			`[ "$1 $2 $3" = "pr view 12" ] || exit 9
echo '{"headRefName":"feature/login","isCrossRepository":false}'`,
		);
		const answer = await start("#12");
		assert.equal(answer.kind === "made" && answer.worktree.branch, "feature/login");
	});

	it("refuses a fork's pull request, an unknown one, and a branch name gh answers that is none", async () => {
		await standIn("gh", `echo '{"headRefName":"main","isCrossRepository":true}'`);
		assert.equal(refusal(await start("12")).reason, "fork");
		await standIn("gh", "echo 'no pull requests found' >&2; exit 1");
		assert.deepEqual(refusal(await start("12")), {
			kind: "refused",
			reason: "noPullRequest",
			detail: "no pull requests found",
		});
		await standIn("gh", `echo '{"headRefName":"--upload-pack=x","isCrossRepository":false}'`);
		assert.equal(refusal(await start("12")).reason, "badRef");
	});

	it("refuses a pull request without gh", async () => {
		// git alone on PATH.
		await standIn("git", `PATH='${path}' exec git "$@"`);
		process.env.PATH = join(at.dir, "bin");
		assert.equal(refusal(await start("12")).reason, "ghMissing");
	});

	it("says where the branch is checked out, and forces nothing", async () => {
		git(at.shop, "branch", "feature/login");
		await start("feature/login");
		const { reason, detail } = refusal(await start("feature/login"));
		assert.deepEqual([reason, detail], ["checkedOut", join(at.dir, "shop.worktrees", "feature-login")]);
	});

	it("does nothing on the branch the folder is on", async () => {
		assert.deepEqual(await start("main"), { kind: "already", branch: "main" });
		assert.deepEqual(worktrees(), [at.shop]);
	});

	it("refuses what is no branch, or nowhere", async () => {
		assert.equal(refusal(await start("--force")).reason, "badRef");
		assert.equal(refusal(await start("a..b")).reason, "badRef");
		assert.equal(refusal(await start("feature/none")).reason, "noBranch");
		assert.equal(refusal(await start("main", at.dir)).reason, "notRepository");
		assert.deepEqual(worktrees(), [at.shop]);
	});

	it("runs nothing a branch's name holds", async () => {
		const name = "a;touch$" + "{IFS}pwned;$(touch$" + "{IFS}pwned)";
		git(at.shop, "branch", "--", name);
		assert.equal((await start(name)).kind, "made");
		assert.ok(!existsSync(join(at.shop, "pwned")));
	});
});

describe("a worktree on disk and its removal", () => {
	/** The words a removal of `worktree` is refused with. */
	async function refusedRemoval(worktree: Worktree): Promise<string> {
		try {
			await removeWorktree(env, worktree, context);
		} catch (error) {
			assert.ok(isChordError(error));
			return error.message;
		}
		assert.fail("removed");
	}

	it("removes a clean, pushed one with the branch the plugin made", async () => {
		const { worktree } = await made();
		assert.deepEqual(await diskState(env, worktree, context), { kind: "read", changes: 0, unpushed: 0 });
		await commit(worktree.path, "work");
		git(worktree.path, "push", "--quiet", "origin", "pi/7a8b9c0d");
		assert.deepEqual(await removeWorktree(env, worktree, context), { branch: "deleted" });
		assert.deepEqual(worktrees(), [at.shop]);
		assert.equal(git(at.shop, "branch", "--list", "pi/*"), "");
	});

	it("refuses uncommitted changes, an untracked file among them", async () => {
		const { worktree } = await made();
		await writeFile(join(worktree.path, "new"), "new");
		assert.match(await refusedRemoval(worktree), /1 uncommitted changes/);
		assert.ok(existsSync(join(worktree.path, "new")));
	});

	it("refuses unpushed commits, also when another branch is checked out there", async () => {
		const { worktree } = await made();
		await commit(worktree.path, "work");
		assert.match(await refusedRemoval(worktree), /1 unpushed commits/);
		git(worktree.path, "checkout", "--quiet", "--detach", "origin/main");
		assert.match(await refusedRemoval(worktree), /1 unpushed commits/);
	});

	it("counts only its own commits when it was made from the local branch", async () => {
		git(at.shop, "remote", "remove", "origin");
		const { worktree } = await made();
		assert.deepEqual(await diskState(env, worktree, context), { kind: "read", changes: 0, unpushed: 0 });
		await commit(worktree.path, "work");
		assert.deepEqual(await diskState(env, worktree, context), { kind: "read", changes: 0, unpushed: 1 });
	});

	it("keeps an existing branch it checked out", async () => {
		git(at.shop, "branch", "feature/login");
		const answer = await makeOnBranch(env, at.shop, namedRef("feature/login"), ledger, context);
		assert.ok(answer.kind === "made");
		assert.deepEqual(await removeWorktree(env, answer.worktree, context), { branch: "kept" });
		assert.notEqual(git(at.shop, "branch", "--list", "feature/login"), "");
	});

	it("leaves a locked one, in git's words", async () => {
		const { worktree } = await made();
		git(at.shop, "worktree", "lock", worktree.path);
		assert.match(await refusedRemoval(worktree), /locked/);
		assert.ok(existsSync(worktree.path));
	});

	it("tells one that is gone", async () => {
		const { worktree } = await made();
		await rm(worktree.path, { recursive: true });
		assert.deepEqual(await diskState(env, worktree, context), { kind: "gone" });
		assert.match(await refusedRemoval(worktree), /gone/);
	});
});
