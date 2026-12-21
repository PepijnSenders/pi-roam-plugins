// The agents' tools, behind code mode in the namespace `atlas__worktrees__tools`: where the calling conversation works
// in git (`info`), and a worktree on an existing branch or a pull request's for the session, moving it there
// (`checkout`, the main conversation's only). Each call holds `SessionWorktree { session }` as the session's worker,
// so the server checks the machine rule (Work). The repository is always the one the session works in: no tool takes a
// path, and none removes anything.

import { agentTool, bool, type Context, described, invalid, obj, type SessionId, str } from "@earendil-works/p4/v1";
import type { ConversationKey, Location } from "@earendil-works/p4/v1/harness";
import { type ConversationId, chord } from "@earendil-works/p4/v1/worker";
import { answered, type CodeModeTool, defineTool } from "@earendil-works/p4/v1/worker/harness";
import { SessionWorktree, WorktreesToolsKind } from "./contract.ts";
import { messages, refusalWords } from "./messages.ts";

/** Where a conversation works now, by its key; none when it works nowhere. */
export type LocationOf = (conversation: ConversationKey, context: Context) => Promise<Location | undefined>;

/** The calling conversation's key, from the tool call's conversation id. */
export type KeyOf = (conversationId: ConversationId) => ConversationKey;

/** The two tools for session `session`'s agents. */
export function worktreeTools(session: SessionId, locationOf: LocationOf, keyOf: KeyOf): readonly CodeModeTool[] {
	return [infoTool(session, locationOf, keyOf), checkoutTool(session)];
}

/** `atlas__worktrees__tools__info`: where the calling conversation works in git. */
function infoTool(session: SessionId, locationOf: LocationOf, keyOf: KeyOf) {
	return defineTool({
		name: agentTool(WorktreesToolsKind.name, "info"),
		description:
			"Where this conversation works in git: { repository (the main checkout's folder), folder (this worktree's " +
			'top folder), branch ("": detached), worktree: the one this plugin made there: { path ("": it made none), ' +
			'branch, base (what a new branch was made from, "" for an existing branch), note (why the base is a local ' +
			'branch, when the fetch failed), session } }. Every field is "" outside a git repository.',
		parameters: obj({}),
		structuredOutputSchema: obj({
			repository: str(),
			folder: str(),
			branch: str(),
			worktree: obj({ path: str(), branch: str(), base: str(), note: str(), session: str() }),
		}),
		execute: async (_args, api, context) => {
			const at = await locationOf(keyOf(api.conversationId), context);
			if (at === undefined) throw invalid("args", "worktrees: this conversation works on no machine");
			const where = await chord(
				async (ctx) => (await ctx.get(SessionWorktree, { session })).where({ at }, ctx),
				context,
			);
			if (where.kind === "gitMissing") throw invalid("args", "worktrees: git is not installed on this machine");
			if (where.kind === "failed") throw invalid("args", `worktrees: git failed (${where.detail})`);
			const none = { path: "", branch: "", base: "", note: "", session: "" };
			if (where.kind === "notRepository")
				return answered({ repository: "", folder: "", branch: "", worktree: none });
			const ours = where.worktree;
			return answered({
				repository: where.repository,
				folder: where.folder,
				branch: where.branch,
				worktree:
					ours === null
						? none
						: { path: ours.path, branch: ours.branch, base: ours.base, note: ours.note, session: ours.session },
			});
		},
	});
}

/** `atlas__worktrees__tools__checkout`: a worktree on an existing branch or pull request, the session moved there. */
function checkoutTool(session: SessionId) {
	return defineTool({
		name: agentTool(WorktreesToolsKind.name, "checkout"),
		scope: "main",
		description:
			"Continue an existing branch or pull request in a worktree of its own: `ref` is a branch name, or a pull " +
			"request as `#123` (its branch read with gh). Makes `<repository>.worktrees/<branch>` beside the repository " +
			"this session works in and moves the session there from your next tool call. A branch only on origin is " +
			"fetched and tracked; a local branch is checked out as it is, so pull if you need what was pushed since. " +
			"Refused, with where, when the branch is checked out in another worktree: never forced. Answers { branch, " +
			"folder, made } (made: false when you already work on that branch).",
		parameters: obj({ ref: described(str({ min: 1, max: 300 }), "A branch name, or a pull request as #123.") }),
		structuredOutputSchema: obj({ branch: str(), folder: str(), made: bool() }),
		execute: async ({ ref }, _api, context) => {
			const answer = await chord(
				async (ctx) => (await ctx.get(SessionWorktree, { session })).checkout({ ref }, ctx),
				context,
			);
			if (answer.kind === "refused") throw invalid("args", `worktrees: ${refusalWords(messages, answer)}`);
			const made = answer.kind === "made";
			return answered({
				branch: made ? answer.worktree.branch : answer.branch,
				folder: answer.location.folder,
				made,
			});
		},
	});
}
