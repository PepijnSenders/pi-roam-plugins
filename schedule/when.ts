// The next-time arithmetic, apart from Pi Roam: when a schedule runs next, in its time zone, read with the platform's
// own time zone data (`Intl.DateTimeFormat`). A daily or weekly time is a wall-clock time on a local date, one per
// date: on the day the clocks go forward and the time falls in the gap, it runs that much later (02:30 becomes 03:30);
// on the day they go back and the time comes twice, it runs the first time. So a change of daylight saving time never
// skips or doubles a day's run. "Every N minutes" counts real minutes from its anchor, whatever the clock says. "Once"
// is one local date and time.

import type { Weekday, When } from "./contract.ts";

/** A day in ms. */
const DAY_MS = 24 * 60 * 60_000;

/** A local date: year, month 1 to 12, day 1 to 31. */
export type LocalDate = { readonly year: number; readonly month: number; readonly day: number };

/** A wall-clock time: hour 0 to 23, minute 0 to 59. */
export type LocalTime = { readonly hour: number; readonly minute: number };

/** What a wall clock in a time zone shows at an instant. */
type Wall = LocalDate & LocalTime & { readonly second: number };

/** The weekdays by `Date.getUTCDay()`, Sunday first. */
const BY_UTC_DAY: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** One formatter per time zone: making one is slow. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The formatter of `timeZone`'s wall clock, in parts. */
function formatter(timeZone: string): Intl.DateTimeFormat {
	let found = formatters.get(timeZone);
	if (found === undefined) {
		found = new Intl.DateTimeFormat("en-US", {
			timeZone,
			hourCycle: "h23",
			year: "numeric",
			month: "numeric",
			day: "numeric",
			hour: "numeric",
			minute: "numeric",
			second: "numeric",
		});
		formatters.set(timeZone, found);
	}
	return found;
}

/** Whether `timeZone` is an IANA time zone this platform knows. */
export function isTimeZone(timeZone: string): boolean {
	try {
		formatter(timeZone);
		return true;
	} catch {
		return false;
	}
}

/** The time zone of the machine the code runs on (`UTC` when it says none). */
export function localTimeZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** `HH:MM` (24 hours) as a time; `undefined` for anything else. */
export function parseTime(text: string): LocalTime | undefined {
	const match = /^(\d\d):(\d\d)$/.exec(text);
	if (match === null) return undefined;
	const hour = Number(match[1]);
	const minute = Number(match[2]);
	return hour <= 23 && minute <= 59 ? { hour, minute } : undefined;
}

/** `YYYY-MM-DD` as a date of the calendar; `undefined` for anything else (a 31 February too). */
export function parseDate(text: string): LocalDate | undefined {
	const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
	if (match === null) return undefined;
	const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
	const back = dateOf(Date.UTC(date.year, date.month - 1, date.day));
	return back.year === date.year && back.month === date.month && back.day === date.day ? date : undefined;
}

/** The UTC date of instant `ms`. */
function dateOf(ms: number): LocalDate {
	const at = new Date(ms);
	return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

/** The date `days` after `date`, by the calendar. */
function plusDays(date: LocalDate, days: number): LocalDate {
	return dateOf(Date.UTC(date.year, date.month - 1, date.day + days));
}

/** The weekday of `date`. */
export function weekdayOf(date: LocalDate): Weekday {
	return BY_UTC_DAY[new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()]!;
}

/** What `timeZone`'s wall clock shows at instant `ms`. */
function wallAt(ms: number, timeZone: string): Wall {
	const parts: Record<string, number> = {};
	for (const part of formatter(timeZone).formatToParts(ms))
		if (part.type !== "literal") parts[part.type] = Number(part.value);
	return {
		year: parts.year ?? 0,
		month: parts.month ?? 0,
		day: parts.day ?? 0,
		hour: parts.hour ?? 0,
		minute: parts.minute ?? 0,
		second: parts.second ?? 0,
	};
}

/** How far `timeZone`'s wall clock is ahead of UTC at instant `ms`, in ms (whole seconds). */
function offsetAt(ms: number, timeZone: string): number {
	const wall = wallAt(ms, timeZone);
	const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
	return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant `timeZone`'s wall clock shows `time` on `date`: the first of two when the clocks go back over it, right
 * after the gap (by the gap's length) when they go forward over it.
 */
export function instantOf(date: LocalDate, time: LocalTime, timeZone: string): number {
	const guess = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute);
	// The offsets a day before and after: a change of the clocks near the date lies between them.
	const before = offsetAt(guess - DAY_MS, timeZone);
	const after = offsetAt(guess + DAY_MS, timeZone);
	const shown = [guess - before, guess - after].filter((at) => {
		const wall = wallAt(at, timeZone);
		return (
			wall.year === date.year &&
			wall.month === date.month &&
			wall.day === date.day &&
			wall.hour === time.hour &&
			wall.minute === time.minute
		);
	});
	if (shown.length > 0) return Math.min(...shown);
	// In the gap: read with the offset before it, which lands as far after the gap's start as the time is.
	return guess - before;
}

/** The local date of instant `ms` in `timeZone`. */
function localDateAt(ms: number, timeZone: string): LocalDate {
	const { year, month, day } = wallAt(ms, timeZone);
	return { year, month, day };
}

/**
 * The first time of `when` in `timeZone` strictly after `after`; `undefined` when none comes (a once that passed).
 * `anchor` is where "every N minutes" counts from (its times are `anchor` plus whole intervals, never `anchor`
 * itself); the other kinds ignore it. A `when` with a time or date that is none (`parseTime`, `parseDate`) has none.
 */
export function nextAfter(when: When, timeZone: string, after: number, anchor: number): number | undefined {
	switch (when.kind) {
		case "every": {
			const step = when.minutes * 60_000;
			const steps = after < anchor ? 1 : Math.floor((after - anchor) / step) + 1;
			return anchor + steps * step;
		}
		case "once": {
			const date = parseDate(when.date);
			const time = parseTime(when.time);
			if (date === undefined || time === undefined) return undefined;
			const at = instantOf(date, time, timeZone);
			return at > after ? at : undefined;
		}
		case "daily":
		case "weekly": {
			const time = parseTime(when.time);
			if (time === undefined) return undefined;
			const days = when.kind === "weekly" ? new Set(when.days) : undefined;
			if (days?.size === 0) return undefined;
			// The local date `after` falls on, or the day before (a gap's run of the day before may fall after it).
			let date = plusDays(localDateAt(after, timeZone), -1);
			for (let tries = 0; tries < 10; tries += 1, date = plusDays(date, 1)) {
				if (days !== undefined && !days.has(weekdayOf(date))) continue;
				const at = instantOf(date, time, timeZone);
				if (at > after) return at;
			}
			return undefined;
		}
	}
}

/**
 * The newest time of `when` at or before `now`, counted from `due` (a time of `when` at or before `now`, the one the
 * schedule waited for), and how many times between them it passes over (`skipped`).
 */
export function newestDue(
	when: When,
	timeZone: string,
	due: number,
	now: number,
): { readonly at: number; readonly skipped: number } {
	if (when.kind === "every") {
		const skipped = Math.max(0, Math.floor((now - due) / (when.minutes * 60_000)));
		return { at: due + skipped * when.minutes * 60_000, skipped };
	}
	let at = due;
	let skipped = 0;
	// A year of daily times at most: a server down longer jumps the rest.
	for (let tries = 0; tries < 1000; tries += 1) {
		const next = nextAfter(when, timeZone, at, at);
		if (next === undefined || next > now) return { at, skipped };
		at = next;
		skipped += 1;
	}
	return { at, skipped };
}

/** Instant `ms` on `timeZone`'s wall clock as `YYYY-MM-DD HH:MM`: what a run's session is named with. */
export function wallText(ms: number, timeZone: string): string {
	const wall = wallAt(ms, timeZone);
	const two = (value: number) => String(value).padStart(2, "0");
	return `${wall.year}-${two(wall.month)}-${two(wall.day)} ${two(wall.hour)}:${two(wall.minute)}`;
}
