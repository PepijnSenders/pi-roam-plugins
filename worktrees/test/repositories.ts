// Real git repositories in a temporary folder, for the tests: `origin.git` (bare, default branch `main`) and its clone
// `shop`, as a person's checkout is; every git command runs without the machine's own configuration.

import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A temporary folder with `origin.git` and its clone `shop`. */
export type Repositories = {
	readonly dir: string;
	readonly origin: string;
	readonly shop: string;
	remove(): Promise<void>;
};

/** Runs git in `cwd`; its output, trimmed. */
export function git(cwd: string, ...args: readonly string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Commits file `name` in `cwd`; the commit's id. */
export async function commit(cwd: string, name: string, text = name): Promise<string> {
	await writeFile(join(cwd, name), text);
	git(cwd, "add", "--", name);
	git(cwd, "commit", "--quiet", "-m", `Add ${name}`);
	return git(cwd, "rev-parse", "HEAD");
}

/** Sets who commits, and no machine configuration, for this process's git and the plugin's. */
export function gitIdentity(): void {
	Object.assign(process.env, {
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_CONFIG_NOSYSTEM: "1",
		GIT_AUTHOR_NAME: "Ann",
		GIT_AUTHOR_EMAIL: "ann@example.com",
		GIT_COMMITTER_NAME: "Ann",
		GIT_COMMITTER_EMAIL: "ann@example.com",
	});
}

/** Makes the two repositories: `main` with `readme` and `app/index`, pushed, `origin/HEAD` known as a clone has it. */
export async function repositories(): Promise<Repositories> {
	gitIdentity();
	const dir = await realpath(await mkdtemp(join(tmpdir(), "atlas-worktrees-")));
	const origin = join(dir, "origin.git");
	const shop = join(dir, "shop");
	git(dir, "init", "--quiet", "--bare", "--initial-branch=main", origin);
	const seed = join(dir, "seed");
	git(dir, "clone", "--quiet", origin, seed);
	git(seed, "checkout", "--quiet", "-B", "main");
	await mkdir(join(seed, "app"));
	await commit(seed, "readme");
	await commit(seed, "app/index");
	git(seed, "push", "--quiet", "origin", "main");
	git(dir, "clone", "--quiet", origin, shop);
	return { dir, origin, shop, remove: () => rm(dir, { recursive: true, force: true }) };
}

/** Someone else pushes a commit adding `name` to `branch` of the origin (made from `main` when it isn't there). */
export async function pushElsewhere({ dir }: Repositories, branch: string, name: string): Promise<string> {
	const seed = join(dir, "seed");
	git(seed, "checkout", "--quiet", "-B", branch);
	const made = await commit(seed, name);
	git(seed, "push", "--quiet", "origin", branch);
	git(seed, "checkout", "--quiet", "main");
	return made;
}
