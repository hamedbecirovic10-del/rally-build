import sharp from 'sharp'
import { check } from './ledger.mjs'

import { photoInput } from './photo-input.mjs'
export { photoBodyLimit } from './photo-input.mjs'

export async function decodePhoto(image) {
  const bytes = photoInput(image)
  if (!bytes) return null
  const invalid = 'Choose a square JPEG photo up to 512 pixels wide.'
  try {
    const input = sharp(bytes, { failOn: 'warning', limitInputPixels: 512 * 512 })
    const meta = await input.metadata()
    check(
      meta.format === 'jpeg' && (meta.pages ?? 1) === 1 && meta.width === meta.height && meta.width <= 512,
      invalid,
      400,
    )
    // Only the newly encoded pixels are saved. Sharp drops input metadata by default.
    return await input
      .rotate()
      .resize(256, 256, { withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer()
  } catch {
    check(false, invalid, 400)
  }
}
