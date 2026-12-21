# GitHub

A coding session's pull request: its checks, reviews and open review threads, read with the gh command on the session's machine, and watched for the agent, who gets a message when it changes.

## What it adds

- **Pull request pane** (a side entry of a session, in the session's "+" menu): the pull request of the branch checked
  out where the conversation works. It shows the title and number with a link, the state (open, draft, merged,
  closed), head → base, whether it merges cleanly, the review decision, every check with its state and link under a
  one-line total, the reviews and the unresolved review threads (author, file:line, the first 200 characters, a link).
  It reads as it opens, on **Refresh** and at the end of each agent turn. Without a watch nothing polls.
- **Watch / Stop watching** in the pane, for an open pull request: the agent in the pane's conversation gets a message
  when it changes (below). The pane says when it is watched, when its reads keep failing, and when it stopped waking
  the agent for comments.
- **Chip** `#123` with one mark for the checks (failing, running, passing). It opens the pane. It shows in the footer of a
  session's composer, and in a session's header where another app places the session (the coding app's own session
  screen draws no header items).

## Watching

A watch is one pull request in one session, told to one conversation. While any watch exists, the server looks once a
minute at each watch, one at a time (`gh pr view <n>` and one `gh api graphql` on the watch's machine). After 3 failed
reads in a row it looks every 5 minutes until a read succeeds (the pane says so; the agent is not told). With no watch,
nothing runs.

Compared with the last look, the agent gets one message per session and look when:

- a check failed (the failed checks with links);
- all checks finished and passed, or finished with some failed (once per head commit);
- a new review, review thread, reply or comment arrived (author, file:line, the first 200 characters, a link): not
  those there when the watch started, not those by gh's own signed-in user (the agent's own), not in resolved threads;
- the pull request got merge conflicts, or its branch fell behind its base;
- the pull request was merged or closed: one last message, then the watch ends.

Every message ends with the same instructions: handle each item, don't start another watch for the same pull request,
end the turn, unwatch before handing the work back. After 10 wakes in a row with only reviews and comments, the watch
stops waking for those (the pane says so); other news still comes. A session whose work ended refuses the message: its
watches end. Each delivery carries a request id made from its news, so a retry is placed once.

Watches are kept in the plugin's store (version 1) and survive a restart.

## For agents

Tools in `atlas__github__tools` (each with a switch under Settings → Agent tools → GitHub):

- `watch({ number? })`: watch the pull request of the branch where the conversation works, or `number` of its
  repository. Then finish what you can and end your turn; a message comes when something changes.
- `unwatch({ number? })`: stop watching `number`, or every pull request this conversation watches.
- `watches({})`: the session's watches.

Agents still use `gh` through their shell for anything else.

## Where the data comes from

The `gh` command on the session's machine (This device or an SSH host). gh uses the GitHub sign-in of the machine's
account; Pi stores no token. A person who may read the machine at the session (Use, or Read inside the session's
folders) sees what that sign-in can see of the repository; an agent needs Work there. A watch is checked so when it
starts; the server then reads it on its own, as the server.

Each case without a pull request has its own line: gh not installed, gh not signed in (run `gh auth login` in a
terminal on that machine), the folder is not a git repository, no GitHub remote, no pull request for the branch.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test        # includes test/harness.test.ts: a real server, about a minute
npm run test:page
```
