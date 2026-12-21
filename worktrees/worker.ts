// The Worktrees plugin on a session's worker: the place switch's part, which makes a new session's worktree before its
// agent's first turn (`starter.ts`) while the nearest place switch the agents hold is on; and the agents' tools in the
// namespace `atlas__worktrees__tools`, given through the Worktrees tools thing in effect, each while its switch is on
// (`switchedTools`).

import { contribute, defineFacet, withTicks } from "@earendil-works/p4/v1";
import { conversationKey } from "@earendil-works/p4/v1/harness";
import { WorkerRuntime } from "@earendil-works/p4/v1/worker";
import {
	againWhen,
	SessionHarness,
	SessionSettings,
	switchedTools,
	switchesTools,
	thingHarness,
} from "@earendil-works/p4/v1/worker/harness";
import { PlaceKind, TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { worktreesPlugin } from "./plugin.ts";
import { Starter } from "./starter.ts";
import { worktreeTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, WorktreesToolsKind, {
		description:
			"Where this conversation works in git, and continuing an existing branch or pull request in a worktree of its own.",
		names: TOOL_SWITCHES,
		seed: "Worktree tools",
	});
	// The part and the tools read registries (the session, the open harness, its settings): a facet's setup only
	// contributes, so they come from a host-lifetime object of its own.
	contribute(host, worktreesPlugin.id("agent"), (own) => {
		const runtime = own.registry(WorkerRuntime).value;
		const harness = own.registry(SessionHarness);
		const starter = new Starter(runtime, harness, own.registry(SessionSettings));
		thingHarness(own, PlaceKind, (things) => {
			// The nearest switch decides (an override kind: one per place, the nearest applies).
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			if (read === undefined) return {};
			const on = read.on.value;
			return {
				hooks: starter.gate(on),
				again: againWhen([read.on], (now) => now),
				...(on ? { ready: (context) => starter.ensure(context) } : {}),
			};
		});
		switchedTools(
			own,
			WorktreesToolsKind,
			worktreeTools(
				runtime.session,
				async (conversation, context) => harness.value?.location(conversation, context),
				conversationKey,
			),
		);
	});
});
