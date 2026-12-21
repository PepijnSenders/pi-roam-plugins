// The place switch's Settings part: the switch, and, at the place that has it, for people with Worktrees, the worktrees
// made for sessions below: branch, session, folder, and how each stands on disk. The list is read as it opens and on
// Refresh; the disk one worktree after the other, so a long list never runs many git commands at once.

import { Button, Link } from "@earendil-works/elanor-react";
import { type Context, withAbortSignal } from "@earendil-works/p4/v1";
import {
	type Access,
	ConfirmPopover,
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMessages,
	useTargetNames,
	useWatch,
	ValueRow,
} from "@earendil-works/p4/v1/web";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { DiskState, ListedWorktree, PlaceKind } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./worktrees.module.css";

/** The calls of a person with Worktrees. */
type Tend = Access<typeof PlaceKind.contract, "tend">;

/** The Settings part (see the file's head). */
export function PlaceSettings({ held, readOnly }: ThingSettingsProps<typeof PlaceKind>) {
	const { t } = useMessages(messages);
	const on = useWatch(held.can.read?.on);
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	if (on === undefined) return null;
	const tend = readOnly ? undefined : held.can.tend;
	return (
		<>
			<RowList>
				<SwitchRow
					checked={on}
					data={{ "data-worktrees-on": "" }}
					description={t("switchLine")}
					disabled={action.pending}
					label={t("switchLabel")}
					{...(edit === undefined
						? {}
						: { onChange: (next: boolean) => void action.run((ctx) => edit.setOn({ on: next }, ctx)) })}
				/>
			</RowList>
			<ErrorLine text={action.error} />
			{tend === undefined ? null : <WorktreeList tend={tend} />}
		</>
	);
}

/** The worktrees made below the place. */
function WorktreeList({ tend }: { readonly tend: Tend }) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [rows, setRows] = useState<readonly ListedWorktree[]>();
	const [disks, setDisks] = useState<ReadonlyMap<string, DiskState>>(new Map());
	const [reads, setReads] = useState(0);
	const read = useEffectEvent(async (signal: AbortSignal) => {
		const within = <T,>(call: (ctx: Context) => Promise<T>) =>
			action.overlap((ctx) => call(withAbortSignal(signal, ctx)));
		const listed = await within((ctx) => tend.worktrees({}, ctx));
		if (signal.aborted || listed.kind !== "done") return;
		setRows(listed.value);
		setDisks(new Map());
		for (const { worktree } of listed.value) {
			const disk = await within((ctx) => tend.disk({ worktree }, ctx));
			if (signal.aborted) return;
			const state = disk.kind === "done" ? disk.value : ({ kind: "failed", detail: disk.error } as const);
			setDisks((now) => new Map(now).set(worktree, state));
		}
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: read again at each Refresh, counted by `reads`.
	useEffect(() => {
		const aborted = new AbortController();
		void read(aborted.signal);
		return () => aborted.abort();
	}, [reads]);
	const sessions = useMemo(
		() => [...new Set((rows ?? []).filter((row) => row.sessionState === "open").map((row) => row.session))],
		[rows],
	);
	const names = useTargetNames({ workspaces: sessions });
	const drop = (worktree: string) => setRows((now) => now?.filter((row) => row.worktree !== worktree));
	return (
		<>
			<RowHeading>{t("listHeading")}</RowHeading>
			<RowNote
				end={
					<Button
						data-worktrees-refresh=""
						density="compact"
						hierarchy="secondary"
						onClick={() => setReads((count) => count + 1)}
						pending={action.pending}
					>
						{t("refresh")}
					</Button>
				}
			>
				{t("listNote")}
			</RowNote>
			{rows?.length === 0 ? <RowNote data={{ "data-worktrees-empty": "" }}>{t("listEmpty")}</RowNote> : null}
			<RowList>
				{(rows ?? []).map((row) => (
					<WorktreeRow
						disk={disks.get(row.worktree)}
						key={row.worktree}
						onGone={() => drop(row.worktree)}
						row={row}
						sessionName={names.workspaces.get(row.session)?.name}
						tend={tend}
					/>
				))}
			</RowList>
			{rows === undefined ? <ErrorLine text={action.error} /> : null}
		</>
	);
}

/** One worktree: its branch, then its session and its state, then its folder; Remove, or Forget once it is gone. */
function WorktreeRow({
	row,
	disk,
	sessionName,
	tend,
	onGone,
}: {
	readonly row: ListedWorktree;
	readonly disk: DiskState | undefined;
	readonly sessionName: string | undefined;
	readonly tend: Tend;
	readonly onGone: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const action = useAction();
	const { worktree, branch } = row;
	const session =
		row.sessionState === "archived" ? (
			t("archivedSession")
		) : row.sessionState === "removed" ? (
			t("removedSession")
		) : sessionName === undefined ? (
			t("hiddenSession")
		) : (
			<Link className={styles.session} href={links.href({ kind: "workspace", workspace: row.session })}>
				{sessionName}
			</Link>
		);
	const forget = async () => {
		const result = await action.run((ctx) => tend.forget({ worktree }, ctx));
		if (result.kind === "done") onGone();
	};
	return (
		<ValueRow
			control={
				disk?.kind === "gone" ? (
					<Button
						aria-label={t("forgetNamed", branch)}
						density="compact"
						hierarchy="secondary"
						onClick={() => void forget()}
						pending={action.pending}
					>
						{t("forget")}
					</Button>
				) : (
					<ConfirmPopover
						act={t("remove")}
						onConfirm={async (ctx) => {
							await tend.remove({ worktree }, ctx);
							onGone();
						}}
						text={t("removeText")}
						title={t("removeTitle", branch)}
						trigger={
							<Button aria-label={t("removeNamed", branch)} density="compact" hierarchy="secondary">
								{t("remove")}
							</Button>
						}
					/>
				)
			}
			data={{ "data-worktrees-row": worktree }}
			label={
				<span className={styles.lines}>
					<span>{branch}</span>
					<span className={styles.line}>
						{session}
						{" · "}
						<span
							data-worktrees-disk={disk?.kind ?? "checking"}
							title={disk?.kind === "failed" ? disk.detail : undefined}
						>
							<DiskWords disk={disk} />
						</span>
					</span>
					<span className={`${styles.line} ${styles.path}`}>{row.path}</span>
					<ErrorLine text={action.error} />
				</span>
			}
		/>
	);
}

/** How a worktree stands on disk, in words. */
function DiskWords({ disk }: { readonly disk: DiskState | undefined }) {
	const { t } = useMessages(messages);
	switch (disk?.kind) {
		case undefined:
			return t("checking");
		case "gone":
			return t("gone");
		case "failed":
			return t("unreadable");
		case "read": {
			const parts = [
				...(disk.changes > 0 ? [t("changes", disk.changes)] : []),
				...(disk.unpushed > 0 ? [t("unpushed", disk.unpushed)] : []),
			];
			return parts.length === 0 ? t("clean") : parts.join(", ");
		}
	}
}
