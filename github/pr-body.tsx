// What the Pull request pane shows for one read: the pull request (its head, its checks with a total by state, those
// that passed or were skipped folded away, its reviews and unresolved threads), or the empty state the read found, each in its own words. Drawn from the answer
// alone: the pane (`pr-pane.tsx`) asks for it, this draws it. Links to GitHub open in the browser.

import { Button, Text } from "@earendil-works/elanor-react";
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
	const refresh = (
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
	);
	return (
		<div className={styles.pane} data-github-pane="">
			{read.kind === "ready" && read.value.kind === "pr" ? (
				<PullRequestView control={control} pr={read.value.pr} refresh={refresh} />
			) : (
				<>
					<div className={styles.bar}>{refresh}</div>
					{read.kind === "failed" ? (
						<ErrorLine text={read.error} />
					) : (
						<Answer control={control} folder={folder} read={read.value} />
					)}
				</>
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
			return <PullRequestView control={control} pr={read.pr} refresh={null} />;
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

/** A link to GitHub, opened in the browser, in the text's own colour; plain text where gh gave no usable address. */
function External({ url, children }: { readonly url: string | null; readonly children: ReactNode }) {
	if (url === null) return <span className={styles.name}>{children}</span>;
	return (
		<a className={`${styles.name} ${styles.link}`} href={url} rel="noreferrer noopener" target="_blank">
			{children}
		</a>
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

/** A pull request: its head (state, branches, Refresh, title, what stands in its way), its checks, its reviews and threads. */
function PullRequestView({
	pr,
	control,
	refresh,
}: {
	readonly pr: PullRequestInfo;
	readonly control: PrBodyProps["control"];
	readonly refresh: ReactNode;
}) {
	const { t } = useMessages(messages);
	const words = useStateWords();
	return (
		<>
			<div className={styles.head} data-github-pr={pr.number}>
				<div className={styles.bar}>
					<span className={`${styles.pill} ${styles[pr.state] ?? ""}`} data-github-state={pr.state}>
						{words.state(pr)}
					</span>
					<span className={styles.where}>{t("branches", pr.head, pr.base)}</span>
					<span className={styles.end}>{refresh}</span>
				</div>
				<h2 className={styles.title}>
					<External url={pr.url}>
						<span className={styles.number}>#{pr.number}</span> {pr.title}
					</External>
				</h2>
				<div className={styles.facts}>
					<span
						className={pr.mergeable === "conflicting" ? styles.fail : undefined}
						data-github-mergeable={pr.mergeable}
					>
						{words.mergeable(pr)}
					</span>
					<span
						className={
							pr.review === "approved" ? styles.pass : pr.review === "changesRequested" ? styles.fail : undefined
						}
						data-github-review={pr.review}
					>
						{words.review(pr)}
					</span>
				</div>
				{control?.(pr)}
			</div>
			<Checks checks={pr.checks} />
			<Details details={pr.details} />
		</>
	);
}

/** The checks: a total by state, those failing and running listed, those passed and skipped folded away. */
function Checks({ checks }: { readonly checks: readonly Check[] }) {
	const { t } = useMessages(messages);
	const counts = countChecks(checks);
	const of = (state: Check["state"]) => checks.filter((check) => check.state === state);
	const pressing = [...of("fail"), ...of("running")];
	return (
		<section className={styles.section} data-github-checks="">
			<h3 className={styles.label}>{t("checks")}</h3>
			{checks.length === 0 ? (
				<Text className={styles.note}>{t("noChecks")}</Text>
			) : (
				<>
					<div className={styles.facts} data-github-checks-total="">
						{counts.failing > 0 ? <span className={styles.fail}>{t("countFailing", counts.failing)}</span> : null}
						{counts.running > 0 ? (
							<span className={styles.running}>{t("countRunning", counts.running)}</span>
						) : null}
						{counts.passing > 0 ? <span className={styles.pass}>{t("countPassing", counts.passing)}</span> : null}
						{counts.skipped > 0 ? <span>{t("countSkipped", counts.skipped)}</span> : null}
					</div>
					{pressing.length === 0 ? null : <CheckList checks={pressing} />}
					<Folded checks={of("pass")} words={t("countPassing", counts.passing)} />
					<Folded checks={of("skipped")} words={t("countSkipped", counts.skipped)} />
				</>
			)}
		</section>
	);
}

/** Checks of one state behind their count, opened by a click: they ask nothing of the reader. */
function Folded({ checks, words }: { readonly checks: readonly Check[]; readonly words: string }) {
	if (checks.length === 0) return null;
	return (
		<details className={styles.folded}>
			<summary className={styles.summary}>{words}</summary>
			<CheckList checks={checks} />
		</details>
	);
}

/** A list of checks, each its state's mark and its name, linked to its run. */
function CheckList({ checks }: { readonly checks: readonly Check[] }) {
	return (
		<ul className={styles.list}>
			{checks.map((check, at) => (
				<li className={styles.check} data-github-check={check.state} key={`${at}:${check.name}`}>
					<CheckMark state={check.state} />
					<External url={check.url}>
						<CheckName name={check.name} />
					</External>
				</li>
			))}
		</ul>
	);
}

/** A check's name as GitHub joins it (`workflow / job / step`): its last part stands out, the parts before it quiet. */
function CheckName({ name }: { readonly name: string }) {
	const parts = name.split(" / ");
	const last = parts.pop();
	return (
		<>
			{parts.length === 0 ? null : <span className={styles.quiet}>{parts.join(" / ")} / </span>}
			{last}
		</>
	);
}

/** A check's state: its mark, and its word for those who don't see the mark. */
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
		<span className={`${styles.mark} ${className}`}>
			<span aria-hidden="true" className={styles.icon}>
				<Icon />
			</span>
			<span className={styles.unseen}>{word}</span>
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
				<h3 className={styles.label}>{t("reviews")}</h3>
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
				<h3 className={styles.label}>{t("threads")}</h3>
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
				<Text className={styles.note}>
					{thread.author}
					{thread.outdated ? ` · ${t("outdated")}` : ""}
				</Text>
				{thread.excerpt === "" ? null : <Text className={styles.note}>{thread.excerpt}</Text>}
			</div>
		</li>
	);
}
