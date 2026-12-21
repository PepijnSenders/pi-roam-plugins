// The GitHub plugin's web contract (`atlas-github/contract.web`): its side entry's token, so another page part opens
// the Pull request pane beside a conversation.

import type { ConversationKey } from "@earendil-works/p4/v1/harness";
import { plugin } from "@earendil-works/p4/v1/web";

/** The plugin's names on the page: its side entry's token. */
const githubWeb = plugin("atlas.github");

/** The Pull request pane, a side entry of `SessionParts`: the pull request of a conversation's branch (none: the view's own). */
export const PullRequestPane = githubWeb.sidePart<ConversationKey | undefined>("pull-request");
