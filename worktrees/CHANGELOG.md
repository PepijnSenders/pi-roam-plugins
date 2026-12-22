## [0.1.1]

### Fixed

- A connection to an SSH host that broke while git made a worktree left that worktree and its branch behind, in no list.
  They are now taken back, by the session itself when the host is back within about half a minute, else by the next
  worktree made in that repository. One that someone has worked in since is kept and listed.
- After such a break the session stayed in the project's folder. Its worktree is now made again.
- The time bounds on git were 1000 times too long, so a remote that hung held a session's first request for hours. A
  fetch now ends after 30 seconds, and the worktree starts at the local default branch.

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
