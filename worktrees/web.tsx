// The Worktrees plugin's web facet: the place switch's Settings part with the worktrees made below the place, the
// Worktree pane as a side entry of a session view, its chip in a session's header and in a session's composer footer
// (the coding app's own session screen draws no header items), the Worktrees tools' Settings part and make form, and
// the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/p4/v1";
import { CallSplitIcon, CheckRow, thingPage } from "@earendil-works/p4/v1/web";
import { switchesPage } from "@earendil-works/p4/v1/web/harness";
import { composerPart, SessionParts, sidePart } from "@earendil-works/p4/v1/web/transcript";
import { PlaceKind, TOOL_SWITCHES, WorktreesToolsKind } from "./contract.ts";
import { WorktreePane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { PlaceSettings } from "./place-settings.tsx";
import { worktreesPlugin } from "./plugin.ts";
import { ComposerChip, HeaderChip } from "./worktree-chip.tsx";
import { WorktreePaneView } from "./worktree-pane.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, PlaceKind, {
		title: messages.message("kindTitle"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		settings: { component: PlaceSettings },
		hiddenLine: messages.message("hiddenLine"),
	});
	self.contribute(SessionParts, [
		sidePart({
			token: WorktreePane,
			title: messages.message("paneTitle"),
			icon: CallSplitIcon,
			component: WorktreePaneView,
		}),
		{ slot: "header", part: worktreesPlugin.id("chip"), component: HeaderChip },
	]);
	composerPart(self, { slot: "footer", part: worktreesPlugin.id("composer-chip"), component: ComposerChip });
	switchesPage(self, WorktreesToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CallSplitIcon,
		switches: TOOL_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			info: { label: messages.message("toolInfo") },
			checkout: { label: messages.message("toolCheckout") },
		},
	});
	self.contribute(Translations, messages.translations);
});
