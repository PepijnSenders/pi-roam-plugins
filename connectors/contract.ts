// The plugin's contract: the two services, what the owner may let the agents do with each (`Access`) and the OAuth
// scopes that asks for, the one thing in Global whose Settings hold both (`ConnectorsKind`), the rule a session's
// worker reads before a tool call (`ConnectorGate`), and the request a person answers before a call that sends or
// changes something (`ActionRequest`). No member here carries a client secret, a token or a code out of the server:
// a secret goes in through `setClient` and is never read back.

import {
	admin,
	arr,
	bool,
	editor,
	lit,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	Server,
	SessionId,
	type Static,
	str,
	ThingId,
	union,
	WorkspaceId,
} from "@earendil-works/p4/v1";
import { AttemptId, type FlowName } from "@earendil-works/p4/v1/auth";
import { messages } from "./messages.ts";
import { connectorsPlugin } from "./plugin.ts";

/** The services, in the order Settings shows them. Each is also its MCP server's name: `mcp__slack__…`. */
export const SERVICES = ["slack", "gmail"] as const;

/** One of the services. */
export const ServiceId = oneOf(...SERVICES);

/** One of the services (see `SERVICES`). */
export type ServiceId = Static<typeof ServiceId>;

/**
 * What the agents may do with a service: `read` only; `drafts`: read and make drafts, which only a person sends (Gmail
 * alone has scopes for that); `write`: read, send and change, each such call after a person's yes.
 */
export const Access = oneOf("read", "drafts", "write");

/** What the agents may do with a service (see the schema). */
export type Access = Static<typeof Access>;

/** Slack's scopes for reading. */
const SLACK_READ = [
	"search:read.public",
	"search:read.private",
	"search:read.mpim",
	"search:read.im",
	"search:read.files",
	"search:read.users",
	"channels:read",
	"groups:read",
	"mpim:read",
	"im:read",
	"channels:history",
	"groups:history",
	"mpim:history",
	"im:history",
	"files:read",
	"emoji:read",
	"reactions:read",
	"canvases:read",
	"users:read",
	"users:read.email",
];

/** Gmail's scope for reading. */
const GMAIL_READ = "https://www.googleapis.com/auth/gmail.readonly";

/**
 * The OAuth scopes each choice asks for, so the service itself refuses what the choice leaves out. The choices a
 * service has are the keys here.
 */
export const SCOPES: Readonly<Record<ServiceId, Partial<Readonly<Record<Access, readonly string[]>>>>> = {
	slack: {
		read: SLACK_READ,
		write: [
			...SLACK_READ,
			"chat:write",
			"reactions:write",
			"canvases:write",
			"channels:write",
			"groups:write",
			"mpim:write",
			"im:write",
			"files:write",
		],
	},
	gmail: {
		read: [GMAIL_READ],
		// `drafts.create` makes a draft and can neither send nor change one: Google refuses the rest.
		drafts: [GMAIL_READ, "https://www.googleapis.com/auth/gmail.drafts.create"],
		write: [GMAIL_READ, "https://www.googleapis.com/auth/gmail.modify"],
	},
};

/** The scopes choice `access` of `service` asks for; `undefined` for a choice the service doesn't have. */
export function scopesOf(service: ServiceId, access: Access): readonly string[] | undefined {
	return SCOPES[service][access];
}

/** Each service's sign-in flow at Auth. */
export const FLOWS: Readonly<Record<ServiceId, FlowName>> = {
	slack: connectorsPlugin.id("slack") as string as FlowName,
	gmail: connectorsPlugin.id("gmail") as string as FlowName,
};

/** The one way to sign in: at the service's page in the browser. */
export const BROWSER = "browser";

/**
 * Why a sign-in ended without the owner signing out: the service `refused` to renew it, the owner chose another
 * `access` or another `client`, its saved tokens are `lost`, or the service gave `excess` rights at a renewal.
 */
export const Ended = obj({
	why: oneOf("refused", "access", "client", "lost", "excess"),
	/** The service's error code for `refused` (letters and `_` alone: never text the service wrote), else `""`. */
	code: str({ max: 50 }),
});

/** Why a sign-in ended (see the schema). */
export type Ended = Static<typeof Ended>;

/** How a service stands: no client yet, signed out (after a sign-in that ended by itself: why), or signed in. */
export const SignInState = union([
	obj({ kind: lit("notSetUp") }),
	obj({ kind: lit("signedOut"), ended: union([Ended, nul()]) }),
	/** `who`: the account, `""` when the service didn't say; `partial`: it left out rights the choice asked for. */
	obj({ kind: lit("signedIn"), who: str(), partial: bool() }),
]);

/** A service as Settings shows it. */
export const ServiceState = obj({
	/** The client id of the owner's app, `""` before the setup. Its secret is saved and shown nowhere. */
	clientId: str(),
	access: Access,
	/** Where the service's MCP server is made: the agents there and below get its tools. `null`: not chosen. */
	place: union([WorkspaceId, nul()]),
	signIn: SignInState,
});

/** A service as Settings shows it (see the schema). */
export type ServiceState = Static<typeof ServiceState>;

/** Both services as Settings shows them. */
export const Services = obj({ slack: ServiceState, gmail: ServiceState });

/**
 * Slack and Gmail for the agents: one in Global, seeded. Manage (people, an Admin's) shows how both stand; every method
 * is an owner's alone, checked at each call, since the sign-ins are the owner's own accounts.
 */
export const ConnectorsKind = connectorsPlugin.thing("settings", {
	version: 1,
	seed: { name: "Slack and Gmail", input: {} },
	input: obj({}),
	state: { services: Services },
	methods: {
		/** The redirect address to register for each service, from the page's own address; `null`: not possible here. */
		redirectAddresses: method(obj({}), obj({ slack: union([str(), nul()]), gmail: union([str(), nul()]) })),
		/** Saves the client of the owner's app. Another client id ends the sign-in. */
		setClient: method(
			obj({
				service: ServiceId,
				clientId: str({ min: 1, max: 300 }),
				clientSecret: str({ min: 1, max: 1000 }),
			}),
		),
		/** Signs out and forgets the client. */
		removeClient: method(obj({ service: ServiceId })),
		/** Chooses what the agents may do. Another choice ends the sign-in: the new one needs its own. */
		setAccess: method(obj({ service: ServiceId, access: Access })),
		/** Chooses where the MCP server is made; one made elsewhere is removed. */
		setPlace: method(obj({ service: ServiceId, place: WorkspaceId })),
		/** Starts a sign-in at the service: Auth's attempt. */
		startSignIn: method(obj({ service: ServiceId }), AttemptId),
		/** Signs in with the caller's finished attempt. */
		signIn: method(obj({ service: ServiceId, attempt: AttemptId })),
		/** Signs out, here and at the service; `revoked`: whether the service confirmed it. */
		signOut: method(obj({ service: ServiceId }), obj({ revoked: bool() })),
	},
	ticks: {
		manage: {
			label: messages.message("tickManage"),
			for: "people",
			atLeast: admin,
			gives: [
				"services",
				"redirectAddresses",
				"setClient",
				"removeClient",
				"setAccess",
				"setPlace",
				"startSignIn",
				"signIn",
				"signOut",
			],
		},
	},
});

/** What a service's MCP server allows now: which service, by which choice, signed in by whom. */
export const Rule = obj({ service: ServiceId, access: Access, person: union([PersonId, nul()]) });

/** What a service's MCP server allows now (see the schema). */
export type Rule = Static<typeof Rule>;

/** The rule of a thing's tools, for the worker of session `session` alone. */
export const ConnectorGate = connectorsPlugin.remote("gate", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** The rule of MCP server `thing`'s tools; `null`: it is not one of this plugin's. */
		ruleOf: method(obj({ thing: ThingId }), union([Rule, nul()])),
	},
});

/** The longest call a person is asked about, in characters over all its arguments: past it, the call is refused. */
export const MAX_SHOWN = 60_000;

/** How long a call waits for a person's answer. */
export const ASK_MS = 60 * 60_000;

/**
 * An agent's ask to run one tool call that sends or changes something: the tool and every argument, whole. Asked of the
 * person whose account it is. A yes runs that one call.
 */
export const ActionRequest = connectorsPlugin.request("action", {
	version: 1,
	input: obj({
		service: ServiceId,
		/** The tool, as the agent named it. */
		tool: str({ max: 200 }),
		fields: arr(obj({ name: str({ max: MAX_SHOWN }), value: str({ max: MAX_SHOWN }) })),
	}),
	answer: obj({}),
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: editor },
	lasts: ASK_MS,
	title: messages.message("requestTitle"),
	describe: ({ service, tool }) => `${service === "slack" ? "Slack" : "Gmail"}: ${tool}`,
	waiting: "Waiting for a person's yes",
});
