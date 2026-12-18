import { uid } from './ledger.mjs'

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
  const trip = db.create(me.id, 'Summer trip')
  post(trip, 1540, 'Nina', 'How about a few days on the coast?')
  post(trip, 1500, 'Leo', 'I found a place by the beach!')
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
  return token
}
