// What this plugin's page facet needs of other plugins on page stand-ins, where those plugins' own page facets are not
// loaded: the mentions plugin's registry of mention types (served as the commands plugin's own test serves it: the
// mentions plugin's own types hold lists the stand-ins don't serve), and, for the command menu, the Pi's keys
// (`PiKeys`, no changes), which the commands plugin holds on every page.

import { allow, collectedByKey, constant, defineFacet, deny } from "@earendil-works/p4/v1";
import { PiKeys, type StoredChanges } from "@earendil-works/p4/v1/commands";
import { type StandIn, standInValue } from "@earendil-works/p4/v1/testing/page";
import { type MentionTypeEntry, MentionTypes } from "@earendil-works/p4/v1/web/mentions";

/** The mentions plugin's registry of mention types, as a page facet of the test's own (plugin name `mentions`). */
export const mentionTypesFacet = {
	name: "mentions",
	facet: defineFacet((host) => {
		host.serve(MentionTypes, {
			compose: (table, { report }) => collectedByKey<MentionTypeEntry>(table, (entry) => entry.type.name, report),
		});
	}),
};

/** No changes to the keys. */
const NO_KEYS = standInValue<StoredChanges>({});

/** The Pi's keys, with no changes, as the commands plugin's server serves them to a person. */
export const piKeysStandIn: StandIn = {
	serve: (host) =>
		host.serve(
			PiKeys,
			(_params, _principal, _admitted, self) => ({ keys: NO_KEYS.watch(self), admin: NO_KEYS.watch(self) }),
			{
				admit: (_params, principal) =>
					constant(
						principal.kind === "person"
							? allow({ person: principal.person })
							: deny("commands: only a person has keys"),
					),
			},
		),
};
