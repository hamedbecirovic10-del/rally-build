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

## Rally on a phone

The same web app opens a [mobile home screen](docs/mobile-home.png) on small screens. In **Chats**, tap a group to open it. Tap **+** beside the message field to start a plan, add a task, or save a decision. Tap the robot in the header for group memory, activity, chat pairing, and apps. **Plans** collects the current proposal from each group. **Tasks** lets you check off shared tasks across groups. Open **Settings** to change your photo, switch themes, or join with an invite.

On a private test server, set `RALLY_MOBILE_PREVIEW=1` in `.env.rally` and restart. Leave `RALLY_DEMO=1` enabled. Open the root URL to get a separate demo account per browser session, with five sample groups and a phone layout even on a laptop. To try the approval flow, tap **View plan → Set a private preference**, send `My max is €16`, then tap **Group chat → Ask Rally to replan**. Open **Settings → Sign out** to return to account setup. Signing out ends access to the demo account. The test data remains in the local database. Use sample information only.

Preview mode disables live providers, bots, and external page reads. For regular accounts and connected services, leave the preview setting off. On a phone, use a trusted HTTPS origin. A browser that supports **Add to Home Screen** can launch Rally in its own window. The server and network connection are still required.

## Memory map

Open **Memory map** from the connected dots in Chats, the **+** menu inside a chat, or the desktop sidebar. You can also load `/?memory=1`. Tap a topic circle to filter the list. Tap a dot or a list entry to read the original message. Drag the graph, pinch to zoom, or use the controls in the corner.

1. In phone preview mode, open **Summer trip**. In an older demo session, choose **Add a sample trip with 44 notes** to try this in a separate group.
2. Tap **Where do we meet for the ferry?**. The map shows the excerpts Rally would use and how much chat history they occupy. The decision near the start of the chat gives the meeting point under the blue clock at Pier 7 at 08:15.
3. Choose **Draft in group**. Review the question and send it. Tap **View memory** under the reply to inspect the specific sources, then try `@Rally What time again?`.
4. In your private agent chat, try `Remember I’m bringing a spare camera.` Check **Mine**, then **Group**. The private note stays out of the group map.

Rally detects shared topics automatically. You can also use `#ferry` or `[[North Pier]]` to connect messages. Search spans the indexed history, including notes too old for the current chat window. Each overview page shows up to 48 notes.

[See the graph](docs/memory-map.png) · [See the sources for a reply](docs/memory-sources.png) · [Read about retrieval, privacy and the benchmark](MEMORY.md)

## Meetups

Open **Meetups** from Chats, Plans, a conversation’s **+** menu, or the desktop sidebar. You can also load `/?meetups=1`. Each group can run several meetups alongside its regular chat proposal. Invite friends to your group first. Everyone uses their own account and sees updates while Rally is open.

In the private phone preview, choose **Try with sample friends** to create **The regulars**. Four fictional members supply simulated replies there. Your own choices use the same server and storage as a regular group. No one outside Rally receives anything.

- **I’m in if…** Pick a shared activity, a time window and optionally a second stop. Each person privately gives their arrival, departure and spending limit, or passes. Rally checks the group’s saved private limits and proposes the earliest slot that fits everyone. Leave at least five minutes before the extra stop. Everyone approves the shared activity and chooses individually whether to stay. In the demo, try Mia’s birthday with €0, then change your arrival to 19:45. Arriving at 19:35 with €20 lets you join both parts.
- **Quiet Invites** Pick a friend, activity, date and window. Only reciprocal choices for the same activity and date with at least 30 minutes in common show a time to both people. Both accept to confirm. Replacing or withdrawing an invite clears the match. In the demo, try coffee with Mia tomorrow from 15:00 to 17:00.
- **Take Turns Traveling** Suggest meeting spots and enter your private one-way estimates in minutes. After outings, log actual one-way travel. For each candidate, Rally adds its estimate to each person’s last three logged trips, minimizes the highest total, then breaks ties by combined time. It compares the same people across every spot and needs two or more people with complete estimates. Select **Plan here** to use the suggestion. In the demo, log a 120-minute trip to see the pick change.
- **Minimum Turnout** Set a time and minimum number of participants. Each person counts once. Try **Count me in** on Game night to supply the third yes. Withdrawing below the minimum reopens the plan.

Meetups use the displayed server time zone, whole euros and user-entered information. Check calendar availability, travel, prices and opening hours yourself. No booking or calendar invitation is sent. Joining a group or changing a saved private limit resets that group’s meetup votes. Editing an outing reply resets the votes for that outing. Regular meeting and dinner proposals keep their original unanimous approval rule.

Meetup records are encrypted with the local server key. The server computes matches and suggestions. Group members see meetup details, applicable counts and suggested spots. They cannot read someone else’s private replies, travel logs or unmatched interests through the group view. In a small group they may still infer details from the outcomes. Closing a meetup removes it, and quiet invites disappear after their window closes. Expired invites are pruned on the next meetup update.

[See the Meetups screen](docs/meetups.png)

## A 90-second walkthrough

[Download the 63-second screen recording](docs/walkthrough.mp4) · [See the mobile view](docs/phone.png)

The recording uses separate signed-in browser sessions and labeled synthetic chat messages. The second account votes from a phone-sized viewport. The video follows the presenter’s screen.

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
- Each vote belongs to one exact proposal. All current Rally members must approve. New constraints, roster changes, calendar consent changes or a replacement proposal invalidate prior approval. Approvals record agreement only. There is no booking, invite-sending or other external write tool for the agent.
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
| Group chat | [Telegram, Discord and optional WhatsApp Business Groups](CHANNELS.md) use provider-specific pairing, deduplication and mention handling. Discord can import permitted history. Earlier Telegram and WhatsApp history is unavailable. Attachments are stored with room access checks and size limits. Media contents are not transcribed or analyzed. |
| Account apps | [Composio](APPS.md) offers the account catalog. Only three read operations are implemented. Calendar free/busy needs room-specific consent. Gmail unread and GitHub issue counts are private. Other connections have no execution permission. |
| Browser | An isolated Chrome process renders the sample with networking and scripts disabled. The activity panel shows inspection steps and a matching screenshot. Other public pages require both `RALLY_DEMO=0` and `RALLY_LIVE_WEB=1`. The restricted static reader supports text and [specific menu markup](APPS.md). There is no remote desktop control. |

## Storage and trust

This is a local hackathon build. The Node service binds to loopback by default. For off-device use, a trusted HTTPS reverse proxy must preserve the Host header and match `RALLY_PUBLIC_ORIGIN`. The Codex Cloud preview launcher supplies `CODEX_PREVIEW_HOST` and `PORT` to listen on the preview interface and accept that specific HTTPS origin. Limit access to the intended participants. Registration is open, and email ownership is unverified. A public deployment needs stronger access and operational controls.

SQLite state and the local encryption key live in `.rally-data/`. Private messages, private memory excerpts and preferences use authenticated encryption with the key on the same host. Trust the server operator and secure backups. Private chat is separate from other members. When configured, providers may receive ordinary private questions and selected private and group excerpts to generate a private reply. Recognized private constraints, share instructions and app-count results stay out of model context. Group model calls see shared context only. A changed proposal may allow people to infer that a constraint changed, especially in small groups.

## Verify and reset

```sh
npm test
npm run onboarding
npm run rehearse
npm run mobile
npm run meetups
npm run memory
```

Run browser checks after the web build. Each starts a temporary local server with a separate database. Onboarding checks registration, invitations, theme persistence and private consent. Rehearsal runs the walkthrough using two browser contexts. The mobile check exercises touch controls, guest setup, photos, group and private drafts, planning and task management across phone sizes. The Meetups check covers all four flows, including two separate sessions with live updates. Screenshots go to the ignored `qa/` directory. For a silent recording, install the Playwright video helper with `npx playwright-core install ffmpeg` and run `npm run rehearse -- --record`.

Tests exercise real local storage, HTTP and Chrome. Chat networks, model responses and app APIs use controlled test fixtures. Verify live account permissions separately.

The memory check covers touch and zoom, the original message behind a graph node, question previews, group and private drafts, post-reply sources, and the sample trip flow for older demo sessions.

To replay quickly, create a new group. To reset **all local accounts and rooms**, disconnect any connected apps first, then run these commands in a second terminal.

```sh
npm run stop
npm run reset
npm start
```

Reset moves the old database and key to an ignored `.rally-backup-*` directory. It leaves environment settings and browser appearance preferences intact.

## Source map

Hamed and Mate's Rally project starts with an empty Git history and an npm setup commit. The original implementation for this repository is in [web](web) for React, CSS and pixel characters, [service](service) for access control, storage, reasoning, scheduling, browser inspection and adapters, and [test](test) for automated checks and rehearsal. The lockfile records third-party packages, which retain their own licenses.
