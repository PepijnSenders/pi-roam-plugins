// The Pull request pane, a side entry of a session view (`SessionParts`): the pull request of the branch checked out
// where a conversation works (the one its piece names; none: the view's own). It reads it as it opens, on Refresh and
// at each end of the agent's turn; nothing polls.

import { Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/p4/v1";
import type { ConversationKey, Location } from "@earendil-works/p4/v1/harness";
import { ErrorLine, NotAvailable, useHeld, useMessages } from "@earendil-works/p4/v1/web";
import { useConversationLocation } from "@earendil-works/p4/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/p4/v1/web/transcript";
import { useState } from "react";
import { PullRequest, type Watch } from "./contract.ts";
import styles from "./github.module.css";
import { useLoad, useTurnEnds } from "./load.ts";
import { messages } from "./messages.ts";
import { PrBody } from "./pr-body.tsx";
import { WatchControl } from "./watch-control.tsx";

/** Whether watch `watch` is of the repository of pull request address `url` (its `owner/name` in the address). */
function sameRepository(watch: Watch, url: string | null): boolean {
	return url === null || watch.url === null || watch.url === url || url.includes(`/${watch.repository}/pull/`);
}

/** The pane for session `session`'s view of conversation `own`: the conversation its route names, else `own`. */
export function PullRequestPaneView({ session, conversation: own, route }: SidePartProps<ConversationKey | undefined>) {
	return <ConversationPullRequest conversation={route.value ?? own} session={session} />;
}

/** The pull request where conversation `conversation` of session `session` works. */
function ConversationPullRequest({
	session,
	conversation,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
}) {
	const { t } = useMessages(messages);
	const where = useConversationLocation(session, conversation);
	switch (where.kind) {
		case "loading":
			return <Text className={`${styles.pane} ${styles.note}`}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={where.error} />;
		case "ready":
			if (where.chosen === null)
				return (
					<Text className={`${styles.pane} ${styles.note}`} data-github-empty="nowhere">
						{t("nowhere")}
					</Text>
				);
			// Keyed by the session, the conversation and the place: nothing it shows leaks into another.
			return (
				<PullRequestAt
					conversation={where.key}
					key={`${session}\n${where.key}\n${where.chosen.machine}\n${where.chosen.folder}`}
					location={where.chosen}
					session={session}
				/>
			);
	}
}

/** The pane reads the session's watches; it calls `read`, `watch` and `unwatch`. */
const WATCHES = ["watches"] as const;

/** The pull request at `location`, read again at each turn's end and on Refresh. */
export function PullRequestAt({
	session,
	conversation,
	location,
}: {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	readonly location: Location;
}) {
	const { t } = useMessages(messages);
	const hold = useHeld(PullRequest, { session }, WATCHES);
	const turns = useTurnEnds(session, conversation);
	const [refreshes, setRefreshes] = useState(0);
	const object = hold.kind === "ready" ? hold.held.plain : undefined;
	const read = useLoad(object === undefined ? undefined : turns + refreshes, (_generation, ctx) =>
		object!.read({ at: location, details: true }, ctx),
	);
	switch (hold.kind) {
		case "loading":
			return <Text className={`${styles.pane} ${styles.note}`}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	if (read.kind === "loading") return <Text className={`${styles.pane} ${styles.note}`}>{t("loading")}</Text>;
	const watches = hold.held.data.watches.rows;
	const calls = hold.held.plain;
	return (
		<PrBody
			control={(pr) =>
				pr.state === "open" || pr.state === "draft" ? (
					<WatchControl
						calls={calls}
						conversation={conversation}
						location={location}
						number={pr.number}
						watched={watches.find((each) => each.number === pr.number && sameRepository(each, pr.url))}
					/>
				) : null
			}
			folder={location.folder}
			onRefresh={() => setRefreshes((count) => count + 1)}
			read={read}
			refreshing={read.kind === "ready" && read.stale}
		/>
	);
}
