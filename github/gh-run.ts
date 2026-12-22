// gh on a machine: `gh pr view` for the branch checked out in a folder, then `gh api graphql` for its reviews and
// unresolved threads. The program itself with an argv (no shell), a timeout and a bound on what it prints; gh never
// prompts, pages or checks for updates. The machine's own gh sign-in is used: Pi keeps no token. gh runs git in a
// repository whose configuration is untrusted, so the configuration's fsmonitor hook is turned off for it.

import { type Context, invalid, withCancel } from "@earendil-works/p4/v1";
import type { ExecutionEnv } from "@earendil-works/p4/v1/server";
import type { PrDetails, PrRead } from "./contract.ts";
import {
	DETAILS_QUERY,
	detailsOf,
	failureOf,
	firstLine,
	pullRequestOf,
	type RepositoryRef,
	repositoryOf,
	VIEW_FIELDS,
} from "./gh-parse.ts";
import { messages } from "./messages.ts";
import { type Snapshot, snapshotOf } from "./watch-diff.ts";

/** How long one gh command may run. */
const GH_TIMEOUT_MS = 20_000;

/** The most output a gh command may print before it is stopped: a pull request's JSON is far smaller. */
const STDOUT_MAX = 4 * 1024 * 1024;

/** The error output kept: gh's words for a failure fit in its start. */
const STDERR_MAX = 8 * 1024;

/** What every gh command runs with: no prompt, pager, colour, spinner or update check; git's fsmonitor hook off. */
const GH_ENV: Record<string, string> = {
	GH_PROMPT_DISABLED: "1",
	GH_NO_UPDATE_NOTIFIER: "1",
	GH_SPINNER_DISABLED: "1",
	GH_PAGER: "cat",
	NO_COLOR: "1",
	CLICOLOR: "0",
	GIT_TERMINAL_PROMPT: "0",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_CONFIG_COUNT: "1",
	GIT_CONFIG_KEY_0: "core.fsmonitor",
	GIT_CONFIG_VALUE_0: "",
};

/** What a gh command did: ran (its exit code and output), or could not start (gh is not there). */
type Ran =
	| { readonly kind: "ran"; readonly exitCode: number; readonly stdout: string; readonly stderr: string }
	| { readonly kind: "missing" };

/** Runs `argv` in `cwd` on `env` (see the file's head). */
async function runGh(env: ExecutionEnv, argv: readonly string[], cwd: string, context: Context): Promise<Ran> {
	const run = withCancel(context);
	let stdout = "";
	let stderr = "";
	let tooLong = false;
	const result = await env.exec(
		argv,
		{
			cwd,
			// An environment takes seconds.
			timeout: GH_TIMEOUT_MS / 1000,
			env: GH_ENV,
			onOutput: (chunk, _context, info) => {
				if (info.stream === "stderr") {
					if (stderr.length < STDERR_MAX) stderr += chunk;
					return;
				}
				if (tooLong) return;
				stdout += chunk;
				if (stdout.length > STDOUT_MAX) {
					tooLong = true;
					run.cancel(new Error("github: gh's output bound reached"));
				}
			},
		},
		run.context,
	);
	if (result.ok) return { kind: "ran", exitCode: result.value.exitCode, stdout, stderr };
	context.abortSignal?.throwIfAborted();
	if (tooLong)
		throw invalid("args", "github: gh printed more than 4 MiB", { message: messages.message("failedLong") });
	if (result.error.code === "spawn_error") return { kind: "missing" };
	if (result.error.code === "timeout")
		throw invalid("args", `github: gh took longer than ${GH_TIMEOUT_MS / 1000} s`, {
			message: messages.message("timedOut"),
		});
	throw invalid("args", `github: gh could not run: ${result.error.message}`, {
		message: messages.message("couldNotRun"),
	});
}

/** `text` as JSON, `undefined` when it is none. */
function parsed(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}

/**
 * The pull request of the branch checked out in `folder` on `env`, read now: with its reviews and unresolved threads
 * when `details`. Each empty state is its own answer; a timeout or a gh that can't run is refused in words.
 */
export async function readPullRequest(
	env: ExecutionEnv,
	folder: string,
	details: boolean,
	context: Context,
): Promise<PrRead> {
	const view = await runGh(env, ["gh", "pr", "view", "--json", VIEW_FIELDS], folder, context);
	if (view.kind === "missing") return { kind: "ghMissing" };
	if (view.exitCode !== 0) return failureOf(view.exitCode, view.stderr);
	const summary = pullRequestOf(parsed(view.stdout), { kind: "skipped" });
	if (summary === undefined)
		return { kind: "failed", detail: firstLine(view.stderr) || "gh answered no pull request" };
	if (!details) return { kind: "pr", pr: summary };
	return {
		kind: "pr",
		pr: { ...summary, details: await readDetails(env, folder, summary.url, summary.number, context) },
	};
}

/** A read that found no pull request to compare: a read's empty state, or gh's failure. */
export type NoSnapshot = Exclude<PrRead, { readonly kind: "pr" }>;

/**
 * A watched pull request read now, as a watch compares it (`snapshotOf`): pull request `number` of the repository at
 * `folder` (the branch's when `undefined`), with the details query's reviews, threads, comments and gh's signed-in
 * login. Each empty state is its own answer, as a read's; details that fail fail the whole read.
 */
export async function readSnapshot(
	env: ExecutionEnv,
	folder: string,
	number: number | undefined,
	context: Context,
): Promise<{ readonly kind: "read"; readonly snapshot: Snapshot } | NoSnapshot> {
	const which = number === undefined ? [] : [String(number)];
	const view = await runGh(env, ["gh", "pr", "view", ...which, "--json", VIEW_FIELDS], folder, context);
	if (view.kind === "missing") return { kind: "ghMissing" };
	if (view.exitCode !== 0) return noSnapshot(failureOf(view.exitCode, view.stderr));
	const answer = parsed(view.stdout);
	const summary = pullRequestOf(answer, { kind: "skipped" });
	if (summary === undefined)
		return { kind: "failed", detail: firstLine(view.stderr) || "gh answered no pull request" };
	const repository = repositoryOf(summary.url);
	if (repository === undefined) return { kind: "failed", detail: "the pull request's address names no repository" };
	const details = await runGh(env, detailsArgv(repository, summary.number), folder, context);
	if (details.kind === "missing") return { kind: "ghMissing" };
	if (details.exitCode !== 0)
		return { kind: "failed", detail: firstLine(details.stderr) || `gh exited with ${details.exitCode}` };
	const snapshot = snapshotOf(answer, parsed(details.stdout));
	if (snapshot === undefined) return { kind: "failed", detail: "gh answered no pull request" };
	return { kind: "read", snapshot };
}

/** A failed read as one without a snapshot (a read that failed never holds a pull request). */
function noSnapshot(read: PrRead): NoSnapshot {
	return read.kind === "pr" ? { kind: "failed", detail: "gh answered no pull request" } : read;
}

/** The details query's command for pull request `number` of `repository`. */
function detailsArgv(repository: RepositoryRef, number: number): string[] {
	return [
		"gh",
		"api",
		"graphql",
		"--hostname",
		repository.host,
		"-f",
		`query=${DETAILS_QUERY}`,
		"-f",
		`owner=${repository.owner}`,
		"-f",
		`name=${repository.name}`,
		"-F",
		`number=${number}`,
	];
}

/** Pull request `number`'s reviews and unresolved threads, or why they could not be read. */
async function readDetails(
	env: ExecutionEnv,
	folder: string,
	url: string | null,
	number: number,
	context: Context,
): Promise<PrDetails> {
	const repository = repositoryOf(url);
	if (repository === undefined) return { kind: "failed", detail: "the pull request's address names no repository" };
	const answer = await runGh(env, detailsArgv(repository, number), folder, context);
	if (answer.kind === "missing") return { kind: "failed", detail: "gh is gone" };
	if (answer.exitCode !== 0)
		return { kind: "failed", detail: firstLine(answer.stderr) || `gh exited with ${answer.exitCode}` };
	return detailsOf(parsed(answer.stdout));
}
