## [0.2.3]

- The chip stands in the composer's footer, beside the model and the figures, in their size and colour. Before, it
  had a row of its own under the composer.

## [0.2.2]

- The Pull request pane is quieter: a state pill and the branches on one line with Refresh, the title in the text's
  own colour, counts by state, and passed and skipped checks folded behind their count.

## [0.2.1]

- A check that ran more than once on the head commit counts once, with its newest run's state. Before, a failed or
  cancelled run stayed listed as failing beside the re-run that passed, in the pane, the chip and a watch's messages.

## [0.2.0]

### Added

- Watch a pull request: the agent gets one message in its conversation when, since the last look, a check failed,
  all checks finished (passed, or some failed), a new review, review thread or comment arrived (not by gh's own
  signed-in user), the branch got conflicts or fell behind its base, or the pull request was merged or closed (the
  watch then ends). Everything found for a session in one look is one message, ending with what to do next.
- Agent tools `atlas__github__tools__watch`, `__unwatch` and `__watches`, each with its switch under Settings → Agent
  tools → GitHub.
- **Watch** / **Stop watching** in the Pull request pane, with the watch's notes: reads failing (then every 5 minutes),
  or no more wakes for comments after 10 comment-only wakes in a row.
- The watch store (version 1): one row per watch, with what it saw last; watches survive a restart.

### Changed

- `PullRequest` is version 2 (watches); agents present in the session may call it too (the machine rule: Work).
- The details query also reads ids, threads' newest replies, conversation comments and gh's signed-in login.

## [0.1.0]

### Added

- Pull request pane in a coding session: state, branches, mergeability, review decision, checks, reviews and
  unresolved review threads, read with `gh` on the session's machine.
- Chip with the pull request's number and its checks' state, opening the pane.
