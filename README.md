# Rally

**One plan. Everyone considered.** Hamed and Mate's group assistant puts a shared conversation and a private agent in the same room. Give Rally a spending limit in private. When the team asks for a plan, everyone can see the proposal, public evidence and votes. The private limit, author and explanation stay out of the shared answer.

![Rally showing a sample plan, the messages behind it and a snapshot of the menu](docs/plan.png)

## Run locally

Install Node.js 24 or newer, npm and Google Chrome. Start from the repository directory. The default demo needs no API keys.

```sh
npm ci
npm run build
npm start
```

Open [Rally](http://127.0.0.1:8787). Create an account and choose **New group**. For a second participant on the same laptop, choose **Invite people**, generate a link and open it in a different browser profile. Create a separate account and confirm **Join group**. Each link works once and expires in 24 hours. An invite to a loopback address works only on that computer.

The sun or moon in the header changes appearance. New browsers start in dark mode. Each browser remembers its own choice across reloads and tabs.

## Make your group your own

- Select your name or photo at the bottom of the sidebar. On a phone, open the navigation menu first. Select **Choose photo**, crop by dragging or using the arrow keys, adjust zoom and select **Save photo**. For a group picture, the owner selects the group name at the top and **Edit group photo**.
- JPEG, PNG and WebP files up to 15 MB and 48 megapixels are accepted. The browser sends the cropped square only. Rally re-encodes the image to a JPEG up to 256 pixels across and drops embedded metadata. Photos are visible to signed-in members sharing the corresponding group. Your personal photo follows you across groups. Use **Remove photo** to restore the default.
- Search groups by name. The sidebar preview always comes from a public message. Reply with the curved arrow. Selecting the quote jumps back to its source. The room’s pixel character sets the accent for messages, mentions and controls. It hops while Rally is working unless your device requests reduced motion. Private work stays out of the group activity indicator.
- Select **Apps** in the sidebar or **Connected apps** in the agent panel. Use the search field or filter by category. Open the **connected** count, choose an app and use **Add another account**. Use the pencil to label the account and **Manage** to set a default or disconnect a single account. Choose a supported connection and select **Ask privately** to try its example. Connecting an app never signs another member into your account. See [app setup](APPS.md) and [chat pairing](CHANNELS.md).

![The live app directory on a test account with no connected apps](docs/apps.png)

## Review a connected action

Open **Try a sample → Preview an email** to try it without a mailbox. Rally opens a private Gmail card. Choose **Edit** to change the sender or add Cc and Bcc, then **Review changes**. **Simulate send** records the decision locally. You can also use **+ → App actions** in either composer, or type `Email mate@example.test from Work subject Rehearsal saying Can we run the demo at 18:30?` in private chat.

Each action requires a separate private approval. The six supported submissions are Gmail and Outlook emails, Slack posts, GitHub issues, Todoist tasks and private Google Calendar events. For the calendar option, choose **Save to calendar** on a unanimously approved plan. There are no guests. Live submissions require server configuration and a fresh review. See [permissions, examples and provider setup](APPS.md).

[Multiple accounts](docs/accounts.png) · [Mobile account list](docs/accounts-mobile.png) · [Calendar approval](docs/calendar.png)

![A private email preview in demo mode](docs/approval.png)

## A 90-second walkthrough

[Download the 80-second screen recording](docs/walkthrough.mp4) · [See the mobile view](docs/phone.png)

The recording uses separate signed-in browser sessions and labeled synthetic chat messages. The second account votes from a phone-sized viewport. The video follows the presenter’s screen. It also shows a private calendar save and a sample email, both simulated in the browser.

Prepare two groups named **Friday dinner** and **Launch crew**. Join a second member to Friday dinner before presenting. The example runs without any connected calendars. Times refer to the server's time zone.

| Time | Show the audience |
| --- | --- |
| 0–12s | In Friday dinner choose **Try a sample**, **Share a restaurant link**, then **Add a group budget**. Hamed's Telegram link and Mate's Discord message are labeled samples. Rally stays quiet. |
| 12–25s | Choose **Ask Rally to plan dinner**. Open **Evidence & sources** and the browser snapshot. Chrome read the fictional Ember menu. The €18 set menu fits 18:00–19:00, a €20 public budget and a 20:00 deadline. Nothing is booked. |
| 25–40s | In **Private agent chat** enter `My max is €16. Please keep this private.` Return to **Group chat** and send `@Rally replan`. The €15 early menu fits. The public budget is still €20. Show the other browser's view. |
| 40–58s | Choose **Try a sample → Request a later time** and send `@Rally replan`. The 18:00 start no longer works. Review 18:30–19:30 and vote in both accounts. |
| 58–70s | Choose **Introduce a conflict** from the sample panel and send `@Rally replan`. Previous votes have expired. A 19:30 arrival leaves just 30 minutes for a 60-minute dinner. |
| 70–90s | In Launch crew choose **Start a hackathon checklist** from the sample panel. Check off a task. Send `@Rally remember Mate presents first`, then `@Rally find 30 minutes tomorrow for a pitch rehearsal`. Review the new proposal. No invite is sent. |

For a real group chat rehearsal, follow [Pairing chats](CHANNELS.md). Start with Telegram polling, pair a consenting group and post `https://menu.rally.example/ember`. Add the public budget in the browser or a second paired Discord channel. Mention the actual bot using the platform's picker. The link still selects a labeled offline menu. Channel replies go only to the requesting chat. A shared room lets members see messages and ask questions across paired surfaces. It does not broadcast every message to every service.

## How Rally makes decisions

- Each account has its own password and session. A room has an agent identity, members, messages, tasks, decisions, activity and one active proposal. Members may invite people. Only the owner can issue a platform-specific pairing code, which lasts ten minutes. The external chat must also authorize pairing.
- In the app, share a fact with `Tell everyone I can make 7`. A less specific request like `Tell them I can make 7 because of work` opens a private preview. Review the exact text. **Keep private** cancels. Pending shares expire after ten minutes.
- Set a private limit with `My max is €18` or `I am unavailable before 18:30`. A private limit stays in that room until replaced or removed with `Clear my limits`. Use explicit 24-hour times such as `09:00`. Bare numbers such as `7` use evening shorthand. Public scheduling statements are also room-wide, so use a separate group for an unrelated schedule.
- Public messages and private member limits are checked in code. The solver rejects invalid prices, time windows, overlaps and incomplete connected calendar responses. It picks the earliest eligible start, breaking ties in menu order. A meeting searches tomorrow in 15-minute increments from 09:00 to 21:00. Members without a connected calendar contribute stated limits only. The sample dinner uses a minimum party size of two.
- Each vote belongs to one exact proposal. All current Rally members must approve. New constraints, roster changes, changes in verified calendar connections or a replacement proposal invalidate prior approval. The vote records agreement only. Saving a private event or sending a message requires an additional, account-specific review. Rally has no venue booking or calendar invitation action.
- Try `@Rally add task Check projector audio`, `@Rally decisions` or `@Rally checklist`. The panel keeps source links. With a configured model, ask an open-ended question or request a draft based on the discussion. Without a model, Rally can still recap recent messages, manage tasks and decisions and plan offline.

![Rally in light mode with a pitch rehearsal and checklist](docs/meeting.png)

## Optional connections

```sh
cp -n .env.example .env.rally
```

Edit the ignored file and restart the process after changes. Keep credentials on the server. No keys are included. A configured chat adapter or provider can communicate externally even while sample mode is enabled. Leave keys empty for an offline presentation.

| Capability | Implementation and boundaries |
| --- | --- |
| Direct models | Supply either or both of `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. The defaults try `gpt-4.1-mini`, `claude-haiku-4-5`, `gpt-5-mini` and `claude-sonnet-4-6` in order. Change names in the example file to match the models your accounts can access. Missing providers are skipped. A failed route cools down for 25 seconds. Each attempt has up to 3 seconds, or 1.9 seconds for extraction. Empty, partial or invalid results fall through to the next route, then a local response. A provider refusal is respected. |
| Group chat | [Telegram, Discord, iMessage via Linq and optional WhatsApp Business Groups](CHANNELS.md) use provider-specific pairing, deduplication and mention handling. Discord and Linq can import permitted history. Earlier Telegram and WhatsApp history is unavailable. Attachments are stored with room access checks and size limits. Media contents are not transcribed or analyzed. |
| Account apps | [Composio](APPS.md) offers the account catalog. Each connection follows its owner into future groups. The planner checks all connected primary calendars for a common time. The default connector account applies to individual requests. Gmail unread counts, GitHub issue counts and supported read-only lists stay in the requester’s private chat. A connected app may have no compatible lists. |
| Browser | An isolated Chrome process renders the sample with networking and scripts disabled. The activity panel shows inspection steps and a matching screenshot. Other public pages require both `RALLY_DEMO=0` and `RALLY_LIVE_WEB=1`. The restricted static reader supports text and [specific menu markup](APPS.md). There is no remote desktop control. |

## Storage and trust

This is a local hackathon build. The Node service binds to loopback. For off-device use, a trusted HTTPS reverse proxy must preserve the Host header and match `RALLY_PUBLIC_ORIGIN`. Limit access to the intended participants. Registration is open, and email ownership is unverified. A public deployment needs stronger access and operational controls.

SQLite state and the local encryption key live in `.rally-data/`. Private messages, action drafts, receipts and preferences use authenticated encryption with the key on the same host. Trust the server operator and secure backups. Private chat is separate from other members. When configured, providers may receive ordinary private questions and recent private conversation to generate a reply. Recognized private constraints, share instructions and personal app results stay out of model context. When choosing a private list, a configured model can see the public app identifier, collection type and eligible tool names. Group model calls see shared context only. A changed proposal may allow people to infer that a constraint changed, especially in small groups.

## Verify and reset

```sh
npm test
npm run onboarding
npm run messaging
npm run approvals
npm run rehearse
```

Run browser checks after the web build. They start temporary local servers with separate databases. Onboarding checks registration, invitations, theme persistence and private consent. Messaging exercises photo uploads, replies, app discovery, chat pairing instructions and a simulated provider authorization flow. The approvals suite tests multiple accounts, a simulated calendar save, changing mailboxes and a mocked send. Rehearsal runs the walkthrough using two browser contexts. Screenshots go to the ignored `qa/` directory. For a silent recording, install the Playwright video helper with `npx playwright-core install ffmpeg` and run `npm run rehearse -- --record`.

Tests exercise real local storage, HTTP and Chrome. Chat networks, model responses and app APIs use controlled test fixtures. Verify live account permissions separately.

To replay quickly, create a new group. To reset **all local accounts and rooms**, disconnect any connected apps first, then run these commands in a second terminal.

```sh
npm run stop
npm run reset
npm start
```

Reset moves the old database and key to an ignored `.rally-backup-*` directory. It leaves environment settings and browser appearance preferences intact.

## Source map

Hamed and Mate's Rally project starts with an empty Git history and an npm setup commit. The original implementation for this repository is in [web](web) for React, CSS and pixel characters, [service](service) for access control, storage, reasoning, scheduling, browser inspection and adapters, and [test](test) for automated checks and rehearsal. The lockfile records third-party packages, which retain their own licenses. The [Composio toolkit directory](https://docs.composio.dev/reference/api-reference/toolkits/getToolkits) supplies product names, categories and identifiers for offline discovery. Toolkit logos come from the Composio logo service and identify their respective products. See [app sources and limits](APPS.md).
