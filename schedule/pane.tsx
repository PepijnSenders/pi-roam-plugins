// A place's scheduled tasks for people: a view of the place (`SchedulesPlaceView`) and a side entry of a session view
// (`SchedulesPaneView`: the place the session is in, its parent). Each task is a row: its name, its switch, a menu with
// Run now, Edit and Delete, then when it runs, its next run, and its last run with a link to that run's session. The
// owner changes and runs a task; turning it off and deleting it are also any person's who may start sessions here. New
// and Edit open the form in place of the list.

import { Button, IconButton, Switch, Text } from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/p4/v1";
import {
	AddIcon,
	BoltIcon,
	ConfirmSheet,
	DeleteIcon,
	EditIcon,
	ErrorLine,
	Menu,
	MoreHorizIcon,
	NotAvailable,
	useAction,
	useHeld,
	useLinks,
	useMessages,
	useWorkspace,
	type WorkspaceViewProps,
} from "@earendil-works/p4/v1/web";
import type { SidePartProps } from "@earendil-works/p4/v1/web/transcript";
import { useState } from "react";
import { type Caller, type Run, type Schedule, type ScheduleId, Schedules, WEEKDAYS, type When } from "./contract.ts";
import { ScheduleForm } from "./form.tsx";
import { messages } from "./messages.ts";
import styles from "./schedule.module.css";

/** What the pane reads of its session's workspace. */
const INFO = ["info"] as const;

/** The pane for session `session`: the schedules of the place it is in. */
export function SchedulesPaneView({ session }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const own = useWorkspace(session, INFO);
	switch (own.kind) {
		case "loading":
			return <Text className={`${styles.pane} ${styles.note}`}>{t("loading")}</Text>;
		case "unavailable":
			return <NotAvailable />;
		case "failed":
			return <ErrorLine text={own.error} />;
		case "ready":
			break;
	}
	const place = own.held.data.info.parent;
	if (place === null)
		return (
			<Text className={`${styles.pane} ${styles.note}`} data-schedule-empty="nowhere">
				{t("nowhere")}
			</Text>
		);
	// Keyed by the place: nothing it shows leaks into another's.
	return <SchedulesAt key={place} place={place} />;
}

/** The view of place `workspace`: its schedules in a column of their own, headed by the place's name, the way back. */
export function SchedulesPlaceView({ workspace }: WorkspaceViewProps) {
	const { t } = useMessages(messages);
	const own = useWorkspace(workspace, INFO);
	return (
		<div className={styles.place}>
			<div className={`${styles.facts} ${styles.head}`} data-schedule-head="">
				{own.kind === "ready" ? <PlaceLink text={own.held.data.info.name} workspace={workspace} /> : null}
				<span>{t("paneTitle")}</span>
			</div>
			<SchedulesAt place={workspace} />
		</div>
	);
}

/** What the list reads: the schedules, who reads them, whether they may start sessions here, the server's time zone. */
const READ = ["schedules", "me", "mayStart", "timeZone"] as const;

/** What shows in place of the list: nothing, the form for a new schedule, or for schedule `schedule`. */
type Editing =
	| { readonly kind: "none" }
	| { readonly kind: "new" }
	| { readonly kind: "edit"; readonly schedule: ScheduleId };

/** The schedules of `place`, and their form. */
export function SchedulesAt({ place }: { readonly place: WorkspaceId }) {
	const { t } = useMessages(messages);
	const hold = useHeld(Schedules, { place }, READ);
	const [editing, setEditing] = useState<Editing>({ kind: "none" });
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
	const { schedules, me, mayStart, timeZone } = hold.held.data;
	const calls = hold.held.plain;
	const rows = schedules.rows;
	const edited = editing.kind === "edit" ? rows.find((each) => each.schedule === editing.schedule) : undefined;
	if (editing.kind === "new" || edited !== undefined)
		return (
			<div className={styles.pane} data-schedule-pane="">
				<ScheduleForm
					calls={calls}
					initial={edited}
					onDone={() => setEditing({ kind: "none" })}
					place={place}
					serverZone={timeZone}
				/>
			</div>
		);
	return (
		<div className={styles.pane} data-schedule-pane="">
			<div className={styles.bar}>
				<Text className={styles.note} data-schedule-may={mayStart ? "start" : "not"}>
					{mayStart ? t("intro") : t("mayNotStartHere")}
				</Text>
				{mayStart ? (
					<Button
						className={styles.end}
						data-schedule-new=""
						density="compact"
						hierarchy="secondary"
						iconStart={<AddIcon />}
						onClick={() => setEditing({ kind: "new" })}
					>
						{t("newSchedule")}
					</Button>
				) : null}
			</div>
			{rows.length === 0 ? (
				<Text className={styles.note} data-schedule-empty="none">
					{t("empty")}
				</Text>
			) : (
				<ul className={styles.list}>
					{rows.map((schedule) => (
						<ScheduleRow
							calls={calls}
							key={schedule.schedule}
							mayStart={mayStart}
							me={me}
							onEdit={() => setEditing({ kind: "edit", schedule: schedule.schedule })}
							schedule={schedule}
						/>
					))}
				</ul>
			)}
		</div>
	);
}

/** What a row calls: `Schedules`' methods. */
type RowCalls = {
	readonly setOn: (
		args: { readonly schedule: ScheduleId; readonly on: boolean },
		context: Context,
	) => Promise<Schedule>;
	readonly runNow: (args: { readonly schedule: ScheduleId }, context: Context) => Promise<Run>;
	readonly remove: (
		args: { readonly schedule: ScheduleId },
		context: Context,
	) => Promise<{ readonly removed: boolean }>;
};

/** Whether `me` owns `schedule`. */
function owns(me: Caller, schedule: Schedule): boolean {
	const { owner } = schedule;
	return me.kind === "person"
		? owner.kind === "person" && owner.person === me.person
		: owner.kind === "agent" && owner.session === me.session;
}

/** One schedule: what it does, when, its runs and what the reader may do with it. */
function ScheduleRow({
	schedule,
	me,
	mayStart,
	calls,
	onEdit,
}: {
	readonly schedule: Schedule;
	readonly me: Caller;
	readonly mayStart: boolean;
	readonly calls: RowCalls;
	readonly onEdit: () => void;
}) {
	const { t, locale } = useMessages(messages);
	const action = useAction();
	const [asking, setAsking] = useState(false);
	const mine = owns(me, schedule);
	const mayStop = mine || (me.kind === "person" && mayStart);
	const at = (ms: number) => shownTime(ms, schedule.timeZone, locale);
	return (
		<li className={styles.item} data-schedule={schedule.schedule} data-schedule-on={schedule.on ? "on" : "off"}>
			<div className={styles.bar}>
				<span className={styles.name}>{schedule.name}</span>
				<span className={styles.end}>
					<Switch.Root
						aria-label={t("onOff", schedule.name)}
						checked={schedule.on}
						data-schedule-toggle=""
						disabled={action.pending || !(schedule.on ? mayStop : mine)}
						onCheckedChange={(on) =>
							void action.run((ctx) => calls.setOn({ schedule: schedule.schedule, on }, ctx))
						}
					>
						<Switch.Thumb />
					</Switch.Root>
					{mayStop ? (
						<Menu.Root>
							<Menu.Trigger
								render={
									<IconButton
										aria-label={t("actions", schedule.name)}
										data-schedule-menu=""
										density="compact"
										hierarchy="tertiary"
									/>
								}
							>
								<MoreHorizIcon />
							</Menu.Trigger>
							<Menu.Portal>
								<Menu.Positioner align="end" sideOffset={4}>
									<Menu.Popup>
										{mine ? (
											<>
												<Menu.Item
													disabled={action.pending}
													icon={<BoltIcon />}
													onClick={() =>
														void action.run((ctx) => calls.runNow({ schedule: schedule.schedule }, ctx))
													}
												>
													{t("runNow")}
												</Menu.Item>
												<Menu.Item icon={<EditIcon />} onClick={onEdit}>
													{t("edit")}
												</Menu.Item>
											</>
										) : null}
										<Menu.Item icon={<DeleteIcon />} onClick={() => setAsking(true)}>
											{t("remove")}
										</Menu.Item>
									</Menu.Popup>
								</Menu.Positioner>
							</Menu.Portal>
						</Menu.Root>
					) : null}
				</span>
			</div>
			<div className={styles.facts}>
				<span data-schedule-when="">
					<WhenWords when={schedule.when} />
				</span>
				<span>{schedule.timeZone}</span>
				{mine ? null : (
					<span>{schedule.owner.kind === "person" ? t("byPerson", schedule.owner.name) : t("byAgent")}</span>
				)}
			</div>
			{schedule.problem === null ? (
				<div className={styles.facts} data-schedule-next="">
					<span>{schedule.nextAt === null ? t("noNext") : t("next", at(schedule.nextAt))}</span>
				</div>
			) : (
				<Text className={styles.warn} data-schedule-problem={schedule.problem}>
					{t(schedule.problem)}
				</Text>
			)}
			<LastRun at={at} runs={schedule.runs} />
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			{asking ? (
				<ConfirmSheet
					act={t("removeAct")}
					onClose={() => setAsking(false)}
					onConfirm={(ctx) => calls.remove({ schedule: schedule.schedule }, ctx)}
					text={t("removeText")}
					title={t("removeTitle", schedule.name)}
				/>
			) : null}
		</li>
	);
}

/** A schedule's newest run: when, how it went, why when it failed, and its session (a skipped one's: what still works). */
function LastRun({ runs, at }: { readonly runs: readonly Run[]; readonly at: (ms: number) => string }) {
	const { t } = useMessages(messages);
	const [run] = runs;
	if (run === undefined) return null;
	const outcome = {
		starting: t("runStarting"),
		started: t("runStarted"),
		failed: t("runFailed"),
		missed: t("runMissed"),
		skipped: t("runSkipped"),
	}[run.outcome];
	const session = run.outcome === "skipped" ? runs.find((each) => each.session !== null)?.session : run.session;
	return (
		<>
			<div className={styles.facts} data-schedule-last={run.outcome}>
				<span>{t("lastRun", at(run.at))}</span>
				<span className={run.outcome === "failed" ? styles.fail : undefined}>{outcome}</span>
				{run.skipped === 0 ? null : (
					<span>
						{run.outcome === "missed" || run.outcome === "skipped"
							? t("runEarlier", run.skipped)
							: t("runPassed", run.skipped)}
					</span>
				)}
				{session ? <PlaceLink session text={t("openSession")} workspace={session} /> : null}
			</div>
			{run.detail === "" ? null : <Text className={styles.note}>{run.detail}</Text>}
		</>
	);
}

/** A quiet link to `workspace` (a place, or with `session` a run's session). */
function PlaceLink({
	workspace,
	text,
	session = false,
}: {
	readonly workspace: WorkspaceId;
	readonly text: string;
	readonly session?: boolean;
}) {
	const links = useLinks();
	const target = { kind: "workspace", workspace } as const;
	return (
		<a
			className={styles.link}
			data-schedule-session={session ? workspace : undefined}
			href={links.href(target)}
			onClick={(event) => {
				// A press with a key or another button stays the browser's (a new tab).
				if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				links.open(target);
			}}
		>
			{text}
		</a>
	);
}

/** The days' short names' keys. */
const DAY_KEYS = {
	mon: "dayMon",
	tue: "dayTue",
	wed: "dayWed",
	thu: "dayThu",
	fri: "dayFri",
	sat: "daySat",
	sun: "daySun",
} as const;

/** When `when` runs, in words. */
export function WhenWords({ when }: { readonly when: When }) {
	const { t, locale } = useMessages(messages);
	switch (when.kind) {
		case "daily":
			return t("daily", when.time);
		case "weekly": {
			const days = WEEKDAYS.filter((day) => when.days.includes(day)).map((day) => t(DAY_KEYS[day]));
			return t("weekly", days.join(", "), when.time);
		}
		case "every":
			return when.minutes % 60 === 0 ? t("everyHours", when.minutes / 60) : t("everyMinutes", when.minutes);
		case "once": {
			const [year, month, day] = when.date.split("-").map(Number);
			const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
				Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1),
			);
			return t("once", date, when.time);
		}
	}
}

/** Instant `ms` on `timeZone`'s clock, for people: weekday, date and time. */
function shownTime(ms: number, timeZone: string, locale: string | undefined): string {
	return new Intl.DateTimeFormat(locale, {
		timeZone,
		weekday: "short",
		day: "numeric",
		month: "short",
		hour: "2-digit",
		minute: "2-digit",
	}).format(ms);
}
