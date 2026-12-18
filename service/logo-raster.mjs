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

function embeddedImage(element, catalog) {
  const uri = element.attribs.href ?? element.attribs['xlink:href']
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(uri)
  if (!match || (!catalog && match[1] !== 'png')) invalid()
  const image = Buffer.from(match[2], 'base64')
  const signature = match[1] === 'png' ? '89504e470d0a1a0a' : 'ffd8ff'
  if (!image.subarray(0, 8).toString('hex').startsWith(signature) || image.toString('base64') !== match[2])
    invalid()
  return image
}

// Some exported marks put their colors in simple class rules. Copy only
// literal colors onto static shapes, never a stylesheet or arbitrary selector.
function catalogColors($) {
  const styles = new Map()
  for (const style of $('style').toArray()) {
    const text = $(style).text().split('@')[0]
    if (text.length > 32768) continue
    for (const rule of text.matchAll(/(?:^|})\s*(\.[\w-]{1,80}|path)\s*\{([^{}]{1,512})(?=})/g)) {
      for (const declaration of rule[2].split(';')) {
        const color = /^\s*(fill|stroke)\s*:\s*(#[\da-f]{3,8}|black|white|none)\s*$/i.exec(declaration)
        if (color) styles.set(rule[1], { ...styles.get(rule[1]), [color[1]]: color[2] })
      }
    }
  }
  return styles
}

// The public resizing service sometimes applies its 128px dimensions to the
// first child of a viewBox-only icon. Restore only these known broken exports.
function repairCatalogMark($, slug) {
  switch (slug) {
    case 'aeviamodeler_mcp':
      $('mask#oak[width="128"][height="128"]').attr({ width: '1986', height: '1360' })
      break
    case 'cdbx_mcp':
      $('g[stroke-width="128"]').attr('stroke-width', '2')
      break
    case 'etincel_mcp':
      $('rect.bar[width="128"][height="128"]').attr({ width: '4', height: '10' })
      break
    case 'honcho':
      $('rect[x="66.57"][width="128"][height="128"]').attr({ width: '16.52', height: '6.89' })
      break
    case 'wachete_mcp':
      if ($('svg > svg').length === 1) return $('svg > svg')
      break
    case 'hexclave':
      // One local copy of the static motif. Drop the additional glow filter.
      $('svg').first().append($('defs > g#benzene-mark').first())
      break
    case 'd2lbrightspace':
      // Inline this symbol once. Never follow a href or expand a use tree.
      const motif = $('symbol#D2L_Logo-Preferred').first()
      if (motif.length) {
        const group = $('<g/>').attr('transform', 'matrix(0.07,0,0,-0.07,0.02,22.74)')
        $('svg').first().append(group.append(motif.children()))
      }
      break
  }
}

// A clip may name a single local path. Copy only its numeric geometry,
// bounded across all clips. Never forward a URI or recursive reference.
function catalogClips($) {
  const paths = new Map()
  for (const shape of $('defs > path[id]').toArray()) {
    const { id, d } = shape.attribs
    if (d && /^[\w.-]{1,128}$/.test(id)) paths.set('#' + id, d)
  }
  let remaining = 128 * 1024
  for (const child of $('clipPath > use').toArray()) {
    const attrs = child.attribs
    const data = paths.get(attrs.href || attrs['xlink:href'] || attrs['ns1:href'])
    if (!data || attrs.transform || attrs.x || attrs.y || data.length > remaining) continue
    remaining -= data.length
    $(child).replaceWith($('<path/>').attr('d', data))
  }
}

function drawSvg(bytes, slug) {
  let xml = bytes.toString('utf8')
  if (slug) xml = xml.replace(/<!\[CDATA\[([^<>]{1,8192})\]\]>/g, '$1')
  if (/<!ENTITY|<!\[CDATA|\0/i.test(xml)) invalid()
  const $ = load(xml, { xml: true }, false)
  let roots = $.root().children()
  if (roots.length !== 1 || roots[0].name !== 'svg') invalid()
  if (slug) {
    roots = repairCatalogMark($, slug) || roots
    catalogClips($)
  }
  // Decode inline pixels directly. Never hand a renderer an image href.
  const children = roots.children()
  if (children.length === 1 && children[0].name === 'image') return embeddedImage(children[0], slug)
  if (/^interzoid(?:_mcp)?$/.test(slug) && $('image.light-icon').length === 1)
    return embeddedImage($('image.light-icon')[0], slug)
  if (slug === 'mails_so' && $('defs > image').length === 1) return embeddedImage($('defs > image')[0], slug)
  const colors = slug && catalogColors($)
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
    if (++count > (slug ? 2400 : 1200) || depth > 30) invalid()
    const { style = '', ...source } = node.attribs
    if (colors?.size) {
      Object.assign(source, colors.get(node.name))
      for (const name of (source.class || '').split(/\s+/)) Object.assign(source, colors.get('.' + name))
    }
    for (const entry of style.split(';')) {
      const [key, value] = entry.split(':')
      if (value && attrs.has(key.trim())) source[key.trim()] = value.trim().replace(/\s*!important$/i, '')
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

export const rasterizeLogo = async (input) => render(input)

// Only the offline generator can request a larger source. The HTTP route
// retains its 256 KiB cap and stricter format and geometry limits.
export async function rasterizeCatalogLogo(input, slug) {
  if (typeof slug !== 'string' || !/^[a-z0-9_][a-z0-9_-]{0,99}$/.test(slug)) invalid()
  return render(input, slug)
}

async function render(input, slug) {
  if (!(input instanceof Uint8Array) || !input.length || input.length > (slug ? 1024 : 256) * 1024) invalid()
  const bytes = Buffer.from(input)
  const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
  const source = png ? bytes : drawSvg(bytes, slug)
  const image = sharp(source, { limitInputPixels: 2048 * 2048, failOn: 'warning' })
  const meta = await image.metadata()
  if (
    (meta.pages ?? 1) !== 1 ||
    meta.width > 2048 ||
    meta.height > 2048 ||
    !(['png', 'svg'].includes(meta.format) || (slug && meta.format === 'jpeg'))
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
