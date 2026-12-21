## [0.1.0]

### Added

- A switch per place, off by default: each new session there gets a git worktree on a new branch, beside the project's
  repository, before its agent's first turn, and works there.
- Worktree pane and chip in a session: the branch, what it was made from and the folder, or why there is none; and a
  start on an existing branch or pull request.
- The list of worktrees made at a place, with their session and state on disk; Remove (never forced, never by itself)
  and Forget.
- Agent tools `atlas__worktrees__tools__info` and `__checkout`, each with its switch under Settings → Agent tools →
  Worktree tools.
- The store (tables `worktrees` and `starts`, version 1).
