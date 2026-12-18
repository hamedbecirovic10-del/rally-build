# Rally

**A group assistant that can keep a confidence.** Hamed and Mate built Rally for teams and friends who share a chat but have different constraints. A teammate can ask privately for help, the group can work from one history, and everyone can review exactly what leaves the room.

[Try a private vote](https://rally.empyre.site/#vote) · [Create a group](https://rally.empyre.site/?start) · [Run locally](#run-locally) · [Hosting and security](HOSTING.md)

## See what changes when one person says no

**In the browser** — [Open the sample vote](https://rally.empyre.site/#vote) while signed out. Two teammates prefer slides. Uncheck **Slides**. Rally switches to **Live build**, the only format everyone accepts. Uncheck **Live build** too. No option wins. The example runs the [same selection rule](service/common-choice.mjs) as a real group, with two synthetic teammates and no network writes.

**In a new account** — Choose **Try a sample sprint**, mark a task done and send `@Rally catch me up`. Then try `@Rally find 30 minutes tomorrow for a pitch rehearsal`. Check the details before voting. No one gets a calendar invite.

**From a checkout** — Use Node.js 24 or newer. No browser, accounts or API keys are needed for this check.

```sh
npm ci
npm run judge
```

[This rehearsal](test/judge-check.mjs) starts the real HTTP service on loopback with temporary SQLite storage. Three independent sessions match two people for coffee, turn chat into tasks, vote, approve a rehearsal time and change it privately. It fails if the old approvals survive, a private reason appears in the shared response, an untagged message gets an answer or another room becomes accessible. It uses synthetic inputs and deterministic local responses. It deletes its temporary database on exit.

![A team preparing a launch in Rally with a shared checklist, a decision and a time proposal](docs/meeting.png)

## Follow one message through Rally

| Try this | What happens | Implementation and evidence |
| --- | --- | --- |
| Send `@Rally catch me up` after a decision and a time change | Rally prioritizes the current proposal and unfinished work. English and German catch-ups also work offline. | [Briefing](service/briefing.mjs) · [Context tests](test/context.test.mjs) |
| Drop a spec into the group, then reply to it with `@Rally what changed?` | Untagged messages stay quiet. Rally loads the attachment from the original message after checking membership. | [Message routing](service/workspace.mjs) · [File checks](service/files.mjs) · [Hosted isolation tests](test/hosted-api.test.mjs) |
| Write `@Rally create a checklist: Test audio; Record the pitch; Upload the build` | Three tasks point back to a single source. Switch topics, then ask what the team decided last week. | [Context retrieval](service/context.mjs) · [Recall and task tests](test/context.test.mjs) |
| Ask privately, “Summarize my connected apps” | Your account supplies the eligible reads. Personal results stay in your private thread. | [App selection](service/app-context.mjs) · [Provider fixtures](test/app-context.test.mjs) |
| Tell Rally privately when you are unavailable, then find a rehearsal time together | Code checks the combined constraints. Changing a proposal invalidates earlier votes. | [Solver](service/choices.mjs) · [Two-member tests](test/product.test.mjs) |
| Open **My computer** from two accounts in the same room | Each member gets a separate Chrome session and a separate temporary terminal. | [Access checks](service/commands.mjs) · [Browser tests](test/computer.test.mjs) |

## From a call to a decision

A team is rehearsing a launch. One person writes “I’ll test the projector.” A second writes “I’ll prepare the slides.” Neither message triggers a reply.

1. Ask `@Rally extract action items`. Review the original messages, choose the commitments to keep, and add them to the shared checklist. Only the requester gets the review controls. Rally checks the selected sources again before writing. [Review screen](docs/commitments.png) · [Implementation](service/task-review.mjs)
2. Open the phone button in the header. Each caller chooses **Join**. Say “Rally, what do we still need for the presentation?” The group hears the reply. Ordinary conversation gets live captions for callers. Only requests addressed to Rally and their answers stay in group chat.
3. Type `@Rally choose Format: Live build | Slides | Recorded walkthrough` in group chat. Each member privately marks acceptable options and a favorite. After everyone votes, Rally chooses an option everyone accepts, using favorites and then list order to break ties. If nothing works, the group sees a conflict. [Voting screen](docs/choice.png) · [Decision rules](service/consensus.mjs)

![Two members talking to Rally with a live transcript beside the call. Synthetic speech in a hosted browser test.](docs/call.png)

Ballots are encrypted for each member. The group sees progress and the result. A membership change invalidates the round. A new round replaces the previous one. Small groups may still infer preferences from an outcome.

## Try the interactive tour

On the [landing page](https://rally.empyre.site), pick any bot below the sunset. You can also use Tab, the arrow keys, Enter and Escape. Follow its speech bubble to a sample. Try an arrival of 18:30 and a budget of €14, then increase it to €16. Follow a task to its source, approve a simulated draft or switch the computer preview to Terminal. The tour uses local examples and never sends a message or provisions a session. Click the orange bot under the moon to bring back the crew.

[Landing page](docs/landing.png) · [Desktop signup](docs/signup.png) · [Mobile signup](docs/signup-mobile.png)

## Use the hosted app

[Create an account](https://rally.empyre.site/?start) with a display name, email and password or [sign in](https://rally.empyre.site/?login). No registration code is required. Public signup starts with an empty workspace. In demo mode **Try a sample sprint** creates a group with three example tasks. You can also create your own group or choose **Join with invite** to enter a member code. Following an invitation link lets a new user join that group during registration. Choose **Skip invite** to register independently.

Any member can share a single-use link from **Invite people**. To bring in several people on the same link, the owner selects **Invite people → Link type → Multiple people**. Both kinds expire after 24 hours. **Revoke team link** prevents further joins. Rally verifies passwords with scrypt. Email addresses are unverified and Google sign-in is unavailable. See [hosting, access and releases](HOSTING.md).

**The hosted app runs in demo mode.** Approved app submissions are simulated. Configured model calls, account connections, personal lookups, chat integrations and the hosted computer can still use real services. For a walkthrough without external connections, use the local setup below.

## Run locally

Install Node.js 24 or newer, npm and Google Chrome. Start from the repository directory. The default local demo needs no provider credentials. It has its own accounts and rooms.

```sh
npm ci
npm run build
npm start
```

Open [local Rally](http://127.0.0.1:8787). Choose **Start now**, create an account and choose **New group**. Local registration is open. For a second participant on the same laptop, choose **Invite people**, generate a link and open it in a different browser profile. Create a separate account and confirm **Join group**. Use a fresh link for each person unless you selected **Multiple people**. An invite to a loopback address works only on that computer.

The sun or moon in the header changes appearance. New browsers start in dark mode. Each browser remembers its own choice across reloads and tabs.

## Make your group your own

- Everyone has a unique username of 3–24 letters, numbers or underscores. Choose one at signup or edit the assigned handle later. Open your sidebar name to edit your display name, handle and bio. Select a member’s avatar or name in chat or the member list to see their [group-visible profile](docs/profile.png). Email addresses are excluded. Imported participants have source labels and no linked Rally account.
- Select your photo at the bottom of the sidebar. On a phone, open the navigation menu first. Select **Choose photo**, crop by dragging or using the arrow keys, adjust zoom and select **Save photo**. For a group picture, the owner selects the group name at the top and **Edit group photo**.
- JPEG, PNG and WebP files up to 15 MB and 48 megapixels are accepted. The browser sends the cropped square only. Rally removes embedded metadata and stores a square JPEG up to 256 pixels across locally or 512 pixels on the hosted app. Photos are visible to signed-in members sharing the corresponding group. Your personal photo follows you across groups. Use **Remove photo** to restore the default.
- Search groups by name. The sidebar preview always comes from a public message. Reply with the curved arrow. Selecting the quote jumps back to its source. The room’s pixel character sets the accent for messages, mentions and controls. It hops while Rally is working unless your device requests reduced motion. Private work stays out of the group activity indicator.
- Select **Apps** in the sidebar or **Connected apps** in the agent panel. Use the search field or filter by category. Open the **connected** count, choose an app and use **Add another account**. Use the pencil to label the account and **Manage** to set a default or disconnect a single account. Choose a supported connection and select **Ask privately** to try its example. Connecting an app never signs another member into your account. See [app setup](APPS.md) and [chat pairing](CHANNELS.md).

![The live app directory on a test account with no connected apps](docs/apps.png)

## Review a connected action

Open **Try a sample → Preview an email** to try it without a mailbox. Rally opens a private Gmail card. Choose **Edit** to change the sender or add Cc and Bcc, then **Review changes**. **Simulate send** records the decision in the current Rally instance. You can also use **+ → App actions** in either composer, or type `Email mate@example.test from Work subject Rehearsal saying Can we run the demo at 18:30?` in private chat.

Each action requires a separate private approval. The six supported submissions are Gmail and Outlook emails, Slack posts, GitHub issues, Todoist tasks and private Google Calendar events. For the calendar option, choose **Save to calendar** on a unanimously approved plan. There are no guests. Live submissions require server configuration and a fresh review. See [permissions, examples and provider setup](APPS.md).

[Multiple accounts](docs/accounts.png) · [Mobile account list](docs/accounts-mobile.png) · [Calendar approval](docs/calendar.png)

![A private email preview in demo mode](docs/approval.png)

## Rally on a phone

The same web app opens a [mobile home screen](docs/mobile-home.png) on small screens. In **Chats**, tap a group to open it. Tap **+** beside the message field to start a plan, add a task, or save a decision. Tap the robot in the header for group memory, activity, chat pairing, and apps. **Plans** collects the current proposal from each group. **Tasks** lets you check off shared tasks across groups. Open **Settings** to change your photo, switch themes, or join with an invite.

For an isolated preview on your computer, stop the regular local process and run `RALLY_DEMO=1 RALLY_MOBILE_PREVIEW=1 npm start`. Leave `RALLY_PUBLIC_ORIGIN` unset. Open the root URL to get a separate demo account per browser session, with five sample groups and a phone layout even on a laptop. To try the approval flow, tap **View plan → Set a private preference**, send `My max is €16`, then tap **Group chat → Ask Rally to replan**. Open **Settings → Sign out** to return to account setup. Signing out ends access to the demo account. The synthetic data stays in a separate database under `.rally-data/preview/`. Use sample information only.

Preview mode disables live providers, bots, and external page reads. For regular accounts and connected services, leave the preview setting off. On a phone, use a trusted HTTPS origin. A browser that supports **Add to Home Screen** can launch Rally in its own window. The server and network connection are still required.

## Memory map in the local preview

The map is a diagnostic for synthetic examples. It is unavailable on the hosted site and in regular groups. On the local preview server, open **Memory map** from the connected dots in Chats, the **+** menu inside a chat, or the desktop sidebar. You can also load `/?memory=1`. Tap a topic circle to filter the list. Tap a dot or a list entry to read the original message. Drag the graph, pinch to zoom, or use the controls in the corner.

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

Meetups use the displayed server time zone, whole euros and user-entered information. Check calendar availability, travel, prices and opening hours yourself. No booking or calendar invitation is sent. Joining a group or changing a saved private limit resets that group’s meetup votes. Editing an outing reply resets the votes for that outing. A Quiet Invite needs fresh approval when either person changes a private limit. Other members’ changes leave the pair’s approvals intact. Regular meeting and dinner proposals keep their original unanimous approval rule.

Meetup records are encrypted by the server. The server computes matches and suggestions. Group members see meetup details, applicable counts and suggested spots. They cannot read someone else’s private replies, travel logs or unmatched interests through the group view. In a small group they may still infer details from the outcomes. Closing a meetup removes it, and quiet invites disappear after their window closes. Expired invites are pruned on the next meetup update.

[See the Meetups screen](docs/meetups.png)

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

![Sample plan and menu evidence](docs/plan.png)

## Keep working in the same chat

Each group has one continuous conversation. Scroll up to load older messages, then use the down arrow to catch up. The private view has a separate history for each member. The group never sees that private timeline.

- **Files** — Attach, drop or paste up to four files totaling 3 MiB. Ask about text, Markdown, code, CSV, PDF, JPEG, PNG or WebP. The server seals uploads for their audience. A model can receive the selected image or PDF, or up to 16,000 characters per text file. Reply to an earlier shared attachment to select it again.
- **Voice note** — With an empty composer, tap the speech bubble with sound bars. Record up to a minute, stop, listen, then send, discard or record again. The selected chat determines who can play it. Sending audio alone never runs a tool, transcribes the note or asks the assistant to answer. [Preview on a phone](docs/voice-note.png)
- **Dictate** — Tap the microphone to speak instead of typing. Insert the text at the cursor, review it and send it yourself. A group draft still needs a mention for Rally to answer.
- **Private call** — Select the colored waveform. The in-app OpenAI call uses your private assistant with shared context, your eligible app reads and your own private history. Review a proposed group post before sharing. A configured Mazed call opens in its own tab and can pass your chosen turns to the private assistant. [Private transcript](docs/private-call.png) · [Voice setup and limits](HOSTING.md#voice)
- **Group call** — Tap the phone in the group header and join. Start a request with “Rally” and pause at the end. Use the down arrow to minimize and the expand icon to return. Leaving clears your live captions. [Mobile call](docs/call-phone.png)
- **Research** — Try `@Rally look up train times from Berlin to Prague` or `@Rally find coworking in Seoul`. A short `@Rally ?` can pick up a recent question. Live search receives a minimized query and returns clickable citations. Check time-sensitive claims at the source. Search suggestions are separate from the scheduling solver.

## What the agent can recall

Ask `@Rally Who agreed to test the projector?` or reply to a past message and ask what changed. For each question, Rally looks up recent and older sources in the room. It follows replies, task and decision sources, repeated links, hashtags and references such as `[[Launch]]`. It ranks those sources and removes duplicates. The server uses a scoped [search index](MEMORY.md) to find candidates and checks them against the original records before including them. The agent’s working context is assembled for each turn. The diagnostic graph is restricted to seeded examples in the local preview.

A group answer uses shared sources. A private question can also use your own conversation in that room. Configured models can receive ordinary private questions and selected history. Recognized private limits, consent instructions, personal app results and action cards stay out of that history. Planning applies private limits in code. A changed proposal may still let someone infer that a constraint changed, especially in small groups.

## My computer

Open **My computer** in the agent panel. In **Chrome**, enter a public address such as `wikipedia.org`. Use **Links** to choose a destination by name and address. You can scroll, zoom, refresh and go back. This read-only view works with static HTML and text. Pages that require scripts, sign-ins or extra resources may appear incomplete. Use **Open live site in your browser** to run scripts and animations in a separate tab with your own browser session. Rally does not see or control that tab. Try **Open sample menu** offline.

Set `RALLY_PUBLIC_WEB=1` on the server to enable public reads, including in demo mode. In private chat, ask `Read https://www.wien.gv.at/ and summarize the main services` and open **My computer** to see the page. A group request uses a separate reader. Other members never receive your browser images or command output.

The hosted **Terminal** tab runs individual Bash commands in a separate, temporary Linux sandbox. Type `clear` to clear the display or `exit` to end your own sandbox. It has no network access and expires within five minutes. Keep sensitive URLs, passwords and credentials out of both tools. See [computer limits and privacy](HOSTING.md#private-computer).

## Optional connections

For the local server, start with the example configuration.

```sh
cp -n .env.example .env.rally
```

Edit the ignored copy and restart the local process after changes. Keep credentials on the server. Leave optional providers unconfigured for an offline presentation.

- **Models** — Rally can call OpenAI and Anthropic directly. It tries the configured primary models first, then backups. Failed routes cool down for 25 seconds. Each ordinary attempt has up to 12 seconds, or 4.2 seconds for extracting public constraints. A refusal stops the chain. See [model configuration](HOSTING.md#models-and-context).
- **Group chats** — Follow [chat pairing](CHANNELS.md). The hosted Worker accepts Telegram, Linq and WhatsApp webhooks when configured. Discord uses one Gateway connection per installation. Local Telegram supports polling. Imported attachments have room access checks and size limits. External media is stored when allowed and receives no automatic transcription.
- **Account apps** — [Composio connections](APPS.md) follow their owner across groups. The planner checks every linked primary Google Calendar for shared availability. Personal counts and eligible list names stay in your private chat. A toolkit listing alone does not guarantee a supported action.
- **Web research** — Enable public reads and cited research with `RALLY_PUBLIC_WEB=1`. See [menu verification](APPS.md#menu-evidence). The hosted group planner supports the fictional menu only.

## Storage and trust

The local Node service listens on loopback. Its SQLite database and encryption material live in `.rally-data/`. The hosted app uses a separate Cloudflare Durable Object with SQLite. Private messages, preferences and action details use authenticated encryption. Rally can decrypt records to serve members, so the server operator and protected backups are part of the trust boundary. [Hosting details](HOSTING.md) cover external providers, private sessions and transport checks.

## Verify and reset

```sh
npm test
npm run judge
npm run landing
npm run auth
npm run onboarding
npm run messaging
npm run profiles
npm run history
npm run chat-files
npm run voice
npm run voice:openai
npm run voice-notes
npm run group-call
npm run task-review
npm run consensus
npm run computer
npm run approvals
npm run rehearse
npm run mobile
npm run meetups
npm run memory
npm run check:secrets
```

Run browser checks after the web build. They start temporary local servers with separate databases. The landing check exercises the five bot buttons, keyboard controls, simulated examples and mobile signup link while blocking writes. The auth check covers registration without a code, private group access and returning users in the desktop and phone layouts. Onboarding checks registration, invitations, theme persistence and private consent. Messaging exercises photo uploads, replies, app discovery, chat pairing instructions and a simulated provider authorization flow. The computer check uses local Chrome, the sample page and a simulated terminal. The approvals suite tests multiple accounts, a simulated calendar save, changing mailboxes and a mocked send. Rehearsal runs the walkthrough using two browser contexts. Screenshots go to the ignored `qa/` directory. For a silent recording, install the Playwright video helper with `npx playwright-core install ffmpeg` and run `npm run rehearse -- --record`.

The profile and history checks cover public profile fields, long timelines and private audience switches. The voice checks use synthetic microphones, local WebSockets and controlled provider responses. They cover caller-only captions, name detection, private previews and recorded playback. Use `npm run voice-notes -- --long` to exercise the full one-minute limit. The file check covers uploads, authenticated downloads and citations. The secret check scans reachable Git objects, the index, nonignored working files and the public build without printing matched values. Tests exercise real local storage, HTTP and Chrome. Chat networks, model responses and app APIs use controlled test fixtures. Verify live account permissions separately.

The memory check covers touch and zoom, the original message behind a graph node, question previews, group and private drafts, post-reply sources, and the sample trip flow for older demo sessions.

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
