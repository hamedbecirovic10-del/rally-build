# Hosting Rally

[Open the hosted app](https://rally.empyre.site) or [run Rally locally](README.md#run-locally). The two installations have separate databases, accounts and invitations. The hosted installation allows public registration and uses demo mode for connected app submissions.

## Accounts and invitations

- **Registration** — [Create an account](https://rally.empyre.site/?start) with a display name, email and password. Anyone can register. A new account starts with no groups unless the person uses a member invitation.
- **Group invitations** — Choose **Invite people** in the intended room. Send each person a different invitation. A new member opens the link and creates an account. Signup and joining the room happen in one transaction on the hosted API. An invalid link can be dismissed with **Skip invite**. An existing user signs in and chooses **Join with invite**. A member invitation expires after 24 hours or one successful use. Any member can invite someone. Only the group owner can create a separate ten-minute chat pairing code.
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

**Chrome** shows snapshots and supports opening a URL, scrolling, refreshing, going back and stopping. The browser expires after five minutes without interaction. Status checks do not extend it. Local Chrome displays the sample only. The hosted reader can fetch a direct public HTTPS page if public web access is enabled. It accepts HTML or plain text up to 1 MiB. It rejects redirects, credentials, query strings, fragments and restricted destinations. Chrome renders the supplied document offline with page scripts and additional resource requests blocked. Sites requiring login, scripts or external assets can appear incomplete. The destination can see the server request and path. Avoid private URLs.

Private frames are held in memory. An explicit private chat request to read a page can include extracted page text in the model request. The group activity timeline can show the fictional menu and its screenshots only. The hosted group planner does not inspect arbitrary live menus.

**Terminal** runs a submitted Bash command with a 4,096-character input limit, a ten-second command timeout and up to 32 KiB of combined output before a truncation notice. It runs one command at a time with standard input closed. The sandbox denies network access and has no project checkout or deployment credentials mounted. Each command starts a new shell. Files can remain in the same temporary sandbox until it stops or expires, at most five minutes from startup. Use **Stop terminal** to end it early. Keep secrets out of commands and output.

The broker verifies an HMAC and a short timestamp window, then redeems a signed one-time identifier with the Worker before execution. Rally stores a temporary VM reference and expiry. Replay protection stores only redemption identifiers and expiry times. The user-facing response omits internal VM identifiers. Hosting providers process the request and output.

## Models and context

[Model routing](service/reasoning.mjs) tries OpenAI primary, Anthropic primary, OpenAI backup and Anthropic backup in sequence. Missing credentials and duplicate or unsupported model names are skipped. A failed route cools down for 25 seconds in that running instance. The timeout applies to each attempt, up to 6.5 seconds normally or 2.6 seconds for extracting public constraints. Empty, incomplete or invalid responses can trigger another route. A provider refusal ends the request. When no route succeeds, Rally uses the relevant local fallback.

The [agent context builder](service/context.mjs) searches existing room records. It follows replies and original sources for tasks and decisions, repeated URLs, hashtags and named topic links. It ranks and deduplicates results in memory. Temporary links and rankings stay out of the database, client state and activity feed. Ordinary answers have a 32 KiB serialized input budget, with at most 24 shared excerpts. A private question may also include up to 12 items from the requester’s 96 most recent private messages in that room. Private history stays separate from the public search and never supplies results to another member.

Configured models can receive the current question, selected conversation, a requested page excerpt or an email drafting brief. Recognized private limits, consent instructions, personal tool results and action cards are excluded from conversation retrieval. Shared planning compares member limits and connected availability in code. Other members see the combined result. A changed outcome may still allow inferences in a small group.

## Configuration

Install Node.js 24 or newer and run `npm ci`. The API deployment uses the repository’s Wrangler dependency. Web deployment requires an authenticated `vercel` CLI and an existing project link in `.vercel/project.json`. Use a Cloudflare account with Workers, SQLite-backed Durable Objects and Browser Run, and a Vercel project with Sandbox access. The host check needs an OpenSSL executable supporting the hybrid group used below.

Use separate protected files for deployment and runtime settings. The following table lists names only. Keep values out of the public bundle, repository, logs and support messages.

| Location                              | Settings                                                                                                                                                                                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.env.deploy` and `.env.account0`     | Both files are loaded by `deploy:api` for Wrangler authentication and account selection. Use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the intended deployment account.                                                   |
| [wrangler.jsonc](wrangler.jsonc)      | `RALLY_PUBLIC_ORIGIN` is the Worker origin. `RALLY_FRONTEND_ORIGIN` is the public web origin. Keep the `STATE`, `COMPUTER` and `BROWSER` bindings, SQLite migrations and compatibility flags aligned with the Worker.                  |
| `.env.hosted`                         | Worker secrets passed by `deploy:api`. `RALLY_DATA_KEY` must encode 32 random bytes as 64 hexadecimal characters.                                                                                                                      |
| Worker and Vercel production function | Set the same independent `RALLY_SHELL_KEY` in the Worker secret file and Vercel production environment. This signs internal terminal requests.                                                                                         |
| Worker feature settings               | `RALLY_DEMO` controls sample features and simulated app submissions. `RALLY_PUBLIC_WEB` separately enables public page reads in the hosted private browser. `LOCAL_SIMULATION` disables those reads for local Worker simulation.       |
| Optional model settings               | Store `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` privately. Choose allowed model names with `OPENAI_PRIMARY`, `ANTHROPIC_PRIMARY`, `OPENAI_BACKUP` and `ANTHROPIC_BACKUP`.                                                               |
| Optional personal apps                | `COMPOSIO_API_KEY` and, where needed, `COMPOSIO_AUTH_CONFIGS`. Review [app permissions and scopes](APPS.md).                                                                                                                           |
| Local Node only                       | The ignored `.env.rally` file can supply optional provider settings, `RALLY_PORT`, `RALLY_CHROME_PATH` and `RALLY_LIVE_WEB`. A local reverse proxy can specify `RALLY_PUBLIC_ORIGIN`. The local static reader also requires live mode. |
| Host check                            | `OPENSSL` can select an alternate executable if the system OpenSSL lacks hybrid group support.                                                                                                                                         |

For a different deployment, update the two origins, the Worker destinations in [vercel.json](vercel.json) and the terminal broker’s [redemption URL](cloud/shell/private-terminal.mjs) together. The public website forwards a specific list of API routes. Register supported webhook callbacks directly on the Worker under `/hooks/telegram`, `/hooks/linq` or `/hooks/whatsapp`. See [channel settings and consent](CHANNELS.md). The Worker does not start Telegram polling or a Discord Gateway connection.

**Protect stored data.** Private conversation bodies, app action details and preferences use AES-256-GCM authenticated encryption. The server can decrypt these records. Shared posts, profile data, photos and attachments are stored separately from that encrypted content. Keep the data encryption secret stable and protect backups. Changing it without a migration makes prior private records unreadable.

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

[check-host.mjs](scripts/check-host.mjs) attempts a certificate-verified TLS 1.3 connection to each configured public hostname while offering only the hybrid `X25519MLKEM768` group. It separately requests anonymous state from both origins and checks for no-store responses, no signed-in member, an empty group list, open registration and demo mode. It then verifies anonymous computer and terminal requests and an unsigned broker request are refused.

A passing check establishes that those endpoints accepted the offered hybrid key exchange from that client at that time. It does not establish post-quantum authentication, every browser’s negotiated connection, the security of internal or provider links, end-to-end encryption or post-quantum protection of stored records. The check does not exercise a signed-in account, provider authorization, browser rendering or a terminal command.
