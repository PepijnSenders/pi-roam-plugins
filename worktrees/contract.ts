// The Worktrees plugin's contract (`atlas-worktrees/contract`): the place switch (`PlaceKind`, "New sessions get their
// own worktree", which also lists the worktrees the plugin made below its place, for people to check and remove),
// `SessionWorktree { session }`, a session's worktree for the people and agents present in it (made at its start,
// made on an existing branch or pull request, read), and the Worktrees tools kind (the agents' tools, one switch
// each). Data only: every facet imports it.

import {
	admin,
	arr,
	type Brand,
	bool,
	EpochMs,
	editor,
	int,
	listOf,
	lit,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Server,
	SessionId,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/p4/v1";
import { Location, LocationInput, toolSwitches } from "@earendil-works/p4/v1/harness";
import { messages } from "./messages.ts";
import { worktreesPlugin } from "./plugin.ts";

// The plugin's message catalog, for translations.
export { messages } from "./messages.ts";

/** A worktree's id in the plugin's store. */
export type WorktreeId = Brand<string, "atlas.worktrees.worktree">;
export const WorktreeId = str<WorktreeId>({ min: 1, max: 100 });

/** A path on a machine as git prints it. */
const Path = str({ max: 4096 });

/**
 * A worktree the plugin made: for session `session` on machine `machine`, of the repository whose main folder is
 * `repository`, at `path` on branch `branch`. `made`: the plugin made the branch (`pi/<slug>`, from `base`, the
 * remote's default branch as fetched, or the local one when the fetch failed: `note` says why); otherwise it checked out
 * an existing branch (`base` empty).
 */
const WORKTREE_FIELDS = {
	worktree: WorktreeId,
	session: SessionId,
	machine: str({ max: 200 }),
	repository: Path,
	path: Path,
	branch: str({ max: 500 }),
	base: str({ max: 500 }),
	note: str({ max: 500 }),
	made: bool(),
	createdAt: EpochMs,
};

/** A worktree the plugin made (see `WORKTREE_FIELDS`). */
export const Worktree = obj(WORKTREE_FIELDS);

/** A worktree the plugin made (see `Worktree`). */
export type Worktree = Static<typeof Worktree>;

/**
 * Why no worktree was made, each its own: the folder is in no git repository, git is not installed, the repository is
 * laid out as the plugin does not handle (bare, a submodule), the worktree's folder or branch is there already, no
 * base (the fetch and the local default branch both failed), no such branch, the branch is checked out in another
 * worktree (`detail`: where), a pull request from a fork, gh missing, no such pull request, a name that is no branch,
 * the session works on no machine, the machine can't be reached or may not be used, git failed (`detail`: its words),
 * the server stopped while it was made and the agent had answered by then, the worktree was made but the session could
 * not move there.
 */
export const REFUSALS = [
	"notRepository",
	"gitMissing",
	"layout",
	"pathExists",
	"branchExists",
	"noBase",
	"noBranch",
	"checkedOut",
	"fork",
	"ghMissing",
	"noPullRequest",
	"badRef",
	"nowhere",
	"unreachable",
	"failed",
	"interrupted",
	"moveFailed",
] as const;

/** Why no worktree was made (see `REFUSALS`). */
export const Refusal = oneOf(...REFUSALS);

/** Why no worktree was made (see `Refusal`). */
export type Refusal = Static<typeof Refusal>;

/** A refusal with its detail (a path, git's first line of error output; `""`: none). */
export const Refused = obj({ kind: lit("refused"), reason: Refusal, detail: str({ max: 1000 }) });

/** A refusal with its detail (see `Refused`). */
export type Refused = Static<typeof Refused>;

/**
 * What the plugin did at a session's start: nothing (`none`: the switch was off, or the session started before it was
 * on), a worktree being made, made (`worktree`), or refused (the session stayed in its place's folder).
 */
export const Start = union([
	obj({ kind: lit("none") }),
	obj({ kind: lit("making") }),
	obj({ kind: lit("made"), worktree: WorktreeId }),
	Refused,
]);

/** What the plugin did at a session's start (see `Start`). */
export type Start = Static<typeof Start>;

/** A worktree made and the session moved there (`location`: the worktree, at the place's sub-folder). */
export const Made = obj({ kind: lit("made"), worktree: Worktree, location: Location });

/** A worktree made and the session moved there (see `Made`). */
export type Made = Static<typeof Made>;

/**
 * What a session's start answered: made, refused, or skipped (`start`: made or refused before, or nothing to do for a
 * session whose agent has answered already).
 */
export const StartAnswer = union([Made, Refused, obj({ kind: lit("skipped"), start: Start })]);

/** What a session's start answered (see `StartAnswer`). */
export type StartAnswer = Static<typeof StartAnswer>;

/** The session works in that branch's checkout already: nothing made or moved. */
export const Already = obj({ kind: lit("already"), branch: str({ max: 500 }), location: Location });

/** What a start on an existing branch answered: made and the session moved there, already there, or refused. */
export const CheckoutAnswer = union([Made, Already, Refused]);

/** What a start on an existing branch answered (see `CheckoutAnswer`). */
export type CheckoutAnswer = Static<typeof CheckoutAnswer>;

/**
 * Where a location is in git: in a repository (its main folder, the worktree's folder, the branch checked out there,
 * `""` when detached, and the plugin's worktree there if it made it), in none, or git missing or failing.
 */
export const WhereAnswer = union([
	obj({
		kind: lit("repository"),
		repository: Path,
		folder: Path,
		branch: str({ max: 500 }),
		worktree: union([Worktree, nul()]),
	}),
	obj({ kind: lit("notRepository") }),
	obj({ kind: lit("gitMissing") }),
	obj({ kind: lit("failed"), detail: str({ max: 1000 }) }),
]);

/** Where a location is in git (see `WhereAnswer`). */
export type WhereAnswer = Static<typeof WhereAnswer>;

/**
 * A session's worktree, for a person or an agent present in the session. `start` is what the plugin did when the
 * session started; `worktrees` the worktrees it made for the session, oldest first. `begin` makes the session's
 * worktree before its agent's first turn: the session's own worker only, once per session (`fresh`: its agent has
 * answered nothing yet; the place's switch is the worker's to read). `checkout` makes a worktree on an existing branch,
 * or a pull request's (`ref`: a branch, `#123`), of the repository the session's main conversation works in, and moves
 * the session there: for a person with Configure on the session's agents and Use on the machine, or the session's
 * agents (Work). `where` reads where `at` is in git. Nothing here removes anything.
 */
export const SessionWorktree = worktreesPlugin.remote("session-worktree", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	// A present caller's admission carries no data.
	admission: obj({}),
	state: { start: Start, worktrees: listOf(Worktree) },
	methods: {
		begin: method(obj({ fresh: bool() }), StartAnswer),
		checkout: method(obj({ ref: str({ min: 1, max: 300 }) }), CheckoutAnswer),
		where: method(obj({ at: LocationInput }), WhereAnswer),
	},
});

/** A worktree as the place's list shows it: with how its session stands (open, archived, or removed for good). */
export const ListedWorktree = obj({ ...WORKTREE_FIELDS, sessionState: oneOf("open", "archived", "removed") });

/** A worktree as the place's list shows it (see `ListedWorktree`). */
export type ListedWorktree = Static<typeof ListedWorktree>;

/**
 * A worktree's state on disk, read now: gone (its folder is not there), or read (`changes`: entries `git status`
 * lists, untracked files among them; `unpushed`: commits made there that are on no remote branch), or why it could not
 * be read.
 */
export const DiskState = union([
	obj({ kind: lit("gone") }),
	obj({ kind: lit("read"), changes: int({ min: 0 }), unpushed: int({ min: 0 }) }),
	obj({ kind: lit("failed"), detail: str({ max: 1000 }) }),
]);

/** A worktree's state on disk (see `DiskState`). */
export type DiskState = Static<typeof DiskState>;

/**
 * What Remove did with the branch: deleted (one the plugin made, every commit of it pushed), kept (an existing branch
 * the worktree checked out), or git's words for why it stayed.
 */
export const Removed = union([
	obj({ branch: lit("deleted") }),
	obj({ branch: lit("kept") }),
	obj({ branch: lit("failed"), detail: str({ max: 1000 }) }),
]);

/** What Remove did with the branch (see `Removed`). */
export type Removed = Static<typeof Removed>;

/**
 * The place switch (`atlas.worktrees.place`): with `on`, a session made at its place or below gets a worktree of its
 * own before its agent's first turn. One per place (`override`): seeded off in Pi; a place that wants it on makes its
 * own (Override here, made on), and Disable here turns it off below. Read (people and agents, Viewer: a session's
 * worker reads it as its agents) sees the switch, Edit (people at Editor, agents at Admin) flips it. Worktrees (people
 * only, Editor) lists the worktrees the plugin made for sessions below the thing's place, on machines the person may
 * use there (an open session's only with Read on it), reads one's state on disk, removes one and forgets one gone from
 * disk. Remove is refused, in words, while the worktree has uncommitted changes or unpushed commits or its session's
 * agents are at work: never forced. No agent ever gets Worktrees.
 */
export const PlaceKind = worktreesPlugin.thing("place", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	appliesOnlyBelow: true,
	state: { on: bool() },
	methods: {
		setOn: method(obj({ on: bool() })),
		worktrees: method(obj({}), arr(ListedWorktree)),
		disk: method(obj({ worktree: WorktreeId }), DiskState),
		remove: method(obj({ worktree: WorktreeId }), Removed),
		forget: method(obj({ worktree: WorktreeId })),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["on"], atLeast: viewer },
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "setOn"],
			atLeast: { people: editor, agents: admin },
		},
		tend: {
			label: messages.message("tickTend"),
			for: "people",
			gives: ["read", "worktrees", "disk", "remove", "forget"],
			atLeast: editor,
		},
	},
	// Made on: making one at a place is how a person switches it on there.
	input: obj({ on: opt(bool()) }),
	seed: { name: "Worktrees", input: { on: false } },
});

/** The agents' tools' switches, in the order Settings shows them: each the last part of its tool's name. */
export const TOOL_SWITCHES = ["info", "checkout"] as const;

/**
 * The Worktrees tools (`atlas.worktrees.tools`): one switch per tool, seeded in Pi with every tool on; Use gives the
 * agents those switched on (`toolSwitches`). Their namespace is `atlas__worktrees__tools`.
 */
export const WorktreesToolsKind = worktreesPlugin.thing("tools", toolSwitches(TOOL_SWITCHES, "Worktree tools"));
