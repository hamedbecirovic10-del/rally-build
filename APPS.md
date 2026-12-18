# Rally app connections and browser

## Local setup

Run `npm install` and install Google Chrome. The browser launches headlessly with a fresh profile for each inspection. Set `RALLY_CHROME_PATH` to an absolute Chrome executable path if Chrome is outside the standard location. Run `node --test test/browser.test.mjs test/apps.test.mjs` to check the integrations. A skipped Chrome test means the local browser still needs verification.

The sample works offline. Without `COMPOSIO_API_KEY`, **Browse** shows a searchable local preview sourced from [Composio’s public toolkit directory](https://docs.composio.dev/toolkits.md). It contains names and identifiers only. The 2,472 toolkit entries include variants of the same app. Run `node scripts/catalog.mjs` to refresh the preview before rebuilding. The separate `node scripts/logos.mjs` generator fetches common product marks from [Composio’s logo service](https://logos.composio.dev/api/gmail). It bundles 101 small PNGs for offline use. The marks belong to their respective owners. On a configured server, other directory logos load on demand through an authenticated same-origin route. It sends the public slug only to the fixed logo host, limits the response to 256 KiB and rasterizes static geometry. Missing images fall back to initials. Keep keys on the server in the local environment or private `.env.rally` file. A project key enables real account connections even in demo mode. Use a dedicated Composio project for this installation and connect only accounts you control.

### Enable live connections

1. Select the dedicated project in [Composio project settings](https://dashboard.composio.dev/~/project/settings/api-keys). Copy the project API key into the ignored `.env.rally` file as `COMPOSIO_API_KEY`. Never put this in the browser or a shared message.
2. Run `npm run stop` and `npm start`. Choose **Apps → Browse**. The authenticated directory replaces the public preview. Search by product name or toolkit slug, select an app for its permissions and choose **Connect** when available.
3. Authorize your own account in the provider window. Return to **Connected** and use **Refresh apps** if the new connection does not appear. Choose an account with an example and select **Ask privately** to run its read in the current room’s private chat.
4. To import messages from an external chat, use **Paired chats → +**. The room owner can also search for iMessage in Browse to open Linq setup. [Chat pairing](CHANNELS.md) works independently of the personal Composio connection.

## Account permissions

- The server reads the [project toolkit directory](https://docs.composio.dev/reference/api-reference/toolkits/getToolkits) in pages of 1,000. It caches only display fields for ten minutes. A toolkit listing does not guarantee that its authentication scheme is configured or its tools are compatible.
- When you choose Connect, Rally creates a member-scoped session and rechecks the requested toolkit before creating a [hosted connection link](https://docs.composio.dev/reference/api-reference/tool-router/postToolRouterSessionBySessionIdLink). Review the provider’s requested permissions. An authorization link is sensitive and should stay private.
- A verified connection is available in every group you join. Rally checks current membership and resolves an active, private, uniquely owned account from the signed-in member’s stable identifier. It checks membership and local revocation again when the read returns. Paired channel senders cannot use the room owner’s personal apps.
- Disconnect in Rally to remove that [connected account](https://docs.composio.dev/reference/api-reference/connected-accounts) from Composio. A provider may maintain a separate OAuth grant. Use its security settings to remove that grant as well. If deletion fails, retry and confirm the account has disappeared. Disconnect before resetting the local member database, since a fresh account receives a different member ID.

## What reaches a group

The only shared use of personal app data is finding a time that works for the group. A connection refresh stores a fingerprint of verified calendar account IDs. Adding, changing or removing the calendar invalidates previous proposals in every affected room. No calendar connection means the planner uses stated limits and can work offline. A known connection that cannot be verified blocks scheduling until the issue is resolved. Refresh after changing a grant outside Rally. Keep a single active account per app.

The first three reads below use fixed endpoints via [Composio’s proxy](https://docs.composio.dev/reference/api-reference/tools/postToolsExecuteProxy). The calendar reader merges adjacent or overlapping proposals, skips gaps and rejects incomplete responses. Only the time range and primary calendar selector go to Google via Composio. Event names, guests and private reasons stay out of the shared result.

| Request | Scope | Result |
| --- | --- | --- |
| `@Rally find 30 minutes tomorrow for a pitch rehearsal` | Google Calendar [free/busy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query) for proposed times | The planner compares booleans locally and returns one combined plan or conflict. |
| `How many unread Gmail messages do I have?` | Gmail [inbox unread count](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels) | Private number |
| `How many GitHub issues did I open?` | Open issues authored by the signed-in member via the GitHub [GraphQL count field](https://docs.github.com/en/graphql/reference/search) | Private number |
| `List my Linear projects`, `Show my Notion pages`, `List my Slack channels`, `List my Google Drive files` | One named app and one collection with a compatible list operation | Up to five names in private chat |

In the web app, a tagged request for personal data receives a fixed group acknowledgement and a separate private answer. An untagged group message triggers no read or reply. The private answer is omitted from future model context. The app does not broadcast any personal app records or send bookings and invitations.

For other toolkits Rally checks [available tools](https://docs.composio.dev/reference/api-reference/tools/getTools) for a versioned, read-only list, find or search operation with a recognized resource and no required inputs. A model can select a private read from eligible names. It receives no account ID, private records or raw request for this selection. The local fallback can pick one unambiguous option. Server checks reject unsafe destinations and unexpected operations. [Execution](https://docs.composio.dev/reference/api-reference/tools/postToolsExecuteByToolSlug) fixes the member, connection, tool and version and sends an empty argument object. Filters, message bodies, writes and arbitrary endpoints are unsupported. No compatible tool or response shape means no list is shown.

## Menu evidence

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

The automated tests use simulated network and provider responses. A live deployment still needs user-authorized OAuth, scope, provider query and disconnection checks with dedicated accounts.
