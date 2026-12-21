// The Worktrees plugin on the server: the place switch with its list of worktrees (`place.ts`), the store, a session's
// worktree (`session-worktree.ts`) with the work in flight in this process (`Jobs`), and the Worktrees tools'
// switches. Nothing here removes a worktree or a branch on its own: not when a session ends, is archived or is
// removed. A person's Remove in the place's list is the one way.

import { defineFacet } from "@earendil-works/p4/v1";
import { switchesValue } from "@earendil-works/p4/v1/harness";
import { serveToolSwitches } from "@earendil-works/p4/v1/server/harness";
import { TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { Jobs } from "./jobs.ts";
import { servePlace } from "./place.ts";
import { worktreesPlugin } from "./plugin.ts";
import { serveSessionWorktree } from "./session-worktree.ts";
import { serveStore } from "./store.ts";

/** The Worktrees tools' switches, a value per thing (`switchesValue`). */
const ToolSwitches = worktreesPlugin.thingValue(WorktreesToolsKind, "switches", switchesValue(TOOL_SWITCHES));

export default defineFacet((host) => {
	serveToolSwitches(host, WorktreesToolsKind, TOOL_SWITCHES, ToolSwitches);
	serveStore(host);
	const jobs = new Jobs();
	servePlace(host, jobs);
	serveSessionWorktree(host, jobs);
});
