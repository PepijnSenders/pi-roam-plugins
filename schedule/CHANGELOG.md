## [0.1.0]

### Added

- Scheduled tasks: every day, on chosen days, every few minutes or hours, or once, in a time zone, a new session starts
  at the place with the schedule's prompt, as its owner may then.
- **Scheduled tasks** as a view of a project (from its menu in the coding rail) and as a session's side entry:
  next run, last run with its session, New, Edit, on/off, Run now, Delete.
- Agent tools `atlas__schedule__tools__create`, `__list`, `__update` and `__delete`, each with its switch under Settings
  → Agent tools → Scheduled tasks.
- One catch-up run after the server was down, for a time under 12 hours old; no overlapping runs of one schedule; at
  least 5 minutes between runs; at most 20 schedules a place.
