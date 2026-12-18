# Rally app connections and browser

## Local setup

Run `npm install` and install Google Chrome. The browser launches headlessly with a fresh profile for each inspection. Set `RALLY_CHROME_PATH` to an absolute Chrome executable path if Chrome is outside the standard location. Run `node --test test/browser.test.mjs test/apps.test.mjs` to check the integrations. A skipped Chrome test means the local browser still needs verification.

The sample works offline. Without `COMPOSIO_API_KEY`, **Browse** shows a searchable local preview sourced from [Composio’s public toolkit directory](https://docs.composio.dev/toolkits.md). It contains names and identifiers only. The 2,472 toolkit entries include variants of the same app. Run `node scripts/catalog.mjs` to refresh it before rebuilding. Keep keys on the server in the local environment or private `.env.rally` file. A project key enables real account connections even in demo mode. Use a dedicated Composio project for this installation and connect only accounts you control.

### Enable live connections

1. Select the dedicated project in [Composio project settings](https://dashboard.composio.dev/~/project/settings/api-keys). Copy the project API key into the ignored `.env.rally` file as `COMPOSIO_API_KEY`. Never put this in the browser or a shared message.
2. Run `npm run stop` and `npm start`. Choose **Apps → Browse**. The authenticated directory replaces the public preview. Search by product name or toolkit slug, select an app for its permissions and choose **Connect** when available.
3. Authorize your own account in the provider window. Return to **Connected** and use **Refresh apps**. **Group access** is specific to the current room. Calendar consent is separate from linking the account. Disconnecting Gmail keeps Calendar consent intact.
4. To ingest messages from a group chat, open **WhatsApp**, **Telegram** or **Discord** in Browse and choose the chat pairing action as the group owner. [Chat pairing](CHANNELS.md) works independently of the personal Composio connection.

## Account permissions

1. Open your own apps settings. The server requests the [Composio session catalog](https://docs.composio.dev/reference/api-reference/tool-router/getToolRouterSessionBySessionIdToolkits) under a stable hash of your Rally member ID. It follows cursors and caches the display fields for ten minutes. Apps requiring custom authentication may also need project configuration.
2. Select an app and review the provider's requested scopes in the [hosted connection flow](https://docs.composio.dev/reference/api-reference/tool-router/postToolRouterSessionBySessionIdLink). Rally only accepts a connection after Composio reports an active private account owned by your member identity. Refresh your connections after completing consent. An OAuth link is sensitive and should stay private.
3. Enable calendar checks separately in each room where you want them. Keep one active account per app. A missing or ambiguous connection blocks that read.
4. Disconnect in Rally to remove that [connected account](https://docs.composio.dev/reference/api-reference/connected-accounts) from Composio. A provider may maintain a separate OAuth grant. Use its security settings to remove that grant as well. If deletion fails, retry and confirm the account has disappeared. Disconnect before resetting the local member database, since a fresh account receives a different member ID.

The server allows just three specific reads via [Composio's proxy](https://docs.composio.dev/reference/api-reference/tools/postToolsExecuteProxy). Other apps can be connected for future use. They have no execution path in this build. No tool can accept a user-supplied proxy endpoint, send a message, create a calendar event, invite a guest or reserve a table.

| App | Data requested | Result available to Rally |
| --- | --- | --- |
| Google Calendar | [Free/busy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query) for the primary calendar over proposed times only | A boolean per option for the private scheduling calculation. The group receives the combined plan. |
| Gmail | [Unread count](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels) on the inbox label | Single number for the member's private response |
| GitHub | [Open issues authored by the signed-in user](https://docs.github.com/en/search-github/searching-on-github/searching-issues-and-pull-requests) via the [GraphQL count field](https://docs.github.com/en/graphql/reference/search) | Single number for the member's private response |

The calendar reader checks membership and consent before the request and when the result arrives. It merges adjacent or overlapping proposals, skips gaps and rejects incomplete responses. Only the time range and primary calendar selector go to Google via Composio. Private rules, reasons and event descriptions stay out of these requests. Provider scopes can be broader than Rally's three operations. Inspect them before granting access.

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
