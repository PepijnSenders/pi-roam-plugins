# Pi Roam plugins

Plugins for [Pi Roam](https://github.com/earendil-works/pi) (`apps/p4`), written for our own self-hosted setup and
shared as they are. Not affiliated with Earendil.

| Plugin | Folder | What it adds |
|---|---|---|
| `atlas.connectors` | [`connectors/`](connectors/README.md) | Slack and Gmail for the agents, through Slack's and Google's own MCP servers, signed in with your own app at each. Read only unless you choose more; an agent's call that sends or changes something waits for your yes |
| `atlas.github` | [`github/`](github/README.md) | A "Pull request" pane and chip in a coding session: the pull request of the session's branch, its checks, reviews and unresolved review threads. Agents and people can watch a pull request; the plugin then messages the session when checks finish, a review arrives, a conflict appears, or it is merged or closed. The command menu (Cmd+K) finds the session working on a pull request by its number, title or branch. Everything is read with the `gh` command on the session's machine, so it works on SSH hosts and Pi stores no token |
| `atlas.schedule` | [`schedule/`](schedule/README.md) | Scheduled tasks: every day or on chosen weekdays at a time, every so many minutes or hours, or once, a new session starts at a project with a prompt. People manage them from the project's menu, agents with tools |
| `atlas.voice` | [`voice/`](voice/README.md) | A microphone in the composer: dictation with the browser's own speech recognition, into the message field, to edit before sending. No audio goes through Pi |
| `atlas.worktrees` | [`worktrees/`](worktrees/README.md) | A switch per project, off at first: each new session gets its own git worktree and branch on the machine the project lives on, or continues an existing branch or pull request. It never removes a worktree by itself |

## State

Built against Pi Roam 1.10.0, before its public release. Each plugin's README says what is tested and what is not.
Expect breaking changes while Pi Roam's plugin API moves.

## Install

From this repository, pinned to a release tag (Pi Roam fetches it with git):

```sh
pi-roam plugin install git:github.com/PepijnSenders/pi-roam-plugins@v0.5.0 --yes
```

Without `@v0.5.0` the Pi follows the default branch. The repository holds all plugins listed above; switch the ones
you do not want off on the Plugins page.

`atlas.github` needs `gh` installed and signed in (`gh auth login`) on every machine a session works on;
`atlas.worktrees` needs git 2.31 or newer there.

## Develop

See [`dev/README.md`](dev/README.md).

## License

MIT, see [`LICENSE`](LICENSE).
