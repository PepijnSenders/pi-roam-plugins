// The plugin's web facet: the Settings thing's page, the form of an agent's ask to send or change something, and the
// plugin's texts.

import { defineFacet, Translations } from "@earendil-works/p4/v1";
import { ForumIcon, requestForm, thingPage } from "@earendil-works/p4/v1/web";
import { ActionDescription, ActionForm } from "./action-form.tsx";
import { ActionRequest, ConnectorsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { ConnectorsSettings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, ConnectorsKind, {
		title: messages.message("title"),
		icon: ForumIcon,
		views: [],
		configuration: true,
		settings: { component: ConnectorsSettings },
	});
	requestForm(self, ActionRequest, ActionForm, {
		title: messages.message("requestTitle"),
		icon: ForumIcon,
		description: ActionDescription,
	});
	self.contribute(Translations, messages.translations);
});
