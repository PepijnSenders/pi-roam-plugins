// The server's work in flight, in this process: one start per session at a time (a second ask waits for the first's
// answer), and one change at a time per repository on a machine (two sessions starting at once fetch and add one after
// the other). In memory: the plugin runs in one server process per Pi, and what a stopped one left is taken back by the
// next make (`worktree-git.ts`).

/** The work in flight (see the file's head). */
export class Jobs {
	/** Each session's start under way. */
	readonly #starts = new Map<string, Promise<unknown>>();
	/** Each repository's newest change under way, by machine and folder. */
	readonly #locks = new Map<string, Promise<unknown>>();

	/** Session `session`'s start: the one under way, else `work` started now. */
	start<T>(session: string, work: () => Promise<T>): Promise<T> {
		const there = this.#starts.get(session);
		if (there !== undefined) return there as Promise<T>;
		const started = work().finally(() => this.#starts.delete(session));
		this.#starts.set(session, started);
		return started;
	}

	/** Runs `work` once every change of repository `key` started before it ended. */
	lock<T>(key: string, work: () => Promise<T>): Promise<T> {
		const before = this.#locks.get(key) ?? Promise.resolve();
		const next = before.then(work, work);
		const settled = next.then(
			() => undefined,
			() => undefined,
		);
		this.#locks.set(key, settled);
		void settled.then(() => {
			if (this.#locks.get(key) === settled) this.#locks.delete(key);
		});
		return next;
	}
}
