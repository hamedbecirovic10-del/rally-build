# Rally group connections

A Rally room owner generates a short-lived pairing code. Share it only with the intended group administrator, who posts `/pair ABCDEF123456` in the group using the actual 12-character code. Tell members first which Rally room receives messages, who can read that room and whether older posts will be imported. Pairing grants the room access to group content. Keep personal preferences in Rally's private controls.

Rally ignores direct messages, bot posts identified by the provider, unpaired chats and pairing commands in history. Pairing itself sends no reply. A member can test the connection by adding a normal message, then another with a direct mention. Only the second should get an answer. Rally checks the room binding again before downloading media, ingesting a message and sending an answer. Use dedicated bot credentials for a single deployment and keep secrets on the server.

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

Gateway heartbeats and reconnects run independently of answers. A resumable session can recover some missed events. The history import runs when pairing succeeds. Its cursor lives in memory and will be lost on restart.

## WhatsApp Business Groups

The optional adapter requires an eligible [WhatsApp Cloud API Groups](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups) business account and an existing API-managed group. Personal WhatsApp chats and ordinary consumer group invites are outside this integration.

1. Set `WHATSAPP_PHONE_ID` to the business phone number ID, `WHATSAPP_TOKEN` to the Cloud API access token, `WHATSAPP_APP_SECRET` to the Meta app secret and `WHATSAPP_VERIFY_TOKEN` to a separate private verification string. The Graph version defaults to `v27.0` and can be set via `WHATSAPP_GRAPH_VERSION`.
2. Configure `WHATSAPP_PAIR_ADMINS` with a comma-separated list of trusted sender IDs authorized by the business to pair groups. Prefer business-scoped sender IDs. A sender's WhatsApp number can also match if Meta supplies it. No one can pair through this adapter if the list is empty. This is a deployment-wide delegation by the business administrator. The inbound payload does not establish a participant's administrative role.
3. Register HTTPS `/hooks/whatsapp` as the callback and subscribe to messages on the business account. GET verifies the token challenge. POST checks the raw body against `X-Hub-Signature-256`, matches the phone number ID and requires the provider's group ID. Status receipts and direct messages are ignored.
4. An authorized member posts `/pair CODE`. To request an answer, start the body or caption with `@Rally` followed by whitespace or punctuation. The [documented webhook](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/groups-messaging) provides a body without native mention entities. This explicit text convention is specific to WhatsApp. Replies target the group ID. Earlier history and message permalinks are unavailable through this adapter.

## What crosses the bridge

Rally passes the sender's display name, provider ID, source message ID, timestamp, available source link, text, caption and supported file attachments to the room service. Inline URLs stay in text. Media downloads use the provider's file APIs or Discord attachment CDN, reject redirects and accept up to 20 MiB in total per message. Unavailable or oversized files keep their names only. Downloads do not follow URLs pasted into chat. Telegram contacts and bare location shares use labels. Edits, deletions and reactions are outside this message-create integration.

Webhook requests are limited to 1 MiB of JSON. Delivery retries with the same IDs are coalesced locally and the room store performs durable deduplication. Failed outbound messages are logged without private content. Rally does not blindly repeat an uncertain send. Verify provider permissions and group connectivity if no answer arrives.

Run `node --test test/channels.test.mjs` to exercise local fake transports. These checks do not prove a specific live account has the required permissions.
