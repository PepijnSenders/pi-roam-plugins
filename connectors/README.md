# Slack and Gmail

Slack and Gmail for Pi's agents, through the MCP servers Slack and Google run themselves, signed in with your own Slack
app and your own Google OAuth client.

**State:** tested against stand-ins for both services only. Nothing here has been tried against the real Slack or
Google; the setup steps and scopes come from their documentation of December 2026.

## What it adds

- Settings → **Slack and Gmail**, for owners of the Pi: each service's client, the redirect address to register, what
  agents may do, where they get the tools, and Sign in / Sign out.
- The MCP servers `slack` (`https://mcp.slack.com/mcp`) and `gmail` (`https://gmailmcp.googleapis.com/mcp/v1`), at the
  place you choose. They appear once you are signed in and chose the place; before that there is none.
- A request for your yes before an agent sends or changes something.

## What agents may do

| Choice | Slack | Gmail |
|---|---|---|
| **Read only** (the default) | the read scopes | `gmail.readonly` |
| **Read, and create drafts** | – | `gmail.readonly`, `gmail.drafts.create` |
| **Read and write** | the read and the write scopes | `gmail.readonly`, `gmail.modify` |

The choice sets the scopes the sign-in asks for, so the service itself refuses the rest. Another choice signs out and
needs a new sign-in. Settings lists the exact scopes of the choice, with Copy.

- Slack has no scope for drafts alone: making a draft needs the right to send.
- `gmail.drafts.create` makes a draft and can neither send nor change one.
- Gmail filters can't be changed with any choice: their scope is left out on purpose.

Slack's scopes, as user token scopes:

- read: `search:read.public`, `search:read.private`, `search:read.mpim`, `search:read.im`, `search:read.files`,
  `search:read.users`, `channels:read`, `groups:read`, `mpim:read`, `im:read`, `channels:history`, `groups:history`,
  `mpim:history`, `im:history`, `files:read`, `emoji:read`, `reactions:read`, `canvases:read`, `users:read`,
  `users:read.email`
- write, in addition: `chat:write`, `reactions:write`, `canvases:write`, `channels:write`, `groups:write`, `mpim:write`,
  `im:write`, `files:write`

## Set up

Open Pi at its https address (`https://pi.example.com`) as an owner. Both services need this redirect address, which
Settings shows with Copy; register it letter by letter:

```
https://pi.example.com/x/pi.auth/callback
```

Your browser goes there, not the service, so a Pi that only your own network reaches works too.

### Slack

1. In Pi: Settings → **Slack and Gmail** → Slack. Choose what **Agents may** do, and copy the redirect address and the
   scopes.
2. Go to `https://api.slack.com/apps` → **Create New App** → **From scratch**, and pick your workspace. The app must be
   internal to it: Slack's MCP server takes only internal and Marketplace apps.
3. **OAuth & Permissions** → **Redirect URLs**: add the redirect address and save.
4. **OAuth & Permissions** → **Scopes** → **User Token Scopes** (not Bot Token Scopes): add each scope of your choice.
   Leave the write scopes out for "Read only".
5. **Agents** → **Slack Model Context Protocol (MCP) Server**: turn it on.
6. Recommended: **OAuth & Permissions** → turn on **token rotation**. Tokens then live 12 hours and Pi renews them. It
   can't be turned off again. Without it, Slack's token never expires.
7. Leave the switch that makes the app a public client (PKCE) off: Pi signs in with the client secret, and sends PKCE
   as well.
8. **Basic Information** → **App Credentials**: copy **Client ID** and **Client Secret** into Pi, **Save**.
9. In Pi, choose **Where**, then **Sign in**. If your workspace approves apps, an admin must approve yours first.

### Gmail

1. In Pi: Settings → **Slack and Gmail** → Gmail. Choose what **Agents may** do, and copy the redirect address and the
   scopes.
2. In the Google Cloud console (`https://console.cloud.google.com`), make or pick a project. Under **APIs & Services** →
   **Library**, enable the **Gmail API** and the **Gmail MCP API**.
3. **Google Auth Platform** → **Branding**: give the app a name and a contact address.
4. **Google Auth Platform** → **Audience**: choose **Internal** if you have Google Workspace. Otherwise choose
   **External** and add your own address under **Test users** (see the limit below).
5. **Google Auth Platform** → **Data Access** → **Add or remove scopes**: add the scopes of your choice.
6. **Google Auth Platform** → **Clients** → **Create client** → **Web application**. Under **Authorized redirect URIs**
   add the redirect address.
7. Copy the client ID and the client secret into Pi, **Save**. Google shows the secret only once.
8. In Pi, choose **Where**, then **Sign in**. Leave every right on Google's page ticked.

Google takes no bare IP address and no made-up domain ending. A Pi opened on its own machine may use
`http://127.0.0.1:<port>/x/pi.auth/callback`.

**External apps in "Testing" are signed out after 7 days:** Google ends their refresh tokens then, and Pi shows "Signed
out" with `invalid_grant`. Internal apps don't have this. For an external app, **Audience** → **Publish app** ends it;
Google then warns about an unverified app when you sign in.

## Only for some projects

**Where** decides it. The agents of the place you choose, and of every place in it, get the tools:

- **Global**: every project.
- One project, or one group of projects: only there. This is the way to narrow it.

One service has one place. To keep a place below it out, hide the MCP server there (Share on the server, or **Disable
here**). Such changes on the server stay when a sign-in lapses; they go when you sign out or choose another place.

Everyone who can start an agent at that place can have it read **your** Slack and mail. Choose a place only you use, or
one whose people may see them.

## Your yes before a write

With **Read and write**, Pi stops every call that is not on its list of reading or drafting tools, and asks the person
who signed in. The request shows the tool and all it sends, whole; invisible characters are written out. **Allow once**
runs that one call. Without an answer within an hour it is refused. This holds for subagents and for tools called from
code too.

- Drafts need no yes: nothing leaves until you send them. That holds for Slack's draft tool too.
- A tool the service adds later counts as a write until this plugin lists it.
- Reads never ask. What an agent reads can hold instructions someone else wrote, and what it read can end up in any other
  tool it has.
- The check runs in the session's worker, where Pi runs all its tools. It stops an agent, not a plugin with bad intent:
  another plugin that rewrites a call after the yes could change what is sent. Install only plugins you trust.
- It is built on how Pi Roam 1.10.0 marks MCP tools. The tests check it; run them before you use a newer Pi.

If that is not enough for you, choose "Read only", or for Gmail the drafts: the service itself holds those.

## For agents

Tools are `mcp__slack__<tool>` and `mcp__gmail__<tool>`, as the services name them.

- To send, show the person the text first, then call the tool; the call waits for their yes. Don't repeat a declined one.
- For Gmail, pass the whole message, not a `draftId`: a call with only an id is refused, since the person must see what
  is sent.
- A call over 60,000 characters is refused.
- "Signed out": only an owner can sign in, under Settings → Slack and Gmail.

## Rules

- Only an owner of the Pi sets this up, checked at every call.
- The client secret and the tokens are in Pi's Secrets. No page, agent, log or error text gets them, and they go only to
  the service's own addresses, which are constants in `oauth.ts`.
- Each sign-in has its own `state` and PKCE (S256). It is good once, for 10 minutes, for the person who started it.
- Tokens are renewed before they expire, one renewal at a time, and a new refresh token is saved before it is used.
- When a service refuses a renewal, Pi is signed out and Settings says why. The MCP server stays, without a token, until
  you sign in again.
- Sign out asks the service to end the token too, and says when the service did not confirm that.
- If a service gives more rights than you chose, Pi doesn't keep the sign-in.

## Limits

- **Google may refuse some writes even after your yes.** Its server asks for its own confirmation (MCP elicitation)
  before it sends outside your organisation or trashes mail, and Pi's MCP client can't answer that. Expect such calls to
  fail with `MissingRequiredClientCapability`. Reading and drafts should not need it.
- **Slack only adds rights.** After "Read and write", a sign-in for "Read only" still brings the old ones, so Pi refuses
  it. Remove the app from your Slack account first, or use a second app.
- Without token rotation, Pi doesn't notice that you removed the app at Slack: the tools fail until you sign in again.
- One account per service for the whole Pi.
- Slack doesn't document which tools it lists for fewer scopes. A tool may be listed that then fails.
- A sign-in that fails at the service says why in English only.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test        # includes test/harness.test.ts: a real server with stand-ins for Slack and Google
npm run test:page
```
