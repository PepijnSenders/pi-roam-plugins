// The schedule plugin's web contract (`atlas-schedule/contract.web`): its side entry's token, so another page part
// opens the Scheduled tasks pane beside a session.

import { plugin } from "@earendil-works/p4/v1/web";

/** The plugin's names on the page: its side entry's token. */
const scheduleWeb = plugin("atlas.schedule");

/** The Scheduled tasks pane, a side entry of `SessionParts`: the schedules of the place the session is in. */
export const SchedulesPane = scheduleWeb.sidePart<undefined>("schedules");
