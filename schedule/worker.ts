// The schedule plugin on a session's worker: the agents' schedule tools in the namespace `atlas__schedule__tools`,
// given through the schedule tools thing in effect, each while its switch is on (`switchedTools`), with the kind's own
// make, config and switch. The tools act at the place the session is in.

import { contribute, defineFacet } from "@earendil-works/p4/v1";
import { WorkerRuntime } from "@earendil-works/p4/v1/worker";
import { switchedTools, switchesTools } from "@earendil-works/p4/v1/worker/harness";
import { ScheduleToolsKind, TOOL_SWITCHES } from "./contract.ts";
import { schedulePlugin } from "./plugin.ts";
import { scheduleTools } from "./tools.ts";

export default defineFacet((host, self) => {
	switchesTools(self, ScheduleToolsKind, {
		description:
			"Scheduled tasks: at set times, start a new session at this session's place with a prompt, so an agent does " +
			"the work unattended.",
		names: TOOL_SWITCHES,
		seed: "Scheduled tasks",
	});
	// The tools read the session from the worker's runtime: a facet's setup only contributes, so they come from a
	// host-lifetime object of its own.
	contribute(host, schedulePlugin.id("agent"), (own) => {
		switchedTools(own, ScheduleToolsKind, scheduleTools(own.registry(WorkerRuntime).value.session));
	});
});
