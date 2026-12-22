## [0.1.0]

### Added

- Settings → **Slack and Gmail**, for the Pi's owners: the client of your own Slack app and Google OAuth client, the
  redirect address to register, what agents may do, where they get the tools, Sign in and Sign out.
- The MCP servers `slack` and `gmail`, made at the place you choose once you are signed in, on Slack's and Google's own
  addresses.
- Access per service, held by the service itself through the OAuth scopes: read only (the default) or read and write; for
  Gmail also read and create drafts.
- With read and write, each call that sends or changes something waits for the yes of the person who signed in, to the
  whole call. Drafts need none.
- Tokens in Pi's Secrets, renewed before they expire; a refused renewal signs out and says why.
