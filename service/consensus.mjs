import { check, hash, uid } from './ledger-core.mjs'

const tag = /(?:^|\s)@rally(?=[\s,.!?:]|$)/i
const command = (text) =>
  text
    .replace(tag, ' ')
    .replace(/^[\s,:]+/, '')
    .trim()
const usage =
  'Try “@Rally choose Weekend activity: Day trip | Workshop | Movie”. Use 2–10 distinct options, up to 80 characters each.'
const changed = 'This choice has changed. Check the latest card.'
const digest = (members) => hash(JSON.stringify(members))

// Each option takes one byte regardless of how many choices are acceptable.
// A ballot moved between accounts, rooms, rounds or option sets cannot decrypt.
const audience = (room, round, person) =>
  JSON.stringify(['consensus', room, round.id, round.roster, round.question, round.options, person])
function decode(code) {
  const acceptable = []
  let favorite = null
  for (let i = 0; i < code.length; i++) {
    if (code[i] !== '0') acceptable.push(i)
    if (code[i] === '2') favorite = i
  }
  return { acceptable, favorite }
}
function encode({ acceptable, favorite = null }, options) {
  check(
    Array.isArray(acceptable) &&
      acceptable.length <= options.length &&
      acceptable.every((i) => Number.isInteger(i) && i >= 0 && i < options.length) &&
      new Set(acceptable).size === acceptable.length &&
      (favorite === null || acceptable.includes(favorite)),
    'Pick a favorite only from your acceptable choices.',
    400,
  )
  return options.map((_, i) => (favorite === i ? '2' : acceptable.includes(i) ? '1' : '0')).join('')
}
function best(ballots) {
  // A single veto rules out a choice. Ties keep the original option order.
  let winner = null,
    score = -1
  for (let i = 0; i < ballots[0].length; i++) {
    if (ballots.some((code) => code[i] === '0')) continue
    const favorites = ballots.filter((code) => code[i] === '2').length
    if (favorites > score) {
      score = favorites
      winner = i
    }
  }
  return winner
}

export function createConsensus(db) {
  // Separate preferences from scheduling limits and ordinary approval votes.
  // Never send a ballot to chat, group memory, activity or a model.
  db.run('CREATE TABLE IF NOT EXISTS consensus_rounds(room TEXT PRIMARY KEY, detail TEXT NOT NULL)')
  db.run(
    'CREATE TABLE IF NOT EXISTS consensus_preferences(room TEXT, person TEXT, data TEXT NOT NULL, PRIMARY KEY(room,person))',
  )
  const roster = (room) =>
    db.rows('SELECT person FROM roster WHERE room=? ORDER BY person', room).map((m) => m.person)
  const read = (room) =>
    JSON.parse(db.one('SELECT detail FROM consensus_rounds WHERE room=?', room)?.detail ?? 'null')
  const save = (room, round) =>
    db.run('INSERT OR REPLACE INTO consensus_rounds VALUES(?,?)', room, JSON.stringify(round))
  const preference = (person, room) =>
    db.one('SELECT data FROM consensus_preferences WHERE room=? AND person=?', room, person)?.data
  function start(person, room, post, request) {
    const match = /^choose(?:\s([^:|]*))?:([\s\S]*)$/i.exec(command(request))
    if (!match) return
    db.require(person, room)
    const saved = db.one("SELECT body FROM posts WHERE room=? AND recipient='' AND id=?", room, post.id)
    check(saved, 'Use a public group message.', 403)
    const { id, actor, author, text, url, bot, history } = JSON.parse(saved.body)
    check(
      !bot && !history && tag.test(text) && command(text) === command(request),
      'Use a public group message.',
      403,
    )
    if (actor !== person)
      return 'Start a private vote in Rally group chat. Each member needs their own signed-in account.'
    const question = match[1]?.trim() || 'What works for everyone?'
    const options = match[2].split('|').map((s) => s.trim())
    if (
      options.length < 2 ||
      options.length > 10 ||
      question.length > 120 ||
      options.some((s) => !s || s.length > 80) ||
      [question, ...options].some((s) => /[\p{Cc}\p{Cf}]/u.test(s.replaceAll('\u200d', ''))) ||
      new Set(options.map((s) => s.normalize('NFKC').toLowerCase())).size !== options.length
    )
      return usage
    return db.transaction(() => {
      const members = roster(room)
      if (members.length < 2) return 'Invite at least one more member before starting a private vote.'
      if (read(room)?.source.id === id) return 'This choice is already in the group.'
      db.run('DELETE FROM consensus_preferences WHERE room=?', room)
      save(room, {
        id: uid(),
        question,
        options,
        source: { id, author, text, url },
        roster: digest(members),
        total: members.length,
        count: 0,
        winner: null,
        status: 'open',
      })
      return 'Vote privately on every option that works for you. Once everyone votes, I’ll show the shared choice or tell you if there’s no overlap. Favorites break ties, then the original order.'
    })
  }
  function view(person, room) {
    db.require(person, room)
    const round = read(room)
    if (!round) return null
    const { roster: original, ...card } = round
    const members = roster(room)
    if (digest(members) !== original)
      return { ...card, status: 'stale', total: members.length, count: 0, winner: null, mine: null }
    const data = preference(person, room)
    return { ...card, mine: data ? decode(db.open(audience(room, round, person), data)) : null }
  }
  function vote(person, room, body) {
    db.require(person, room, body?.close === true)
    return db.transaction(() => {
      const round = read(room)
      check(round && round.id === body?.id, changed, 409)
      if (body.close === true) {
        db.run('DELETE FROM consensus_preferences WHERE room=?', room)
        db.run('DELETE FROM consensus_rounds WHERE room=?', room)
        return null
      }
      const members = roster(room)
      check(round.status === 'open' && digest(members) === round.roster, changed, 409)
      const code = encode(body, round.options)
      if (!preference(person, room)) round.count++
      db.run(
        'INSERT OR REPLACE INTO consensus_preferences VALUES(?,?,?)',
        room,
        person,
        db.seal(audience(room, round, person), code),
      )
      if (round.count === round.total) {
        const ballots = members.map((member) =>
          db.open(audience(room, round, member), preference(member, room)),
        )
        round.winner = best(ballots)
        round.status = round.winner === null ? 'conflict' : 'matched'
      }
      save(room, round)
      return view(person, room)
    })
  }
  return { start, view, vote }
}
