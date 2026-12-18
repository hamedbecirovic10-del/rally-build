import { check } from './ledger-core.mjs'
const prefix = 'data:image/jpeg;base64,'
const maxEncoded = 700 * 1024
export const photoBodyLimit = maxEncoded + 2048

// Skip the length-delimited JPEG headers (which may contain EXIF thumbnails).
// Refuse trailing media, including concatenated frames, after the main scan.
function singleFrame(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false
  let i = 2
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]
    const length = bytes.readUInt16BE(i + 2)
    if (length < 2 || marker === 0xd8 || marker === 0xd9) return false
    i += 2 + length
    if (marker === 0xda) return bytes.indexOf(Buffer.from([0xff, 0xd9]), i) === bytes.length - 2
  }
  return false
}

export function photoInput(image) {
  if (image === null) return null
  const invalid = 'Choose a square JPEG photo up to 512 pixels wide.'
  check(typeof image === 'string' && image.startsWith(prefix), invalid, 400)
  const base64 = image.slice(prefix.length)
  check(base64.length <= maxEncoded, 'Photo too large.', 413)
  const bytes = Buffer.from(base64, 'base64')
  check(bytes.toString('base64') === base64 && singleFrame(bytes), invalid, 400)
  return bytes
}
