// The plugin's page parts on page stand-ins (`/v1/testing/page`): the Worktree pane and the chip against a stand-in
// `SessionWorktree` that says what the test says, and the place switch's Settings part against a stand-in of its kind:
// each state in its own words, the start on a branch with its refusals, the list with Remove and Forget.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, ordered } from "@earendil-works/p4/v1";
import { AgentKind, ConversationInfo, ConversationSetting, SessionWorkspace } from "@earendil-works/p4/v1/sessions";
import { DESKTOP, ids, PHONE, type Viewport } from "@earendil-works/p4/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	standIn,
	standInRows,
	standInValue,
} from "@earendil-works/p4/v1/testing/page";
import { useThing } from "@earendil-works/p4/v1/web";
import { waitFor } from "@testing-library/dom";
import {
	type CheckoutAnswer,
	type DiskState,
	type ListedWorktree,
	PlaceKind,
	SessionWorktree,
	type Start,
	type Worktree,
} from "../contract.ts";
import { PlaceSettings } from "../place-settings.tsx";
import worktreesWeb from "../web.tsx";
import { WorktreeChip } from "../worktree-chip.tsx";
import { SessionWorktreePane } from "../worktree-pane.tsx";

const pi = ids.workspace("pi");
const session = ids.session("s1");
const agent = ids.thing("agent", AgentKind);
const place = ids.thing("place", PlaceKind);
const HOME = "/home/ann/shop";

/** A worktree of the session. */
const MADE: Worktree = {
	worktree: "w1" as Worktree["worktree"],
	session,
	machine: "m1",
	repository: HOME,
	path: `${HOME}.worktrees/1a2b3c4d`,
	branch: "pi/1a2b3c4d",
	base: "origin/main",
	note: "",
	made: true,
	createdAt: 1 as Worktree["createdAt"],
};

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** What the page's server says: the session's start, its worktrees, where it works; the place's list and disk. */
type Says = {
	readonly start?: Start;
	readonly worktrees?: readonly Worktree[];
	readonly folder?: string;
	readonly checkout?: CheckoutAnswer;
	readonly ticks?: readonly string[];
	readonly on?: boolean;
	readonly listed?: readonly ListedWorktree[];
	readonly disk?: Readonly<Record<string, DiskState>>;
	readonly tend?: boolean;
	readonly viewport?: Viewport;
};

const conversations = standInRows("conversations", ordered(ConversationInfo, { key: ["conversation"] }), []);
const settings = standInRows("settings", ordered(ConversationSetting, { key: ["conversation"] }), []);

/** The page over what `says` says; the refs a start on a branch was asked for. */
async function open(says: Says = {}) {
	const asked: string[] = [];
	const on = standInValue<boolean>(says.on ?? false);
	const at = { machine: "m1", folder: says.folder ?? HOME } as never;
	page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [
					{
						thing: place,
						kind: PlaceKind.name,
						name: "Worktrees",
						ticks: says.tend === false ? ["read"] : ["read", "edit", "tend"],
					},
				],
				children: [
					{
						workspace: ids.workspace("s1"),
						kind: SessionWorkspace.name,
						name: "Fix login",
						things: [
							{ thing: agent, kind: AgentKind.name, name: "Agents", ticks: says.ticks ?? ["read", "configure"] },
						],
					},
				],
			},
			serve: [
				conversations,
				settings,
				{
					serve: (host) =>
						host.serve(
							SessionWorktree,
							() => ({
								start: constant<Start>(says.start ?? { kind: "none" }),
								worktrees: constant({ rows: [...(says.worktrees ?? [])], moreAfter: false }),
								begin: async () => {
									throw new Error("the page begins nothing");
								},
								checkout: async ({ ref }) => {
									asked.push(ref);
									return says.checkout ?? { kind: "refused", reason: "badRef", detail: "" };
								},
								where: async () => ({ kind: "notRepository" }),
							}),
							{ admit: () => constant(allow({})) },
						),
				},
				standIn(AgentKind, ({ self, answer }) => ({
					conversations: conversations.list(self, "conversations").value,
					subagents: constant({ rows: [], moreAfter: false }),
					archivedSubagents: constant({ rows: [], moreAfter: false }),
					settings: settings.list(self, "settings").value,
					model: constant(null),
					location: constant(at),
					main: constant(ids.conversation("1")),
					setModel: (args, ctx) => answer("setModel", args, ctx),
					moveLocation: (args, ctx) => answer("moveLocation", args, ctx),
					setCompaction: (args, ctx) => answer("setCompaction", args, ctx),
					setMain: (args, ctx) => answer("setMain", args, ctx),
					addAgent: (args, ctx) => answer("addAgent", args, ctx),
					setTools: (args, ctx) => answer("setTools", args, ctx),
					archiveAgent: (args, ctx) => answer("archiveAgent", args, ctx),
				})),
				standIn(PlaceKind, ({ self }) => ({
					on: () => on.watch(self),
					setOn: async ({ on: value }: { on: boolean }) => {
						on.set(value);
						return null;
					},
					worktrees: async () => [...(says.listed ?? [])],
					disk: async ({ worktree }: { worktree: string }) => says.disk?.[worktree] ?? { kind: "gone" },
					remove: async () => ({ branch: "deleted" }),
					forget: async () => null,
				})) as never,
			],
			builtIns: ["things", "transcript", "preferences"],
			facets: [{ name: "atlas.worktrees", facet: worktreesWeb }],
			viewport: says.viewport ?? DESKTOP,
		},
		context,
	);
	return { p: page, asked };
}

const textOf = (selector: string) => document.querySelector(selector)?.textContent ?? "";

/** Waits until what `selector` finds reads `words`. */
const reads = (selector: string, words: RegExp) => waitFor(() => assert.match(textOf(selector), words));

describe("the Worktree pane", () => {
	const inIt = { folder: `${MADE.path}/app`, start: { kind: "made", worktree: MADE.worktree } } as const;

	for (const viewport of [DESKTOP, PHONE])
		it(`shows the worktree the session works in (${viewport === PHONE ? "phone" : "desktop"})`, async () => {
			const { p } = await open({ ...inIt, worktrees: [MADE], viewport });
			p.render(<SessionWorktreePane session={session} />);
			await reads("[data-worktrees-current]", /pi\/1a2b3c4d.*origin\/main.*shop\.worktrees\/1a2b3c4d/);
			assert.equal(document.querySelector("[data-worktrees-note]"), null);
			assert.deepEqual(p.errors, []);
		});

	it("says when it was made from the local branch, and why", async () => {
		const { p } = await open({ ...inIt, worktrees: [{ ...MADE, base: "main", note: "Could not resolve host." }] });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-note]", /the branch starts at the local main\. Could not resolve host\./);
		assert.deepEqual(p.errors, []);
	});

	it("says why a session has none", async () => {
		const { p } = await open({ start: { kind: "refused", reason: "notRepository", detail: "" } });
		p.render(<SessionWorktreePane session={session} />);
		await reads(
			"[data-worktrees-none='refused']",
			/no worktree of its own\. The folder is not in a git repository\./,
		);
		assert.deepEqual(p.errors, []);
	});

	it("shows none once the session was moved elsewhere", async () => {
		const { p } = await open({ worktrees: [MADE], start: { kind: "made", worktree: MADE.worktree } });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-none='made']", /no worktree of its own/);
		assert.deepEqual(p.errors, []);
	});

	it("starts on a branch, and says where it is checked out already", async () => {
		const { p, asked } = await open({
			checkout: { kind: "refused", reason: "checkedOut", detail: "/home/ann/other" },
		});
		p.render(<SessionWorktreePane session={session} />);
		await p.user.type(await p.screen.findByPlaceholderText("feature/login or #123"), " feature/cart ");
		await p.user.click(p.screen.getByRole("button", { name: "Check out" }));
		await reads("[data-worktrees-refused='checkedOut']", /checked out in \/home\/ann\/other\. Nothing is forced/);
		assert.deepEqual(asked, ["feature/cart"]);
		assert.deepEqual(p.errors, []);
	});

	it("offers no start to a person without Configure", async () => {
		const { p } = await open({ ticks: ["read"] });
		p.render(<SessionWorktreePane session={session} />);
		await reads("[data-worktrees-none='none']", /no worktree/);
		assert.equal(p.screen.queryByRole("button", { name: "Check out" }), null);
		assert.deepEqual(p.errors, []);
	});
});

describe("the chip", () => {
	const CASES: readonly (readonly [string, Says, string])[] = [
		["made", { worktrees: [MADE], folder: MADE.path, start: { kind: "made", worktree: MADE.worktree } }, MADE.branch],
		["making", { start: { kind: "making" } }, "Making worktree…"],
		["refused", { start: { kind: "refused", reason: "gitMissing", detail: "" } }, "No worktree"],
	];
	for (const [state, says, words] of CASES)
		it(`says ${state}`, async () => {
			const { p } = await open(says);
			p.render(<WorktreeChip session={session} />);
			await waitFor(() => assert.equal(textOf(`[data-worktrees-chip='${state}']`), words));
			assert.deepEqual(p.errors, []);
		});

	it("is not there for a session the plugin did nothing for", async () => {
		const { p } = await open();
		p.render(
			<>
				<WorktreeChip session={session} />
				<SessionWorktreePane session={session} />
			</>,
		);
		await reads("[data-worktrees-none='none']", /no worktree/);
		assert.equal(document.querySelector("[data-worktrees-chip]"), null);
		assert.deepEqual(p.errors, []);
	});
});

/** A part's route: none. */
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** The place's Settings part, held as its host holds it. */
function Settings() {
	const hold = useThing(PlaceKind, pi, place, []);
	return hold.kind === "ready" ? (
		<PlaceSettings held={hold.held} kept={null} readOnly={false} route={NO_ROUTE} thing={place} workspace={pi} />
	) : null;
}

describe("the place's settings", () => {
	const listed = (over: Partial<ListedWorktree>): ListedWorktree => ({ ...MADE, sessionState: "open", ...over });
	const calls = (p: PageStandIns, method: string) =>
		p.log.calls.filter((call) => call.method === method).map((call) => call.args);

	it("flips the switch", async () => {
		const { p } = await open();
		p.render(<Settings />);
		await p.user.click(await p.screen.findByRole("switch", { name: /New sessions get their own worktree/ }));
		await waitFor(() => assert.deepEqual(calls(p, "setOn"), [{ on: true }]));
		await reads("[data-worktrees-empty]", /None yet/);
		assert.deepEqual(p.errors, []);
	});

	it("shows no list to a person without Worktrees", async () => {
		const { p } = await open({ tend: false });
		p.render(<Settings />);
		await p.screen.findByRole("switch", { name: /New sessions get their own worktree/ });
		assert.equal(p.screen.queryByText("Worktrees made here"), null);
		assert.deepEqual(calls(p, "worktrees"), []);
		assert.deepEqual(p.errors, []);
	});

	it("lists the worktrees as they stand, removes one and forgets one gone", async () => {
		const gone = listed({ worktree: "w2" as never, branch: "pi/gone", sessionState: "archived" });
		const { p } = await open({
			on: true,
			listed: [listed({}), gone],
			disk: { w1: { kind: "read", changes: 2, unpushed: 1 }, w2: { kind: "gone" } },
		});
		p.render(<Settings />);
		await reads("[data-worktrees-row='w1']", /pi\/1a2b3c4d.*Fix login · 2 changes, 1 unpushed commit.*1a2b3c4d/);
		await reads("[data-worktrees-row='w2']", /pi\/gone.*Archived session · Gone/);
		assert.ok(p.screen.getByRole("link", { name: "Fix login" }));

		await p.user.click(p.screen.getByRole("button", { name: "Forget the worktree of pi/gone" }));
		await waitFor(() => assert.equal(document.querySelector("[data-worktrees-row='w2']"), null));
		assert.deepEqual(calls(p, "forget"), [{ worktree: "w2" }]);

		await p.user.click(p.screen.getByRole("button", { name: "Remove the worktree of pi/1a2b3c4d" }));
		assert.deepEqual(calls(p, "remove"), [], "asked first");
		await p.user.click(await p.screen.findByRole("button", { name: "Remove" }));
		await reads("[data-worktrees-empty]", /None yet/);
		assert.deepEqual(calls(p, "remove"), [{ worktree: "w1" }]);
		assert.deepEqual(p.errors, []);
	});
});
