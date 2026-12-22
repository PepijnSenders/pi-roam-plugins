// git (and gh, for a pull request's branch) on a machine: the program itself with an argv (no shell), a timeout and a
// bound on what it prints; neither ever prompts or pages. A repository's configuration is untrusted, so its fsmonitor
// hook is turned off; its other hooks run as they would in the person's own `git worktree add` (a checkout's hook, Git
// LFS). A run answers what happened, each case its own: ran (its exit code and output), not there (`missing`), out of
// time (`timeout`), or could not run (`failed`); the caller decides what each means. A machine that stopped answering (an
// SSH connection that broke) is none of these: nobody knows what the command did there, so `MachineLost` is thrown and
// ends the whole sequence.

import { type Context, withCancel } from "@earendil-works/p4/v1";
import type { ExecutionEnv } from "@earendil-works/p4/v1/server";

/** How long one quick git command may run (a rev-parse, a status, a branch). */
export const GIT_TIMEOUT_MS = 20_000;

/** How long a command that talks to the remote may run (`git fetch` of one branch, `git ls-remote`, `gh pr view`). */
export const REMOTE_TIMEOUT_MS = 30_000;

/** How long `git worktree add` may run: it checks out every file of the branch. */
export const ADD_TIMEOUT_MS = 180_000;

/** The most output a command may print before it is stopped: every answer read here is far smaller. */
const STDOUT_MAX = 1024 * 1024;

/** The error output kept: a command's words for a failure fit in its start. */
const STDERR_MAX = 8 * 1024;

/** What every git and gh command runs with: no prompt, pager or colour; git's fsmonitor hook off; English words. */
const QUIET_ENV: Record<string, string> = {
	GIT_TERMINAL_PROMPT: "0",
	GCM_INTERACTIVE: "never",
	GIT_PAGER: "cat",
	LC_ALL: "C",
	LANG: "C",
	GIT_CONFIG_COUNT: "1",
	GIT_CONFIG_KEY_0: "core.fsmonitor",
	GIT_CONFIG_VALUE_0: "",
	GH_PROMPT_DISABLED: "1",
	GH_NO_UPDATE_NOTIFIER: "1",
	GH_SPINNER_DISABLED: "1",
	GH_PAGER: "cat",
	NO_COLOR: "1",
};

/** The machine stopped answering in a command: whether and how far it ran is unknown. */
export class MachineLost extends Error {}

/** What a command did (see the file's head). */
export type Ran =
	| { readonly kind: "ran"; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
	| { readonly kind: "missing" }
	| { readonly kind: "timeout" }
	| { readonly kind: "failed"; readonly detail: string };

/**
 * Runs `argv` in `cwd` on `env` within `timeout` ms (see the file's head). Rejects when `context` aborts, and with
 * `MachineLost`.
 */
export async function run(
	env: ExecutionEnv,
	argv: readonly string[],
	cwd: string,
	timeout: number,
	context: Context,
): Promise<Ran> {
	const running = withCancel(context);
	let stdout = "";
	let stderr = "";
	let tooLong = false;
	const result = await env.exec(
		argv,
		{
			cwd,
			// An environment takes seconds.
			timeout: timeout / 1000,
			env: QUIET_ENV,
			onOutput: (chunk, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += chunk;
					return;
				}
				if (tooLong) return;
				stdout += chunk;
				if (stdout.length > STDOUT_MAX) {
					tooLong = true;
					running.cancel(new Error("worktrees: the output bound was reached"));
				}
			},
		},
		running.context,
	);
	if (result.ok) return { kind: "ran", exitCode: result.value.exitCode, stdout, stderr };
	context.abortSignal?.throwIfAborted();
	if (tooLong) return { kind: "failed", detail: `${argv[0]} printed more than 1 MiB` };
	if (result.error.code === "spawn_error") return { kind: "missing" };
	if (result.error.code === "timeout") return { kind: "timeout" };
	if (result.error.code === "unknown") throw new MachineLost(result.error.message);
	return { kind: "failed", detail: result.error.message };
}

/** Whether `path` is there on `env`, or why that can't be told. Rejects with `MachineLost`. */
export async function onDisk(env: ExecutionEnv, path: string, context: Context): Promise<boolean | string> {
	const found = await env.exists(path, context);
	if (found.ok) return found.value;
	context.abortSignal?.throwIfAborted();
	if (found.error.code === "unknown") throw new MachineLost(found.error.message);
	return found.error.message;
}

/** The first line of `text` that says something, trimmed, at most 300 characters. */
export function firstLine(text: string): string {
	const line = text
		.split("\n")
		.map((each) => each.trim())
		.find((each) => each !== "");
	return (line ?? "").slice(0, 300);
}

/** Words for a run that did not answer as hoped: its first line of error output, or what happened. */
export function whyNot(ran: Ran, what: string): string {
	switch (ran.kind) {
		case "ran":
			return firstLine(ran.stderr) || firstLine(ran.stdout) || `${what} exited with ${ran.exitCode}`;
		case "missing":
			return `${what}: the command is not installed`;
		case "timeout":
			return `${what} took too long`;
		case "failed":
			return `${what} could not run: ${ran.detail}`;
	}
}

/** Whether `ran` ran and exited 0. */
export function succeeded(ran: Ran): ran is Extract<Ran, { readonly kind: "ran" }> {
	return ran.kind === "ran" && ran.exitCode === 0;
}
