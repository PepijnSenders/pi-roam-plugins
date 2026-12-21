// The next-time arithmetic (`when.ts`): a daily time in a time zone, both changes of daylight saving time (Berlin and
// New York: a time in the gap runs right after it, a time shown twice runs the first time, one run per local day
// either way), chosen weekdays, month and year ends with a leap day, every N minutes, once, the newest time due after
// a stop, and what is no time, date or time zone.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { When } from "../contract.ts";
import { isTimeZone, newestDue, nextAfter, parseDate, parseTime, wallText } from "../when.ts";

/** An instant from its UTC text. */
const utc = (text: string) => Date.parse(`${text}Z`);

/** The UTC text of an instant (`YYYY-MM-DDTHH:MM`). */
const iso = (ms: number | undefined) => (ms === undefined ? "none" : new Date(ms).toISOString().slice(0, 16));

/** The next `count` times of `when` in `zone` from `from`, as UTC texts. */
function times(when: When, zone: string, from: string, count: number): string[] {
	const found: string[] = [];
	let at = utc(from);
	for (let index = 0; index < count; index += 1) {
		const next = nextAfter(when, zone, at, at);
		if (next === undefined) break;
		found.push(iso(next));
		at = next;
	}
	return found;
}

const DAILY_0730: When = { kind: "daily", time: "07:30" };
const DAILY_0230: When = { kind: "daily", time: "02:30" };

describe("a daily time", () => {
	it("runs today when the time is still to come, else tomorrow", () => {
		// Berlin is UTC+1 in December.
		assert.equal(iso(nextAfter(DAILY_0730, "Europe/Berlin", utc("2026-12-21T05:00"), 0)), "2026-12-21T06:30");
		assert.equal(iso(nextAfter(DAILY_0730, "Europe/Berlin", utc("2026-12-21T06:30"), 0)), "2026-12-22T06:30");
		assert.equal(iso(nextAfter(DAILY_0730, "Europe/Berlin", utc("2026-12-21T23:30"), 0)), "2026-12-22T06:30");
	});

	it("reads the wall clock of its time zone, a half-hour one too", () => {
		assert.equal(iso(nextAfter(DAILY_0730, "UTC", utc("2026-12-21T00:00"), 0)), "2026-12-21T07:30");
		assert.equal(iso(nextAfter(DAILY_0730, "Asia/Kolkata", utc("2026-12-21T00:00"), 0)), "2026-12-21T02:00");
		assert.equal(iso(nextAfter(DAILY_0730, "America/New_York", utc("2026-12-21T00:00"), 0)), "2026-12-21T12:30");
	});

	it("keeps 07:30 on the clock across both changes of daylight saving time (Berlin)", () => {
		// 29 March 2026: 02:00 → 03:00; 25 October 2026: 03:00 → 02:00.
		assert.deepEqual(times(DAILY_0730, "Europe/Berlin", "2026-03-28T00:00", 3), [
			"2026-03-28T06:30",
			"2026-03-29T05:30",
			"2026-03-30T05:30",
		]);
		assert.deepEqual(times(DAILY_0730, "Europe/Berlin", "2026-10-24T00:00", 3), [
			"2026-10-24T05:30",
			"2026-10-25T06:30",
			"2026-10-26T06:30",
		]);
	});

	it("runs a time the clocks skip right after the gap, once that day (Berlin, spring)", () => {
		// 02:30 doesn't exist on 29 March: it runs at 03:30 summer time (01:30 UTC), and the next day at 02:30 again.
		assert.deepEqual(times(DAILY_0230, "Europe/Berlin", "2026-03-27T12:00", 4), [
			"2026-03-28T01:30",
			"2026-03-29T01:30",
			"2026-03-30T00:30",
			"2026-03-31T00:30",
		]);
		assert.equal(wallText(utc("2026-03-29T01:30"), "Europe/Berlin"), "2026-03-29 03:30");
	});

	it("runs a time the clocks show twice the first time only (Berlin, autumn)", () => {
		// 02:30 comes twice on 25 October: at 00:30 UTC (summer time) and 01:30 UTC; only the first runs.
		assert.deepEqual(times(DAILY_0230, "Europe/Berlin", "2026-10-23T12:00", 4), [
			"2026-10-24T00:30",
			"2026-10-25T00:30",
			"2026-10-26T01:30",
			"2026-10-27T01:30",
		]);
	});

	it("does the same where the clocks change at another time (New York)", () => {
		// 8 March 2026: 02:00 → 03:00 EDT; 1 November 2026: 02:00 → 01:00 EST.
		assert.deepEqual(times(DAILY_0230, "America/New_York", "2026-03-07T00:00", 3), [
			"2026-03-07T07:30",
			"2026-03-08T07:30",
			"2026-03-09T06:30",
		]);
		const once130: When = { kind: "daily", time: "01:30" };
		assert.deepEqual(times(once130, "America/New_York", "2026-10-31T00:00", 3), [
			"2026-10-31T05:30",
			"2026-11-01T05:30",
			"2026-11-02T06:30",
		]);
	});

	it("runs once per local day through a whole year of changes", () => {
		const found = times(DAILY_0230, "Europe/Berlin", "2025-12-31T12:00", 365);
		const days = found.map((each) => wallText(utc(each), "Europe/Berlin").slice(0, 10));
		assert.equal(new Set(days).size, 365, "no day twice");
		assert.equal(days[0], "2026-01-01");
		assert.equal(days.at(-1), "2026-12-31", "no day skipped");
	});
});

describe("month and year ends", () => {
	it("goes from a month's last day to the next month's first", () => {
		assert.deepEqual(times(DAILY_0730, "UTC", "2026-01-31T08:00", 2), ["2026-02-01T07:30", "2026-02-02T07:30"]);
		assert.deepEqual(times(DAILY_0730, "UTC", "2026-04-30T08:00", 1), ["2026-05-01T07:30"]);
		assert.deepEqual(times(DAILY_0730, "UTC", "2026-12-31T08:00", 1), ["2027-01-01T07:30"]);
	});

	it("knows leap days", () => {
		assert.deepEqual(times(DAILY_0730, "UTC", "2027-02-28T08:00", 1), ["2027-03-01T07:30"]);
		assert.deepEqual(times(DAILY_0730, "UTC", "2028-02-28T08:00", 2), ["2028-02-29T07:30", "2028-03-01T07:30"]);
		assert.equal(parseDate("2028-02-29")?.day, 29);
		assert.equal(parseDate("2027-02-29"), undefined);
		assert.equal(parseDate("2026-04-31"), undefined);
	});
});

describe("chosen weekdays", () => {
	const MWF: When = { kind: "weekly", days: ["mon", "wed", "fri"], time: "09:00" };

	it("runs on the chosen days only, in order", () => {
		// 2026-12-19 is a Saturday.
		assert.deepEqual(times(MWF, "UTC", "2026-12-19T12:00", 4), [
			"2026-12-21T09:00",
			"2026-12-23T09:00",
			"2026-12-25T09:00",
			"2026-12-28T09:00",
		]);
	});

	it("runs a single day once a week, across a month end", () => {
		const friday: When = { kind: "weekly", days: ["fri"], time: "18:00" };
		assert.deepEqual(times(friday, "Europe/Berlin", "2026-07-29T00:00", 3), [
			"2026-07-31T16:00",
			"2026-08-07T16:00",
			"2026-08-14T16:00",
		]);
	});

	it("reads the day on the time zone's clock, not UTC's", () => {
		// 23:30 on a Monday in Los Angeles is Tuesday in UTC.
		const late: When = { kind: "weekly", days: ["mon"], time: "23:30" };
		assert.equal(iso(nextAfter(late, "America/Los_Angeles", utc("2026-12-19T00:00"), 0)), "2026-12-22T07:30");
	});
});

describe("every N minutes, and once", () => {
	it("counts whole intervals from its anchor, whatever the clocks do", () => {
		const every: When = { kind: "every", minutes: 90 };
		const anchor = utc("2026-03-29T00:00");
		assert.equal(iso(nextAfter(every, "Europe/Berlin", anchor, anchor)), "2026-03-29T01:30");
		assert.equal(iso(nextAfter(every, "Europe/Berlin", utc("2026-03-29T01:30"), anchor)), "2026-03-29T03:00");
		assert.equal(iso(nextAfter(every, "Europe/Berlin", utc("2026-03-29T01:31"), anchor)), "2026-03-29T03:00");
		assert.equal(iso(nextAfter(every, "Europe/Berlin", utc("2026-03-28T00:00"), anchor)), "2026-03-29T01:30");
	});

	it("runs once at its local time, never after it passed", () => {
		const once: When = { kind: "once", date: "2026-12-24", time: "09:00" };
		assert.equal(iso(nextAfter(once, "Europe/Berlin", utc("2026-12-01T00:00"), 0)), "2026-12-24T08:00");
		assert.equal(nextAfter(once, "Europe/Berlin", utc("2026-12-24T08:00"), 0), undefined);
	});
});

describe("the newest time due after a stop", () => {
	it("is the newest time at or before now, counting the times passed over", () => {
		const due = utc("2026-12-21T06:30");
		assert.deepEqual(newestDue(DAILY_0730, "Europe/Berlin", due, utc("2026-12-21T06:31")), { at: due, skipped: 0 });
		assert.deepEqual(newestDue(DAILY_0730, "Europe/Berlin", due, utc("2026-12-24T08:00")), {
			at: utc("2026-12-24T06:30"),
			skipped: 3,
		});
		assert.deepEqual(newestDue({ kind: "every", minutes: 10 }, "UTC", due, due + 35 * 60_000), {
			at: due + 30 * 60_000,
			skipped: 3,
		});
	});
});

describe("what is no time", () => {
	it("refuses times, dates and time zones that are none", () => {
		assert.deepEqual(parseTime("07:30"), { hour: 7, minute: 30 });
		assert.equal(parseTime("24:00"), undefined);
		assert.equal(parseTime("7:30"), undefined);
		assert.equal(parseTime("07:60"), undefined);
		assert.equal(parseDate("2026-13-01"), undefined);
		assert.equal(isTimeZone("Europe/Berlin"), true);
		assert.equal(isTimeZone("Mars/Olympus"), false);
		assert.equal(nextAfter({ kind: "daily", time: "25:00" }, "UTC", 0, 0), undefined);
	});
});
