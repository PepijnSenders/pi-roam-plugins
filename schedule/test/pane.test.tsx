// A place's scheduled tasks on page stand-ins (`/v1/testing/page`): `SchedulesAt` against a stand-in `Schedules` that
// answers as the test says. It lists the tasks (when, next run, last run with its session's link, why one turned itself
// off), makes and changes one through the form, turns one off, runs one, deletes one after asking, offers a reader only
// what they may do, and says a refusal.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/p4/v1";
import { DESKTOP, ids, PHONE, type Viewport } from "@earendil-works/p4/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/p4/v1/testing/page";
import { waitFor, within } from "@testing-library/dom";
import { type Run, type Schedule, Schedules } from "../contract.ts";
import { SchedulesAt } from "../pane.tsx";

const place = ids.workspace("w-shop");
const ann = { kind: "person", person: ids.person("ann") } as const;

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** A run at 07:30 in Berlin on 21 December 2026. */
function runOf(over: Partial<Run> = {}): Run {
	const at = ids.epochMs(Date.parse("2026-12-21T06:30:00Z"));
	return {
		at,
		startedAt: at,
		trigger: "schedule",
		outcome: "started",
		session: ids.session("s-ran"),
		skipped: 0,
		detail: "",
		...over,
	};
}

/** Ann's schedule, every day at 07:30 in Berlin, next on 22 December. */
function scheduleOf(over: Partial<Schedule> = {}): Schedule {
	return {
		schedule: "a" as Schedule["schedule"],
		place,
		name: "Morning check",
		prompt: "Check the open orders.",
		when: { kind: "daily", time: "07:30" },
		timeZone: "Europe/Berlin",
		model: null,
		on: true,
		owner: { ...ann, name: "Ann" },
		createdAt: ids.epochMs(1),
		nextAt: ids.epochMs(Date.parse("2026-12-22T06:30:00Z")),
		problem: null,
		detail: "",
		runs: [],
		...over,
	};
}

/** The calls the stand-in got. */
type Asked = { readonly method: string; readonly args: unknown }[];

/** The page with the list of `rows`; `refuse`: every call is refused with these words. */
async function open(
	rows: readonly Schedule[],
	{
		viewport = DESKTOP,
		mayStart = true,
		refuse,
	}: { readonly viewport?: Viewport; readonly mayStart?: boolean; readonly refuse?: string } = {},
): Promise<Asked> {
	const asked: Asked = [];
	const listed = standInValue<{ rows: Schedule[]; moreAfter: boolean }>({ rows: [...rows], moreAfter: false });
	const change = (method: string, args: unknown, next: (now: readonly Schedule[]) => Schedule[]) => {
		asked.push({ method, args });
		if (refuse !== undefined) throw new Error(refuse);
		listed.set({ rows: next(listed.value.rows), moreAfter: false });
	};
	page = await pageStandIns(
		{
			serve: [
				{
					serve: (host) =>
						host.serve(
							Schedules,
							(_params, _principal, _admitted, self) => ({
								schedules: listed.watch(self),
								me: constant(ann),
								mayStart: constant(mayStart),
								timeZone: constant("Europe/Berlin"),
								list: async () => listed.value.rows,
								create: async (input) => {
									const made = scheduleOf({ ...input, schedule: "new" as Schedule["schedule"] });
									change("create", input, (now) => [...now, made]);
									return made;
								},
								update: async (input) => {
									change("update", input, (now) => [...now]);
									return listed.value.rows[0]!;
								},
								setOn: async (input) => {
									change("setOn", input, (now) =>
										now.map((row) => ({ ...row, on: input.on, nextAt: input.on ? row.nextAt : null })),
									);
									return listed.value.rows[0]!;
								},
								runNow: async (input) => {
									const run = runOf({ trigger: "manual" });
									change("runNow", input, (now) => now.map((row) => ({ ...row, runs: [run, ...row.runs] })));
									return run;
								},
								remove: async (input) => {
									change("remove", input, (now) => now.filter((row) => row.schedule !== input.schedule));
									return { removed: true };
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			builtIns: ["things", "transcript", "preferences"],
			viewport,
		},
		context,
	);
	page.render(<SchedulesAt place={place} />);
	return asked;
}

/** The one element `selector` finds. */
function one(selector: string): HTMLElement {
	const found = document.querySelectorAll<HTMLElement>(selector);
	assert.equal(found.length, 1, selector);
	return found[0]!;
}

/** Opens the actions of the one task and picks `item`. */
async function pick(item: string): Promise<void> {
	const p = page!;
	await p.user.click(await p.screen.findByRole("button", { name: "Actions for Morning check" }));
	await p.user.click(await p.screen.findByRole("menuitem", { name: item }));
}

describe("the scheduled tasks", () => {
	for (const [name, viewport] of [
		["a desktop", DESKTOP],
		["a phone", PHONE],
	] as const)
		it(`lists each with its times, its last run and that run's session, on ${name}`, async () => {
			await open([scheduleOf({ runs: [runOf()] })], { viewport });
			const p = page!;
			await p.screen.findByText("Morning check");
			assert.equal(one("[data-schedule-when]").textContent, "Every day at 07:30");
			assert.match(one("[data-schedule-next]").textContent ?? "", /^Next: Tue.*22.*07:30/);
			assert.match(one("[data-schedule-last]").textContent ?? "", /Mon.*21.*07:30.*started/);
			const link = p.screen.getByRole("link", { name: "Open session" });
			assert.match(link.getAttribute("href") ?? "", /s-ran/);
			assert.equal(p.screen.getByRole("switch", { name: "Morning check on" }).getAttribute("aria-checked"), "true");
			assert.deepEqual(p.errors, []);
		});

	it("says why one turned itself off, what failed, and which session a skipped time waits for", async () => {
		await open([
			scheduleOf({
				on: false,
				nextAt: null,
				problem: "noAccess",
				runs: [runOf({ outcome: "failed", session: null, detail: "no model" })],
			}),
			scheduleOf({
				schedule: "b" as Schedule["schedule"],
				name: "Hourly",
				when: { kind: "every", minutes: 60 },
				runs: [runOf({ outcome: "skipped", session: null, skipped: 2 }), runOf()],
			}),
		]);
		const p = page!;
		await p.screen.findByText("It turned itself off: its owner may no longer start sessions here.");
		await p.screen.findByText("no model");
		await p.screen.findByText("Every hour");
		await p.screen.findByText("skipped, the run before still worked");
		await p.screen.findByText("and 2 earlier times");
		assert.match(p.screen.getByRole("link", { name: "Open session" }).getAttribute("href") ?? "", /s-ran/);
		assert.deepEqual(p.errors, []);
	});

	it("makes one: every day at 07:30 in the server's time zone unless changed", async () => {
		const asked = await open([]);
		const p = page!;
		await p.screen.findByText("No scheduled tasks here yet.");
		await p.user.click(p.screen.getByRole("button", { name: "New" }));
		await p.user.click(await p.screen.findByRole("button", { name: "Save" }));
		await p.screen.findByText("Give it a name and a prompt.");
		assert.deepEqual(asked, []);
		await p.user.type(p.screen.getByLabelText("Name"), "Morning check");
		await p.user.type(p.screen.getByLabelText("Prompt"), "Check the open orders.");
		await p.user.click(p.screen.getByRole("button", { name: "Save" }));
		await p.screen.findByText("Morning check");
		assert.deepEqual(asked, [
			{
				method: "create",
				args: {
					name: "Morning check",
					prompt: "Check the open orders.",
					when: { kind: "daily", time: "07:30" },
					timeZone: "Europe/Berlin",
					model: null,
				},
			},
		]);
		assert.deepEqual(p.errors, []);
	});

	it("changes one: other days, and an interval no shorter than 5 minutes", async () => {
		const asked = await open([scheduleOf()]);
		const p = page!;
		await pick("Edit");
		await p.user.click(await p.screen.findByRole("radio", { name: "Every few minutes" }));
		const minutes = p.screen.getByLabelText("Minutes");
		await p.user.clear(minutes);
		await p.user.type(minutes, "4");
		await p.user.click(p.screen.getByRole("button", { name: "Save" }));
		await p.screen.findByText(/at least 5 minutes/);
		assert.equal(asked.length, 0);
		await p.user.click(p.screen.getByRole("radio", { name: "On chosen days" }));
		await p.user.click(p.screen.getByRole("checkbox", { name: "Fri" }));
		await p.user.click(p.screen.getByRole("button", { name: "Save" }));
		await waitFor(() => assert.equal(asked.length, 1));
		assert.deepEqual((asked[0]?.args as Schedule).when, {
			kind: "weekly",
			days: ["mon", "tue", "wed", "thu"],
			time: "07:30",
		});
		assert.deepEqual(p.errors, []);
	});

	it("turns one off, runs it now, and deletes it only once asked", async () => {
		const asked = await open([scheduleOf()]);
		const p = page!;
		await p.user.click(await p.screen.findByRole("switch", { name: "Morning check on" }));
		await waitFor(() => assert.equal(one("[data-schedule-next]").textContent, "Off"));
		await pick("Run now");
		await p.screen.findByRole("link", { name: "Open session" });
		await pick("Delete…");
		const dialog = await p.screen.findByRole("dialog");
		assert.equal(asked.length, 2, "nothing deleted yet");
		await p.user.click(within(dialog).getByRole("button", { name: "Delete" }));
		await p.screen.findByText("No scheduled tasks here yet.");
		assert.deepEqual(asked, [
			{ method: "setOn", args: { schedule: "a", on: false } },
			{ method: "runNow", args: { schedule: "a" } },
			{ method: "remove", args: { schedule: "a" } },
		]);
		assert.deepEqual(p.errors, []);
	});

	it("offers another person's task only to turn off and delete, and nothing without the right", async () => {
		const theirs = scheduleOf({ owner: { kind: "person", person: ids.person("ben"), name: "Ben" } });
		await open([theirs]);
		await page!.screen.findByText("By Ben");
		await page!.user.click(page!.screen.getByRole("button", { name: "Actions for Morning check" }));
		await page!.screen.findByRole("menuitem", { name: "Delete…" });
		assert.equal(page!.screen.queryByRole("menuitem", { name: "Edit" }), null);
		assert.equal(page!.screen.queryByRole("menuitem", { name: "Run now" }), null);
		await page!.close(context);
		await open([theirs], { mayStart: false });
		await page!.screen.findByText(/You may not start sessions in this place/);
		assert.equal(page!.screen.queryByRole("button"), null);
		assert.ok(page!.screen.getByRole("switch").hasAttribute("data-disabled"));
	});

	it("says a refusal under its row", async () => {
		await open([scheduleOf()], { refuse: "not today" });
		await page!.user.click(await page!.screen.findByRole("switch", { name: "Morning check on" }));
		await waitFor(() => assert.ok(document.querySelector("[data-error-line]")));
	});
});
