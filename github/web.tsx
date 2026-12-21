// The GitHub plugin's web facet: the Pull request pane as a side entry of a session view (with its watch control), its
// chip in a session's header and in a session's composer footer, the command menu's rows of sessions found by their
// pull request, the GitHub tools' Settings part and make form, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/p4/v1";
import { CheckRow, PublishedWithChangesIcon } from "@earendil-works/p4/v1/web";
import { switchesPage } from "@earendil-works/p4/v1/web/harness";
import { composerPart, SessionParts, sidePart } from "@earendil-works/p4/v1/web/transcript";
import { GithubToolsKind, WATCH_SWITCHES } from "./contract.ts";
import { PullRequestPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { paneRoute } from "./pane-route.ts";
import { githubPlugin } from "./plugin.ts";
import { ComposerChip, HeaderChip } from "./pr-chip.tsx";
import { pullRequestMentionPage } from "./pr-find-source.tsx";
import { PullRequestPaneView } from "./pr-pane.tsx";

export default defineFacet((_host, self) => {
	self.contribute(SessionParts, [
		sidePart({
			token: PullRequestPane,
			title: messages.message("paneTitle"),
			icon: PublishedWithChangesIcon,
			component: PullRequestPaneView,
			route: paneRoute,
			// Drawing it again runs gh again: kept mounted while another view of its group shows.
			keepMounted: true,
		}),
		{ slot: "header", part: githubPlugin.id("chip"), component: HeaderChip },
	]);
	composerPart(self, { slot: "footer", part: githubPlugin.id("composer-chip"), component: ComposerChip });
	pullRequestMentionPage(self);
	switchesPage(self, GithubToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: PublishedWithChangesIcon,
		switches: WATCH_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			watch: { label: messages.message("toolWatch") },
			unwatch: { label: messages.message("toolUnwatch") },
			watches: { label: messages.message("toolWatches") },
		},
	});
	self.contribute(Translations, messages.translations);
});
