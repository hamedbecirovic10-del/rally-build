import { meetups } from './meetups.mjs'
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
    if (action === 'profile') {
      check(body.actor === id, 'Your account changed. Please refresh.', 409)
      check(
        Object.keys(body).every((key) => ['actor', 'room', 'name', 'username', 'bio'].includes(key)),
        'Unexpected profile option.',
        400,
      )
      return db.updateProfile(id, body)
    }
    if (action === 'join') return { room: db.join(id, body.code) }
    if (action === 'apps') return rooms.book.manage(id, body)
    const room = line(body.room, 60)
    db.require(id, room)
    switch (action) {
      case 'meetups':
        return meetups(db, room, id, body)
      case 'history': {
        const messages = db.stream(id, room, bool(body.private), 61, line(body.before, 60))
        return { messages: messages.slice(-60), more: messages.length > 60 }
      }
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
        const capability = typeof result.publicWeb === 'boolean' ? { publicWeb: result.publicWeb } : {}
        return result.active
          ? {
              active: true,
              image: result.image,
              title: result.title,
              url: result.url,
              expires: result.expires,
              provider: result.provider,
              ...capability,
              ...(Array.isArray(result.links)
                ? { links: result.links.slice(0, 24).map(({ label, url }) => ({ label, url })) }
                : {}),
            }
          : { active: false, ...capability }
      }
      case 'action':
        return rooms.actions.handle(id, room, body)
      case 'invite':
        if (body.revoke === true) return db.revokeSharedInvite(id, room)
        if (body.reusable === true) return db.sharedInvite(id, room)
        return { code: db.code(id, room, 'member') }
      case 'pair':
        check(['telegram', 'discord', 'whatsapp', 'linq'].includes(body.platform), 'Unknown platform.', 400)
        return { code: db.code(id, room, body.platform) }
      case 'unpair':
        db.unpair(id, room, line(body.id))
        break
      case 'consensus':
        rooms.consensus.vote(id, room, body)
        break
      case 'task':
        if (body.reviewId !== undefined) return rooms.reviews.apply(id, room, body)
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
      case 'send': {
        const answer = await rooms.send(person, room, body)
        if (body.spoken === true) {
          db.require(id, room)
          const preview =
            answer === 'Can I share this with the group?' ? db.prefs(id, room, 'share') : undefined
          return { answer, preview }
        }
        break
      }
      default:
        check(false, 'No such action.', 404)
    }
    return {}
  }
}
