// The schedule plugin's web facet: a project's scheduled tasks as a view of it, opened from its menu in the coding rail,
// and a place's as a side entry of a session view (the place the session is in: how a session outside a project shows
// the Pi's, which has no menu in the rail); the schedule tools' Settings part and make form, and the plugin's texts.

import { defineFacet, Translations } from "@earendil-works/p4/v1";
import { Project } from "@earendil-works/p4/v1/coding";
import { CalendarMonthIcon, CheckRow, workspaceView } from "@earendil-works/p4/v1/web";
import { CodingRailActions } from "@earendil-works/p4/v1/web/coding";
import { switchesPage } from "@earendil-works/p4/v1/web/harness";
import { SessionParts, sidePart } from "@earendil-works/p4/v1/web/transcript";
import { SchedulesView, ScheduleToolsKind, TOOL_SWITCHES } from "./contract.ts";
import { SchedulesPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { SchedulesPaneView, SchedulesPlaceView } from "./pane.tsx";
import { schedulePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	workspaceView(self, {
		id: SchedulesView,
		title: messages.message("paneTitle"),
		component: SchedulesPlaceView,
		kinds: [Project],
	});
	self.contribute(CodingRailActions, [
		{
			id: schedulePlugin.id("open"),
			title: messages.message("paneTitle"),
			order: 70,
			icon: CalendarMonthIcon,
			appliesTo: (row) => row.kind === "workspace" && row.workspaceKind === Project.name,
			run: async (row, _ctx, links) =>
				links.open({ kind: "workspace", workspace: row.workspace }, { kind: "view", view: SchedulesView }),
		},
	]);
	self.contribute(SessionParts, [
		sidePart({
			token: SchedulesPane,
			title: messages.message("paneTitle"),
			icon: CalendarMonthIcon,
			component: SchedulesPaneView,
		}),
	]);
	switchesPage(self, ScheduleToolsKind, {
		makeRow: CheckRow,
		title: messages.message("toolsTitle"),
		icon: CalendarMonthIcon,
		switches: TOOL_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: {
			create: { label: messages.message("toolCreate") },
			list: { label: messages.message("toolList") },
			update: { label: messages.message("toolUpdate") },
			delete: { label: messages.message("toolDelete") },
		},
	});
	self.contribute(Translations, messages.translations);
});
