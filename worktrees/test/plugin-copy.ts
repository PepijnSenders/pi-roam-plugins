// The plugins the real-server tests load: a copy of this one without `node_modules` (Pi Roam's built-ins are installed
// there, and a plugin folder may not hold another plugin), and `test.hold`, a plugin of the test's own that holds each
// model request while a file is there, so a test sees a run under way. Both inside this plugin's folder, so their
// imports resolve from its `node_modules`; removed after the run (`.gitignore` names them).

import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const E2E = join(ROOT, ".e2e");

/** The plugin's copy. */
export const COPY = join(E2E, "atlas-worktrees");

/** The plugin that holds requests. */
export const HOLD = join(E2E, "test-hold");

/** The worker facet of `test.hold`: each model request's last message goes to file `<held>.requests`, and the
 * request waits while file `held` is there. */
const holdFacet = (held: string) => `import { appendFileSync, existsSync } from "node:fs";
import { defineFacet } from "@earendil-works/p4/v1";
import { MachineV1 } from "@earendil-works/p4/v1/environments";
import { GenerationTask, hook } from "@earendil-works/p4/v1/worker";
import { thingHarness } from "@earendil-works/p4/v1/worker/harness";

export default defineFacet((_host, self) => {
	thingHarness(self, MachineV1, () => ({
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async ({ messages }, _api, context) => {
					appendFileSync(${JSON.stringify(`${held}.requests`)}, JSON.stringify(messages.at(-1)) + "\\n");
					while (existsSync(${JSON.stringify(held)})) {
						context.abortSignal?.throwIfAborted();
						await new Promise((resolve) => setTimeout(resolve, 50));
					}
					return undefined;
				},
			}),
		],
	}));
});
`;

/** Writes both; requests are held while file `held` is there. */
export async function copyPlugins(held: string): Promise<void> {
	await removeCopies();
	await mkdir(COPY, { recursive: true });
	for (const name of await readdir(ROOT)) {
		if (["node_modules", "test", ".e2e"].includes(name)) continue;
		await cp(join(ROOT, name), join(COPY, name), { recursive: true });
	}
	await mkdir(HOLD);
	const manifest = { name: "test.hold", version: "0.1.0", title: "Hold", description: "Holds model requests." };
	await writeFile(join(HOLD, "plugin.json"), JSON.stringify(manifest));
	await writeFile(join(HOLD, "package.json"), JSON.stringify({ name: "test-hold", version: "0.1.0", type: "module" }));
	await writeFile(join(HOLD, "worker.ts"), holdFacet(held));
}

/** Removes both. */
export function removeCopies(): Promise<void> {
	return rm(E2E, { recursive: true, force: true });
}
