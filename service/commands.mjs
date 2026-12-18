import { check, line, hash } from './ledger-core.mjs'
const bool = (value) => {
  check(typeof value === 'boolean', 'Choose yes or no.', 400)
  return value
}

// Only the authenticated member and their assigned group agent can select a computer.
// The browser never supplies a session ID, viewer ID or target account.
export function privateScope(db, member, room) {
  const agent = db.require(member, room).agent
  check(agent && member, 'Computer unavailable.')
  return hash(JSON.stringify(['rally-browser-v1', agent, room, member]))
}
export function commands(db, rooms, computer) {
  return async function perform(person, action, body) {
    const { id } = person
    if (action === 'create') return { room: db.create(id, body.name) }
    if (action === 'join') return { room: db.join(id, body.code) }
    if (action === 'apps') return rooms.book.manage(id, body)
    const room = line(body.room, 60)
    db.require(id, room)
    switch (action) {
      case 'terminal':
        check(false, 'The Linux terminal is available on hosted Rally.', 503)
        break
      case 'computer': {
        check(
          Object.keys(body).every((k) => ['actor', 'room', 'op', 'url', 'dy'].includes(k)),
          'Unexpected computer option.',
          400,
        )
        check(body.actor === id, 'Please sign in again.', 409)
        const { actor, room: roomId, ...input } = body
        const result = await computer(privateScope(db, id, room), input)
        db.require(id, room)
        // Explicit projection keeps extracted text and transport details server-side.
        return result.active
          ? {
              active: true,
              image: result.image,
              title: result.title,
              url: result.url,
              expires: result.expires,
              provider: result.provider,
            }
          : { active: false }
      }
      case 'action':
        return rooms.actions.handle(id, room, body)
      case 'invite':
        return { code: db.code(id, room, 'member') }
      case 'pair':
        check(['telegram', 'discord', 'whatsapp', 'linq'].includes(body.platform), 'Unknown platform.', 400)
        return { code: db.code(id, room, body.platform) }
      case 'unpair':
        db.unpair(id, room, line(body.id))
        break
      case 'task':
        if (body.id) {
          const update = db.run(
            "UPDATE artifacts SET done=? WHERE room=? AND kind='task' AND id=?",
            Number(bool(body.done)),
            room,
            line(body.id),
          )
          check(update.changes, 'Task missing.', 404)
        } else rooms.addTask(person, room, line(body.text, 300))
        break
      case 'sample':
        rooms.sample(person, room, line(body.step))
        break
      case 'vote':
        db.vote(id, room, line(body.id), bool(body.yes))
        break
      case 'share':
        rooms.share(person, room, line(body.id), bool(body.yes))
        break
      case 'send':
        await rooms.send(person, room, body)
        break
      default:
        check(false, 'No such action.', 404)
    }
    return {}
  }
}
