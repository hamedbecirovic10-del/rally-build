import React, { useState } from 'react'
import slugs from './logo-slugs.json'
import './app-logos.css'

const local = new Set(slugs)
// A small number of provider marks are white artwork on transparent pixels.
const reversed = new Set([
  'agentphone',
  'callonthego',
  'channel3',
  'genfeed_mcp',
  'mapflow',
  'maximem_mcp',
  'simple_localize',
  'simplelocalize_mcp',
])
const initials = (name) =>
  (name.match(/[\p{L}\p{N}]+/gu) || [])
    .slice(0, 2)
    .map((word) => [...word][0])
    .join('')
    .toUpperCase() || '?'

export function AppLogo({ app }) {
  const slug = String(app.slug || '').toLowerCase()
  const [failed, setFailed] = useState(null)
  const bundled = local.has(slug)
  const src = bundled ? '/assets/logos/' + slug + '.png' : '/api/logo?v=2&slug=' + encodeURIComponent(slug)
  const fallback = failed === src || !/^[a-z0-9_-]{1,100}$/.test(slug)
  return (
    <span
      aria-hidden="true"
      className={'toolkit-icon app-mark' + (fallback ? ' app-mark-initials' : '')}
      style={!fallback && reversed.has(slug) ? { background: '#252733' } : undefined}
    >
      {fallback ? (
        initials(app.name || slug)
      ) : (
        <img
          key={src}
          src={src}
          width="28"
          height="28"
          alt=""
          draggable={false}
          loading={bundled ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      )}
    </span>
  )
}

export default AppLogo
