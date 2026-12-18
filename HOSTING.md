# Hosting Rally

[Open the hosted app](https://rally.empyre.site) or [run Rally locally](README.md#run-locally). The two installations have separate databases, accounts and invitations. The hosted installation allows public registration and uses demo mode for connected app submissions.

## Accounts and invitations

- **Registration** — [Create an account](https://rally.empyre.site/?start) with a display name, email and password. Anyone can register. A new account starts with no groups unless the person uses a member invitation.
- **Group invitations** — Choose **Invite people** in the intended room. Single-use invitations are the default. For several people, the owner chooses **Link type → Multiple people**. A new member opens the link and creates an account. Signup and joining the room happen in one transaction on the hosted API. An invalid link can be dismissed with **Skip invite**. An existing user signs in and chooses **Join with invite**. All invitations expire after 24 hours. Any member can issue single-use invitations. The owner can replace or revoke the team link. Existing members retain access. Only the group owner can create a separate ten-minute chat pairing code.
- **Authentication** — Rally uses email and password. It stores a random salt and a password verifier derived with scrypt for each account. There is no email verification or Google OAuth sign-in. Connecting a Google app grants that app’s requested permissions separately. Treat a display name or email address as a claim by the member. Confirm identity before inviting people to sensitive discussions.
- **Sessions** — The hosted server sets a Secure, HttpOnly, SameSite=Lax cookie with a seven-day lifetime. The database holds a digest of the session token. Login replaces the previous session presented by that browser. Sign-out revokes the current session. Hosted writes require the configured frontend origin. The API checks the acting account and room membership.

## Public access limits

The Worker uses fixed one-minute windows in the running state object. Signup and login each allow up to 12 requests per normalized email and 120 per connecting address. A valid Vercel-forwarded client address adds a limit of 30 per client on that connection. Each account can make 240 authenticated writes per minute. Message sends and Chrome navigation share a budget of 40 per account and 180 overall. Terminal runs allow 20 per account and 60 overall. Status checks and stop requests do not consume those job budgets.

Counters reset when the state object restarts. These are burst limits. Public users can consume paid resources. Monitor provider usage and set cost alerts before distributing a public link widely.

## What runs where

| Component                                          | Responsibility                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Vercel web deployment](scripts/deploy-web.mjs)    | Serves the built React app and local PNG catalog. [Routing rules](vercel.json) forward the listed API paths and sample page to the Cloudflare Worker. One server-side function brokers terminal jobs.                                                |
| [Cloudflare Worker](cloud/worker.mjs)              | Validates the backend host and routes API calls, supported channel webhooks and signed terminal job claims.                                                                                                                                          |
| [RallyState](cloud/http.mjs)                       | One SQLite-backed Durable Object owns accounts, room memberships, invites, conversations, files, planning, approvals and provider requests. It uses the [shared ledger](service/ledger-core.mjs) with the [cloud storage adapter](cloud/ledger.mjs). |
| PrivateComputer                                    | A separate Durable Object per member, room and room agent manages the private Chrome session and stores the terminal reference and expiry. The server derives the target after a membership check.                                                   |
| [Cloudflare Browser Run](cloud/browser.mjs)        | Renders isolated Chrome snapshots. The shared sample menu uses a separate disposable browser.                                                                                                                                                        |
| [Vercel Sandbox](cloud/shell/private-terminal.mjs) | Runs commands in a short-lived Linux environment created by the signed terminal function.                                                                                                                                                            |

The local Node process uses SQLite on disk, local Chrome and the same shared application logic. It does not launch a hosted Linux sandbox. Follow [local startup](README.md#run-locally) and [reset instructions](README.md#verify-and-reset). A local reset archives the local database and its encryption material. It never resets hosted data.

## Private computer

Open **My computer** in the agent panel. Chrome and Terminal are separate tools. They do not share a desktop, browser login or filesystem. There is no full VM graphical interface.

**Chrome** shows private snapshots. Enter a domain or HTTPS URL, scroll, zoom, refresh, go back or open **Links** to select a public destination. Rally shows up to 24 distinct eligible links from the page. The session expires after five minutes without interaction. Status checks leave the deadline unchanged.

Set `RALLY_PUBLIC_WEB=1` to enable public pages. The viewer accepts HTML or plain text up to 1 MiB. It allows up to three HTTPS redirects within the same hostname or its `www` variant. Each hop is revalidated. Rally accepts short search terms and page numbers, removes common tracking parameters and blocks other query fields, fragments, credentials, sign-in paths and restricted destinations. The destination sees the server request, path and allowed search terms. Avoid private URLs.

The [deployed Worker's outbound fetch](https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections) handles hosted network requests. Local Node checks all IPv4 answers and pins a public address while verifying the original hostname over TLS. Chrome receives one document in an isolated offline context. Scripts, sign-ins, forms and additional resource requests stay disabled. Sites requiring them can appear incomplete.

Private frames stay in memory. An explicit private read can open the page in the requesting member's viewer and include a text excerpt in the model request. Group page reads run independently, using a disposable hosted browser or a local static reader with a 512 KiB limit. Only the sample menu shares screenshots with the group. In live mode the planner can also check an explicit public menu with a price, duration and seating times together in one card. This does not confirm actual seating availability with a venue.

**Terminal** runs a submitted Bash command with a 4,096-character input limit, a ten-second command timeout and up to 32 KiB of combined output before a truncation notice. It runs one command at a time with standard input closed. The sandbox denies network access and has no project checkout or deployment credentials mounted. Each command starts a new shell. Files can remain in the same temporary sandbox until it stops or expires, at most five minutes from startup. Use **Stop terminal** to end it early. Keep secrets out of commands and output.

The broker verifies an HMAC and a short timestamp window, then redeems a signed one-time identifier with the Worker before execution. Rally stores a temporary VM reference and expiry. Replay protection stores only redemption identifiers and expiry times. The user-facing response omits internal VM identifiers. Hosting providers process the request and output.

## Models and context

[Model routing](service/reasoning.mjs) tries OpenAI primary, Anthropic primary, OpenAI backup and Anthropic backup in sequence. Missing credentials and duplicate or unsupported model names are skipped. A failed route cools down for 25 seconds in that running instance. The timeout applies to each attempt, up to 12 seconds normally or 4.2 seconds for extracting public constraints. Empty, incomplete or invalid responses can trigger another route. A provider refusal ends the request. When no route succeeds, Rally uses the relevant local fallback.

The default route order is GPT-5.4, Claude Sonnet 4.6, GPT-5.4 mini, then Claude Haiku 4.5. When enabled, cited research uses a separate OpenAI Responses request with the web search tool and up to 17 seconds per OpenAI route. A failed search is reported to the answering model. The search request excludes full chat history, attachments and personal app results. A search phrase can still contain identifying words, so keep private details out of web requests.

The [agent context builder](service/context.mjs) searches existing room records. It follows replies and original sources for tasks and decisions, repeated URLs, hashtags and named topic links. It ranks and deduplicates results in memory. Temporary links and rankings stay out of the database, client state and activity feed. Ordinary answers have a 32 KiB serialized input budget, with at most 24 shared excerpts. A private question may also include up to 12 items from the requester’s 96 most recent private messages in that room. Private history stays separate from the public search and never supplies results to another member.

Configured models can receive the current question, selected conversation, a requested page excerpt or an email drafting brief. Recognized private limits, consent instructions, personal tool results and action cards are excluded from conversation retrieval. Shared planning compares member limits and connected availability in code. Other members see the combined result. A changed outcome may still allow inferences in a small group.

Files explicitly selected for analysis and [private connected-app summaries](APPS.md#private-app-summaries) can send bounded inputs to a configured provider for that request. The app summary can check up to six accounts. The hosted database is SQLite inside the RallyState Durable Object. Profile handles are unique. On deployment, existing accounts receive random, editable usernames independent of their emails.

## Voice

### Group audio

The [group call](service/group-call.mjs) relays 16 kHz audio through the server. Joining requires a current session and room membership. The browser requests a single-use, 25-second ticket at `POST /api/call` and sends it as a WebSocket subprotocol over the Worker's `/call` route. Redeeming a ticket checks its origin and session again. A new connection replaces that member’s old call. The hosted app uses TLS. Calls are not end-to-end encrypted.

With an OpenAI key, [speech detection](service/group-speech.mjs) submits voiced turns for transcription, including ordinary speech. Audio reaches the server and the provider can process or retain it under its own policies. Inform everyone before joining. Only continuous participants get a turn’s caption. Each browser retains up to 120 live transcript entries in memory until leaving. No earlier captions are delivered to new callers.

A direct address at the start of a turn, optionally after a greeting, sends a request to the shared assistant. The request and answer enter the room timeline. The assistant has no access to the caller’s private chat or personal accounts through this route. Speech recognition can miss names or mistake similar sounds for a request. Pause between turns. Long turns split at 25 seconds. With no speech credentials the group can still talk to each other. The relay is designed for small groups. Disconnects, deployments or a Worker restart can end calls.

### Private audio

The in-app OpenAI path uses transcription, the ordinary [private chat handler](service/workspace.mjs) and spoken playback. Text persists in that member's private thread. The microphone pauses during the answer. A failed audio response leaves the text available. The caller must review a group post separately. The speech endpoint uses `gpt-4o-mini-tts` and then `tts-1`. Plan a move to the Realtime API before January 6, 2027, when both speech models are scheduled to retire. The backup transcription model is also scheduled to retire on February 26, 2027. See [OpenAI’s deprecation schedule](https://developers.openai.com/api/docs/deprecations) and the [speech migration guidance](https://developers.openai.com/api/docs/guides/text-to-speech).

When configured, Rally offers Mazed first. If it is unavailable at setup, the browser offers an OpenAI call with an explicit Start button. Put a valid workspace key in `MAZED_API_KEY` in the ignored `.env.hosted`. To verify an existing deployment, also set `MAZED_AGENT_ID` and run `npm run mazed`. To create the dedicated Rally web channel and agent instead, leave the ID unset and run the following.

```sh
npm run mazed -- --create
npm run deploy:api
npm run check:host
```

[Provisioning](scripts/mazed.mjs) creates provider resources and saves the agent ID locally. [Session creation](service/voice.mjs) uses a deployed agent with a provider-hosted web call. The [Mazed API schema](https://api.mazed.ai/v1/openapi.json) exposes a join link and transcript. Keep that link private. Mazed may retain audio and transcripts. The call capability for reading or ending the session is bound to the member, group, session and agent. Rally does not send room history or private app results to the shared Mazed deployment.

Enable **Send my next turns to private chat** inside the transcript to pass subsequent caller turns through the ordinary private assistant, or choose one turn manually. Those requests and replies persist in private chat. A group post requires a separate tap on its exact preview. Connected writes keep their own approval cards. Responses from the contextual assistant appear in Rally. The provider speaks independently in its own tab. The bot reacts when a new agent turn appears in the transcript, which can trail live audio. Local read-aloud follows browser speech events.

### Voice notes and dictation

A [voice note](service/voice-notes.mjs) is a message attachment. The browser keeps the preview in memory until sent or dismissed. Rally validates the audio length, creates the WAV and computes the waveform. The file is encrypted for its audience and requires authenticated access at playback. A group note is visible to that room’s members. A private note belongs to its sender in that room. Neither is automatically forwarded to a speech provider.

Dictation uses the OpenAI transcription endpoint with `gpt-transcribe` and `gpt-4o-mini-transcribe` as a backup. It submits audio when the member selects **Insert dictation** or the recording reaches 60 seconds. The draft remains editable. Dictation does not establish a call.

## Configuration

Install Node.js 24 or newer and run `npm ci`. The API deployment uses the repository’s Wrangler dependency. Web deployment requires an authenticated `vercel` CLI and an existing project link in `.vercel/project.json`. Use a Cloudflare account with Workers, SQLite-backed Durable Objects and Browser Run, and a Vercel project with Sandbox access. The host check needs an OpenSSL executable supporting the hybrid group used below.

Use separate protected files for deployment and runtime settings. The following table lists names only. Keep values out of the public bundle, repository, logs and support messages.

| Location                              | Settings                                                                                                                                                                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.deploy` and `.env.account0`     | Both files are loaded by `deploy:api` for Wrangler authentication and account selection. Use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the intended deployment account.                                                   |
| [wrangler.jsonc](wrangler.jsonc)      | `RALLY_PUBLIC_ORIGIN` is the Worker origin. `RALLY_FRONTEND_ORIGIN` is the public web origin. Keep the `STATE`, `COMPUTER` and `BROWSER` bindings, SQLite migrations and compatibility flags aligned with the Worker.                  |
| `.env.hosted`                         | Worker secrets passed by `deploy:api`. `RALLY_DATA_KEY` must encode 32 random bytes as 64 hexadecimal characters.                                                                                                                      |
| Worker and Vercel production function | Set the same independent `RALLY_SHELL_KEY` in the Worker secret file and Vercel production environment. This signs internal terminal requests.                                                                                         |
| Worker feature settings               | `RALLY_DEMO` controls sample features and simulated app submissions. `RALLY_PUBLIC_WEB` separately enables public pages for the viewer and agent. `LOCAL_SIMULATION` disables those reads for local Worker simulation.       |
| Optional model settings               | Store `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` privately. Choose allowed model names with `OPENAI_PRIMARY`, `ANTHROPIC_PRIMARY`, `OPENAI_BACKUP` and `ANTHROPIC_BACKUP`.                                                               |
| Optional personal apps                | `COMPOSIO_API_KEY` and, where needed, `COMPOSIO_AUTH_CONFIGS`. Review [app permissions and scopes](APPS.md).                                                                                                                           |
| Local Node only                       | The ignored `.env.rally` file can supply optional provider settings, `RALLY_PORT`, `RALLY_CHROME_PATH` and `RALLY_PUBLIC_WEB`. A local reverse proxy can specify `RALLY_PUBLIC_ORIGIN`. The legacy `RALLY_LIVE_WEB=1` also enables page reads in live mode. |
| Host check                            | `OPENSSL` can select an alternate executable if the system OpenSSL lacks hybrid group support.                                                                                                                                         |

For a different deployment, update the two origins, the Worker destinations and WebSocket CSP origin in [vercel.json](vercel.json) and the terminal broker’s [redemption URL](cloud/shell/private-terminal.mjs) together. The public website forwards a specific list of API routes. Register supported webhook callbacks directly on the Worker under `/hooks/telegram`, `/hooks/linq` or `/hooks/whatsapp`. See [channel settings and consent](CHANNELS.md). The Worker uses Telegram webhooks and starts its Discord Gateway after the first request with the Discord token configured. See [hosted setup](CHANNELS.md#hosted-setup).

**Protect stored data.** Private conversation bodies, app action details and preferences use AES-256-GCM authenticated encryption. The server can decrypt these records. Uploaded files and voice notes are sealed for their audience. Shared posts, profile data and photos are stored separately from that encrypted content. Keep the data encryption secret stable and protect backups. Changing it without a migration makes prior private records unreadable.

## Manual release

Git pushes do not deploy Rally. From the repository root, confirm the intended hosting projects and release the API before the web app.

```sh
npm run deploy:api
npm run deploy:web
npm run check:host
```

The first command deploys the Worker with its configured bindings and private runtime settings. The second builds the web app and prepares a clean temporary directory containing the public build, routing rules, linked project metadata, terminal function and its package files. The script deploys that directory to Vercel production and removes it afterwards. The repository, local data directory and environment files stay on the development machine.

**Demo and live operations.** The current host check expects demo mode. The six [reviewed app submissions](APPS.md) are simulated in this mode. Connected account authorization, disconnection, personal reads, configured model calls, paired chat traffic, browser use and terminal execution can still be real. Group approval does not book a venue or send an invitation. A live app submission requires live mode, an authorized connection and a fresh private approval.

## What the host check proves

[check-host.mjs](scripts/check-host.mjs) attempts a certificate-verified TLS 1.3 connection to each configured public hostname while offering only the hybrid `X25519MLKEM768` group. It separately requests anonymous state from both origins and checks for no-store responses, no signed-in member, an empty group list, open registration and demo mode. It then verifies anonymous voice, call, consensus, profile, history, computer and terminal requests and an unsigned broker request are refused.

A passing check establishes that those endpoints accepted the offered hybrid key exchange from that client at that time. It does not establish post-quantum authentication, every browser’s negotiated connection, the security of internal or provider links, end-to-end encryption or post-quantum protection of stored records. The check does not exercise a signed-in account, provider authorization, browser rendering or a terminal command.
