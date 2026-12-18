import { check, uid } from './ledger-core.mjs'

export const asksForReview = (text) =>
  /^(?:please )?(?:(?:turn|convert|make) (?:this|our|the)(?: group)?(?: chat| conversation| discussion| thread| messages)? into (?:a )?(?:checklist|to-?do list|tasks|action items)|(?:extract|pull out|find|collect|make|create|build|summarize) (?:a |the |our |my )?(?:action items|commitments|tasks|checklist)(?: from (?:this|our|the)(?: group)? (?:chat|discussion|conversation|messages|thread))?)[.!?]*$/i.test(
    text,
  )

const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
const tentative =
  /\?|\b(?:if|maybe|might|should|could|already|done|never|not|instead|can[’']t|won[’']t|don[’']t|cancel(?:led)?|ignore|password|credentials?|secret|token|api key)\b/i
const promised =
  /^(?:(?:ok(?:ay)?|yes|sure|also)[,!. ]+)?(?:(?:i|we)(?:['’]ll| will| can| agree to| promise to)|to-?do:|action item:)\s+\S+\s+\S/i

// The model selects message indices only. Every word shown and every author
// come from public messages in this room, never from a model-supplied quote.
export function taskReviews(db, ai, artifact) {
  db.run(
    'CREATE TABLE IF NOT EXISTS task_reviews(room TEXT,person TEXT,detail TEXT NOT NULL, PRIMARY KEY(room,person))',
  )
  const label = (room, person) => JSON.stringify(['review', room, person])
  function view(person, room) {
    db.require(person, room)
    const row = db.one('SELECT detail FROM task_reviews WHERE room=? AND person=?', room, person)
    if (!row) return null
    const review = db.open(label(room, person), row.detail)
    return review.expires > Date.now() ? review : null
  }
  function tracked(person, room) {
    return new Set(db.collection(person, room, 'task').map((t) => normalize(t.text)))
  }
  async function prepare(person, room, post, priv, personalApp) {
    const seen = tracked(person, room)
    const recent = db
      .stream(person, room, false, 60)
      .filter(
        (m) =>
          m.id !== post.id &&
          !m.bot &&
          !m.artifact &&
          !m.control &&
          !m.sample &&
          m.text?.length >= 5 &&
          m.text.length <= 240 &&
          !/^\s*>|@rally\b/i.test(m.text) &&
          !personalApp(m.text),
      )
    const eligible = (m) => !tentative.test(m.text) && !seen.has(normalize(m.author + ' · ' + m.text))
    const local = () => recent.flatMap((m, i) => (promised.test(m.text) ? [i] : []))
    const { value, model } = recent.length
      ? await ai.commitments(
          recent.map(({ actor, text }, i) => ({
            by: recent.findIndex((m) => m.actor === actor),
            text,
            index: i,
          })),
          local,
        )
      : { value: [], model: 'Local' }
    db.require(person, room)
    const items = []
    for (const i of Array.isArray(value) ? value : []) {
      const m = recent[i]
      if (!m || !eligible(m)) continue
      const { id, author, url, text } = m
      const key = normalize(author + ' · ' + text)
      seen.add(key)
      items.push({ id, author, url, text })
      if (items.length === 8) break
    }
    const review = { id: uid(), request: post.id, private: priv, expires: Date.now() + 1800000, items }
    if (!items.length)
      return {
        text: 'I found no new commitments in the last 60 group messages. Try a concrete next step like “I’ll test the projector.”',
        model,
      }
    db.run(
      'INSERT OR REPLACE INTO task_reviews VALUES(?,?,?)',
      room,
      person,
      db.seal(label(room, person), review),
    )
    return {
      text:
        'I found ' +
        items.length +
        (items.length === 1 ? ' possible task.' : ' possible tasks.') +
        ' Review the original messages before adding them to the group checklist.',
      model,
    }
  }
  function apply(person, room, { reviewId, selected }) {
    return db.transaction(() => {
      const review = view(person, room)
      check(review && review.id === reviewId, 'This review has expired or changed.', 409)
      check(
        Array.isArray(selected) &&
          selected.length <= review.items.length &&
          new Set(selected).size === selected.length &&
          selected.every((id) => review.items.some((m) => m.id === id)),
        'Choose only suggested tasks.',
        400,
      )
      const seen = tracked(person, room)
      let added = 0
      for (const id of selected) {
        const saved = db.one("SELECT body FROM posts WHERE recipient='' AND room=? AND id=?", room, id)
        const source = saved && JSON.parse(saved.body)
        const expected = review.items.find((m) => m.id === id)
        check(
          source && !source.bot && source.text === expected.text && source.author === expected.author,
          'The source has changed.',
          409,
        )
        const text = source.author + ' · ' + source.text
        if (seen.has(normalize(text))) continue
        artifact(room, 'task', text, source)
        added++
      }
      db.run('DELETE FROM task_reviews WHERE room=? AND person=?', room, person)
      return { added }
    })
  }
  return { view, prepare, apply }
}
