# Rally group connections

A Rally room owner generates a short-lived pairing code. Share it only with the intended group administrator, who posts `/pair ABCDEF123456` in the group using the actual 12-character code. Tell members first which Rally room receives messages, who can read that room and whether older posts will be imported. Pairing grants the room access to group content. Keep personal preferences in Rally's private controls.

Rally ignores direct messages, bot posts identified by the provider, unpaired chats and pairing commands in history. Pairing itself sends no reply. A member can test the connection by adding a normal message, then another with a direct mention. Only the second should get an answer. Rally checks the room binding again before downloading media, ingesting a message and sending an answer. Use dedicated bot credentials for a single deployment and keep secrets on the server.

## Hosted setup

The operator configures a dedicated bot for each platform once per installation. A group owner pairs an individual chat or Discord channel, and its administrator approves that binding. Members never need access to the bot token. Separate bot identities per group would require separate installations.

Put either or both of `TELEGRAM_BOT_TOKEN` and `DISCORD_BOT_TOKEN` in the ignored `.env.hosted`. Enable Message Content Intent for Discord. With the [deployment credentials](HOSTING.md#configuration) in place, run the following from the repository root.

```sh
npm run channels
npm run deploy:api
npm run check:host
npm run channels -- --register
```

The [setup command](scripts/channels.mjs) verifies each bot identity, saves public install IDs and generates a Telegram webhook secret if needed. The last command registers the Telegram webhook on the configured Worker, verifies the destination and opens the API to wake Discord. It refuses to overwrite a different webhook. Pair from **Paired chats → +** after everyone agrees. Check an untagged message and a direct mention from the newly paired channel.

## Telegram

1. Create a Telegram bot, give it a recognizable username and configure `TELEGRAM_BOT_TOKEN`. Add it as an administrator in the target group with minimal permissions. Administrator status allows the bot to see ordinary group messages and reliably verify the pairing user's membership. A privacy-enabled non-admin bot sees a limited subset. See the [Telegram bot FAQ](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get) and [getChatMember](https://core.telegram.org/bots/api#getchatmember).
2. For local use, leave `TELEGRAM_WEBHOOK_SECRET` unset. Rally starts one [long poll](https://core.telegram.org/bots/api#getupdates) with a 25-second timeout and advances the offset after processing. Remove any existing webhook through Telegram before switching to polling. Rally makes no changes to the bot's webhook settings.
3. For webhook mode, configure a strong random `TELEGRAM_WEBHOOK_SECRET`. Register the public HTTPS path `/hooks/telegram` with [setWebhook](https://core.telegram.org/bots/api#setwebhook), setting `secret_token` to that same value, `allowed_updates` to `["message"]` and preferably `max_connections` to 1 to preserve order. Rally checks the secret header on every POST. Setting the secret disables polling.
4. A non-anonymous group creator or administrator posts `/pair CODE` or `/pair@YourBotUsername CODE`. Address Rally with Telegram's actual bot mention, including in photo captions. Forwarded mentions stay silent. Replies go to the original chat and topic.

The [Bot API update stream](https://core.telegram.org/bots/api#getting-updates) supplies incoming messages and a limited queue of unconfirmed updates. Rally cannot enumerate earlier group messages. It skips posts marked as protected content. It preserves Telegram links where available, including private supergroup message links which require membership. Basic groups may lack permalinks. All topics of a paired group share one room.

## Discord

1. Configure `DISCORD_BOT_TOKEN`. Enable **Message Content Intent** on the application's Bot page in the Developer Portal. Invite the bot with View Channel, Read Message History and Send Messages. Grant Send Messages in Threads if needed. The [Gateway](https://docs.discord.com/developers/events/gateway#gateway-intents) uses guilds, guild messages and message content. It connects over WebSocket without an inbound URL.
2. The server owner or a member with the [Administrator permission](https://docs.discord.com/developers/topics/permissions) posts `/pair CODE` as a regular text message in the intended channel. Pairing covers that channel ID only. Pair each thread separately if needed. For replies, select Rally from Discord's mention picker.
3. Pairing starts a silent, newest-first import via [Get Channel Messages](https://docs.discord.com/developers/resources/message#get-channel-messages), requesting up to 100 messages per page preceding the pairing message. It stops at the end of readable history or on failure. Set `DISCORD_HISTORY_LIMIT` to a nonnegative number before starting to cap the number of earlier posts scanned. Zero disables import. Unset means all accessible pages. Permissions may cause an empty page. The connection description records progress, interruption or the limit reached.

For hosted Rally, put `DISCORD_BOT_TOKEN` in the Worker secrets and open Rally once after deployment so the first API request starts the connection. The singleton workspace Durable Object opens one outgoing socket, even with multiple browsers or groups. It never starts Telegram polling. The hosted gateway stays off when the token is absent. Avoid running a local instance with the same bot token.

Gateway heartbeats and reconnects run independently of answers. A [Durable Object alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) checks every two minutes for a stalled connection or a cold restart. Active outbound sockets can incur ongoing runtime charges. Correct invalid tokens or gateway intents and redeploy after a fatal gateway error. A resumable session can recover some missed events. Cold restarts open a fresh session and may miss messages during downtime. The history import runs when pairing succeeds. Its cursor lives in memory and will be lost on restart.

## iMessage groups through Linq

Rally connects an existing [Linq group chat](https://docs.linqapp.com/channel/imessage/guides/chats/group-chats/) using the [Linq Partner API v3](https://docs.linqapp.com/channel/imessage/). Use a dedicated iMessage-capable Linq line in a group whose members agree to sharing their posts with this Rally room. The adapter has no access to the Mac's Messages database or a personal Apple account.

| Server variable       | Purpose                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LINQ_API_TOKEN`      | Bearer token for the Linq environment that owns the line.                                                                                                             |
| `LINQ_WEBHOOK_SECRET` | Standard Webhooks signing secret for this subscription, including its `whsec_` prefix.                                                                                |
| `LINQ_PHONE_NUMBER`   | The Linq line in E.164 format, with a leading plus and country code.                                                                                                  |
| `LINQ_PAIR_ADMINS`    | Comma-separated list of people authorized to pair groups on this line. Set this to a single `*` to allow any group participant with a valid owner-generated code to pair. This disables history import. Otherwise use each participant's actual iMessage sender handle, either an E.164 number or email address. |
| `LINQ_HISTORY_LIMIT`  | Optional cap on the number of records scanned at pairing. Zero disables history. Leaving it unset requests every accessible page.                                     |

1. Configure a [webhook subscription](https://docs.linqapp.com/channel/imessage/guides/webhooks/subscriptions/) for `message.received`. Limit `phone_numbers` to the dedicated line. Use an HTTPS target ending in **`/hooks/linq?version=2026-02-03`** so Linq sends the [current message envelope](https://docs.linqapp.com/channel/imessage/guides/webhooks/events/). Keep the signing secret and API token on the server. Restart Rally after changes.
2. Forward the original request bytes and the three [Standard Webhooks headers](https://docs.linqapp.com/channel/imessage/guides/webhooks/) through the reverse proxy. These are `webhook-id`, `webhook-timestamp` and `webhook-signature`. Set `RALLY_PUBLIC_ORIGIN` to the public HTTPS origin if the proxy preserves its host. Keep the system clock synchronized. Rally verifies the HMAC over the delivery ID, timestamp and raw body with a five-minute tolerance. Legacy `X-Webhook-*` headers alone do not authenticate a request.
3. Generate an iMessage code in the intended Rally room. A sender authorized by the deployment posts `/pair CODE` alone from their listed handle. Rally checks the line, group flag, inbound direction and iMessage service. Pairing is silent. The sender allowlist delegates pairing authority because the event does not provide a group administrator role.
4. Confirm a regular group message appears silently in Rally. Begin a fresh message with `@Rally ` to ask a question. This is a literal prefix. A native mention elsewhere in the message does not trigger a response. Rally [sends one text reply](https://docs.linqapp.com/channel/imessage/guides/messaging/sending-messages/) to that exact chat ID with a stable idempotency key. Linq controls [outbound protocol selection](https://docs.linqapp.com/channel/imessage/guides/messaging/protocol-selection/) and may fall back to another protocol. Incoming SMS, RCS and direct messages are ignored.

At pairing, Rally silently [pages through provider history](https://docs.linqapp.com/channel/imessage/api/resources/chats/subresources/messages/methods/list/) and imports identifiable inbound iMessages from before the pairing time. Access, retention, missing metadata and the scan cap can limit that history. The cursor is held in memory during the import. Room history shows progress or an interruption. Text links stay in messages. Linq does not supply an Apple Messages permalink here. Participants get per-chat aliases in place of phone numbers or email addresses. Replacing the subscription signing secret changes those aliases.

Rally accepts presigned attachments only from `https://cdn.linqapp.com/attachments/` and sends no bearer token to that host. Expired, oversized or unavailable files keep their names. Set the history limit before pairing if the line uses restricted retention. Rally stores imported posts in its own room ledger.

Run `node --test test/linq.test.mjs` to verify the adapter using synthetic signed requests. Local configuration checks cannot confirm Linq account permissions, subscription status or carrier delivery.

## WhatsApp Business Groups

Meta's [Groups API](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups) requires an Official Business Account and a Cloud API business number. It supports invite-only groups with up to eight participants. Ordinary consumer groups, WhatsApp Business app numbers and Multi-solution Conversations numbers are outside this integration. Rally connects to an existing API-managed group. Group creation and invitation happen separately through Meta.

Before going live, review Meta’s [rules for AI providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers). Meta restricts general-purpose assistants by market. Check the intended use and market in addition to business account eligibility.

In Rally, sign in as the room owner, select **Paired chats → + → WhatsApp** or **Apps → Browse → WhatsApp → Pair WhatsApp chat**. The setup panel displays missing server setting names without showing their values. Use the group pairing code only after the server and webhook are ready.

### Configure the server

| Required setting        | Value                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `WHATSAPP_PHONE_ID`     | Numeric business phone number ID shown in Meta's API setup. Use the ID, distinct from the telephone number and business account ID. |
| `WHATSAPP_TOKEN`        | Server-side Cloud API access token with `whatsapp_business_messaging` access to that number.                                        |
| `WHATSAPP_APP_SECRET`   | Meta app secret for verifying incoming POST signatures.                                                                             |
| `WHATSAPP_VERIFY_TOKEN` | Separate random verification string shared with Meta during callback setup.                                                         |
| `WHATSAPP_PAIR_ADMINS`  | Comma-separated sender IDs authorized by the business to pair groups across this deployment.                                        |

Prefer the participant's business-scoped ID from `messages[].from_user_id`. If Meta supplies `from`, the sender's international number in digits can also match the administrator list. Display names never confer permission. Meta's [group message webhook](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/group) can omit the number and does not specify an administrator role.

The optional `WHATSAPP_GRAPH_VERSION` defaults to `v27.0`. Restart Rally after changes. From the project root, check the local settings without printing credentials or contacting Meta.

```sh
node --env-file-if-exists=.env --input-type=module -e 'import { whatsappStatus } from "./service/channels.mjs"; console.log(whatsappStatus())'
node --test --test-name-pattern=WhatsApp test/channels.test.mjs
```

`configured: true` means the five settings passed the local checks. The `missing` array lists only names of absent, empty or unusable settings. The tests use simulated Meta requests. Eligibility, active tokens, subscriptions and live delivery still require verification in Meta.

### Verify the webhook and group

1. Use a public HTTPS callback ending in `/hooks/whatsapp`. If a reverse proxy preserves the external Host header, set `RALLY_PUBLIC_ORIGIN` to that HTTPS origin without a trailing slash. Forward the query string, unmodified POST bytes and `X-Hub-Signature-256`. Keep query strings and payloads out of access logs.
2. Enter the matching verify token in Meta's [webhook setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint). GET returns the challenge on a valid subscription request. POST requires complete local configuration and verifies the HMAC-SHA256 signature with the app secret. A successful challenge alone only verifies the callback.
3. Follow [Meta's Groups setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/get-started) for the messaging account, permissions and group metadata subscriptions. Subscribe to `messages` for conversation delivery. Rally consumes group messages for the configured phone ID and ignores status receipts, group lifecycle events and DMs.
4. In a consenting API-managed group, a designated sender posts `/pair CODE` as an original text message. Check the connection in Rally. A plain post should appear silently. To request an answer, start a new message or caption with `@Rally` and a space. Forwarded tags stay silent. The documented payload provides text without a native mention entity, so this is a Rally convention.
5. Check that the reply appears in the source group. Rally uses [group delivery](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/groups-messaging) with `recipient_type` set to `group` and `to` set to the group ID. Earlier history and message permalinks are unavailable. For media, Rally requests a [short-lived media URL](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/media/media-api) scoped to the phone ID. Only HTTPS downloads from `lookaside.fbsbx.com` receive the access token.

## What crosses the bridge

Rally passes the sender's display name, provider ID, source message ID, timestamp, available source link, text, caption and supported file attachments to the room service. Inline URLs stay in text. Media downloads use the provider's file APIs or Discord attachment CDN, reject redirects and accept up to 20 MiB in total per message. Unavailable or oversized files keep their names only. Downloads do not follow URLs pasted into chat. Telegram contacts and bare location shares use labels. Edits, deletions and reactions are outside this message-create integration.

Webhook requests are limited to 1 MiB of JSON. Delivery retries with the same IDs are coalesced locally and the room store performs durable deduplication. Failed outbound messages are logged without private content. Rally does not blindly repeat an uncertain send. Verify provider permissions and group connectivity if no answer arrives.

Run `node --test test/channels.test.mjs` to exercise local fake transports. These checks do not prove a specific live account has the required permissions.
