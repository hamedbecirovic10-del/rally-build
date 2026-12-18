import { check, hash, line, uid } from './ledger-core.mjs'
const sizeLimit = 3 * 1024 * 1024
export const sendBodyLimit = 4 * 1024 * 1024 + 64000
const textTypes = new Set([
  'md',
  'txt',
  'csv',
  'tsv',
  'json',
  'log',
  'py',
  'js',
  'jsx',
  'ts',
  'tsx',
  'css',
  'yaml',
  'yml',
])
const binary = {
  pdf: ['application/pdf', '255044462d'],
  png: ['image/png', '89504e470d0a1a0a'],
  jpg: ['image/jpeg', 'ffd8ff'],
  jpeg: ['image/jpeg', 'ffd8ff'],
  webp: ['image/webp', '52494646'],
}
function scope(room, person) {
  return person ? 'private:' + hash(JSON.stringify([room, person])) : room
}

export function decodeFiles(files = []) {
  check(Array.isArray(files) && files.length <= 4, 'Attach up to four files.', 400)
  let total = 0
  return files.map((file) => {
    const name = line(file?.name, 160)
    check(!/[\/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name), 'Rename that file first.', 400)
    check(typeof file.data === 'string' && file.data.length <= 4 * 1024 * 1024, 'Invalid file size.', 413)
    const bytes = Buffer.from(file.data, 'base64')
    total += bytes.length
    check(total <= sizeLimit, 'Attach up to 3 MB in total.', 413)
    check(bytes.length && bytes.toString('base64') === file.data, 'Invalid or empty file.', 400)
    const extension = name.split('.').at(-1).toLowerCase()
    let mime = 'text/plain'
    if (textTypes.has(extension)) {
      let valid = false
      try {
        valid = !new TextDecoder('utf-8', { fatal: true }).decode(bytes).includes('\0')
      } catch {}
      check(valid, 'Use a UTF-8 text file.', 400)
    } else {
      check(
        Object.hasOwn(binary, extension) &&
          bytes.toString('hex', 0, 8).startsWith(binary[extension][1]) &&
          (extension !== 'webp' || bytes.toString('ascii', 8, 12) === 'WEBP'),
        'Choose a PDF, PNG, JPEG, WebP or text file.',
        400,
      )
      mime = binary[extension][0]
    }
    return { name, mime, bytes, id: 'rf_' + uid() }
  })
}
export function attach(db, room, recipient, files) {
  const dest = scope(room, recipient)
  return files.map(({ id, name, mime, bytes, voice, duration, waveform }) => {
    db.saveUpload(
      dest,
      id,
      Buffer.from(db.seal(dest + id, { name, data: bytes.toString('base64') }), 'base64'),
    )
    const media = {
      name,
      mime,
      size: bytes.length,
      id,
      url: '/api/media?' + new URLSearchParams({ room, id }),
    }
    return voice === true && mime === 'audio/wav' ? { ...media, voice, duration, waveform } : media
  })
}
export function download(db, person, room, id) {
  db.require(person, room)
  let dest = room
  let data = db.upload(dest, id)
  if (!data) {
    dest = scope(room, person)
    data = db.upload(dest, id)
  }
  check(data, 'Attachment unavailable.', 404)
  if (!id.startsWith('rf_')) return { bytes: data, disposition: 'attachment; filename="rally-file"' }
  const file = db.open(dest + id, data.toString('base64'))
  const name = encodeURIComponent(file.name.toWellFormed()).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16),
  )
  return { bytes: Buffer.from(file.data, 'base64'), disposition: "attachment; filename*=UTF-8''" + name }
}

// Read only attachments on the current message or its canonical public reply
// target. A bare ping may refer to a file the same sender just shared.
export function documents(db, person, room, post, prior) {
  db.require(person, room)
  let media = post.media
  const ref = post.quote?.id || (prior?.actor === post.actor && prior.id)
  if (!media?.length && ref) {
    const row = db.one("SELECT body FROM posts WHERE room=? AND recipient='' AND id=?", room, ref)
    media = row && JSON.parse(row.body).media
  }
  // Never send recorded audio to a document or image provider through a
  // direct attachment, quote or follow-up.
  return (media || [])
    .filter((f) => f.id && f.mime && !f.voice && f.mime !== 'audio/wav')
    .map((f) => {
      const { bytes } = download(db, person, room, f.id)
      if (f.mime === 'text/plain') return { name: f.name, text: bytes.toString('utf8').slice(0, 16000) }
      return { name: f.name, mime: f.mime, data: bytes.toString('base64') }
    })
}
