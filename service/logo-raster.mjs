import { load } from 'cheerio'
import sharp from 'sharp'

// Only redraw static vector geometry. No stylesheets, links, fonts, text,
// images, external declarations, scripts, filters, animations or <use> trees.
const tags = new Set([
  'g',
  'defs',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'path',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
])
const attrs = new Set([
  'id',
  'd',
  'points',
  'transform',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'fill',
  'fill-rule',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'clip-rule',
  'clip-path',
  'opacity',
  'vector-effect',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'fx',
  'fy',
  'mask',
  'maskUnits',
  'mask-type',
  'clipPathUnits',
])

function invalid() {
  throw new Error('Logo unavailable.')
}

function drawSvg(bytes) {
  const xml = bytes.toString('utf8')
  if (/<!ENTITY|<!\[CDATA|\0/i.test(xml)) invalid()
  const $ = load(xml, { xml: true }, false)
  const roots = $.root().children()
  if (roots.length !== 1 || roots[0].name !== 'svg') invalid()
  // Some marks are a single inline PNG inside an SVG envelope. Decode
  // that PNG directly under the same limits. Never render an image href.
  const children = roots.children()
  if (children.length === 1 && children[0].name === 'image') {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(children[0].attribs.href)
    if (!match) invalid()
    const png = Buffer.from(match[1], 'base64')
    if (png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.toString('base64') !== match[1])
      invalid()
    return png
  }
  const { viewBox, width, height } = roots[0].attribs
  const box = viewBox
    ? viewBox.trim().split(/[ ,]+/).map(Number)
    : [0, 0, parseFloat(width), parseFloat(height)]
  if (
    box.length !== 4 ||
    !box.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000) ||
    box[2] <= 0 ||
    box[3] <= 0
  )
    invalid()
  let count = 0
  function redraw(node, depth) {
    if (depth && !tags.has(node.name)) return ''
    if (++count > 1200 || depth > 30) invalid()
    const { style = '', ...source } = node.attribs
    for (const entry of style.split(';')) {
      const [key, value] = entry.split(':')
      if (value && attrs.has(key.trim())) source[key.trim()] = value.trim()
    }
    let properties = depth
      ? ''
      : ' xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="' + box.join(' ') + '"'
    for (const [key, value] of Object.entries(source)) {
      if (!attrs.has(key) || (!depth && (key === 'width' || key === 'height'))) continue
      // Only local paint/clip references. Use a strict alphabet when serializing fresh XML.
      if (!/^[\w .,+%#()\s-]+$/.test(value) || (/url/i.test(value) && !/^url\(#[\w.-]+\)$/.test(value)))
        continue
      properties += ' ' + key + '="' + value + '"'
    }
    const children = (node.children || []).map((child) => redraw(child, depth + 1)).join('')
    return '<' + node.name + properties + '>' + children + '</' + node.name + '>'
  }
  return Buffer.from(redraw(roots[0], 0))
}

export async function rasterizeLogo(input) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > 256 * 1024) invalid()
  const bytes = Buffer.from(input)
  const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  const source = png ? bytes : drawSvg(bytes)
  const image = sharp(source, { limitInputPixels: 2048 * 2048, failOn: 'warning' })
  const meta = await image.metadata()
  if (
    (meta.pages ?? 1) !== 1 ||
    meta.width > 2048 ||
    meta.height > 2048 ||
    !['png', 'svg'].includes(meta.format)
  )
    invalid()
  // Preserve the complete source canvas, including transparent edges and fine
  // strokes. A transparent gutter keeps every mark inside the tile at small sizes.
  const square = await image
    .toColourspace('srgb')
    .ensureAlpha()
    .resize(84, 84, { fit: 'contain', background: '#00000000' })
    .extend({ top: 6, bottom: 6, left: 6, right: 6, background: '#00000000' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { data, info } = square
  if (info.channels !== 4 || !data.some((v, i) => i % 4 === 3 && v > 100)) invalid()
  return sharp(data, { raw: info }).png({ compressionLevel: 9 }).toBuffer()
}
