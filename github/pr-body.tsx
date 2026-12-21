// What the Pull request pane shows for one read: the pull request (its head, its checks with a one-line total, its
// reviews and unresolved threads), or the empty state the read found, each in its own words. Drawn from the answer
// alone: the pane (`pr-pane.tsx`) asks for it, this draws it. Links to GitHub open in the browser.

import { Button, Heading, Link, Text } from "@earendil-works/elanor-react";
import {
	CheckIcon,
	CloseIcon,
	ErrorLine,
	HistoryIcon,
	MoreHorizIcon,
	RefreshIcon,
	useMessages,
} from "@earendil-works/p4/v1/web";
import type { ReactNode } from "react";
import { countChecks } from "./checks.ts";
import type { Check, PrDetails, PrRead, PullRequestInfo, Review, Thread } from "./contract.ts";
import styles from "./github.module.css";
import { messages } from "./messages.ts";

/** What the body draws: a read's answer (or a failure's words), the folder it read, and Refresh. */
export type PrBodyProps = {
	readonly read:
		| { readonly kind: "ready"; readonly value: PrRead }
		| { readonly kind: "failed"; readonly error: string };
	readonly folder: string;
	readonly refreshing: boolean;
	readonly onRefresh: () => void;
	/** What the pane draws under a pull request's head (the watch control), given the pull request. */
	readonly control?: (pr: PullRequestInfo) => ReactNode;
};

/** The pane's body for one read (see the file's head). */
export function PrBody({ read, folder, refreshing, onRefresh, control }: PrBodyProps) {
	const { t } = useMessages(messages);
	return (
		<div className={styles.pane} data-github-pane="">
			<div className={styles.row}>
				<Button
					data-github-refresh=""
					density="compact"
					hierarchy="secondary"
					iconStart={<RefreshIcon />}
					onClick={onRefresh}
					pending={refreshing}
				>
					{refreshing ? t("refreshing") : t("refresh")}
				</Button>
			</div>
			{read.kind === "failed" ? (
				<ErrorLine text={read.error} />
			) : (
				<Answer control={control} folder={folder} read={read.value} />
			)}
		</div>
	);
}

/** A read's answer: the pull request, or its empty state. */
function Answer({
	read,
	folder,
	control,
}: {
	readonly read: PrRead;
	readonly folder: string;
	readonly control: PrBodyProps["control"];
}) {
	const { t } = useMessages(messages);
	switch (read.kind) {
		case "pr":
			return <PullRequestView control={control} pr={read.pr} />;
		case "ghMissing":
			return <Empty kind={read.kind}>{t("ghMissing")}</Empty>;
		case "notSignedIn":
			return <Empty kind={read.kind}>{t("notSignedIn")}</Empty>;
		case "notRepository":
			return <Empty kind={read.kind}>{t("notRepository", folder)}</Empty>;
		case "noRemote":
			return <Empty kind={read.kind}>{t("noRemote")}</Empty>;
		case "noPullRequest":
			return (
				<Empty kind={read.kind}>
					{read.branch === "" ? t("noPullRequestDetached") : t("noPullRequest", read.branch)}
				</Empty>
			);
		case "failed":
			return (
				<div className={styles.section} data-github-empty="failed">
					<Text>{t("failed")}</Text>
					<Text className={styles.detail}>{read.detail}</Text>
				</div>
			);
	}
}

/** An empty state's line. */
function Empty({ kind, children }: { readonly kind: string; readonly children: ReactNode }) {
	return (
		<Text className={styles.note} data-github-empty={kind}>
			{children}
		</Text>
	);
}

/** A link to GitHub, opened in the browser; plain text where gh gave no usable address. */
function External({ url, children }: { readonly url: string | null; readonly children: ReactNode }) {
	if (url === null) return <span>{children}</span>;
	return (
		<Link href={url} rel="noreferrer noopener" target="_blank">
			{children}
		</Link>
	);
}

/** The words of a pull request's state. */
function useStateWords() {
	const { t } = useMessages(messages);
	return {
		state: (pr: PullRequestInfo) =>
			pr.state === "open"
				? t("stateOpen")
				: pr.state === "draft"
					? t("stateDraft")
					: pr.state === "merged"
						? t("stateMerged")
						: t("stateClosed"),
		mergeable: (pr: PullRequestInfo) =>
			pr.mergeable === "mergeable"
				? t("mergeable")
				: pr.mergeable === "conflicting"
					? t("conflicting")
					: t("mergeUnknown"),
		review: (pr: PullRequestInfo) =>
			pr.review === "approved"
				? t("reviewApproved")
				: pr.review === "changesRequested"
					? t("reviewChanges")
					: pr.review === "reviewRequired"
						? t("reviewRequired")
						: t("reviewNone"),
	};
}

/** A pull request: its head, its checks, its reviews and threads. */
function PullRequestView({ pr, control }: { readonly pr: PullRequestInfo; readonly control: PrBodyProps["control"] }) {
	const { t } = useMessages(messages);
	const words = useStateWords();
	return (
		<>
			<div className={styles.section} data-github-pr={pr.number}>
				<Heading className={styles.title} level={2} size={4}>
					<External url={pr.url}>
						#{pr.number} {pr.title}
					</External>
				</Heading>
				<div className={styles.row}>
					<Text data-github-state={pr.state}>{words.state(pr)}</Text>
					<Text className={styles.where}>{t("branches", pr.head, pr.base)}</Text>
				</div>
				<div className={styles.row}>
					<Text
						className={pr.mergeable === "conflicting" ? styles.fail : undefined}
						data-github-mergeable={pr.mergeable}
					>
						{words.mergeable(pr)}
					</Text>
					<Text data-github-review={pr.review}>{words.review(pr)}</Text>
				</div>
			</div>
			{control?.(pr)}
			<Checks checks={pr.checks} />
			<Details details={pr.details} />
		</>
	);
}

/** The order checks are listed in: failing first, then running, passed, skipped. */
const ORDER: Readonly<Record<Check["state"], number>> = { fail: 0, running: 1, pass: 2, skipped: 3 };

/** The checks with their one-line total. */
function Checks({ checks }: { readonly checks: readonly Check[] }) {
	const { t } = useMessages(messages);
	const counts = countChecks(checks);
	const sorted = [...checks].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
	return (
		<section className={styles.section} data-github-checks="">
			<Heading level={3} size={5}>
				{t("checks")}
			</Heading>
			{checks.length === 0 ? (
				<Text className={styles.note}>{t("noChecks")}</Text>
			) : (
				<>
					<Text data-github-checks-total="">
						{t("checksTotal", counts.failing, counts.running, counts.passing, counts.skipped)}
					</Text>
					<ul className={styles.list}>
						{sorted.map((check, at) => (
							<li className={styles.item} data-github-check={check.state} key={`${at}:${check.name}`}>
								<CheckMark state={check.state} />
								<External url={check.url}>{check.name}</External>
							</li>
						))}
					</ul>
				</>
			)}
		</section>
	);
}

/** A check's state: its mark and its word (the word for those who don't see the colour). */
function CheckMark({ state }: { readonly state: Check["state"] }) {
	const { t } = useMessages(messages);
	const [Icon, className, word] =
		state === "pass"
			? [CheckIcon, styles.pass, t("checkPass")]
			: state === "fail"
				? [CloseIcon, styles.fail, t("checkFail")]
				: state === "running"
					? [HistoryIcon, styles.running, t("checkRunning")]
					: [MoreHorizIcon, styles.skipped, t("checkSkipped")];
	return (
		<span className={`${styles.row} ${className}`}>
			<span aria-hidden="true">
				<Icon />
			</span>
			<Text>{word}</Text>
		</span>
	);
}

/** The reviews and unresolved threads, or why they could not be read. */
function Details({ details }: { readonly details: PrDetails }) {
	const { t } = useMessages(messages);
	if (details.kind === "skipped") return null;
	if (details.kind === "failed")
		return (
			<div className={styles.section} data-github-details="failed">
				<Text>{t("detailsFailed")}</Text>
				<Text className={styles.detail}>{details.detail}</Text>
			</div>
		);
	return (
		<>
			<section className={styles.section} data-github-reviews="">
				<Heading level={3} size={5}>
					{t("reviews")}
				</Heading>
				{details.reviews.length === 0 ? (
					<Text className={styles.note}>{t("noReviews")}</Text>
				) : (
					<ul className={styles.list}>
						{details.reviews.map((review, at) => (
							<ReviewRow key={`${at}:${review.author}`} review={review} />
						))}
					</ul>
				)}
				{details.reviewsMore ? <Text className={styles.note}>{t("moreOnGitHub")}</Text> : null}
			</section>
			<section className={styles.section} data-github-threads="">
				<Heading level={3} size={5}>
					{t("threads")}
				</Heading>
				{details.threads.length === 0 ? (
					<Text className={styles.note}>{t("noThreads")}</Text>
				) : (
					<ul className={styles.list}>
						{details.threads.map((thread, at) => (
							<ThreadRow key={`${at}:${thread.path}`} thread={thread} />
						))}
					</ul>
				)}
				{details.threadsMore ? <Text className={styles.note}>{t("moreOnGitHub")}</Text> : null}
			</section>
		</>
	);
}

/** A review: who and their verdict, linked; the start of what it says. */
function ReviewRow({ review }: { readonly review: Review }) {
	const { t } = useMessages(messages);
	const verdict =
		review.state === "approved"
			? t("reviewStateApproved")
			: review.state === "changesRequested"
				? t("reviewStateChanges")
				: review.state === "commented"
					? t("reviewStateCommented")
					: t("reviewStateDismissed");
	return (
		<li className={styles.item} data-github-review-row={review.state}>
			<div className={styles.itemBody}>
				<External url={review.url}>
					{review.author} {verdict}
				</External>
				{review.excerpt === "" ? null : <Text className={styles.note}>{review.excerpt}</Text>}
			</div>
		</li>
	);
}

/** An unresolved thread: where it is, linked; who started it and the start of what they said. */
function ThreadRow({ thread }: { readonly thread: Thread }) {
	const { t } = useMessages(messages);
	const where = thread.line === null ? thread.path : `${thread.path}:${thread.line}`;
	return (
		<li className={styles.item} data-github-thread="">
			<div className={styles.itemBody}>
				<External url={thread.url}>
					<span className={styles.where}>{where}</span>
				</External>
				<Text>
					{thread.author}
					{thread.outdated ? ` · ${t("outdated")}` : ""}
				</Text>
				{thread.excerpt === "" ? null : <Text className={styles.note}>{thread.excerpt}</Text>}
			</div>
		</li>
	);
}
