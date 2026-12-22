// What a tool call of a service's MCP server may do (`judge`): pass, be refused, or wait for a person's yes. The tools
// that only read, and those that only make a draft, are named here one by one; every other tool, one the service adds
// tomorrow too, counts as one that sends or changes something. The service checks the rights of the sign-in again
// (its scopes), so this list only decides whom Pi asks.

import type { Access, ServiceId } from "./contract.ts";
import { MAX_SHOWN } from "./contract.ts";

/** The tools that only read. */
const READS: Readonly<Record<ServiceId, readonly string[]>> = {
	slack: [
		"slack_search_public",
		"slack_search_public_and_private",
		"slack_search_channels",
		"slack_search_users",
		"slack_search_emojis",
		"slack_read_channel",
		"slack_read_thread",
		"slack_read_canvas",
		"slack_read_file",
		"slack_read_user_profile",
		"slack_list_channel_members",
		"slack_get_reactions",
	],
	gmail: ["list_drafts", "get_draft", "get_thread", "get_message", "search_threads", "list_labels", "list_filters"],
};

/** The tools that make or change a draft, which a person sends (or not) in the service itself. */
const DRAFTS: Readonly<Record<ServiceId, readonly string[]>> = {
	slack: ["slack_send_message_draft"],
	gmail: ["create_draft", "update_draft"],
};

/** One argument of a call as the person sees it. */
export type Field = { readonly name: string; readonly value: string };

/** What happens to a call. */
export type Verdict =
	| { readonly kind: "pass" }
	| { readonly kind: "block"; readonly why: string }
	| { readonly kind: "ask"; readonly fields: Field[] };

/**
 * What happens to a call with arguments `args` of the tool installed as `name`, where `access` is the owner's choice for
 * `service`. `nameOf` gives a tool's installed name from its own.
 */
export function judge(
	service: ServiceId,
	access: Access,
	name: string,
	nameOf: (tool: string) => string,
	args: Readonly<Record<string, unknown>>,
): Verdict {
	const among = (tools: readonly string[]) => tools.some((tool) => nameOf(tool) === name);
	if (among(READS[service])) return { kind: "pass" };
	if (access === "read") {
		return {
			kind: "block",
			why: `The owner lets agents only read ${service} here. Give the person your text instead.`,
		};
	}
	if (among(DRAFTS[service])) return { kind: "pass" };
	if (access === "drafts") {
		return { kind: "block", why: `The owner lets agents read ${service} and create drafts here, nothing else.` };
	}
	if (service === "gmail" && args.draftId !== undefined) {
		return {
			kind: "block",
			why: "Pass the whole message (to, subject, body) instead of draftId: the person must see what is sent.",
		};
	}
	const fields = Object.entries(args).map(([key, value]) => ({ name: visible(key), value: visible(textOf(value)) }));
	if (fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0) > MAX_SHOWN) {
		return { kind: "block", why: `Too long for a person to check (over ${MAX_SHOWN} characters). Make it shorter.` };
	}
	return { kind: "ask", fields };
}

/** Value `value` of an argument as text: a text as it is, anything else as JSON. */
function textOf(value: unknown): string {
	return typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
}

/** `text` with the characters that hide or turn round text written out, so what is read is what is sent. */
function visible(text: string): string {
	return text.replace(
		/[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu,
		(hidden) => `\\u{${hidden.codePointAt(0)?.toString(16)}}`,
	);
}
