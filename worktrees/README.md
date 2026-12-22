# Worktrees

Each new session of a project gets its own git worktree and branch, on the machine the project lives on. Sessions no longer share one checkout.

## What it adds

- **A switch per place**, off by default: Settings → Worktrees at a project, **Override here**, "New sessions get their
  own worktree". It applies at the place and below; **Disable here** turns it off again further down.
- **The worktree.** A new session there gets `<repository>.worktrees/<id>` beside the repository, on the new branch
  `pi/<id>` (`<id>`: the last 8 characters of the session's id), and works in it, at the same sub-folder as the project.
  The branch starts at origin's default branch, fetched then. When that fetch fails it starts at the local one, and the
  session's Worktree pane says so.
- **Worktree pane** (a side entry of a session, in the session's "+" menu): the branch, what it was made from, the
  folder; or why the session has none. And **Continue a branch or pull request** (below).
- **Chip** in the composer's footer with the branch, or "No worktree" with a warning mark. It opens the pane.
- **The list** under the switch: every worktree made for sessions below the place, with its session, its folder and
  whether it is clean and pushed. **Remove** and **Forget** are there.

## When a session gets it

Before its agent's first turn, however the session starts: a person's message, another session's agent, or a plugin
such as a scheduler. The session's worker holds the first message until the worktree is made and the session is moved.
Pi Roam holds a message 10 seconds at most; when git takes longer the message appears, and the agent's first request
waits for git (its bounds are below). Subagents work in their session's worktree. Two sessions started at once are made one
after the other.

Once per session, and only while its agent has said nothing: sessions from before the switch was on, forks and
duplicates stay in the folder they have.

Nothing is made, and the session stays in the project's folder with the reason in its pane and chip, when the folder is
in no git repository, git is missing, the repository is bare or a submodule, the worktree's folder or branch is there
already, neither base can be read, or the machine can't be used. What git left half-made is taken back.

A connection to an SSH host that breaks while git works there is tried again for about half a minute, and the worktree
made anew. Whatever stays behind (the host did not come back, the server stopped) is taken back by the next worktree
made in that repository; one that someone has worked in since is kept and listed.

## Continue a branch or pull request

In the pane, by a person with Configure on the session's agents: type a branch name or `#123`. The branch gets the
worktree `<repository>.worktrees/<branch>` and the session moves there. A branch only on origin is fetched and
tracked. A pull request's branch is read with `gh`. When the branch is checked out elsewhere the pane says where;
nothing is forced. Done before the session's first message, it is the session's worktree: no other is made.

## Removing

Nothing is ever removed by itself, not when a session is archived or removed either. A person with the Worktrees right
at the place (from Editor) may remove one in the list. It is refused, with the reason, while the worktree has
uncommitted changes or unpushed commits, or while the session's agents run. There is no force. Remove deletes the folder
and the branch the plugin made; an existing branch it checked out stays. **Ignored files go with the folder** (`.env`,
installed dependencies). An open session goes back to the folder it had before.

A worktree deleted by hand shows as "Gone" and can be forgotten.

## For agents

Tools in `atlas__worktrees__tools` (each with a switch under Settings → Agent tools → Worktree tools):

- `info({})`: the repository, folder and branch the conversation works in, and the worktree if this plugin made it.
- `checkout({ ref })`: continue branch `ref`, or pull request `#123`, in a worktree of its own; the session moves there.
  The main agent's only, and only in the repository the session works in.

No tool removes a worktree.

## Rights

An agent needs Work on the machine and a person Use, as for its files and terminals. Everybody who may read the place
sees the switch; Editors flip it. The list shows only worktrees on machines the person may use, and an open session's
only to those who may read that session.

## Limits

- A fresh worktree holds the committed files only: no `node_modules`, no `.env`, nothing ignored. The agent installs what
  it needs. Each worktree takes the disk of a checkout.
- Git gets 30 seconds to fetch and 3 minutes to write a worktree's files. A larger checkout is refused and taken back.
- Submodules are not initialised, and git refuses to remove a worktree with initialised ones.
- Git LFS files come through git's own filter, when git-lfs is set up on the machine. The repository's `post-checkout`
  hook runs.
- Only a remote named `origin` is read. A pull request from a fork is refused.
- "Unpushed" means on no remote branch git knows on that machine. A branch merged by squash whose remote branch is gone
  counts as unpushed: its worktree is removed by hand (`git worktree remove`), then forgotten.
- A checkout during a session leaves the session's first worktree where it is, in the list.
- Continuing the branch the project's own folder is on makes nothing; the first message then still makes a worktree.
- A session archived, its worktree removed, then restored, still points at the removed folder: move it by hand.
- The machine needs git 2.31 or later.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test        # includes test/harness.test.ts: a real server, about a minute
npm run test:page
```
