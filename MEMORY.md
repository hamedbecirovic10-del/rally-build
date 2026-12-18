# How Rally remembers a chat

Rally keeps the original posts in SQLite. It builds a separate index to find older facts and selects a small set of excerpts each time the agent answers. Opening the map or trying a search runs the same local retrieval code without sending a message or calling a model.

## Follow one answer

In the mobile preview, open `/?memory=1` and tap **Where do we meet for the ferry?** in Summer trip. The original decision is message 2 of 44. The recent messages cover photos, luggage and a sunset. Rally finds the meeting point under the blue clock at Pier 7 at 08:15 and follows links to the tickets.

| Group history for this question | Serialized characters |
| --- | ---: |
| Previous selection of recent posts, keyword hits, decisions and checklist | 4,102 |
| Memory map selection of 4 notes | 583 |

The reduction is 85.8% in this example. Run `node --test test/memory.test.mjs` with Node.js 24 to reproduce it. The test reconstructs the earlier history fields and captures the new history from a request to a simulated provider. Both use the same source messages. The test also compares the preview, submitted excerpts and source list saved with the reply.

This measures JavaScript string length after JSON serialization. Actual tokens, latency and cost vary with the text and provider. The 3,200-character limit covers the combined group and private chat history fields for an ordinary reply. The current question, instructions, provider formatting and any requested webpage are separate. Scheduling checks the full set of applicable constraints locally and has a separate extraction step. Explicit checklist and decision commands read the underlying records directly.

A separate test plants a note about a conference microphone, then adds 10,000 newer messages that each contain just one of the two words. It verifies that the first note still ranks first before and after the database reopens. The test prints initial indexing and subsequent lookup times for your machine.

## Storage and retrieval

1. **Keep the originals.** The server indexes new posts and older imports on the next lookup. A persistent cursor for each room and audience tracks ingestion independently from the message timestamp. Index writes commit in batches of 128. Attachment names are searchable. File contents are outside the index.
2. **Link the notes.** Each card records a short extract, source ID, author, type and topics. Words from the full source remain searchable even beyond that extract. Repeated terms, `#topics` and `[[links]]` connect notes. The SVG map picks a few prominent topics for each page and draws the connections between visible notes. The number in each topic circle counts its visible notes. A ring marks a decision or task.
3. **Choose evidence.** Rally ranks matches using word overlap, rarity, explicit topic links, decisions, tasks, corrections and recency. It checks combinations of common words, then follows shared topics one step. A small vocabulary helps with related terms such as boat and ferry. A short follow-up can reopen the sources of the previous reply. If there is no clear match, the preview identifies recent or saved context. This is a word and link search with English heuristics. It can miss paraphrases or return conflicting notes. Inspect the originals before acting.
4. **Fit the budget.** Rally extracts relevant passages, removes repeated selections and includes at most nine sources within the shared history cap. New questions read current task status. A reply records the source IDs, selection reasons, text offsets, task state and measured size. **View memory** reconstructs the excerpts selected then. This shows the evidence available to the assistant. It cannot determine which words a model relied on.
5. **Keep audiences separate.** A group request can access the current room’s public posts. A private reply can combine those with the requester’s own eligible private messages. **Mine** previews just that private index. The server verifies room membership and derives the private recipient from the logged-in user. Recognized private limits, sharing controls and account count commands and results stay out of the index. Explicitly shared messages become ordinary group posts.

The local server encrypts private cards and private messages with authenticated encryption. Search keys use a keyed digest scoped to the room and recipient. The server holds the key and can see the data. Message lengths, timing and repeated terms within a scope can reveal patterns. Protect the host, database and backups. The mobile preview uses local answers. Configured model providers outside preview mode may receive selected excerpts.

## Design references

The [Obsidian releases README](https://github.com/obsidianmd/obsidian-releases/blob/master/README.md) explains that the application source is closed. Its public [graph view](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Graph%20view.md) and [backlinks](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Backlinks.md) documentation informed the ideas of browsing connected notes and returning to sources.

Rally implements its own SQLite index, retrieval, selection and source tracking in [the memory service](service/memory.mjs), with an [SVG graph](web/memory-graph.jsx) and [React map](web/memory.jsx). The feature adds no external dependencies and includes no Obsidian code, assets or plugins. Hackathon eligibility depends on the event’s rules.
