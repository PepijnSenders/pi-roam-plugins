// The Worktree pane, a side entry of a session view: the worktree the session works in (branch, what it was made from,
// folder, and why the base is a local branch when origin could not be read), or why it has none; and, for a person who
// may configure the session's agents, a start on an existing branch or pull request.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/p4/v1";
import {
	ErrorLine,
	InputRow,
	NotAvailable,
	RowHeading,
	RowList,
	RowNote,
	useAction,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/p4/v1/web";
import { useSessionAgent } from "@earendil-works/p4/v1/web/sessions";
import type { SidePartProps } from "@earendil-works/p4/v1/web/transcript";
import { useState } from "react";
import type { CheckoutAnswer, Start, Worktree } from "./contract.ts";
import { messages, refusalWords } from "./messages.ts";
import { useSessionWorktree } from "./use-session-worktree.ts";
import styles from "./worktrees.module.css";

/** The pane of session `session` (its worktree is the main conversation's, whichever the view is bound to). */
export function WorktreePaneView({ session }: SidePartProps<undefined>) {
	return <SessionWorktreePane key={session} session={session} />;
}

/** The form reads nothing of the session's agent thing: only whether the person may configure it. */
const NOTHING = [] as const;

/** Session `session`'s worktree and the start on a branch (see the file's head). */
export function SessionWorktreePane({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const { hold, placed, current } = useSessionWorktree(session);
	const agent = useSessionAgent(session, NOTHING);
	switch (hold.kind) {
		case "loading":
			return <RowNote>{t("loading")}</RowNote>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={hold.error} />;
		case "ready":
			break;
	}
	const { start } = hold.held.data;
	if (!placed) return <RowNote>{t("loading")}</RowNote>;
	const { checkout } = hold.held.plain;
	const may = agent.kind === "ready" && agent.held.can.configure !== undefined;
	return (
		<div className={styles.pane} data-worktrees-pane="">
			{current === undefined ? <None start={start} /> : <Current worktree={current} />}
			{may && start.kind !== "making" ? (
				<CheckoutForm checkout={(ref) => (ctx) => checkout({ ref }, ctx)} key={current?.worktree ?? ""} />
			) : null}
		</div>
	);
}

/** The worktree the session works in. */
function Current({ worktree }: { readonly worktree: Worktree }) {
	const { t } = useMessages(messages);
	const { branch, base, path, note } = worktree;
	return (
		<>
			<RowList data={{ "data-worktrees-current": worktree.worktree }}>
				<ValueRow label={t("branch")} value={branch} />
				{base === "" ? null : <ValueRow label={t("base")} value={base} />}
				<ValueRow label={t("folder")} description={<span className={styles.path}>{path}</span>} />
			</RowList>
			{note === "" ? null : (
				<RowNote data={{ "data-worktrees-note": "" }} Icon={WarningIcon}>
					{t("localBase", base, note)}
				</RowNote>
			)}
		</>
	);
}

/** A session in no worktree of its own: why. */
function None({ start }: { readonly start: Start }) {
	const { t } = useMessages(messages);
	if (start.kind === "making") return <RowNote data={{ "data-worktrees-none": "making" }}>{t("making")}</RowNote>;
	return (
		<RowNote
			data={{ "data-worktrees-none": start.kind }}
			{...(start.kind === "refused" ? { Icon: WarningIcon } : {})}
		>
			{start.kind === "refused" ? `${t("none")} ${refusalWords(t, start)}` : t("none")}
		</RowNote>
	);
}

/** The start on an existing branch or pull request: its name typed, checked out, what was refused under it. */
function CheckoutForm({
	checkout,
}: {
	readonly checkout: (ref: string) => Parameters<ReturnType<typeof useAction>["run"]>[0];
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [ref, setRef] = useState("");
	const [answer, setAnswer] = useState<CheckoutAnswer>();
	const go = async () => {
		if (ref.trim() === "") return;
		setAnswer(undefined);
		const result = await action.run(checkout(ref.trim()));
		if (result.kind === "done") setAnswer(result.value as CheckoutAnswer);
	};
	return (
		<div>
			<RowHeading>{t("startOn")}</RowHeading>
			<RowNote>{t("startOnNote")}</RowNote>
			<RowList>
				<InputRow
					data={{ "data-worktrees-ref": "" }}
					end={
						<Button
							data-worktrees-checkout=""
							density="compact"
							disabled={ref.trim() === ""}
							hierarchy="secondary"
							onClick={() => void go()}
							pending={action.pending}
						>
							{t("start")}
						</Button>
					}
					label={t("branch")}
					onChange={setRef}
					onSubmit={() => void go()}
					placeholder={t("startOnPlaceholder")}
					value={ref}
				/>
			</RowList>
			{answer?.kind === "refused" ? (
				<RowNote data={{ "data-worktrees-refused": answer.reason }}>{refusalWords(t, answer)}</RowNote>
			) : null}
			{answer?.kind === "already" ? <RowNote>{t("already", answer.branch)}</RowNote> : null}
			<ErrorLine text={action.error} />
		</div>
	);
}
