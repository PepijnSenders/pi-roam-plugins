// The plugin on a session's worker: one gate before every tool call, installed in every conversation, subagents and
// code-mode scripts included. It looks only at MCP tools; whether one is of a service's server is asked of Pi's server
// by the thing the tool belongs to, never by its name, which an alias changes. A call that sends or changes something
// raises the request (`ActionRequest`) and sleeps until the person answered; each wake asks again, and the same call
// gets the same request. A yes is for that one call. Whatever fails on the way refuses the call.

import {
	defineFacet,
	forbidden,
	type P4Principal,
	type SessionId,
	SessionRequestWrites,
	type ThingId,
} from "@earendil-works/p4/v1";
import { chord, createMcpToolName, defineExtension, hook, ToolTask } from "@earendil-works/p4/v1/worker";
import { HarnessPlugins } from "@earendil-works/p4/v1/worker/harness";
import { ActionRequest, ConnectorGate } from "./contract.ts";
import { judge } from "./gate.ts";
import { connectorsPlugin } from "./plugin.ts";

/** What every MCP tool's name starts with. */
const MCP = "mcp__";

/** How long a waiting call sleeps before it looks again: a tenth of its wait so far, within these. */
const LOOK_MS = { least: 2_000, most: 30_000 };

/** The gate: see the file's head. Made once, so a reload installs the same. */
const GATE = hook(ToolTask, {
	beforeTool: async (call, api, context) => {
		if (!call.name.startsWith(MCP)) return undefined;
		const agent = await api.agent(context);
		const tool = [...agent.callable, ...agent.tools].find((each) => each.name === call.name);
		if (tool === undefined) return { block: `${call.name} is not offered now.` };
		// Cast: the mcp plugin installs a server thing's tool with its thing, which Durable's type doesn't name. A tool of
		// an mcp.json file has none.
		const { thing } = tool as { readonly thing?: ThingId };
		if (thing === undefined) return undefined;
		const rule = await chord(async (ctx) => {
			const session = sessionOf(ctx.principal);
			return (await ctx.get(ConnectorGate, { session })).ruleOf({ thing }, ctx);
		}, context);
		if (rule === null) return undefined;
		const { service, access, person } = rule;
		const part = (tool.namespace?.name ?? "").slice(MCP.length);
		const plain = (each: string) => createMcpToolName(part, each);
		const verdict = judge(service, access, call.name, plain, call.arguments);
		if (verdict.kind === "pass") return undefined;
		if (verdict.kind === "block") return { block: verdict.why };
		if (person === null) return { block: `Pi is signed out of ${service}.` };
		const { request, status } = await chord(async (ctx) => {
			const writes = await ctx.get(SessionRequestWrites, { session: sessionOf(ctx.principal) });
			return writes.raise(
				{
					type: ActionRequest.name,
					input: { service, tool: call.name, fields: verdict.fields },
					why: `An agent wants to run ${call.name}.`,
					// The account is theirs: nobody else may say yes for it.
					to: [person],
					origin: { conversation: String(api.conversationId), toolCall: call.id },
					invocation: String(api.taskId),
				},
				ctx,
			);
		}, context);
		switch (status) {
			case "resolved":
				return undefined;
			case "open": {
				const asked = await api.memo(connectorsPlugin.id("asked"), api.now(), context);
				const wait = Math.min(LOOK_MS.most, Math.max(LOOK_MS.least, (api.now() - asked) / 10));
				return { sleep: { until: api.now() + wait } };
			}
			case "declined":
				return { block: "The person declined this. Ask them what to change; don't try it again as it is." };
			default:
				return { block: `Nobody answered in time (request ${request}). Nothing was sent or changed.` };
		}
	},
});

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [defineExtension({ name: connectorsPlugin.id("gate"), hooks: [GATE] })]);
});

/** The session whose worker this is. */
function sessionOf(principal: P4Principal | undefined): SessionId {
	if (principal?.kind !== "worker") throw forbidden("connectors: only a session's worker checks its tools");
	return principal.session;
}
