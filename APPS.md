# Rally apps and browser

## Try a private action

Install Node.js 24 or later and run `npm install`, `npm run build` and `npm start`. In demo mode, open **Try a sample → Preview an email**. Check the sample sender, recipients, subject and message. Choose **Simulate send** to see a completed action without contacting a mailbox.

**Demo mode simulates the six app submissions below.** If the server has a Composio project configured, connecting and disconnecting accounts, checking calendars and looking up data can still use real accounts. Leave connections unconfigured for a local walkthrough. The menu sample also needs Google Chrome.

For live submissions, configure the project and permissions below, set `RALLY_DEMO=0` on the server, then run `npm run stop` and `npm start`. Create a fresh draft after switching modes. Live approval sends the reviewed data through [Composio’s proxy](https://docs.composio.dev/reference/api-reference/tools/postToolsExecuteProxy) to the selected provider. Use a destination you control for the first check.

## Connect and choose accounts

1. Open **Apps**. Search by app name or toolkit identifier. Select an app, choose **Connect**, review the requested permissions and authorize your account in the provider window. Keep the [hosted authorization link](https://docs.composio.dev/reference/api-reference/tool-router/postToolRouterSessionBySessionIdLink) private.
2. Return to **Apps**, select **Refresh apps**, then open the connected count and select the app. Use **Ask privately** where available to try a read. For a second account, choose **Add another account** below the account list, and sign in to the other account. Availability depends on provider support and project configuration.
3. Use the pencil to give accounts distinct names such as **Work** and **Personal** using up to 40 characters. Choose **Manage → Set default** for the account you usually want. Your connections, names and defaults follow you across rooms. Other members have their own.
4. Choose an account explicitly in a draft or use its name in a supported request. Without a choice, Rally can use your default or sole account. If the choice is ambiguous, pick an account in private chat or finish the draft. Changing a default never redirects an existing draft.

**Manage → Disconnect → Confirm disconnect** removes that [connected account](https://docs.composio.dev/reference/api-reference/connected-accounts) from Composio and closes its open drafts across your rooms. Other accounts stay connected. Refresh to confirm removal. If needed, revoke the separate OAuth grant in the provider’s security settings. Disconnect before resetting the local member database since new members receive new identities.

## Personal reads and shared planning

Ask in private chat to keep both your request and the result private within Rally. In group chat, the words you type are visible to everyone. Start with `@Rally` to request help there. For counts, simple lists and drafts, the group gets an acknowledgement and the details go to your private view. For summaries, Rally asks you to repeat the request privately before reading any accounts. Untagged group messages trigger no app action. Senders in [paired chats](CHANNELS.md) cannot use a member’s identity for personal lookups or drafts.

| Try this                                                                                                    | What Rally returns                                                                                 |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `How many unread Gmail messages do I have from Work?`                                                       | Your selected Gmail inbox’s unread message count.                                                  |
| `How many GitHub issues did I open?`                                                                        | A private count of open issues authored by the selected GitHub account.                            |
| `Which apps do I have connected?` | Connected app names and account counts, without reading records or calling a model. |
| `What should I prioritize across my connected apps?` | A private briefing based on supported reads with the sources checked and any missing apps. |
| `Summarize Gmail and Linear` | Recent inbox subjects and available previews alongside issue titles and states. |
| `Search my Slack for pitch` | A summary of matching message previews, if Slack search is authorized. |
| `What’s on my calendar tomorrow?` | A private answer from upcoming event titles and dates on the selected primary Google Calendar. |
| `Summarize my Gmail across all accounts` | A combined private briefing across the member's available Gmail accounts. |
| `List my Linear projects`, `Show my Notion pages`, `List my Slack channels` or `List my Google Drive files` | Up to five names, titles or labels in private chat when a compatible list operation is available.  |
| `@Rally find 30 minutes tomorrow for a pitch rehearsal`                                                     | A shared time proposal or a combined conflict. Use group chat and a duration of 15 to 180 minutes. |

**Calendars affect group plans.** Rally checks the primary calendar of **every** connected Google Calendar account for each linked member, even with a default set. Google receives proposed time windows and a primary calendar selector through Composio. Rally compares availability and private constraints locally. The group sees the combined outcome without event details, individual schedules, spending limits, ownership or private reasons. Calendars without a connection remain unverified. If a linked account cannot be checked, refresh connections and try again. A change to the verified set of calendars invalidates affected plans when Rally detects it. Use **Refresh apps** after provider-side changes.

**Simple lists depend on the toolkit.** Name one app and one collection. Outside the fixed Gmail, GitHub and Google Calendar reads, Rally checks [available tools](https://docs.composio.dev/reference/api-reference/tools/getTools) for a compatible, versioned read-only list, find or search operation with no required inputs. A model may choose among eligible tool names using the app and resource identifiers. It receives no account identifiers, raw request or records for that choice. Rally [executes the selected version](https://docs.composio.dev/reference/api-reference/tools/postToolsExecuteByToolSlug) with empty arguments and returns only supported display fields.

### Private app summaries

Ask for a summary, search or briefing in **Private agent chat**. A request can name an app, several apps or your connected apps generally. Rally checks active private connections for your account on each request. By default it uses a sole or preferred account per app. For a single app without a default, choose an account in chat. Ask for “all accounts” to include multiple connections. Each request checks up to six accounts. For a larger set, ask about remaining apps by name.

The server selects a versioned read-only operation. Gmail, Outlook, Google Calendar, Google Drive, Google Sheets, GitHub, Linear, Notion, Slack, Todoist, Trello and Dropbox have specific read paths. Other connectors are eligible for compatible list operations with no required inputs. Unsupported apps, ambiguous accounts or missing scopes can leave a gap in the answer. Queries on one app can use a short search term, such as “pitch” in the Slack example. Broad requests use recent or default records. Each read supplies up to five displayable items, or up to twelve upcoming Google Calendar events in the next seven days. A summary is a sample, so an empty result cannot confirm that a record doesn't exist.

For **that reply**, the configured AI provider can receive your question and selected titles, dates, status fields and short previews. Provider fallback can send the same limited input to another configured model. Rally excludes raw account IDs, authentication data, full email bodies and calendar guest lists. The summary model has no tools and can't authorize a write. The answer remains in your private thread, excluded from later chat context. Offline responses use a local list of the selected fields.

## Prepare and approve an action

Use the **+** button labelled **App actions** in either composer, or type a request in private chat. A message only starts a draft. These examples use fictional destinations.

| Action        | Example                                                                                           | Review before approval                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Gmail email   | `Email pat@example.test from Work subject Rehearsal saying Can we run through the demo tomorrow?` | Verified live sender, To, optional Cc and Bcc, subject and plain-text body. Use unique, comma-separated addresses without display names. |
| Outlook email | `Outlook email pat@example.test saying The demo is at 18:30.`                                     | The same email fields. Choose the Outlook account explicitly if needed.                                                                  |
| Slack post    | `Slack C01234567 Test starts at 18:30.`                                                           | Channel ID beginning with C or G and up to 4,000 characters. Broadcast and group mentions are blocked. Link previews are disabled.       |
| GitHub issue  | `GitHub issue example/rehearsal Test projector`                                                   | Repository in `owner/name` form, title and optional description. Check repository visibility.                                            |
| Calendar hold | Choose **Save to calendar** on an approved plan.                                                  | Selected account, title, date, time, time zone and private visibility.                                                                   |
| Todoist task  | `Todoist task Bring the adapter`                                                                  | Title and optional description. Rally creates the task in the selected account’s Inbox.                                                  |

1. Select **Finish draft** if information is missing. Choose the account, check every field and select **Review draft**. Use **Edit → Review changes** to replace a preview or **Decline** to close it.
2. Check the final card. **Simulate send** records a simulation. In live mode **Approve & send** submits the email. Other actions use the corresponding post, open issue or create task button. A chat message, a model response or another member’s approval cannot authorize your action.
3. Open **App actions → Recent actions** to see your latest 50 cards in this room. Rally binds each review to your identity, room, account and exact revision. Live email checks the sending address both at preparation and approval. A saved edit starts a new 30-minute review window. Rally accepts each approval once and never retries a submission automatically.

![Gmail with two sample accounts](docs/accounts.png)

An approved group plan offers **Draft email privately**. Add the recipients and review the message separately. If the plan changes, start again with the newly approved plan. A group vote never books a venue, sends an email or creates a calendar invitation.

**Save to calendar** opens a private review for the chosen primary calendar. The title, date, time and time zone come directly from the approved group plan. You can change the account. Live approval rechecks your connected calendars and refuses a busy or unverified slot. The event is private, with no guests or default reminders. A changed plan requires a new vote. Demo mode records a simulated save only.

### Action statuses

| Status                                                                                         | Meaning and next step                                                                                                                                |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Incomplete draft** or **Review required**                                                    | Complete missing fields or check the current preview before acting.                                                                                  |
| **Declined**, **Expired**, **Disconnected** or **Outdated**                                    | The card is closed. Check the account, mode and current plan before starting a new draft.                                                            |
| **Simulated**                                                                                  | The demo completed without submitting to a provider.                                                                                                 |
| **Submitting…**                                                                                | Wait for the connected app.                                                                                                                          |
| **Sent**, **Accepted by Outlook**, **Posted**, **Issue opened**, **Saved** or **Task created** | The provider accepted the request. Mail acceptance does not confirm delivery to the recipient.                                                       |
| **Failed**                                                                                     | Check the account, destination and permissions before preparing another draft.                                                                       |
| **Check delivery**                                                                             | The outcome is unknown, including after an interrupted submission. Check the provider directly before considering a new action to avoid a duplicate. |

### Privacy boundaries

The server checks room membership and the signed-in member’s active private connection. Account labels and defaults only help select a connection. Rally encrypts account preferences and action details in local storage and excludes private app results from later model context. A request such as `Email pat@example.test about tomorrow’s demo` can send the brief to a configured model to suggest a subject and body. Use the form to compose the text yourself. Once approved in live mode, the destination’s audience and retention rules apply.

## Configure provider permissions

Use a dedicated [Composio project](https://docs.composio.dev/kb/guide/dashboard-auth-configs-navigation) configured privately on the Rally server. In **Platform → Auth Configs**, open the toolkit’s configuration or choose **Create Auth Config**. Review the enabled scopes and use the smallest set needed. For [custom OAuth](https://docs.composio.dev/docs/auth-configuration/custom-auth-configs), register the exact redirect URI shown in the dashboard with the provider and enable the same permissions there. Managed configurations may request broader access. Review the actual consent screen. After scope changes, reconnect through Rally so the grant belongs to the correct member.

| Provider        | Permissions for the operations above                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Google Calendar | [Free/busy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query) accepts `calendar.freebusy`. For a private event, also authorize [Events.insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert) with an event-writing scope such as `calendar.events.owned`.                                                                                                                                                        |
| Gmail           | `gmail.metadata` covers the [inbox label](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get) and [sender profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile). Add [`gmail.send`](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/send) for live mail. Google lists the full scope identifiers on each page.                                                        |
| Outlook         | Use delegated Microsoft Graph [`User.Read`](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) to verify the sender and [`Mail.Send`](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0) to submit mail.                                                                                                                                                                                                                         |
| Slack           | Use [`chat:write`](https://docs.slack.dev/reference/methods/chat.postMessage/) and invite the app to the destination channel. [Channel listing](https://docs.slack.dev/reference/methods/conversations.list/) can require `channels:read` for public channels or `groups:read` for private channels.                                                                                                                                                                                |
| GitHub          | [Issue counts](https://docs.github.com/en/graphql/reference/search) reflect repositories the account can see. For [opening issues](https://docs.github.com/en/rest/issues/issues#create-an-issue), enable Issues write access on the intended repositories where fine-grained permissions are available. Review broader [OAuth scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps) carefully, especially `repo` for private repositories. |
| Todoist         | Use [`task:add`](https://developer.todoist.com/api/v1/) to add Inbox tasks. Request `data:read` only if you also need compatible lists.                                                                                                                                                                                                                                                                                                                                             |
| Other lists     | Check the provider’s read permissions for the particular collection. A valid grant still requires a compatible tool and response format.                                                                                                                                                                                                                                                                                                                                            |

For summaries, review the provider’s separate read permissions. Examples include [Gmail search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) with `gmail.readonly`, [Google Calendar event listing](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) with `calendar.events.readonly`, [Slack message search](https://docs.slack.dev/reference/methods/search.messages/) with a user grant for `search:read` and [Outlook mail previews](https://learn.microsoft.com/en-us/graph/api/user-list-messages?view=graph-rest-1.0) with delegated `Mail.Read`. Only grant access for features you intend to use.

The server sets a [multi-account session](https://docs.composio.dev/docs/authentication/managing-multiple-connected-accounts) limit of ten connections per toolkit. If a toolkit needs a specific project configuration, set `COMPOSIO_AUTH_CONFIGS` to a JSON object mapping its slug to the auth config identifier, following [Composio’s connection guide](https://docs.composio.dev/docs/sessions/connections). The server forwards only the entry for that toolkit. Keep this setting in the ignored environment file.

## Directory and logos

The bundled directory has 2,575 entries and a local PNG for each. The project session listed 2,536 toolkits with authentication and 39 with no sign-in when the snapshot was taken. Filter by category or search by name. Live project availability can change. Every eligible connector uses the same hosted setup flow. Each provider controls its credentials and consent. The list of apps that can connect is broader than the six approved actions above.

Product marks belong to their owners. To refresh the bundled directory and logos, run these commands from a server configured with the project key.

```sh
node --env-file=.env.rally scripts/catalog.mjs --project
node scripts/logos.mjs
npm run build
```

Only display names, slugs, sign-in requirements and public categories enter the snapshot. The generator keeps a transparent margin around each logo. The full catalog test checks every image against its identifier and validates its edges.

With a configured project, Rally caches [toolkit display data](https://docs.composio.dev/reference/api-reference/toolkits/getToolkits) for ten minutes. Additional logos can load through an authenticated same-origin route using only the public toolkit identifier. Missing images fall back to initials. A listing alone guarantees neither a connection nor a supported action. To import chat messages, the room owner can use **Paired chats → +** independently of personal apps.

## Menu evidence

The sample runs in a fresh headless Chrome profile. If necessary, set `RALLY_CHROME_PATH` to the absolute path of the Chrome executable.

Use `https://menu.rally.example/ember` in Rally for the fictional sample. The exact address selects local HTML. Chrome reads the two rendered cards with network access and page scripts disabled. The group inspection timeline can show the sample and highlighted menu screenshots. Private reads produce no timeline activity or screenshots.

External reads require **both** `RALLY_DEMO=0` and `RALLY_LIVE_WEB=1`. Use a direct public HTTPS page. The reader resolves IPv4 addresses, rejects special ranges, pins the destination while retaining TLS host validation and refuses redirects, nonstandard ports, compressed bodies and responses over 512 KiB. It extracts static text without following assets or running page code. A public site can observe the server IP and requested path. Do not pass sign-in links or URLs containing private information. For deployment, use outbound network rules as a second safeguard against access to internal services.

External inspection recognizes only a narrowly structured menu card such as the following.

```html
<article>
  <h2>Spring menu</h2>
  <p>€21 per person</p>
  <p>60 min</p>
  <p>Available times: 18:00, 18:30</p>
</article>
```

A verified card means the page explicitly listed a price, duration and times. It gives no guarantee of inventory, date-specific availability or booking. External content stays untrusted. External inspections publish no page screenshots. JavaScript-only sites and ambiguous offers cannot produce verified plans.

Run `npm test` for automated coverage with simulated provider responses. A skipped Chrome test leaves local browser behavior unverified. Before deployment, verify OAuth, account selection, approved submissions, provider results and disconnection with dedicated accounts and authorized test destinations.
