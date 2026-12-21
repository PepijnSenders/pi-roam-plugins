// The worktree's chip: the branch of the worktree the session works in, "Making worktree…" while it is made, or "No
// worktree" with a warning mark when a session that was to get one stayed in its project's folder. It opens the
// Worktree pane, which says why. Nothing for a session the plugin did nothing for.

import type { SessionId } from "@earendil-works/p4/v1";
import { CallSplitIcon, useMessages, WarningIcon } from "@earendil-works/p4/v1/web";
import { type ComposerButtonProps, type SessionPartProps, useSessionSide } from "@earendil-works/p4/v1/web/transcript";
import { WorktreePane } from "./contract.web.ts";
import { messages, refusalWords } from "./messages.ts";
import { useSessionWorktree } from "./use-session-worktree.ts";
import styles from "./worktrees.module.css";

/** The chip in a session's header. */
export function HeaderChip({ session }: SessionPartProps) {
	return <WorktreeChip session={session} />;
}

/** The chip in a session's composer footer; nothing outside a session. */
export function ComposerChip({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : <WorktreeChip session={where.session} />;
}

/** Session `session`'s chip (see the file's head). */
export function WorktreeChip({ session }: { readonly session: SessionId }) {
	const { t } = useMessages(messages);
	const side = useSessionSide();
	const { hold, placed, current } = useSessionWorktree(session);
	if (hold.kind !== "ready") return null;
	const { start } = hold.held.data;
	if (!placed) return null;
	const shown =
		current !== undefined
			? { state: "made", text: current.branch, title: current.path, Icon: CallSplitIcon }
			: start.kind === "making"
				? { state: "making", text: t("makingChip"), title: t("making"), Icon: CallSplitIcon }
				: start.kind === "refused"
					? { state: "refused", text: t("noWorktreeChip"), title: refusalWords(t, start), Icon: WarningIcon }
					: undefined;
	if (shown === undefined) return null;
	const { Icon } = shown;
	const content = (
		<>
			<span aria-hidden="true" className={shown.state === "refused" ? `${styles.icon} ${styles.warn}` : styles.icon}>
				<Icon />
			</span>
			<span className={styles.chipText}>{shown.text}</span>
		</>
	);
	// Where the session shows without an area (its own view) there is no pane to open: the chip only says.
	if (side === undefined)
		return (
			<span className={styles.chip} data-worktrees-chip={shown.state} title={shown.title}>
				{content}
			</span>
		);
	return (
		<button
			aria-label={t("chipLabel", shown.text)}
			className={styles.chip}
			data-worktrees-chip={shown.state}
			onClick={() => side.open(WorktreePane)}
			title={shown.title}
			type="button"
		>
			{content}
		</button>
	);
}
