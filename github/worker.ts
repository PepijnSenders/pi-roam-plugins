// The GitHub plugin on a session's worker: the agents' watch tools in the namespace `atlas__github__tools`, given through
// the GitHub tools thing in effect, each while its switch is on (`switchedTools`), with the kind's own make, config and
// switch. A watch tells the conversation that started it, at the place that conversation works, read from the open
// harness at the call.

import { contribute, defineFacet } from "@earendil-works/p4/v1";
import { conversationKey } from "@earendil-works/p4/v1/harness";
import { WorkerRuntime } from "@earendil-works/p4/v1/worker";
import { SessionHarness, switchedTools, switchesTools } from "@earendil-works/p4/v1/worker/harness";
import { GithubToolsKind, WATCH_SWITCHES } from "./contract.ts";
import { githubPlugin } from "./plugin.ts";
import { watchTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, GithubToolsKind, {
		description:
			"Watch a GitHub pull request and get a message when its checks, reviews, comments or state change, instead of " +
			"polling it.",
		names: WATCH_SWITCHES,
		seed: "GitHub",
	});
	// The tools read registries (the session, the open harness): a facet's setup only contributes, so they come from a
	// host-lifetime object of its own.
	contribute(host, githubPlugin.id("agent"), (own) => {
		const session = own.registry(WorkerRuntime).value.session;
		const harness = own.registry(SessionHarness);
		switchedTools(
			own,
			GithubToolsKind,
			watchTools(
				session,
				async (conversation, context) => harness.value?.location(conversation, context),
				conversationKey,
			),
		);
	});
});
