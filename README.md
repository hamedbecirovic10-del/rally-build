# Rally

**One plan. Everyone considered.** Hamed and Mate's group assistant puts a shared conversation and a private agent in the same room. Give Rally a spending limit in private. When the team asks for a plan, everyone can see the proposal, public evidence and votes. The private limit, author and explanation stay out of the shared answer.

![Rally showing a sample plan, the messages behind it and a snapshot of the menu](docs/plan.png)

## Try the interactive tour

On the [landing page](https://rally.empyre.site), pick any bot below the sunset. You can also use Tab, the arrow keys, Enter and Escape. Follow its speech bubble to a sample. Try an arrival of 18:30 and a budget of €14, then increase it to €16. Follow a task to its source, approve a simulated draft or switch the computer preview to Terminal. The tour uses local examples and never sends a message or provisions a session. Click the orange bot under the moon to bring back the crew.

[Landing page](docs/landing.png) · [Desktop signup](docs/signup.png) · [Mobile signup](docs/signup-mobile.png)

## Use the hosted app

[Create an account](https://rally.empyre.site/?start) with a display name, email and password or [sign in](https://rally.empyre.site/?login). No registration code is required. Public signup starts with an empty workspace. Create your own group or choose **Join with invite** to enter a member code. Following an invitation link lets a new user join that group during registration. Choose **Skip invite** to register independently.

Use **Invite people** to give each participant a separate invitation. Each invitation works once and expires in 24 hours. Rally verifies passwords with scrypt. Email addresses are unverified and Google sign-in is unavailable. See [hosting, access and releases](HOSTING.md).

**The hosted app runs in demo mode.** Approved app submissions are simulated. Configured model calls, account connections, personal lookups, chat integrations and the hosted computer can still use real services. For a walkthrough without external connections, use the local setup below.

## Run locally

Install Node.js 24 or newer, npm and Google Chrome. Start from the repository directory. The default local demo needs no provider credentials. It has its own accounts and rooms.

```sh
npm ci
npm run build
npm start
```

Open [local Rally](http://127.0.0.1:8787). Choose **Start now**, create an account and choose **New group**. Local registration is open. For a second participant on the same laptop, choose **Invite people**, generate a link and open it in a different browser profile. Create a separate account and confirm **Join group**. Each link works once and expires in 24 hours. An invite to a loopback address works only on that computer.

The sun or moon in the header changes appearance. New browsers start in dark mode. Each browser remembers its own choice across reloads and tabs.

## Make your group your own

- Select your name or photo at the bottom of the sidebar. On a phone, open the navigation menu first. Select **Choose photo**, crop by dragging or using the arrow keys, adjust zoom and select **Save photo**. For a group picture, the owner selects the group name at the top and **Edit group photo**.
- JPEG, PNG and WebP files up to 15 MB and 48 megapixels are accepted. The browser sends the cropped square only. Rally removes embedded metadata and stores a square JPEG up to 256 pixels across locally or 512 pixels on the hosted app. Photos are visible to signed-in members sharing the corresponding group. Your personal photo follows you across groups. Use **Remove photo** to restore the default.
- Search groups by name. The sidebar preview always comes from a public message. Reply with the curved arrow. Selecting the quote jumps back to its source. The room’s pixel character sets the accent for messages, mentions and controls. It hops while Rally is working unless your device requests reduced motion. Private work stays out of the group activity indicator.
- Select **Apps** in the sidebar or **Connected apps** in the agent panel. Use the search field or filter by category. Open the **connected** count, choose an app and use **Add another account**. Use the pencil to label the account and **Manage** to set a default or disconnect a single account. Choose a supported connection and select **Ask privately** to try its example. Connecting an app never signs another member into your account. See [app setup](APPS.md) and [chat pairing](CHANNELS.md).

![The live app directory on a test account with no connected apps](docs/apps.png)

## Review a connected action

Open **Try a sample → Preview an email** to try it without a mailbox. Rally opens a private Gmail card. Choose **Edit** to change the sender or add Cc and Bcc, then **Review changes**. **Simulate send** records the decision in the current Rally instance. You can also use **+ → App actions** in either composer, or type `Email mate@example.test from Work subject Rehearsal saying Can we run the demo at 18:30?` in private chat.

Each action requires a separate private approval. The six supported submissions are Gmail and Outlook emails, Slack posts, GitHub issues, Todoist tasks and private Google Calendar events. For the calendar option, choose **Save to calendar** on a unanimously approved plan. There are no guests. Live submissions require server configuration and a fresh review. See [permissions, examples and provider setup](APPS.md).

[Multiple accounts](docs/accounts.png) · [Mobile account list](docs/accounts-mobile.png) · [Calendar approval](docs/calendar.png)

![A private email preview in demo mode](docs/approval.png)

## A 90-second walkthrough

[Download the 80-second screen recording](docs/walkthrough.mp4) · [See the mobile view](docs/phone.png)

The recording uses separate signed-in browser sessions and labeled synthetic chat messages. The second account votes from a phone-sized viewport. The video follows the presenter’s screen. It also shows a private calendar save and a sample email, both simulated by Rally.

Prepare two groups named **Friday dinner** and **Launch crew**. Join a second member to Friday dinner before presenting. The example runs without any connected calendars. Times refer to the server's time zone.

| Time   | Show the audience                                                                                                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0–12s  | In Friday dinner choose **Try a sample**, **Share a restaurant link**, then **Add a group budget**. Hamed's Telegram link and Mate's Discord message are labeled samples. Rally stays quiet.                                                         |
| 12–25s | Choose **Ask Rally to plan dinner**. Open **Evidence & sources** and the browser snapshot. Chrome read the fictional Ember menu. The €18 set menu fits 18:00–19:00, a €20 public budget and a 20:00 deadline. Nothing is booked.                     |
| 25–40s | In **Private agent chat** enter `My max is €16. Please keep this private.` Return to **Group chat** and send `@Rally replan`. The €15 early menu fits. The public budget is still €20. Show the other browser's view.                                |
| 40–58s | Choose **Try a sample → Request a later time** and send `@Rally replan`. The 18:00 start no longer works. Review 18:30–19:30 and vote in both accounts.                                                                                              |
| 58–70s | Choose **Introduce a conflict** from the sample panel and send `@Rally replan`. Previous votes have expired. A 19:30 arrival leaves just 30 minutes for a 60-minute dinner.                                                                          |
| 70–90s | In Launch crew choose **Start a hackathon checklist** from the sample panel. Check off a task. Send `@Rally remember Mate presents first`, then `@Rally find 30 minutes tomorrow for a pitch rehearsal`. Review the new proposal. No invite is sent. |

For a local group chat rehearsal with connected services, follow [Pairing chats](CHANNELS.md). Start with Telegram polling, pair a consenting group and post `https://menu.rally.example/ember`. Add the public budget in the browser or a second paired Discord channel. Mention the actual bot using the platform's picker. The link still selects a labeled offline menu. Channel replies go only to the requesting chat. A shared room lets members see messages and ask questions across paired surfaces. It does not broadcast every message to every service.

## How Rally makes decisions

- Each account has its own password and session. A room has an agent identity, members, messages, tasks, decisions, activity and one active proposal. Members may invite people. Only the owner can issue a platform-specific pairing code, which lasts ten minutes. The external chat must also authorize pairing.
- In the app, share a fact with `Tell everyone I can make 7`. A less specific request like `Tell them I can make 7 because of work` opens a private preview. Review the exact text. **Keep private** cancels. Pending shares expire after ten minutes.
- Set a private limit with `My max is €18` or `I am unavailable before 18:30`. A private limit stays in that room until replaced or removed with `Clear my limits`. Use explicit 24-hour times such as `09:00`. Bare numbers such as `7` use evening shorthand. Public scheduling statements are also room-wide, so use a separate group for an unrelated schedule.
- Public messages and private member limits are checked in code. The solver rejects invalid prices, time windows, overlaps and incomplete connected calendar responses. It picks the earliest eligible start, breaking ties in menu order. A meeting searches tomorrow in 15-minute increments from 09:00 to 21:00. Members without a connected calendar contribute stated limits only. The sample dinner uses a minimum party size of two.
- Each vote belongs to one exact proposal. All current Rally members must approve. New constraints, roster changes, changes in verified calendar connections or a replacement proposal invalidate prior approval. The vote records agreement only. Saving a private event or sending a message requires an additional, account-specific review. Rally has no venue booking or calendar invitation action.
- Try `@Rally add task Check projector audio`, `@Rally decisions` or `@Rally checklist`. The panel keeps source links. With a configured model, ask an open-ended question or request a draft based on the discussion. Without a model, Rally can still find relevant older messages, recap their sources, manage tasks and decisions and plan with the sample menu.

![Rally in light mode with a pitch rehearsal and checklist](docs/meeting.png)

## What the agent can recall

Ask `@Rally Who agreed to test the projector?` or reply to a past message and ask what changed. For each question, Rally looks up recent and older sources in the room. It follows replies, task and decision sources, repeated links, hashtags and references such as `[[Launch]]`. It ranks those sources and removes duplicates. These temporary notes are for the agent only. They are discarded after the request and do not create another copy of the conversation.

A group answer uses shared sources. A private question can also use your own conversation in that room. Configured models can receive ordinary private questions and selected history. Recognized private limits, consent instructions, personal app results and action cards stay out of that history. Planning applies private limits in code. A changed proposal may still let someone infer that a constraint changed, especially in small groups.

## My computer

Open **My computer** in the agent panel. The **Chrome** tab displays a private page snapshot with scroll, refresh and back controls. Local Chrome supports the sample menu. Hosted Chrome can also display eligible static HTTPS pages when public reading is enabled. The **Terminal** tab runs individual Bash commands in a separate, temporary Linux sandbox on the hosted app. It has no network access and expires within five minutes. Neither tab provides a full graphical desktop. Keep sensitive URLs, passwords and credentials out of both.

The shared dinner demonstration uses a separate browser for menu evidence. Other members do not see your private computer frames or terminal output. See [computer limits and privacy](HOSTING.md#private-computer).

## Optional connections

For the local server, start with the example configuration.

```sh
cp -n .env.example .env.rally
```

Edit the ignored copy and restart the local process after changes. Keep credentials on the server. Leave optional providers unconfigured for an offline presentation.

- **Models** — Rally can call OpenAI and Anthropic directly. It tries the configured primary models first, then backups. Failed routes cool down for 25 seconds. Each attempt has up to 6.5 seconds, or 2.6 seconds for extracting public constraints. A refusal stops the chain. See [model configuration](HOSTING.md#models-and-context).
- **Group chats** — Follow [chat pairing](CHANNELS.md). The hosted Worker accepts Telegram, Linq and WhatsApp webhooks when configured. Telegram polling and the Discord Gateway run on the local Node server. Attachments have room access checks and size limits. Media contents are not transcribed or analyzed.
- **Account apps** — [Composio connections](APPS.md) follow their owner across groups. The planner checks every linked primary Google Calendar for shared availability. Personal counts and eligible list names stay in your private chat. A toolkit listing alone does not guarantee a supported action.
- **Web research** — The local agent has a separate [restricted static reader](APPS.md#menu-evidence) for public pages when live mode and local web access are enabled. The hosted group planner supports the fictional menu only.

## Storage and trust

The local Node service listens on loopback. Its SQLite database and encryption material live in `.rally-data/`. The hosted app uses a separate Cloudflare Durable Object with SQLite. Private messages, preferences and action details use authenticated encryption. Rally can decrypt records to serve members, so the server operator and protected backups are part of the trust boundary. [Hosting details](HOSTING.md) cover external providers, private sessions and transport checks.

## Verify and reset

```sh
npm test
npm run landing
npm run auth
npm run onboarding
npm run messaging
npm run computer
npm run approvals
npm run rehearse
```

Run browser checks after the web build. They start temporary local servers with separate databases. The landing check exercises the five bot buttons, keyboard controls, simulated examples and mobile signup link while blocking writes. The auth check covers registration without a code, private group access and returning users in the desktop and phone layouts. Onboarding checks registration, invitations, theme persistence and private consent. Messaging exercises photo uploads, replies, app discovery, chat pairing instructions and a simulated provider authorization flow. The computer check uses local Chrome, the sample page and a simulated terminal. The approvals suite tests multiple accounts, a simulated calendar save, changing mailboxes and a mocked send. Rehearsal runs the walkthrough using two browser contexts. Screenshots go to the ignored `qa/` directory. For a silent recording, install the Playwright video helper with `npx playwright-core install ffmpeg` and run `npm run rehearse -- --record`.

Tests exercise real local storage, HTTP and Chrome. Chat networks, model responses and app APIs use controlled test fixtures. Verify live account permissions separately.

To replay quickly, create a new group. To reset **all local accounts and rooms**, disconnect any connected apps first, then run these commands in a second terminal.

```sh
npm run stop
npm run reset
npm start
```

Reset archives the previous database and encryption material together in an ignored `.rally-backup-*` directory. Protect that backup. Reset leaves hosted accounts, environment settings and browser appearance preferences intact.

## Deploy

Releases are manual. A Git push leaves the hosted app unchanged. Follow the [hosting setup](HOSTING.md#configuration) before running `npm run deploy:api`, `npm run deploy:web` and `npm run check:host` in order. The [host check](HOSTING.md#what-the-host-check-proves) covers anonymous access and a hybrid TLS handshake at both public endpoints.

## Source map

[web](web) contains React components, styling and the pixel characters. [service](service) holds shared account, planning and reasoning code alongside the local server. [cloud](cloud) contains the hosted Worker, Durable Objects and terminal function. [test](test) contains automated checks and rehearsal scripts. The [Composio toolkit directory](https://docs.composio.dev/reference/api-reference/toolkits/getToolkits) supplies product names, categories and identifiers. The 2,575 bundled [product marks](web/public/assets/logos/ATTRIBUTION.md) identify their respective services. Third-party packages retain their own licenses.
