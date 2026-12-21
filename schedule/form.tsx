// A schedule's form, for New and Edit: its name, its prompt, when it runs (every day, chosen days, every few minutes or
// hours, once) at what time and date, its time zone (a new one's: the server's) and its model (none: the place's session
// defaults). Save makes or changes it through `Schedules`; a refusal shows under the form, and the form stays.

import {
	Button,
	Checkbox,
	Field,
	Fieldset,
	Input,
	Radio,
	SelectionControlAndLabel,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import type { Context, WorkspaceId } from "@earendil-works/p4/v1";
import type { ModelChoice } from "@earendil-works/p4/v1/harness";
import { ErrorLine, useAction, useMessages } from "@earendil-works/p4/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/p4/v1/web/providers";
import { useState } from "react";
import {
	MAX_EVERY_MINUTES,
	MIN_EVERY_MINUTES,
	type NewSchedule,
	type Schedule,
	type ScheduleChange,
	WEEKDAYS,
	type Weekday,
	type When,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./schedule.module.css";

/** What the form calls: `Schedules`' create and update. */
export type FormCalls = {
	readonly create: (input: NewSchedule, context: Context) => Promise<Schedule>;
	readonly update: (change: ScheduleChange, context: Context) => Promise<Schedule>;
};

/** How the form asks when: a kind of `When`, minutes and hours apart. */
type Kind = "daily" | "weekly" | "minutes" | "hours" | "once";

/** The kinds in the order the form offers them, with their labels' keys. */
const KINDS = [
	["daily", "kindDaily"],
	["weekly", "kindWeekly"],
	["minutes", "kindMinutes"],
	["hours", "kindHours"],
	["once", "kindOnce"],
] as const;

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

/** What the form holds while it is filled in. */
type Draft = {
	readonly name: string;
	readonly prompt: string;
	readonly kind: Kind;
	readonly time: string;
	readonly date: string;
	readonly days: readonly Weekday[];
	readonly every: string;
	readonly timeZone: string;
	readonly model: ModelChoice | null;
};

/** A new schedule's draft: every day at 07:30. */
const NEW: Draft = {
	name: "",
	prompt: "",
	kind: "daily",
	time: "07:30",
	date: "",
	days: ["mon", "tue", "wed", "thu", "fri"],
	every: "60",
	timeZone: "",
	model: null,
};

/** The draft of schedule `schedule` as it is. */
function draftOf(schedule: Schedule): Draft {
	const { when } = schedule;
	const base = {
		...NEW,
		name: schedule.name,
		prompt: schedule.prompt,
		timeZone: schedule.timeZone,
		model: schedule.model,
	};
	switch (when.kind) {
		case "daily":
			return { ...base, kind: "daily", time: when.time };
		case "weekly":
			return { ...base, kind: "weekly", time: when.time, days: when.days };
		case "every":
			return when.minutes % 60 === 0
				? { ...base, kind: "hours", every: String(when.minutes / 60) }
				: { ...base, kind: "minutes", every: String(when.minutes) };
		case "once":
			return { ...base, kind: "once", date: when.date, time: when.time };
	}
}

/** The minutes between a draft's runs; `undefined` for no whole number of them, or one out of bounds. */
function minutesOf(draft: Draft): number | undefined {
	const typed = Number(draft.every.trim() || "x");
	const minutes = draft.kind === "hours" ? typed * 60 : typed;
	return Number.isInteger(minutes) && minutes >= MIN_EVERY_MINUTES && minutes <= MAX_EVERY_MINUTES
		? minutes
		: undefined;
}

/** The `When` a draft asks for (`minutesOf` answered; the server checks its times and date). */
function whenOf(draft: Draft): When {
	switch (draft.kind) {
		case "daily":
			return { kind: "daily", time: draft.time };
		case "weekly":
			return { kind: "weekly", days: WEEKDAYS.filter((day) => draft.days.includes(day)), time: draft.time };
		case "minutes":
		case "hours":
			return { kind: "every", minutes: minutesOf(draft) ?? MIN_EVERY_MINUTES };
		case "once":
			return { kind: "once", date: draft.date, time: draft.time };
	}
}

/** The form for a new schedule at `place` (`initial` none), or for `initial`; `onDone` once saved or cancelled. */
export function ScheduleForm({
	place,
	initial,
	serverZone,
	calls,
	onDone,
}: {
	readonly place: WorkspaceId;
	readonly initial: Schedule | undefined;
	readonly serverZone: string;
	readonly calls: FormCalls;
	readonly onDone: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction();
	const [draft, setDraft] = useState<Draft>(() =>
		initial === undefined ? { ...NEW, timeZone: serverZone } : draftOf(initial),
	);
	const [missing, setMissing] = useState<"needsName" | "needsDays" | "needsEvery" | undefined>(undefined);
	const models = useSessionModels(place, "new");
	const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }));
	const save = async () => {
		if (draft.name.trim() === "" || draft.prompt.trim() === "") return setMissing("needsName");
		if (draft.kind === "weekly" && draft.days.length === 0) return setMissing("needsDays");
		if ((draft.kind === "minutes" || draft.kind === "hours") && minutesOf(draft) === undefined)
			return setMissing("needsEvery");
		setMissing(undefined);
		const timeZone = draft.timeZone.trim();
		const fields = {
			name: draft.name.trim(),
			prompt: draft.prompt,
			when: whenOf(draft),
			...(timeZone === "" ? {} : { timeZone }),
			model: draft.model,
		};
		const result = await action.run((ctx) =>
			initial === undefined
				? calls.create(fields, ctx)
				: calls.update({ schedule: initial.schedule, ...fields }, ctx),
		);
		if (result.kind === "done") onDone();
	};
	const timed = draft.kind === "daily" || draft.kind === "weekly" || draft.kind === "once";
	return (
		<form
			className={styles.form}
			data-schedule-form={initial === undefined ? "new" : "edit"}
			onSubmit={(event) => {
				event.preventDefault();
				void save();
			}}
		>
			<Field.Root>
				<Field.Label>{t("name")}</Field.Label>
				<Input data-schedule-name="" onValueChange={(name: string) => set({ name })} value={draft.name} />
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("prompt")}</Field.Label>
				<TextArea
					data-schedule-prompt=""
					onValueChange={(prompt: string) => set({ prompt })}
					rows={4}
					value={draft.prompt}
				/>
				<Field.Description>{t("promptHelp")}</Field.Description>
			</Field.Root>
			<Fieldset.Root
				render={
					<Radio.Group
						aria-label={t("when")}
						onValueChange={(kind: unknown) => set({ kind: kind as Kind })}
						value={draft.kind}
					/>
				}
			>
				<Fieldset.Legend>{t("when")}</Fieldset.Legend>
				<Stack align="stretch" gap="xxSmall">
					{KINDS.map(([kind, label]) => (
						<SelectionControlAndLabel
							control={
								<Radio.Root data-schedule-kind={kind} value={kind}>
									<Radio.Indicator />
								</Radio.Root>
							}
							key={kind}
						>
							{t(label)}
						</SelectionControlAndLabel>
					))}
				</Stack>
			</Fieldset.Root>
			{draft.kind === "weekly" ? (
				<Fieldset.Root>
					<Fieldset.Legend>{t("days")}</Fieldset.Legend>
					<div className={styles.days}>
						{WEEKDAYS.map((day) => (
							<SelectionControlAndLabel
								control={
									<Checkbox.Root
										checked={draft.days.includes(day)}
										data-schedule-day={day}
										onCheckedChange={(on: boolean) =>
											set({ days: on ? [...draft.days, day] : draft.days.filter((each) => each !== day) })
										}
									>
										<Checkbox.Indicator />
									</Checkbox.Root>
								}
								key={day}
							>
								{t(DAY_KEYS[day])}
							</SelectionControlAndLabel>
						))}
					</div>
				</Fieldset.Root>
			) : null}
			{draft.kind === "minutes" || draft.kind === "hours" ? (
				<Field.Root>
					<Field.Label>{t(draft.kind)}</Field.Label>
					<Input
						data-schedule-every=""
						inputMode="numeric"
						onValueChange={(every: string) => set({ every })}
						placeholder={draft.kind === "minutes" ? String(MIN_EVERY_MINUTES) : "1"}
						value={draft.every}
					/>
				</Field.Root>
			) : null}
			{draft.kind === "once" ? (
				<Field.Root>
					<Field.Label>{t("date")}</Field.Label>
					<Input
						data-schedule-date=""
						onValueChange={(date: string) => set({ date })}
						placeholder="YYYY-MM-DD"
						value={draft.date}
					/>
				</Field.Root>
			) : null}
			{timed ? (
				<Field.Root>
					<Field.Label>{t("time")}</Field.Label>
					<Input
						data-schedule-time=""
						inputMode="numeric"
						onValueChange={(time: string) => set({ time })}
						placeholder="HH:MM"
						value={draft.time}
					/>
				</Field.Root>
			) : null}
			<Field.Root>
				<Field.Label>{t("timeZone")}</Field.Label>
				<Input
					autoComplete="off"
					data-schedule-zone=""
					onValueChange={(timeZone: string) => set({ timeZone })}
					placeholder={serverZone}
					value={draft.timeZone}
				/>
				<Field.Description>{t("timeZoneHelp")}</Field.Description>
			</Field.Root>
			<div className={styles.model}>
				<Text className={styles.label}>{t("model")}</Text>
				<ModelPicker
					models={models.kind === "ready" ? models.rows : undefined}
					onChange={(model) => set({ model })}
					onNone={() => set({ model: null })}
					value={draft.model}
				/>
				<Text className={styles.note}>{t("modelHelp")}</Text>
			</div>
			{missing === undefined ? null : (
				<Text className={styles.warn} data-schedule-missing={missing}>
					{missing === "needsEvery" ? t("needsEvery", MIN_EVERY_MINUTES) : t(missing)}
				</Text>
			)}
			{action.error === undefined ? null : <ErrorLine text={action.error} />}
			<div className={styles.actions}>
				<Button data-schedule-save="" pending={action.pending} type="submit">
					{t("save")}
				</Button>
				<Button data-schedule-cancel="" hierarchy="tertiary" onClick={onDone} type="button">
					{t("cancel")}
				</Button>
			</div>
		</form>
	);
}
