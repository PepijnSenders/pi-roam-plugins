# Schedule

Scheduled tasks: at set times, start a new session at a place with a prompt, so an agent does the work unattended and
you find the session later.

## What it adds

- **Scheduled tasks**, the list of a place's schedules, in two places: a view of a project (its menu in the coding rail →
  **Scheduled tasks**), and a side entry of a session (the session's "+" menu), which shows the schedules of the place the
  session is in. For the Pi itself, open it in a session outside any project.
- Each row shows the name, when it runs, the next run, the last run with a link to its session, who made it, and an on/off
  switch. Its "⋯" menu has **Run now**, **Edit** and **Delete…**.
- Agent tools to do the same on request (below).

## Set one up: every day at 07:30

1. In the coding rail, open the project's menu and choose **Scheduled tasks**, then **New**.
2. Give it a name (`Morning check`) and the prompt (`Read the open issues of acme/shop and summarise what is new.`).
3. Leave **When** on **Every day**, set **Time** to `07:30`, and check **Time zone** (it starts as the server's).
4. Choose a model, or leave it empty for the place's session defaults. **Save**.
5. Press **Run now** once: it shows whether the prompt works without you, and whether the agent stops to ask something.

## When a schedule runs

- **Every day** at HH:MM; **on chosen days** at HH:MM; **every few minutes or hours**, counted from when it was made or its
  times last changed; **once**, on a date at a time. Times are on the clock of the schedule's IANA time zone.
- When the clocks go forward over a time, that day's run comes as much later as they jumped (02:30 runs at 03:30). When
  they go back and a time comes twice, it runs the first time. No day is skipped or doubled.
- The server looks at least every 30 seconds while any schedule is on, so a run may start that much late. With none on,
  nothing runs.
- After the server was down, a schedule runs at most once, for its newest missed time, and only when that is under 12
  hours old. An older one is recorded as missed.
- A time is claimed in the store before its run starts, so it never runs twice. A run the server stopped in the middle of
  is recorded as failed, not run again.
- Runs of one schedule never overlap. While the last run's session still works, the next time is recorded as skipped.
  A **once** waits for it instead, for up to 12 hours.

## What a run does

It makes a new session at the place, named from the schedule and the date, and sends the prompt as its first message.
The last 10 runs are kept, with their time, session and how they went; skipped or missed times in a row are one entry
with a count.

A run acts for the schedule's owner: they become the session's maker, and their access is checked again at every run.

- A person's schedule needs their right to start sessions at the place (Editor).
- An agent's schedule belongs to the agents of its session, and never has more access than they have.
- When the place is archived or removed, or the owner may no longer start sessions there, the schedule turns itself off
  and says why. Any other failure (a model not offered, say) is recorded on the run, and the schedule stays on.

Everyone who may see the place sees its schedules, **prompts included**: put no secrets in a prompt. Only the owner edits,
turns on or runs a schedule. Any person who may start sessions at the place may turn it off or delete it.

## Unattended runs

- **Cost**: each run is a full session on your model account. There is no spending limit here; the interval and the cap
  below are the only brakes.
- **Questions**: nobody is there to answer. An agent that asks in its answer has ended its run: the question stands in
  that session, and the next time starts a new one. A run that waits for something inside it (a tool that asks first)
  counts as working, so the schedule's next times are skipped until you deal with it. Write prompts that need no answer.
- **Sign-in**: "started" means the session got the prompt. If the model provider is signed out, the error is in the
  session, and the schedule keeps starting new ones.

## For agents

Tools in `atlas__schedule__tools` (each with a switch under Settings → Agent tools → Scheduled tasks), for the place the
agent's session is in:

- `create({ name, prompt, when, timeZone?, model?, on? })`
- `list({})`: every schedule of the place; `mine` marks those this session's agents made.
- `update({ schedule, name?, prompt?, when?, timeZone?, model?, on? })` and `delete({ schedule })`: only `mine`.

`when` is `{ kind: "daily", time: "07:30" }`, `{ kind: "weekly", days: ["mon", "wed"], time: "18:00" }`,
`{ kind: "every", minutes: 120 }` or `{ kind: "once", date: "2026-12-24", time: "09:00" }`.

By default a session's agents have no role at its place, so the tools refuse until a person gives them Editor there
(Share). An agent's schedule turns itself off when its session is archived, so a routine meant to last is best made by a
person.

## Limits

- Shortest interval 5 minutes, longest a week.
- At most 20 schedules a place.
- Names up to 100 characters, prompts up to 20,000.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test        # includes test/harness.test.ts: a real server, about three minutes
npm run test:page
```
