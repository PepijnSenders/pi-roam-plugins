// The plugin on the server: both connections (`connections.ts`), the Settings thing over them, their sign-in flows, the
// rule a session's worker reads before a tool call, and the request for a person's yes. Every method of the Settings
// thing is an owner's: an Admin who is none sees how both services stand and changes nothing.

import {
	allow,
	type Ctx,
	constant,
	contribute,
	defineFacet,
	deny,
	type FacetHost,
	forbidden,
	invalid,
	type P4Principal,
	type PersonId,
} from "@earendil-works/p4/v1";
import { callerKey, OwnerAccess, serveRequestTypes, thingServer } from "@earendil-works/p4/v1/server";
import { CredentialFlows, CredentialSignIns, OAuthReturnReceiver } from "@earendil-works/p4/v1/server/auth";
import { Connections, serveConnections } from "./connections.ts";
import { ActionRequest, BROWSER, ConnectorGate, ConnectorsKind, FLOWS, SERVICES } from "./contract.ts";
import { messages, serviceName } from "./messages.ts";
import { connectorsPlugin } from "./plugin.ts";
import { redirectAddress, signInFlow } from "./sign-in-flow.ts";

export default defineFacet((host, self) => {
	serveConnections(host);
	serveSettings(host);
	serveGate(host);
	serveRequestTypes(self, [ActionRequest]);
	contribute(host, connectorsPlugin.id("flows"), (object) => {
		const returns = object.registry(OAuthReturnReceiver);
		object.contribute(
			CredentialFlows,
			SERVICES.map((service) => signInFlow(service, () => returns.value)),
		);
	});
});

/** Serves the Settings thing: see the file's head. */
function serveSettings(host: FacetHost<P4Principal>): void {
	thingServer(host, ConnectorsKind, {
		// Manage gives every member: built only for a caller holding it, a person (Manage is for people).
		implement: ({ caller, thing, self }) => {
			const connections = self.get(Connections, {});
			/** The caller, an owner now; anyone else is refused. */
			const owner = async (ctx: Ctx<P4Principal>): Promise<PersonId> => {
				if (caller.kind !== "person") throw notOwner();
				// A caller key reads the person's id alone (the name is no part of it).
				const key = callerKey({ kind: "person", person: caller.person, name: "" });
				if (!(await ctx.get(OwnerAccess, { callerKey: key })).owner.value) throw notOwner();
				return caller.person;
			};
			return {
				services: () => connections.services,
				redirectAddresses: async (_args, ctx) => {
					await owner(ctx);
					return {
						slack: redirectAddress("slack", ctx.admittedOrigin) ?? null,
						gmail: redirectAddress("gmail", ctx.admittedOrigin) ?? null,
					};
				},
				setClient: async ({ service, clientId, clientSecret }, ctx) => {
					await owner(ctx);
					// Pasted: a space or a line end around it is no part of it.
					const client = { clientId: clientId.trim(), clientSecret: clientSecret.trim() };
					if (!PRINTABLE.test(client.clientId) || !PRINTABLE.test(client.clientSecret)) {
						throw invalid("args", "connectors: a client id and a client secret are one word each", {
							message: messages.message("clientWords"),
						});
					}
					return connections.setClient({ service, ...client }, ctx);
				},
				removeClient: async (args, ctx) => {
					await owner(ctx);
					return connections.removeClient(args, ctx);
				},
				setAccess: async (args, ctx) => {
					await owner(ctx);
					return connections.setAccess(args, ctx);
				},
				setPlace: async (args, ctx) => {
					await owner(ctx);
					return connections.setPlace(args, ctx);
				},
				startSignIn: async ({ service }, ctx) => {
					const person = await owner(ctx);
					if (connections.services.value[service].clientId === "") {
						throw invalid("args", `connectors: ${service} has no client yet`, {
							message: messages.message("needsClient"),
						});
					}
					const browserOrigin = ctx.admittedOrigin;
					if (browserOrigin === undefined || redirectAddress(service, browserOrigin) === undefined) {
						throw invalid("args", `connectors: ${service} takes no return to this address`, {
							message: messages.message("needsHttps", serviceName(service)),
						});
					}
					const signIns = await ctx.get(CredentialSignIns, { person });
					return signIns.start({ flow: FLOWS[service], method: BROWSER, thing, browserOrigin }, ctx);
				},
				signIn: async ({ service, attempt }, ctx) =>
					connections.signIn({ service, attempt, person: await owner(ctx) }, ctx),
				signOut: async (args, ctx) => {
					await owner(ctx);
					return connections.signOut(args, ctx);
				},
			};
		},
	});
}

/** One word of printable ASCII: what a client id and a client secret are. */
const PRINTABLE = /^[\x21-\x7e]+$/;

/** The refusal of anyone but an owner. */
function notOwner() {
	return forbidden("connectors: only an owner may change these sign-ins", { message: messages.message("ownerOnly") });
}

/** Serves `ConnectorGate`: to the worker of the session it names alone. */
function serveGate(host: FacetHost<P4Principal>): void {
	host.serve(
		ConnectorGate,
		(_params, _principal, _admitted, self) => {
			const connections = self.get(Connections, {});
			return { ruleOf: (args, ctx) => connections.ruleOf(args, ctx) };
		},
		{
			admit: ({ session }, principal) =>
				constant(
					principal.kind === "worker" && principal.session === session
						? allow({})
						: deny("connectors: the session's own worker only"),
				),
		},
	);
}
