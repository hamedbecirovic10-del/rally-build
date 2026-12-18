import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { application } from '../service/http.mjs'
import { Ledger } from '../service/ledger.mjs'

const dataUri = (bytes) => 'data:image/jpeg;base64,' + bytes.toString('base64')
const canvas = (width = 512, height = width) =>
  sharp({ create: { width, height, channels: 3, background: '#2d6564' } })

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'rally-pictures-'))
  let app, origin
  async function restart() {
    if (app) await app.close()
    app = application({ directory, env: {} })
    origin = await app.listen()
  }
  await restart()
  t.after(async () => {
    await app.close()
    rmSync(directory, { recursive: true, force: true })
  })
  async function register(name) {
    let actor, cookie
    const get = (path) => fetch(origin + path, { headers: { cookie: cookie || '' } })
    async function post(action, props = {}, status = 200) {
      const response = await fetch(origin + '/api/' + action, {
        method: 'POST',
        headers: { cookie: cookie || '', origin, 'content-type': 'application/json' },
        body: JSON.stringify({ actor, ...props }),
      })
      const data = await response.json()
      assert.equal(response.status, status, action + ' ' + response.status + ' ' + (data.error || ''))
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
      return data
    }
    const state = async (room) => (await get('/api/state' + (room ? '?room=' + room : ''))).json()
    await post('signup', { name, email: name + '@fixture.test', password: randomUUID() })
    actor = (await state()).me.id
    return { get, post, state, actor }
  }
  return { register, restart, anonymous: (path) => fetch(origin + path) }
}

test('profile and group photos are authenticated, scoped to current membership and persistent', async (t) => {
  const { register, restart, anonymous } = await fixture(t)
  const owner = await register('Owner')
  const member = await register('Member')
  const outsider = await register('Outsider')
  const input = await sharp(randomBytes(512 * 512 * 3), { raw: { width: 512, height: 512, channels: 3 } })
    .withMetadata()
    .withExif({ IFD0: { Artist: 'private-metadata' } })
    .jpeg({ progressive: true })
    .toBuffer()
  const image = dataUri(input)
  assert.ok(image.length > 40000)
  assert.ok((await sharp(input).metadata()).exif)
  const profile = await owner.post('photo', { scope: 'profile', image })
  assert.equal((await owner.state()).me.photo, profile.photo)
  assert.equal((await anonymous(profile.photo)).status, 401)
  assert.equal((await outsider.get(profile.photo)).status, 403)
  const { room } = await owner.post('create', { name: 'Shared' })
  const other = (await owner.post('create', { name: 'Other' })).room
  const roomPhoto = await owner.post('photo', { room, scope: 'group', image })
  await member.post('join', await owner.post('invite', { room }))
  await outsider.post('join', await owner.post('invite', { room: other }))
  await member.post('photo', { room, scope: 'group', image }, 403)
  await member.post('photo', { room, scope: 'group', image: null }, 403)
  await member.post('photo', { actor: owner.actor, scope: 'profile', image: null }, 409)
  await outsider.post('photo', { room, scope: 'group', image }, 403)
  const before = await member.state(room)
  assert.equal(before.groups[0].photo, roomPhoto.photo)
  assert.equal(before.room.photo, roomPhoto.photo)
  assert.equal(before.room.whatsapp, undefined)
  assert.ok((await owner.state(room)).room.whatsapp)
  assert.doesNotMatch(JSON.stringify(before.room), /owner@|@fixture|private-metadata|data:image/i)
  const avatar = before.room.members.find((p) => p.id === owner.actor).photo
  const otherAvatar = (await outsider.state(other)).room.members.find((p) => p.id === owner.actor).photo
  assert.ok(avatar && otherAvatar)
  assert.notEqual(avatar, profile.photo)
  assert.notEqual(avatar, otherAvatar)
  assert.equal((await member.get(profile.photo)).status, 403)
  assert.equal((await outsider.get(avatar)).status, 403)
  assert.equal((await outsider.get(avatar.replace(room, other))).status, 404)
  assert.equal((await member.get(avatar.replace(owner.actor, outsider.actor))).status, 403)
  assert.equal((await member.get(avatar + '&room=' + room)).status, 404)
  assert.equal((await outsider.get(roomPhoto.photo)).status, 403)
  assert.equal((await anonymous(roomPhoto.photo)).status, 401)
  await restart()
  for (const url of [avatar, roomPhoto.photo]) {
    const response = await member.get(url)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/jpeg')
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.ok(bytes.length < input.length)
    assert.ok(!bytes.includes('private-metadata'))
    const meta = await sharp(bytes).metadata()
    assert.equal(meta.width, 256)
    assert.equal(meta.height, 256)
    for (const key of ['exif', 'icc', 'iptc', 'xmp']) assert.equal(meta[key], undefined)
  }
  const replaced = await owner.post('photo', { scope: 'profile', image })
  assert.notEqual(replaced.photo, profile.photo)
  for (const [client, path] of [
    [owner, profile.photo],
    [member, avatar],
    [outsider, otherAvatar],
  ])
    assert.equal((await client.get(path)).status, 404)
  const latest = (await member.state(room)).room.members.find((p) => p.id === owner.actor).photo
  assert.equal((await member.get(latest)).status, 200)
  assert.equal((await owner.post('photo', { scope: 'profile', image: null })).photo, null)
  await owner.post('photo', { scope: 'group', room, image: null })
  assert.equal((await member.get(latest)).status, 404)
  assert.equal((await member.get(roomPhoto.photo)).status, 404)
  const after = await owner.state(room)
  assert.equal(after.me.photo, undefined)
  assert.equal(after.room.photo, undefined)
  assert.equal(after.groups.find((g) => g.id === room).photo, undefined)
  assert.ok(after.room.members.every((person) => !person.photo))
})

test('photo limits reject malformed, oversized and disguised formats without replacing a valid photo', async (t) => {
  const { register } = await fixture(t)
  const owner = await register('Uploader')
  const bytes = await canvas().jpeg().toBuffer()
  const { photo } = await owner.post('photo', { scope: 'profile', image: dataUri(bytes) })
  const invalid = [
    true,
    undefined,
    {},
    '',
    'data:image/jpeg;base64,%%%',
    dataUri(bytes) + ' ',
    dataUri(bytes.subarray(0, bytes.length - 30)),
    dataUri(Buffer.concat([bytes, bytes])),
    dataUri(Buffer.from('<svg></svg>')),
    dataUri(await canvas().png().toBuffer()),
    dataUri(await canvas(513).jpeg().toBuffer()),
    dataUri(await canvas(320, 200).jpeg().toBuffer()),
    'data:image/png;base64,' + bytes.toString('base64'),
  ]
  for (const image of invalid) await owner.post('photo', { scope: 'profile', image }, 400)
  await owner.post('photo', { scope: 'room', image: null }, 400)
  await owner.post('photo', { scope: 'group', image: null }, 400)
  for (const extra of [4, 4000])
    await owner.post(
      'photo',
      { scope: 'profile', image: 'data:image/jpeg;base64,' + 'a'.repeat(700 * 1024 + extra) },
      413,
    )
  await owner.post('create', { name: 'x'.repeat(50000) }, 413)
  assert.equal((await owner.state()).me.photo, photo)
  await owner.post('logout')
  assert.equal((await owner.get(photo)).status, 401)
  await owner.post('photo', { scope: 'profile', image: null }, 401)
})

test('sidebar previews contain the latest public post only, with stable room order and a 100-character limit', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'rally-previews-'))
  const db = new Ledger(directory)
  t.after(() => {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const owner = randomUUID()
  const a = db.create(owner, 'First')
  const b = db.create(owner, 'Second')
  db.write(b, owner, { text: 'private-only' })
  db.write(a, '', { author: 'Old', text: 'earlier', time: 4 })
  db.write(a, '', {
    author: 'Rally',
    actor: 'bot-id',
    bot: true,
    time: 4,
    text: 'A'.repeat(99) + '🌅tail',
    media: [{ name: 'hidden' }],
  })
  db.write(a, '', { author: 'Later import', actor: 'import', time: 3, text: 'old history' })
  db.write(a, owner, { author: 'Owner', text: 'private-latest', time: 5 })
  const groups = db.groups(owner)
  assert.deepEqual(
    groups.map((g) => g.id),
    [b, a],
  )
  assert.equal(groups[0].preview, undefined)
  assert.deepEqual(groups[1].preview, {
    author: 'Rally',
    actor: 'bot-id',
    time: 4,
    bot: true,
    text: 'A'.repeat(99) + '🌅',
  })
  assert.doesNotMatch(JSON.stringify(groups), /private|hidden|tail/)
})
