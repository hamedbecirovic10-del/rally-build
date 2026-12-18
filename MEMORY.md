# How Rally remembers a chat

Rally searches the current room’s original posts in SQLite. An index helps it find an older message even when recent chat has moved on. The server checks audience, source and current task state before choosing excerpts. Indexing and ranking run locally on the server without a model call.

## Regular chat

1. **Find candidates.** [The memory service](service/memory.mjs) indexes words, attachment names from public posts, tags such as `#north-pier`, and links such as `[[North Pier]]`. It can match spelling variants, look for combinations of common words, follow a shared topic and expand a small set of planning terms, such as boat and ferry. These English heuristics can miss paraphrases or surface conflicting statements.
2. **Check the originals.** [The context builder](service/context.mjs) reads candidate posts again in the authorized room and audience. It combines them with recent messages, literal text matches, replies, shared links, decisions and tasks. A quoted snippet or a saved artifact alone cannot supply an author's words. When a checklist has several tasks from one message, each task has its own completion status.
3. **Choose evidence.** The server ranks sources using relevance, recency, corrections and direct replies. It selects passages around matching terms and removes duplicates. The graph and scores stay on the server. An ordinary reply can use up to 24 group excerpts and, for a private request, up to 12 of the requester's own excerpts. The serialized context has a 32 KiB UTF-8 budget including the question, selected page text and group status. Provider instructions, formatting and separately requested file content are outside this budget.
4. **Answer within the audience.** A group request uses public evidence from this room. A private request can also use eligible messages from the requester's own private thread in the same room. The offline group recap quotes public sources. Configured model providers may receive the selected excerpts. Neither normal chat nor the hosted API offers the diagnostic map or a receipt containing search metadata.

Planning and approvals have separate rules. A general chat search does not authorize reading linked accounts, sharing a private limit or taking an action. Recognized private constraints, app controls and action receipts are excluded from the index. Publicly shared information becomes part of the ordinary group history.

## Storage and privacy

The local server and hosted SQLite Durable Object use the same schema. A cursor tracks ingestion separately for each room and audience, so a late import can retain its original timestamp. A normal lookup indexes up to four batches of 128 posts per audience. Public text search still covers older material during backfill. Private history beyond the recent window may need further lookups to finish indexing after a large import.

Private cards and messages use authenticated encryption. Search terms use keyed digests scoped to the room and recipient. The server has the key. Message lengths, timing and repeated terms within a scope can reveal patterns. Protect the host, database and backups. Never paste credentials into chat.

## Local diagnostic preview

Use the [isolated preview instructions](README.md#memory-map-in-the-local-preview) and sample data only. The server allows map access exclusively for the owner of a synthetic room it seeded in the separate local preview database. A normal account, an ordinary group created by a preview user, and the hosted service have no map access.

Open `/?memory=1`, select **Summer trip**, then tap **Where do we meet for the ferry?** Message 2 of 44 records the blue clock at Pier 7 at 08:15. Open the source, then choose **Draft in group** and send the question. **View memory** under the local answer reconstructs the selected passages from source IDs and offsets. **Mine** shows only your private index. Follow-ups such as `@Rally What time again?` can reopen the previous preview sources.

The preview uses a compact offline selection of up to nine excerpts and 3,200 serialized JavaScript characters across group and private history. Its receipt records the selection reason, source ID, passage offset and then-current task state. This is a local rehearsal with a smaller budget than regular chat.

## Reproduce the checks

Run `node --test test/memory.test.mjs test/context.test.mjs` with Node.js 24 or newer. The test compares two selections from the same 44 synthetic messages.

| Ferry question in the local preview | Serialized history characters |
| --- | ---: |
| Earlier strategy combining recent posts, keyword hits, decisions and checklist | 4,102 |
| Compact preview selection of four notes | 583 |

This example measures JavaScript string length after JSON serialization. It does not measure live token use, latency or provider cost. Another test places a conference microphone note before 10,000 newer partial matches and checks that it still ranks first after reopening SQLite. Regular-chat tests inspect requests sent to a simulated provider, exercise room and member isolation, and run retrieval against a local SQLite Durable Object in workerd.
