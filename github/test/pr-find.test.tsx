// The command menu's pull request rows on page stand-ins (`/v1/testing/page`), with the commands plugin's real page
// facet and this plugin's: typing a number in Cmd+K asks a stand-in `PullRequestFinder` and lists a row per pull
// request it answers (`#123 Title`, the session's name, the repository and a state other than open as its hint, the
// checks' mark as its icon); a pick opens the session. A failed find says so in its place. The composer's `@` list gets
// nothing from the source.

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, invalid, PI_WORKSPACE } from "@earendil-works/p4/v1";
import { ids } from "@earendil-works/p4/v1/testing";
import { type PageStandIns, pageStandIns } from "@earendil-works/p4/v1/testing/page";
import type { Found } from "@earendil-works/p4/v1/web/mentions";
import { waitFor } from "@testing-library/dom";
import { type FoundPullRequest, PullRequestFinder } from "../contract.ts";
import { PullRequestSource, type PullRequestSubject } from "../pr-find-source.tsx";
import githubWeb from "../web.tsx";
import { mentionTypesFacet, piKeysStandIn } from "./page-registries.ts";

const session = ids.session("s-fix");

/** A found pull request as the server answers it. */
function foundOf(over: Partial<FoundPullRequest> = {}): FoundPullRequest {
	return {
		session,
		sessionName: "Fix login",
		repository: "acme/shop",
		number: 123,
		title: "Add the pull request pane",
		head: "feature/pane",
		state: "open",
		checks: "failing",
		url: "https://github.com/acme/shop/pull/123",
		readAt: 1 as FoundPullRequest["readAt"],
		score: 100,
		...over,
	};
}

let page: PageStandIns | undefined;
afterEach(async () => {
	const errors = page?.errors ?? [];
	await page?.close(context);
	page = undefined;
	assert.deepEqual(errors, [], "the page reported nothing");
});

/** The page with the command menu and this plugin, its finder answering `answer(query)`; the queries asked. */
async function opened(answer: (query: string) => FoundPullRequest[]): Promise<{ readonly asked: string[] }> {
	const asked: string[] = [];
	page = await pageStandIns(
		{
			serve: [
				piKeysStandIn,
				{
					serve: (host) =>
						host.serve(
							PullRequestFinder,
							() => ({
								find: async ({ query }) => {
									asked.push(query);
									return answer(query);
								},
							}),
							{ admit: () => constant(allow({ person: ids.person("ann") })) },
						),
				},
			],
			builtIns: ["things", "transcript", "preferences", "commands"],
			facets: [mentionTypesFacet, { name: "atlas.github", facet: githubWeb }],
		},
		context,
	);
	page.render(
		<button data-start="" type="button">
			start
		</button>,
	);
	return { asked };
}

/** Opens the menu from the page's button and types `query`. */
async function typeInMenu(at: PageStandIns, query: string): Promise<void> {
	document.querySelector<HTMLElement>("[data-start]")?.focus();
	await waitFor(async () => {
		if (document.querySelector("[data-command-menu]") === null) await at.user.keyboard("{Control>}k{/Control}");
		assert.ok(document.querySelector("[data-command-menu] input") !== null, "the menu's field");
	});
	await at.user.type(document.querySelector<HTMLElement>("[data-command-menu] input")!, query);
}

/** The menu's row titled `title`, once drawn. */
function row(title: string): Promise<HTMLElement> {
	return waitFor(() => {
		const found = document.querySelector<HTMLElement>(`[data-command-menu] [data-command-row="${title}"]`);
		if (found === null) throw new Error(`no row ${title}`);
		return found;
	});
}

describe("the command menu's pull request rows", () => {
	it("lists the pull requests found for a typed number; a pick opens the session", async () => {
		const { asked } = await opened((query) =>
			query === "#123"
				? [foundOf(), foundOf({ session: ids.session("s-old"), sessionName: "", state: "merged", score: 80 })]
				: [],
		);
		const at = page!;
		await typeInMenu(at, "#123");
		const first = await row("#123 Add the pull request pane");
		assert.ok(first.textContent?.includes("Fix login · acme/shop"), first.textContent ?? "");
		assert.ok(first.querySelector('[data-github-find-mark="failing"]') !== null, "the checks' mark");
		const rows = [...document.querySelectorAll("[data-command-menu] [data-command-row]")];
		const merged = rows.find((each) => each.textContent?.includes("Unnamed session · acme/shop · Merged"));
		assert.ok(merged !== undefined, "a merged one in an unnamed session, said so");
		assert.ok(rows.indexOf(first) < rows.indexOf(merged), "the best first");
		assert.equal(asked.at(-1), "#123");
		assert.equal(first.getAttribute("href"), "/at/w/s-fix", "a link to the session");
		await at.user.click(first);
		await waitFor(() => assert.deepEqual(at.log.moves.at(-1), { kind: "push", to: "/at/w/s-fix" }));
	});

	it("says why a find failed in its place", async () => {
		await opened(() => {
			throw invalid("args", "github: down");
		});
		await typeInMenu(page!, "123");
		await waitFor(() =>
			assert.ok(document.querySelector("[data-command-group] [data-error-line]")?.textContent?.includes("down")),
		);
	});
});

describe("the source in the composer", () => {
	it("suggests nothing to the `@` list and asks nothing", async () => {
		const { asked } = await opened(() => [foundOf()]);
		const reports: Found<PullRequestSubject>[] = [];
		page!.render(
			<PullRequestSource
				base
				purpose="insert"
				query="123"
				report={(found) => {
					reports.push(found);
				}}
				scope={{ workspace: PI_WORKSPACE }}
				where={{ workspace: PI_WORKSPACE }}
			/>,
		);
		await waitFor(() => assert.deepEqual(reports.at(-1), { query: "123", items: [], done: true }));
		assert.deepEqual(asked, []);
	});
});
