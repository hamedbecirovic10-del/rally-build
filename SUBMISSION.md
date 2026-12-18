# Rally

[Try the sample vote](https://rally.empyre.site/#vote) · [Open Rally](https://rally.empyre.site) · [Run and verify](README.md#see-what-changes-when-one-person-says-no)

**Rally helps a group agree on a plan without asking people to explain their private limits.**

A team needs to pitch tomorrow. Two people want slides. The person who would make them has a private commitment. A majority poll would pick slides. Rally finds a format everyone can do and keeps the individual ballots out of chat. If there is no overlap, it says so.

## What the agent does next

Rally follows the conversation, waits for its name and turns commitments into a checklist. Every suggested task links back to a real message for review. Members can join a call, ask for a catch-up or privately add a time constraint. Rally checks the schedule and asks everyone to approve the exact proposal again when it changes.

## Two people can make a plan without asking the whole group

In **Meetups**, you can signal privately that you would like to grab coffee with a friend. Only if they pick you too, with enough time in common, do you both see a proposed time. Both must accept. Other members never see the invitation. For recurring group outings Rally can also compare travel estimates with recent trips, so the same person needn’t make the longest trip every time.

## How to verify it

- **One person** can try the public example, then create an account, choose **Try a sample sprint** and ask `@Rally catch me up`.
- **With teammates**, invite them into one group and send `@Rally choose Pitch format: Slides | Live build | Video`. Mark acceptable options privately. Change a time limit in private chat after approving a rehearsal and ask the group agent to replan.
- **From source**, run `npm ci` and `npm run judge` with Node.js 24+. The [three-member test](test/judge-check.mjs) checks mutual invitations, the private vote, a revised proposal, invalidated approvals, a conflict and attempts to cross group boundaries.

## Implementation and limits

The React client runs on Vercel. A Cloudflare Worker and SQLite-backed Durable Object run the shared service. OpenAI and Anthropic handle language tasks with failover. Code checks membership, validates source messages, resolves votes and enforces approvals. Ballots are encrypted on the server. They stay out of the model context. Outcomes can still reveal clues in a small group.

The landing tour uses synthetic data. Signed-in group history, tasks, votes and calls use the hosted service. Calls depend on microphone access and provider availability. The demo simulates external writes. It never makes a reservation or sends a calendar invite. The offline test needs no model access.

Built by Hamed and Mate.
