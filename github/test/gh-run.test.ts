// gh run on a machine (`gh-run.ts`) against a stand-in environment that answers each command as gh would: the argv
// asked (no shell), the folder and the environment it runs with, and what each answer becomes.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/p4/v1";
import type { ExecutionEnv } from "@earendil-works/p4/v1/server";
import { DETAILS_QUERY, VIEW_FIELDS } from "../gh-parse.ts";
import { readPullRequest } from "../gh-run.ts";
import { DETAILS, NO_PULL_REQUEST, NOT_SIGNED_IN, OPEN_VIEW } from "./fixtures.ts";

/** One command's answer: it ran (its exit code and output), or it failed to run with an execution error's code. */
type Answer =
	| { readonly exitCode: number; readonly stdout?: string; readonly stderr?: string }
	| { readonly error: "spawn_error" | "timeout" | "unknown" };

/** A command the stand-in was asked to run. */
type Asked = {
	readonly argv: readonly string[];
	readonly cwd: string | undefined;
	readonly env: Record<string, string>;
};

type ExecOptions = {
	readonly cwd?: string;
	readonly env?: Record<string, string>;
	readonly timeout?: number;
	readonly onOutput?: (text: string, ctx: unknown, info: { readonly stream: "stdout" | "stderr" }) => void;
};

/** An environment that answers its commands in turn with `answers`, and records what it was asked. */
function standInEnv(answers: readonly Answer[]): { readonly env: ExecutionEnv; readonly asked: Asked[] } {
	const asked: Asked[] = [];
	const exec = async (argv: string | readonly string[], options: ExecOptions | undefined, ctx: unknown) => {
		assert.ok(Array.isArray(argv), "an argv, no shell");
		assert.ok(typeof options?.timeout === "number" && options.timeout > 0, "a timeout");
		asked.push({ argv, cwd: options?.cwd, env: options?.env ?? {} });
		const answer = answers[asked.length - 1];
		assert.ok(answer !== undefined, `an answer for command ${asked.length}`);
		if ("error" in answer) {
			// The shape of the environment's `ExecutionError` (not part of the plugin API): its code and message.
			return { ok: false, error: Object.assign(new Error(answer.error), { code: answer.error }) };
		}
		if (answer.stdout !== undefined) options?.onOutput?.(answer.stdout, ctx, { stream: "stdout" });
		if (answer.stderr !== undefined) options?.onOutput?.(answer.stderr, ctx, { stream: "stderr" });
		return { ok: true, value: { exitCode: answer.exitCode } };
	};
	// Only `exec` is used: the rest of the environment (its files) is left out.
	return { env: { exec } as unknown as ExecutionEnv, asked };
}

const FOLDER = "/home/ann/shop";

describe("readPullRequest", () => {
	it("reads the pull request, then its reviews and threads from the repository its address names", async () => {
		const { env, asked } = standInEnv([
			{ exitCode: 0, stdout: JSON.stringify(OPEN_VIEW) },
			{ exitCode: 0, stdout: JSON.stringify(DETAILS) },
		]);
		const read = await readPullRequest(env, FOLDER, true, context);
		assert.equal(read.kind, "pr");
		if (read.kind !== "pr") return;
		assert.equal(read.pr.number, 123);
		assert.equal(read.pr.details.kind, "read");
		if (read.pr.details.kind === "read") assert.equal(read.pr.details.threads.length, 2);
		assert.deepEqual(asked[0]?.argv, ["gh", "pr", "view", "--json", VIEW_FIELDS]);
		assert.deepEqual(asked[1]?.argv, [
			"gh",
			"api",
			"graphql",
			"--hostname",
			"github.com",
			"-f",
			`query=${DETAILS_QUERY}`,
			"-f",
			"owner=acme",
			"-f",
			"name=shop",
			"-F",
			"number=123",
		]);
		for (const each of asked) {
			assert.equal(each.cwd, FOLDER);
			assert.equal(each.env.GH_PROMPT_DISABLED, "1");
			assert.equal(each.env.GIT_CONFIG_KEY_0, "core.fsmonitor");
		}
	});

	it("asks only gh pr view for the chip (no details)", async () => {
		const { env, asked } = standInEnv([{ exitCode: 0, stdout: JSON.stringify(OPEN_VIEW) }]);
		const read = await readPullRequest(env, FOLDER, false, context);
		assert.equal(read.kind === "pr" && read.pr.details.kind, "skipped");
		assert.equal(asked.length, 1);
	});

	it("keeps the pull request when its details fail", async () => {
		const { env } = standInEnv([
			{ exitCode: 0, stdout: JSON.stringify(OPEN_VIEW) },
			{ exitCode: 1, stderr: "HTTP 403: Resource not accessible by integration\n" },
		]);
		const read = await readPullRequest(env, FOLDER, true, context);
		assert.equal(read.kind, "pr");
		if (read.kind === "pr")
			assert.deepEqual(read.pr.details, {
				kind: "failed",
				detail: "HTTP 403: Resource not accessible by integration",
			});
	});

	it("answers gh missing when gh can't be started", async () => {
		const { env } = standInEnv([{ error: "spawn_error" }]);
		assert.deepEqual(await readPullRequest(env, FOLDER, true, context), { kind: "ghMissing" });
	});

	it("answers not signed in", async () => {
		const { env } = standInEnv([{ exitCode: 4, stderr: NOT_SIGNED_IN }]);
		assert.deepEqual(await readPullRequest(env, FOLDER, true, context), { kind: "notSignedIn" });
	});

	it("answers no pull request for the branch", async () => {
		const { env, asked } = standInEnv([{ exitCode: 1, stderr: NO_PULL_REQUEST }]);
		assert.deepEqual(await readPullRequest(env, FOLDER, true, context), {
			kind: "noPullRequest",
			branch: "feature/pane",
		});
		assert.equal(asked.length, 1, "no details asked");
	});

	it("refuses in words when gh times out", async () => {
		const { env } = standInEnv([{ error: "timeout" }]);
		await assert.rejects(readPullRequest(env, FOLDER, true, context), /longer than/);
	});

	it("answers failed for output that is no pull request", async () => {
		const { env } = standInEnv([{ exitCode: 0, stdout: "not json" }]);
		assert.deepEqual(await readPullRequest(env, FOLDER, true, context), {
			kind: "failed",
			detail: "gh answered no pull request",
		});
	});
});
