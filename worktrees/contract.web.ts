// The Worktrees plugin's web contract (`atlas-worktrees/contract.web`): its side entry's token, so another page part
// opens the Worktree pane of a session.

import { plugin } from "@earendil-works/p4/v1/web";

/** The plugin's names on the page: its side entry's token. */
const worktreesWeb = plugin("atlas.worktrees");

/** The Worktree pane, a side entry of `SessionParts`: the session's worktree, and a start on an existing branch. */
export const WorktreePane = worktreesWeb.sidePart<undefined>("worktree");
