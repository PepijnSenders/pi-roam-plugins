// Sessions found by their pull request in the command menu (Cmd+K): a mention type of the plugin's own whose source the
// menu's Go to renders as a query is typed (`purpose: "open"`), asking `PullRequestFinder` for the remembered pull
// requests the query matches, each a row `#123 Title` with the session's name, the repository and a state other than
// open as its hint and the checks' mark as its icon; a pick opens the session. It suggests nothing to the composer's
// `@` list (`purpose: "insert"`), so no chip of it is ever sent: the agents' side has no expansion of it.

import { type FacetSelf, int, obj, QUERY_MAX, SessionId, type Static, str } from "@earendil-works/p4/v1";
import { defineMentionType } from "@earendil-works/p4/v1/mentions";
import {
	CheckIcon,
	CloseIcon,
	HistoryIcon,
	PublishedWithChangesIcon,
	useErrorText,
	useHeld,
	useMessages,
} from "@earendil-works/p4/v1/web";
import { mentionType, type SourceItem, type SourceProps } from "@earendil-works/p4/v1/web/mentions";
import { type ComponentType, useEffect, useState } from "react";
import { type FoundPullRequest, PullRequestFinder } from "./contract.ts";
import styles from "./github.module.css";
import { useLoad } from "./load.ts";
import { messages } from "./messages.ts";
import { githubPlugin } from "./plugin.ts";

/** What a row names: the session, and the pull request it was found by. */
export const PullRequestSubject = obj({ session: SessionId, repository: str({ max: 500 }), number: int({ min: 1 }) });

/** What a row names (see `PullRequestSubject`). */
export type PullRequestSubject = Static<typeof PullRequestSubject>;

/** A session found by its pull request: the menu's rows (never inserted as a chip). */
export const PullRequestMention = defineMentionType(githubPlugin.id("session-pull-request"), PullRequestSubject);

/** Registers the menu's pull request rows: a pick opens the session. */
export function pullRequestMentionPage(self: FacetSelf): void {
	mentionType(self, PullRequestMention, {
		title: messages.message("findTitle"),
		icon: PublishedWithChangesIcon,
		source: PullRequestSource,
		open: ({ session }) => ({ kind: "target", target: { kind: "workspace", workspace: session } }),
		describe: () => messages.message("findMention"),
	});
}

/** The source: finds for the command menu only. */
export function PullRequestSource(props: SourceProps<PullRequestSubject>) {
	return props.purpose === "open" ? <FoundPullRequests {...props} /> : <NoSuggestions {...props} />;
}

/** The composer's `@` list: nothing. */
function NoSuggestions({ query, report }: SourceProps<PullRequestSubject>) {
	useEffect(() => {
		report({ query, items: [], done: true });
	}, [query, report]);
	return null;
}

/** How long typing pauses before a find is asked. */
const PAUSE_MS = 150;

/** The finder takes no params and reads no member. */
const PARAMS = {};
const NOTHING = [] as const;

/** The pull requests the finder answers for `query`, reported as rows. */
function FoundPullRequests({ query, report }: SourceProps<PullRequestSubject>) {
	const { t } = useMessages(messages);
	const errorText = useErrorText();
	const trimmed = query.trim();
	const asked = trimmed === "" || trimmed.length > QUERY_MAX ? undefined : trimmed;
	const [settled, setSettled] = useState<string>();
	useEffect(() => {
		const timer = setTimeout(() => setSettled(asked), PAUSE_MS);
		return () => clearTimeout(timer);
	}, [asked]);
	// Held while a query is asked, so the menu's root holds nothing of it.
	const hold = useHeld(PullRequestFinder, settled === undefined ? undefined : PARAMS, NOTHING);
	const finder = hold.kind === "ready" ? hold.held.plain : undefined;
	const found = useLoad(finder === undefined ? undefined : settled, (wanted, ctx) =>
		finder!.find({ query: wanted }, ctx),
	);
	const holdError = hold.kind === "failed" ? errorText(hold.error) : undefined;
	useEffect(() => {
		if (asked === undefined || hold.kind === "unavailable") {
			report({ query, items: [], done: true });
			return;
		}
		if (holdError !== undefined) {
			report({ query, items: [], done: true, error: holdError });
			return;
		}
		// Pending at once, so the other sources' answers show while this one is asked.
		if (settled !== asked || found.kind === "loading" || (found.kind === "ready" && found.stale)) {
			report({ query, items: [], done: false });
			return;
		}
		if (found.kind === "failed") {
			report({ query, items: [], done: true, error: found.error });
			return;
		}
		const words: RowWords = {
			draft: t("stateDraft"),
			merged: t("stateMerged"),
			closed: t("stateClosed"),
			unnamed: t("unnamedSession"),
		};
		report({ query, items: found.value.map((each, at) => itemOf(each, at, words)), done: true });
	}, [query, asked, settled, hold.kind, holdError, found, report, t]);
	return null;
}

/** The words a row's hint is made of, in the page's language. */
export type RowWords = {
	readonly draft: string;
	readonly merged: string;
	readonly closed: string;
	readonly unnamed: string;
};

/** Found pull request `found`, the `at`th of the answer, as a row. */
export function itemOf(found: FoundPullRequest, at: number, words: RowWords): SourceItem<PullRequestSubject> {
	const state = found.state === "open" ? undefined : words[found.state];
	const hint = [found.sessionName || words.unnamed, found.repository, ...(state === undefined ? [] : [state])];
	const icon = markIcon(found);
	return {
		key: `${found.session}\n${found.repository}\n${found.number}`,
		subject: { session: found.session, repository: found.repository, number: found.number },
		label: `#${found.number} ${found.title}`,
		hint: hint.join(" · "),
		...(icon === undefined ? {} : { icon }),
		// Each score nudged below the one before it (by less than any two whole scores differ): the server's order kept.
		score: found.score - at / 1_000,
	};
}

/** The checks' mark of an open pull request as its row's icon; none (the type's) for a merged or closed one. */
function markIcon(found: FoundPullRequest): ComponentType | undefined {
	if (found.state === "merged" || found.state === "closed") return undefined;
	switch (found.checks) {
		case "failing":
			return FailingIcon;
		case "running":
			return RunningIcon;
		case "passing":
			return PassingIcon;
		case "none":
			return undefined;
	}
}

/** Checks failing. */
function FailingIcon() {
	return (
		<span className={`${styles.icon} ${styles.fail}`} data-github-find-mark="failing">
			<CloseIcon />
		</span>
	);
}

/** Checks running. */
function RunningIcon() {
	return (
		<span className={`${styles.icon} ${styles.running}`} data-github-find-mark="running">
			<HistoryIcon />
		</span>
	);
}

/** Checks passing. */
function PassingIcon() {
	return (
		<span className={`${styles.icon} ${styles.pass}`} data-github-find-mark="passing">
			<CheckIcon />
		</span>
	);
}
