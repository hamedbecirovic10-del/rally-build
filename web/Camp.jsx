import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown } from 'lucide-react'
import { Bot, agentPalette } from './avatars'

// Hand-drawn in a small pixel grid. The valley follows the viewport, while
// the sun, ridgelines, pine silhouettes and reflections share a horizon.
function paint(canvas, night) {
  const scale = Math.max(2, Math.round(canvas.clientHeight / 280))
  const w = (canvas.width = Math.floor(canvas.clientWidth / scale))
  const h = (canvas.height = Math.floor(canvas.clientHeight / scale))
  if (!w || !h) return
  const g = canvas.getContext('2d')
  let seed = 812
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const box = (x, y, b, d, c) => {
    g.fillStyle = c
    g.fillRect(Math.floor(x), Math.floor(y), Math.max(1, Math.round(b)), Math.max(1, Math.round(d)))
  }
  const sky = g.createLinearGradient(0, 0, 0, h)
  const palette = night
    ? ['#0b0b10', '#0e101c', '#161832', '#20274d', '#2d4268', '#576995', '#9e8ab3']
    : ['#0b0b10', '#10101b', '#1b192e', '#392944', '#894158', '#ef7656', '#ffb269']
  palette.forEach((c, i) => sky.addColorStop(i * 0.121, c))
  box(0, 0, w, h, sky)
  const x0 = w / 2,
    y0 = h * 0.705
  const sunX = night ? w * 0.73 : x0
  const sunY = night ? h * 0.6 : y0
  const aura = g.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.59)
  aura.addColorStop(0, night ? '#c3dfff88' : '#ffb753')
  aura.addColorStop(0.38, night ? '#9a9cff33' : '#ff694744')
  aura.addColorStop(1, '#e5544200')
  box(0, 0, w, h, aura)
  for (let n = 0; n < (w * h) / 310; n++) {
    const x = random() * w,
      y = random() * h * 0.62
    const middle = Math.abs(x - x0) < Math.min(116, w * 0.42)
    if (middle && y < h * 0.52 && random() < 0.94) continue
    box(x, y, 1, 1, ['#ffffff40', '#ffecd357', '#c6bdff70', '#fff8c698'][n % 4])
    if (n % 31 === 0 && !middle) {
      box(x - 1, y, 3, 1, '#ffdfbbaa')
      box(x, y - 1, 1, 3, '#ffdfbbaa')
    }
  }
  const sun = h * (night ? 0.052 : 0.093)
  for (let y = -sun; y <= sun; y++) {
    const span = Math.sqrt(sun * sun - y * y)
    const shadow = Math.sqrt(Math.max(0, sun * sun - (y + sun * 0.34) ** 2))
    const crescent = Math.min(span * 2, span + sun * 0.48 - shadow)
    if (!night || crescent > 0)
      box(
        sunX - span,
        sunY + y - 3,
        night ? crescent : span * 2,
        1,
        night ? '#e1efff' : y < 0 ? '#ffe5a0' : '#ffb769',
      )
  }
  for (let k = 0; k < 34; k++) {
    const x = random() * w,
      y = (0.48 + random() * 0.23) * h
    if (Math.abs(x - x0) < sun * 1.6) continue
    const span = (0.07 + random() * 0.39) * h
    for (let i = 0; i < 5; i++) {
      const n = random() * 0.48
      box(
        x + span * n,
        y - i,
        span * (1 - n - i * 0.11),
        1,
        night ? '#919be419' : i ? '#6a365537' : '#ffad733b',
      )
    }
  }
  const ridge = (layer, base, amp, color) => {
    let v = 0
    for (let x = 0; x < w; x++) {
      const r = Math.abs((x - x0) / w) * 2
      v = v * 0.96 + (random() - 0.5) * 0.009
      const peak =
        0.16 * Math.sin(x * 0.082 + layer * 7) +
        0.08 * Math.sin(x * 0.161) +
        0.3 * Math.sin(x * 0.042 + layer * 2)
      const y = h * (base - amp * (r * (1 + peak) + v * 6))
      box(x, y, 1, h, color)
    }
  }
  ridge(1, 0.714, 0.145, night ? '#474673' : '#b45054')
  ridge(2, 0.735, 0.138, night ? '#303255' : '#783953')
  ridge(3, 0.757, 0.136, night ? '#202641' : '#472b49')
  box(0, 0.745 * h, w, h, night ? '#414971' : '#994650')
  for (let i = 0; i < 530; i++) {
    const y = random(),
      x = random() * w
    const reflect = Math.abs(x - x0) < sun * (random() + 0.24 + y)
    box(
      x,
      (0.744 + y * 0.13) * h,
      random() * h * 0.05,
      1,
      night ? '#8e98d944' : reflect ? '#ffbf6ea8' : '#49284d55',
    )
  }
  const pine = (x, y, height, c) => {
    const t = Math.floor(height)
    box(x - 1, y - t, 2, t, c)
    for (let j = 2; j < t * 0.92; j++) {
      const a = j / t,
        r = (0.026 + a * 0.18) * t * (((j % Math.ceil(t * 0.16)) / Math.ceil(t * 0.16)) * 0.51 + 0.65)
      box(x - r, y - t + j, 2 * r + 1, 1, c)
      if (random() < 0.55) box(x - r + random() * (r * 2), y - t + j, r, 2, c)
    }
  }
  for (const [j, color] of ['#2d213b', '#1d182b', '#100f1a', '#0b0b10'].entries()) {
    for (let x = 0; x < w; x++) {
      const r = Math.abs((x - x0) / w) * 2
      const y =
        h *
        (0.798 +
          j * 0.038 -
          Math.max(0, r - 0.16) * (0.29 - j * 0.03) +
          0.022 * Math.sin(x * 0.044 + j) * r +
          random() * 0.008)
      box(x, y, 1, h, color)
      if (r > 0.36 + j * 0.09 && random() < 0.29)
        pine(x, y + 3, h * (0.018 + r * random() * 0.086 * (j + 1)), color)
    }
  }
  for (let x = 0; x < w; x++) {
    const v = Math.abs(x - x0) / w
    const y = h * (0.878 + Math.max(0, v - 0.2) * 0.07)
    box(x, y, 1, h, '#0b0b10')
    if (random() < 0.4) box(x, y - random() * 3, 1, 2, '#0b0b10')
  }
  for (let n = 0; n < 100; n++) {
    const x = (random() - 0.5) * h * 0.88
    box(
      x0 + x,
      (0.872 + random() * 0.056) * h,
      random() * 5,
      1,
      Math.abs(x) < h * 0.1 ? '#ee643d6b' : '#6e39463d',
    )
  }
}

const crew = [
  [2, 'Sprout', 'Who’s recording the demo?', 'See the checklist', 'memory'],
  [1, 'Echo', 'Your limits stay with me.', 'Set a private limit', 'example'],
  [0, 'Rally', 'Slides or a live build?', 'Try a private vote', 'vote'],
  [4, 'Pip', 'You get the final say.', 'Review a draft', 'integrations'],
  [3, 'Orbit', 'Want to see my screen?', 'Explore a computer', 'computer'],
]

function Party({ go }) {
  const lineup = useRef(null)
  const [picked, setPicked] = useState(null)
  const [near, setNear] = useState(null)
  const chosen = crew[picked]
  const target = near ?? picked

  useEffect(() => {
    if (!chosen) return
    const dismiss = (e) => {
      if (e.key === 'Escape') {
        lineup.current.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
        setPicked(null)
      } else if (e.type === 'pointerdown' && !lineup.current.contains(e.target)) setPicked(null)
    }
    document.addEventListener('keydown', dismiss)
    document.addEventListener('pointerdown', dismiss)
    return () => {
      document.removeEventListener('keydown', dismiss)
      document.removeEventListener('pointerdown', dismiss)
    }
  }, [chosen])

  function select(e, i) {
    setPicked(i === picked ? null : i)
    if (i === picked || !e.detail || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const bot = e.currentTarget.querySelector('.camp-leap')
    bot.getAnimations().forEach((a) => a.cancel())
    const turn = i % 2 ? -1 : 1
    bot.animate(
      [
        { transform: 'none' },
        { transform: 'scale(1.09,.86)', offset: 0.14 },
        { transform: 'translateY(-42%) rotate(' + turn * 10 + 'deg) scale(.98,1.04)', offset: 0.46 },
        { transform: 'scale(1.05,.94)', offset: 0.79 },
        { transform: 'none' },
      ],
      { duration: 420, easing: 'ease-in-out' },
    )
  }

  return (
    <div ref={lineup} className="camp-lineup">
      <div
        role="group"
        aria-label="Meet the Rally bots"
        className="camp-party"
        onPointerLeave={() => setNear(null)}
      >
        {crew.map(([variant, name, , action], i) => (
          <button
            key={name}
            aria-label={name + ' · ' + action}
            aria-pressed={i === picked}
            tabIndex={picked === null || picked === i ? 0 : -1}
            style={{
              ...agentPalette(variant),
              '--delay': i * -1.27 + 's',
              '--look': target === null ? 0 : Math.sign(target - i),
            }}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') setNear(i)
            }}
            onClick={(e) => select(e, i)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && chosen) {
                e.preventDefault()
                lineup.current.querySelector('.camp-speech')?.focus()
              }
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault()
                const next = (i + (e.key === 'ArrowRight' ? 1 : -1) + crew.length) % crew.length
                e.currentTarget.parentElement.children[next].focus()
                setPicked(next)
              }
            }}
          >
            <span className="camp-leap">
              <span className="camp-idle">
                <Bot variant={variant} mood={picked === i ? 'success' : 'idle'} />
              </span>
              {picked === i && (
                <span className="camp-sparks" aria-hidden="true">
                  <i />
                  <i />
                </span>
              )}
            </span>
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {chosen && (
          <button
            className="camp-speech"
            key={chosen[1]}
            style={{ ...agentPalette(chosen[0]), '--index': picked }}
            onClick={() => {
              go(chosen[4])
              setPicked(null)
            }}
          >
            <span>
              <b>{chosen[1]}</b> {chosen[2]}
            </span>
            <span>
              {chosen[3]} <ArrowDown />
            </span>
          </button>
        )}
      </div>
      <span className="camp-hint" aria-hidden="true">
        {chosen ? 'Pick another bot' : 'Pick a bot'}
      </span>
    </div>
  )
}

// The last scene closes the loop with a small, replayable curtain call.
export function RollCall() {
  const [together, gather] = useState(false)
  return (
    <button
      className="roll-call"
      aria-label="Call the crew"
      aria-pressed={together}
      onClick={() => gather(!together)}
    >
      {crew.map(([variant, name], index) => (
        <span key={name} style={{ '--place': index - 2, '--wait': Math.abs(index - 2) * 65 + 'ms' }}>
          <Bot variant={variant} mood={together ? 'success' : 'idle'} />
        </span>
      ))}
    </button>
  )
}

export function Camp({ go, night = false, scenic = false }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const canvas = ref.current
    const resize = new ResizeObserver(() => paint(canvas, night))
    resize.observe(canvas)
    paint(canvas, night)
    return () => resize.disconnect()
  }, [night])
  return (
    <div className={'camp' + (night ? ' camp-night' : '')}>
      <canvas aria-hidden="true" ref={ref} />
      <div className="camp-fireflies" aria-hidden="true">
        {Array.from({ length: 18 }, (_, i) => (
          <i
            key={i}
            style={{
              left: ((i * 31) % 96) + 2 + '%',
              bottom: 11 + ((i * 13) % 27) + '%',
              animationDelay: i * -0.53 + 's',
            }}
          />
        ))}
      </div>
      {!night && !scenic && <Party go={go} />}
    </div>
  )
}
