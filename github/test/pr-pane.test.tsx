// The Pull request pane's main part on page stand-ins (`/v1/testing/page`): `PullRequestAt` against a stand-in
// `PullRequest` that answers as the test says. It draws the pull request (state, branches, checks failing first with
// their total, reviews, unresolved threads), reads again on Refresh, and shows each empty state in its own words.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context } from "@earendil-works/p4/v1";
import type { Location } from "@earendil-works/p4/v1/harness";
import { DESKTOP, ids, PHONE, type Viewport } from "@earendil-works/p4/v1/testing";
import { type PageStandIns, pageStandIns, standInValue } from "@earendil-works/p4/v1/testing/page";
import { waitFor } from "@testing-library/dom";
import { type PrRead, PullRequest, type PullRequestInfo, type Watch, type WatchAnswer } from "../contract.ts";
import { detailsOf, pullRequestOf } from "../gh-parse.ts";
import { PullRequestAt } from "../pr-pane.tsx";
import githubWeb from "../web.tsx";
import { DETAILS, OPEN_VIEW } from "./fixtures.ts";
import { mentionTypesFacet } from "./page-registries.ts";

const session = ids.session("s1");
const conversation = ids.conversation("1");
const location: Location = { machine: "m1" as Location["machine"], folder: ids.folder("/home/ann/shop") };

const OPEN_PARSED = pullRequestOf(OPEN_VIEW, detailsOf(DETAILS));
assert.ok(OPEN_PARSED !== undefined);
const OPEN: PullRequestInfo = OPEN_PARSED;
const OPEN_READ: PrRead = { kind: "pr", pr: OPEN };

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** A watch of #123 as the server lists it. */
function watchOf(over: Partial<Watch> = {}): Watch {
	return {
		watch: "w1" as Watch["watch"],
		conversation: "1",
		repository: "acme/shop",
		number: 123,
		title: "Add the pull request pane",
		url: "https://github.com/acme/shop/pull/123",
		startedAt: 1 as Watch["startedAt"],
		failures: 0,
		problem: "",
		detail: "",
		muted: false,
		...over,
	};
}

/** What the stand-in's watch calls were asked, and what `watch` answers (`null`: start a watch, as the server does). */
type Watching = {
	readonly asked: { method: string; args: unknown }[];
	refuse: WatchAnswer | null;
};

/**
 * The page with the pane at `location`, its `PullRequest` answering `answer()` at each read and listing `watches`
 * (live: Watch adds one, Stop watching removes it); how many reads it had, and its watch calls.
 */
async function open(
	answer: () => PrRead,
	viewport: Viewport = DESKTOP,
	watches: readonly Watch[] = [],
): Promise<{ readonly reads: () => number; readonly watching: Watching }> {
	let reads = 0;
	const listed = standInValue<{ rows: Watch[]; moreAfter: boolean }>({ rows: [...watches], moreAfter: false });
	const watching: Watching = { asked: [], refuse: null };
	page = await pageStandIns(
		{
			serve: [
				{
					serve: (host) =>
						host.serve(
							PullRequest,
							(_params, _principal, _admitted, self) => ({
								watches: listed.watch(self),
								read: async ({ at, details }) => {
									assert.deepEqual(at, location);
									assert.equal(details, true);
									reads += 1;
									return answer();
								},
								watch: async (args) => {
									watching.asked.push({ method: "watch", args });
									if (watching.refuse !== null) return watching.refuse;
									const watch = watchOf();
									listed.set({ rows: [watch], moreAfter: false });
									return { kind: "watching", watch, already: false, pr: OPEN };
								},
								watching: async () => listed.value.rows,
								unwatch: async (args) => {
									watching.asked.push({ method: "unwatch", args });
									listed.set({ rows: [], moreAfter: false });
									return { stopped: 1 };
								},
							}),
							{ admit: () => constant(allow({})) },
						),
				},
			],
			// The registries the plugin's page facet contributes to (session and composer parts), and theirs.
			builtIns: ["things", "transcript", "preferences"],
			// The mentions plugin's registry, which the plugin's page facet adds its pull request rows to.
			facets: [mentionTypesFacet, { name: "atlas.github", facet: githubWeb }],
			viewport,
		},
		context,
	);
	page.render(<PullRequestAt conversation={conversation} location={location} session={session} />);
	return { reads: () => reads, watching };
}

describe("the pull request pane", () => {
	it("draws the pull request: state, branches, checks with their total, reviews and threads", async () => {
		await open(() => OPEN_READ);
		const p = page!;
		const link = await p.screen.findByRole("link", { name: "#123 Add the pull request pane" });
		assert.equal(link.getAttribute("href"), "https://github.com/acme/shop/pull/123");
		assert.equal(link.getAttribute("target"), "_blank");
		await p.screen.findByText("Open");
		await p.screen.findByText("feature/pane → main");
		await p.screen.findByText("Has conflicts");
		await p.screen.findByText("Changes requested");
		assert.deepEqual(
			[...document.querySelectorAll("[data-github-checks-total] > span")].map((each) => each.textContent),
			["1 failing", "2 running", "2 passing", "1 skipped"],
		);
		// Passed and skipped checks are folded away; failing and running ones are not.
		assert.equal(document.querySelectorAll("details [data-github-check]").length, 3);
		const checks = [...document.querySelectorAll("[data-github-check]")].map((each) =>
			each.getAttribute("data-github-check"),
		);
		assert.deepEqual(checks, ["fail", "running", "running", "pass", "pass", "skipped"], "failing first");
		// A check whose address is not http(s) is plain text, not a link.
		assert.equal(p.screen.queryByRole("link", { name: "deploy-preview" }), null);
		await p.screen.findByText("deploy-preview");
		await p.screen.findByRole("link", { name: "cyd requested changes" });
		await p.screen.findByRole("link", { name: "src/pane.tsx:40" });
		await p.screen.findByText("Why not reuse the hook?");
		await p.screen.findByText("ghost · outdated");
		assert.deepEqual(p.errors, []);
	});

	it("draws the same on a phone", async () => {
		await open(() => OPEN_READ, PHONE);
		const p = page!;
		await p.screen.findByRole("link", { name: "#123 Add the pull request pane" });
		await p.screen.findByText("1 failing");
		await p.screen.findByRole("button", { name: "Refresh" });
		assert.deepEqual(p.errors, []);
	});

	it("reads again on Refresh", async () => {
		const { reads } = await open(() => OPEN_READ);
		const p = page!;
		await p.screen.findByText("1 failing");
		const before = reads();
		await p.user.click(p.screen.getByRole("button", { name: "Refresh" }));
		await waitFor(() => assert.equal(reads(), before + 1));
		assert.deepEqual(p.errors, []);
	});

	const EMPTY: readonly (readonly [PrRead, string])[] = [
		[{ kind: "ghMissing" }, "The gh command is not installed on this machine."],
		[{ kind: "notSignedIn" }, "Run gh auth login in a terminal on that machine."],
		[{ kind: "notRepository" }, "/home/ann/shop is not a git repository."],
		[{ kind: "noRemote" }, "This repository has no GitHub remote."],
		[{ kind: "noPullRequest", branch: "feature/pane" }, "Branch feature/pane has no pull request yet."],
		[{ kind: "noPullRequest", branch: "" }, "This folder is on no branch, so it has no pull request."],
	];
	for (const [read, words] of EMPTY) {
		it(`shows ${read.kind}${read.kind === "noPullRequest" && read.branch === "" ? " (detached)" : ""} in its own words`, async () => {
			await open(() => read);
			const p = page!;
			await waitFor(() => {
				const empty = document.querySelector(`[data-github-empty="${read.kind}"]`);
				assert.ok(empty?.textContent?.includes(words), `${read.kind}: ${empty?.textContent}`);
			});
			assert.equal(document.querySelector("[data-github-pr]"), null);
			assert.equal(document.querySelector("[data-github-watch]"), null, "nothing to watch");
			assert.deepEqual(p.errors, []);
		});
	}
});

describe("the pane's watch control", () => {
	it("starts a watch of the pull request shown, told to the pane's conversation, and stops it", async () => {
		const { watching } = await open(() => OPEN_READ);
		const p = page!;
		await p.user.click(await p.screen.findByRole("button", { name: "Watch" }));
		await p.screen.findByRole("button", { name: "Stop watching" });
		await p.screen.findByText(/^Watched: the agent gets a message/);
		assert.deepEqual(watching.asked[0], { method: "watch", args: { at: location, conversation, number: 123 } });
		await p.user.click(p.screen.getByRole("button", { name: "Stop watching" }));
		await p.screen.findByRole("button", { name: "Watch" });
		assert.deepEqual(watching.asked[1], { method: "unwatch", args: { watch: "w1" } });
		assert.deepEqual(p.errors, []);
	});

	it("shows a watch's slowed reads and its muted comments", async () => {
		await open(() => OPEN_READ, DESKTOP, [watchOf({ failures: 3, problem: "notSignedIn", muted: true })]);
		const p = page!;
		await p.screen.findByRole("button", { name: "Stop watching" });
		await p.screen.findByText(/failed 3 times in a row, so the watch now reads it every 5 minutes/);
		await p.screen.findByText(/no longer wakes the agent for reviews and comments/);
		assert.deepEqual(p.errors, []);
	});

	it("says why a watch did not start", async () => {
		const { watching } = await open(() => OPEN_READ);
		watching.refuse = { kind: "notSignedIn" };
		const p = page!;
		await p.user.click(await p.screen.findByRole("button", { name: "Watch" }));
		await waitFor(() =>
			assert.ok(
				document.querySelector('[data-github-watch-refused="notSignedIn"]')?.textContent?.includes("gh auth login"),
			),
		);
		assert.ok(p.screen.getByRole("button", { name: "Watch" }), "still unwatched");
		assert.deepEqual(p.errors, []);
	});

	it("offers no watch for a merged pull request", async () => {
		await open(() => ({ kind: "pr", pr: { ...OPEN, state: "merged" } }));
		const p = page!;
		await p.screen.findByText("Merged");
		assert.equal(p.screen.queryByRole("button", { name: "Watch" }), null);
		assert.deepEqual(p.errors, []);
	});
});
