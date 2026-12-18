import { join } from 'node:path'
import { check, Ledger, uid } from './ledger.mjs'

// Local rehearsal uses separate accounts, sessions, data and encryption material.
// Only server-seeded rooms can be inspected. Creating an account with the same
// email suffix or creating an ordinary group as a guest confers no such access.
export class PreviewLedger extends Ledger {
  constructor(directory) {
    super(join(directory, 'preview'))
    this.run('CREATE TABLE IF NOT EXISTS preview_rooms(room TEXT PRIMARY KEY, owner TEXT, memory INTEGER)')
  }
  seed(person, room, memory = true) {
    this.require(person, room, true)
    this.run('INSERT INTO preview_rooms VALUES(?,?,?)', room, person, Number(memory))
    return room
  }
  previewGuest(person) {
    return !!this.one('SELECT 1 FROM preview_rooms WHERE owner=? LIMIT 1', person)
  }
  previewRoom(person, room) {
    return !!this.one('SELECT 1 FROM preview_rooms WHERE room=? AND owner=? AND memory=1', room, person)
  }
  // Keep the synthetic conversations and automated sample votes isolated.
  shareable(room) {
    check(!this.one('SELECT 1 FROM preview_rooms WHERE room=?', room), 'Create a new group to invite people.')
  }
  code(person, room, kind) {
    this.shareable(room)
    return super.code(person, room, kind)
  }
  sharedInvite(person, room) {
    this.shareable(room)
    return super.sharedInvite(person, room)
  }
}

// A fresh browser gets its own normal session. No shared login or reusable
// demo password. All rooms, messages and votes use the regular membership model.
export async function startPreview(db, rooms) {
  const token = await db.authenticate(
    { name: 'Alex', email: uid() + '@preview.rally.invalid', password: uid() },
    true,
  )
  const me = db.who(token)
  const ago = (minutes) => Date.now() - minutes * 60000
  const write = (room, text) => rooms.send(me, room, { text, private: false, nonce: uid() })
  function post(room, minutes, author, text) {
    db.write(room, '', {
      actor: 'demo-' + author,
      author,
      text,
      sample: true,
      time: ago(minutes),
    })
  }
  // Give the generated sample history a place in the timeline before the last chat.
  function backdate(room, minutes) {
    db.run(
      "UPDATE posts SET body=json_set(body,'$.time', ?) WHERE room=? AND recipient=''",
      ago(minutes),
      room,
    )
  }
  const trip = tripMemory(db, me.id)
  const game = db.create(me.id, 'Game night')
  post(game, 255, 'Mate', 'I’ll bring the controllers.')
  post(game, 220, 'Nina', 'Who’s playing tonight?')
  const launch = db.create(me.id, 'Launch crew')
  rooms.sample(me, launch, 'sprint')
  await write(launch, '@Rally remember Mate presents first')
  post(launch, 45, 'Mate', 'I’m available from 19:30.')
  await write(launch, '@Rally find 30 minutes tomorrow for a pitch rehearsal')
  const rehearsal = db.proposal(me.id, launch)
  if (rehearsal?.canVote) db.vote(me.id, launch, rehearsal.id, true)
  backdate(launch, 45)
  post(launch, 42, 'Mate', 'The slides are ready for review.')
  const hike = db.create(me.id, 'Weekend hike')
  rooms.addTask(me, hike, 'Pack the trail map', true)
  backdate(hike, 22)
  post(hike, 15, 'Mia', 'Let’s take the lakeside trail.')
  const dinner = db.create(me.id, 'Dinner crew')
  post(dinner, 8, 'Mate', 'How about Ember tomorrow?')
  rooms.addTask(me, dinner, 'Check the vegetarian options', true)
  rooms.sample(me, dinner, 'link')
  rooms.sample(me, dinner, 'budget')
  await write(dinner, '@Rally plan dinner')
  post(dinner, 0, 'Hamed', 'I can grab a table by the window.')
  db.transaction(() => {
    for (const room of [trip, game, launch, hike, dinner]) db.seed(me.id, room)
  })
  return token
}

// A real group with fictional chat history. Each line is a separate source.
// The first agreed meeting point is deliberately far outside the recent window.
export function tripMemory(db, person, name = 'Summer trip') {
  const group = db.create(person, name)
  const messages = [
    'How about a few days on the coast?',
    'Decision · Meet under the blue clock at Pier 7 at 08:15 for the island ferry. Nina has the tickets. #ferry',
    'I’ll bring a printed set of tickets in case the signal drops at the pier. #tickets',
    'The ferry crossing takes about an hour. There is a quiet deck upstairs. #ferry',
    'The cottage has four beds and a sofa. We can check in after lunch. #cottage',
    'I found a photo of the kitchen at the cottage. The oven looks tiny! #cottage',
    'Could we spend the first afternoon at the beach? #beach',
    'If we do the beach first, take the bus from the pier. It stops by the lifeguards. #beach',
    'I’ll bring snacks for the crossing so we can have a late lunch. #ferry',
    'I can bring the volleyball and two spare towels. #beach',
    'The cottage owner left the keys in a box by the green door. #keys',
    'We should leave the keys with Leo after we unpack. #cottage',
    'Decision · Dinner is at Olive Yard on Friday. The courtyard table fits six. #dinner',
    'I called Olive Yard and they can make a vegan pasta. #dinner',
    'The bus stops running at nine so let’s walk back from dinner together. #dinner',
    'Saturday would be a good day for a hike. The headland is usually less busy before noon. #hike',
    'The trail starts by the lighthouse. We can walk there from the cottage. #hike',
    'I’ll download a map of the headland before we leave. #hike',
    'The bakery across from the bus stop opens early. We could pick up lunch there. #lunch',
    'Can someone bring the picnic rug to the beach? #beach',
    'I have a waterproof rug. It’s already in my bag. #beach',
    'We need a backup if it rains. The harbor museum looks good. #rain',
    'The museum has an exhibit about old ferry routes. #rain',
    'If it rains during the hike we can take the shortcut by the lighthouse. #hike',
    'Decision · The shared budget covers the cottage and groceries. Everyone buys their own tickets. #budget',
    'Please keep the grocery receipts so we can split the total on Sunday. #budget',
    'The cottage has coffee and tea. I’ll pick up oat milk. #cottage',
    'Can we add fruit and a loaf of bread to the grocery list? #lunch',
    'I’ll bring a cooler for lunch and extra water for the hike. #lunch',
    'The second ferry home has space for bikes. Should we take ours? #ferry',
    'I would rent bikes there instead. The rental shop is by the beach. #beach',
    'The shop has helmets and locks included in the daily price. #bikes',
    'There’s a cycling route that goes past the lighthouse and the little harbor. #bikes',
    'The bike rental is separate from the shared budget. #budget',
    'I’ll take the early train to the harbor and bring the bigger suitcase. #train',
    'Check the platform again on the day. The station is under renovation. #train',
    'I packed playing cards for the cottage in case we get rain. #cottage',
    'Friday dinner is outdoors so bring something warm for the courtyard. #dinner',
    'I’m bringing a spare battery for anyone taking photos on the hike. #hike',
    'The café at the beach can fill up our water bottles. #beach',
    'Can we leave the bags at the cottage on Sunday morning? #cottage',
    'Yes, the owner said we can collect them after lunch. #cottage',
    'I saved the return tickets on my phone too. #tickets',
    'I found a quiet spot by the beach for sunset!',
  ]
  db.transaction(() => {
    for (const [i, text] of messages.entries()) {
      const author = ['Mia', 'Leo', 'Nina', 'Mate'][i % 4]
      const decision = text.startsWith('Decision · ')
      const post = db.write(group, '', {
        actor: 'demo-' + author,
        author,
        text,
        sample: true,
        artifact: decision,
        time: Date.now() - (1500 + 12 * (messages.length - i - 1)) * 60000,
      })
      if (decision)
        db.run(
          'INSERT INTO artifacts VALUES(?,?,?,?,?,?)',
          uid(),
          group,
          'decision',
          text.slice('Decision · '.length),
          0,
          JSON.stringify(post),
        )
    }
  })
  return group
}
