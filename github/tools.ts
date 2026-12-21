// The agents' watch tools, behind code mode in the namespace `atlas__github__tools`: watch the pull request of the
// branch the calling conversation works on (or a number of its repository), stop watching, list the watches. Each call
// holds `PullRequest { session }` as the session's worker, so the server checks the machine rule (Work) at a new watch.

import {
	agentTool,
	arr,
	bool,
	type Context,
	described,
	int,
	invalid,
	obj,
	opt,
	type SessionId,
	str,
} from "@earendil-works/p4/v1";
import type { ConversationKey, Location } from "@earendil-works/p4/v1/harness";
import { type ConversationId, chord } from "@earendil-works/p4/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/p4/v1/worker/harness";
import { countChecks } from "./checks.ts";
import { GithubToolsKind, PullRequest, type Watch, type WatchAnswer } from "./contract.ts";

/** Where a conversation works now, by its key; none when it works nowhere. */
export type LocationOf = (conversation: ConversationKey, context: Context) => Promise<Location | undefined>;

/** The calling conversation's key, from the tool call's conversation id. */
export type KeyOf = (conversationId: ConversationId) => ConversationKey;

/** The three tools for session `session`'s agents. */
export function watchTools(session: SessionId, locationOf: LocationOf, keyOf: KeyOf): readonly CodeModeTool[] {
	return [watchTool(session, locationOf, keyOf), unwatchTool(session, keyOf), watchesTool(session)];
}

/** A watch as the tools answer it. */
const ToolWatch = obj({
	repository: str(),
	number: int(),
	title: str(),
	url: str(),
	conversation: str(),
	note: str(),
});

/** A watch as the tools answer it: a note when its reads fail or it stopped telling comments. */
function toolWatch(watch: Watch) {
	const note =
		watch.failures >= 3
			? `its last ${watch.failures} reads failed (${watch.problem}${watch.detail === "" ? "" : `: ${watch.detail}`}); it reads every 5 minutes now`
			: watch.muted
				? "it no longer wakes you for reviews and comments (too many in a row)"
				: "";
	return {
		repository: watch.repository,
		number: watch.number,
		title: watch.title,
		url: watch.url ?? "",
		conversation: watch.conversation,
		note,
	};
}

/** Why a watch could not start, in words for the agent; the empty states say what a person must do. */
function refusal(answer: Exclude<WatchAnswer, { kind: "watching" }>): string {
	switch (answer.kind) {
		case "notOpen":
			return `github: pull request #${answer.number} is ${answer.state}: there is nothing to watch`;
		case "ghMissing":
			return "github: the gh command is not installed on this machine; ask the person to install GitHub CLI there";
		case "notSignedIn":
			return "github: gh is not signed in on this machine; ask the person to run `gh auth login` in a terminal there";
		case "notRepository":
			return "github: the folder this conversation works in is not a git repository";
		case "noRemote":
			return "github: this repository has no GitHub remote";
		case "noPullRequest":
			return answer.branch === ""
				? "github: the folder is on no branch, so it has no pull request; pass `number`"
				: `github: branch ${answer.branch} has no pull request yet; open one first, or pass \`number\``;
		case "failed":
			return `github: gh could not read the pull request: ${answer.detail}`;
	}
}

/** `atlas__github__tools__watch`: watches a pull request and wakes the agent when it changes. */
function watchTool(session: SessionId, locationOf: LocationOf, keyOf: KeyOf) {
	return defineTool({
		name: agentTool(GithubToolsKind.name, "watch"),
		description:
			"Watch a GitHub pull request: the one of the branch checked out where this conversation works, or pull request " +
			"`number` of that repository. While it is watched you get one message when something changes: a check fails, " +
			"all checks finish, a new review, review thread or comment arrives (not your own), the branch gets conflicts or " +
			"falls behind its base, or it is merged or closed (the watch then ends). After calling this, finish what you can " +
			"now and end your turn: do not wait or poll, the message wakes you. Watching a pull request already watched " +
			"answers `already: true`; do not watch it again. Call atlas__github__tools__unwatch before you hand the work back " +
			"to the person. Answers { repository, number, title, url, already, checks } (checks: the counts now).",
		parameters: obj({
			number: opt(
				described(int({ min: 1 }), "A pull request number of the repository; leave out for the branch's."),
			),
		}),
		structuredOutputSchema: obj({
			repository: str(),
			number: int(),
			title: str(),
			url: str(),
			already: bool(),
			checks: str(),
		}),
		execute: async ({ number }, api, context) => {
			const conversation = keyOf(api.conversationId);
			const at = await locationOf(conversation, context);
			if (at === undefined)
				throw invalid("args", "github: this conversation works on no machine, so it has no pull request to watch");
			const answer = await chord(
				async (ctx) =>
					(await ctx.get(PullRequest, { session })).watch(
						{ at, conversation, ...(number === undefined ? {} : { number }) },
						ctx,
					),
				context,
			);
			if (answer.kind !== "watching") throw invalid("args", refusal(answer));
			const counts = countChecks(answer.pr.checks);
			return answered({
				repository: answer.watch.repository,
				number: answer.watch.number,
				title: answer.watch.title,
				url: answer.watch.url ?? "",
				already: answer.already,
				checks: `${counts.failing} failing, ${counts.running} running, ${counts.passing} passing, ${counts.skipped} skipped`,
			});
		},
	});
}

/** `atlas__github__tools__unwatch`: stops watching. */
function unwatchTool(session: SessionId, keyOf: KeyOf) {
	return defineTool({
		name: agentTool(GithubToolsKind.name, "unwatch"),
		description:
			"Stop watching pull request `number`, or, without it, every pull request this conversation watches. Call it " +
			"before you hand the work back to the person. Answers { stopped } (how many watches stopped).",
		parameters: obj({
			number: opt(
				described(int({ min: 1 }), "The pull request number; leave out for all this conversation watches."),
			),
		}),
		structuredOutputSchema: obj({ stopped: int() }),
		execute: async ({ number }, api, context) => {
			const which = number === undefined ? { conversation: keyOf(api.conversationId) } : { number };
			const answer = await chord(
				async (ctx) => (await ctx.get(PullRequest, { session })).unwatch(which, ctx),
				context,
			);
			return answered(answer);
		},
	});
}

/** `atlas__github__tools__watches`: the session's watches. */
function watchesTool(session: SessionId) {
	return defineTool({
		name: agentTool(GithubToolsKind.name, "watches"),
		description:
			"The pull requests watched in this session, oldest first: { watches: [{ repository, number, title, url, " +
			'conversation, note }] }. `conversation` is the conversation told ("": the main one); `note` says when its ' +
			"reads fail or it stopped telling reviews and comments.",
		parameters: obj({}),
		structuredOutputSchema: obj({ watches: arr(ToolWatch) }),
		execute: async (_args, _api, context) => {
			const watches = await chord(
				async (ctx) => (await ctx.get(PullRequest, { session })).watching({}, ctx),
				context,
			);
			return answered({ watches: watches.map(toolWatch) });
		},
	});
}
