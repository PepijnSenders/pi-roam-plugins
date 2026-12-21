# atlas-pi-plugins

Plugins for [Pi Roam](https://github.com/earendil-works/pi) (`apps/p4`), written for our own self-hosted setup and
shared as they are. Not affiliated with Earendil.

| Plugin | Folder | What it adds |
|---|---|---|
| `atlas.github` | [`github/`](github/README.md) | A "Pull request" pane and chip in a coding session: the pull request of the session's branch, its checks, reviews and unresolved review threads. Agents and people can watch a pull request; the plugin then messages the session when checks finish, a review arrives, a conflict appears, or it is merged or closed. Everything is read with the `gh` command on the session's machine, so it works on SSH hosts and Pi stores no token |

## State

Built against Pi Roam 1.10.0, before its public release. Each plugin's README says what is tested and what is not.
Expect breaking changes while Pi Roam's plugin API moves.

## Install

Copy a plugin's folder to a place outside Pi Roam's plugin roots, then:

```sh
pi-roam plugin install /path/to/github --yes
```

`atlas.github` needs `gh` installed and signed in (`gh auth login`) on every machine a session works on.

## Develop

See [`dev/README.md`](dev/README.md).

## License

MIT, see [`LICENSE`](LICENSE).
