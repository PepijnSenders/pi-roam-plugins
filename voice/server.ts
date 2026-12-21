// The voice plugin's server facet: it registers the dictation language preference, so the preferences plugin stores
// and checks each person's pick. Nothing else runs on the server: no route, no audio, no speech service.

import { defineFacet } from "@earendil-works/p4/v1";
import { Preferences } from "@earendil-works/p4/v1/server/preferences";
import { DictationLanguage } from "./contract.ts";

export default defineFacet((_host, self) => {
	self.contribute(Preferences, [DictationLanguage]);
});
