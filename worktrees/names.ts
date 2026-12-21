// The names a worktree gets, from data alone (no machine): a session's slug, the folder and branch of its new worktree,
// the folder of an existing branch's worktree, and what a person or an agent names a branch or a pull request with.
// Every path here is as git prints it: forward slashes, also on Windows.

/** A session's slug: the last 8 letters and digits of its id, lowercased (a session id ends in random hex). */
export function slugOf(session: string): string {
	const plain = session.toLowerCase().replace(/[^a-z0-9]/g, "");
	return plain.slice(-8) || "session";
}

/** The branch of a session's new worktree. */
export function branchOf(slug: string): string {
	return `pi/${slug}`;
}

/** The last part of `path` (forward slashes; a trailing one ignored). */
export function baseName(path: string): string {
	const trimmed = path.replace(/\/+$/, "");
	return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** `path` without its last part (forward slashes; a trailing one ignored); `/` for a part right below the root. */
export function parentOf(path: string): string {
	const trimmed = path.replace(/\/+$/, "");
	const at = trimmed.lastIndexOf("/");
	if (at <= 0) return "/";
	// `C:/x`'s parent is `C:/`, not `C:`.
	const parent = trimmed.slice(0, at);
	return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent;
}

/** `parts` joined with single slashes (empty parts left out). */
export function joinPath(first: string, ...parts: readonly string[]): string {
	let joined = first.replace(/\/+$/, "");
	for (const part of parts) {
		const piece = part.replace(/^\/+|\/+$/g, "");
		if (piece !== "") joined = `${joined}/${piece}`;
	}
	return joined === "" ? "/" : joined;
}

/** The folder that holds a repository's worktrees: `<parent>/<name>.worktrees`, beside the repository. */
export function worktreesFolderOf(repository: string): string {
	return joinPath(parentOf(repository), `${baseName(repository)}.worktrees`);
}

/** The folder name of an existing branch's worktree: the branch with `/` as `-`, only letters, digits, `.`, `_`, `-`. */
export function folderOfBranch(branch: string): string {
	const plain = branch
		.replace(/\//g, "-")
		.replace(/[^A-Za-z0-9._-]/g, "")
		.replace(/-{2,}/g, "-")
		.replace(/^[.-]+/, "")
		.slice(0, 100);
	return plain === "" ? "branch" : plain;
}

/**
 * What a person or an agent named: a pull request by its number (`#123`, `123`), or a branch by its name, trimmed.
 * A name git could read as an option (`-x`) or with a space or control character is no branch; git's own
 * `check-ref-format --branch` checks the rest on the machine.
 */
export type NamedRef =
	| { readonly kind: "pullRequest"; readonly number: number }
	| { readonly kind: "branch"; readonly name: string }
	| { readonly kind: "bad" };

/** What `text` names (see `NamedRef`). */
export function namedRef(text: string): NamedRef {
	const trimmed = text.trim().replace(/^refs\/heads\//, "");
	const number = /^#?(\d{1,9})$/.exec(trimmed);
	if (number !== null) {
		const value = Number(number[1]);
		return value > 0 ? { kind: "pullRequest", number: value } : { kind: "bad" };
	}
	// A branch name never starts with a dash and holds no whitespace or control character (git refuses both too).
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this refuses.
	if (trimmed === "" || trimmed.startsWith("-") || /[\s\u0000-\u001f\u007f]/.test(trimmed)) return { kind: "bad" };
	return { kind: "branch", name: trimmed };
}

/** `folder` below `root` as a relative path (`""`: `root` itself), or `undefined` when it is not below it. */
export function below(root: string, folder: string): string | undefined {
	const base = root.replace(/\/+$/, "");
	const path = folder.replace(/\/+$/, "");
	if (path === base) return "";
	return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : undefined;
}
