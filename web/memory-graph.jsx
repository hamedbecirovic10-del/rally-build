import React, { useMemo, useRef, useState } from 'react'
import { Maximize, Minus, Plus } from 'lucide-react'

const W = 360,
  H = 288
const colors = ['#ff9166', '#b19aff', '#61e4c5', '#79bcff', '#ff93bd', '#f2ca78', '#c5dc85']
const view = { x: 0, y: 0, k: 1 }
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const bound = (n, min, max) => Math.max(min, Math.min(max, n))
const label = (word) => word.slice(0, 1).toUpperCase() + word.slice(1, 13) + (word.length > 13 ? '…' : '')
const positions = [
  [177, 132],
  [66, 67],
  [290, 187],
  [76, 201],
  [289, 62],
  [181, 38],
  [181, 231],
]
// Pick a spread of topics so a single dense conversation cannot occupy all
// the labels. Every edge is an actual term membership or shared reference.
function layout(cards) {
  const candidates = new Map()
  for (const card of cards)
    for (const word of card.topics) {
      if (word.length < 3 && !card.marked.includes(word)) continue
      const topic = candidates.get(word) || { word, members: [], marks: 0 }
      topic.members.push(card)
      if (card.marked.includes(word)) topic.marks++
      candidates.set(word, topic)
    }
  const visible = new Set()
  const hubs = []
  const n = Math.min(7, Math.max(1, Math.ceil(cards.length / 3)))
  for (let i = 0; i < n; i++) {
    const strength = (t) =>
      t.marks * 2.7 + t.members.reduce((v, m) => v + (visible.has(m.id) ? 0.35 : 1.75), 0)
    const best = [...candidates.values()].sort((a, b) => strength(b) - strength(a))[0]
    if (!best || (best.members.length < 2 && !best.marks && i > 0)) break
    candidates.delete(best.word)
    best.members.forEach((m) => visible.add(m.id))
    const [x, y] =
      n === 2
        ? [
            [111, 110],
            [255, 172],
          ][i]
        : positions[i]
    hubs.push({ ...best, x, y, r: Math.min(15, 7 + Math.sqrt(best.members.length) * 2), color: colors[i] })
  }
  const placed = []
  const edges = []
  for (const [index, card] of cards.entries()) {
    const neighbors = hubs
      .filter((h) => card.topics.includes(h.word))
      .sort((a, b) => Number(card.marked.includes(b.word)) - Number(card.marked.includes(a.word)))
    const anchor = neighbors[0]
    const radius = card.type === 'decision' || card.type === 'task' ? 5.4 : card.type === 'answer' ? 3 : 3.7
    let best,
      score = -Infinity
    // A deterministic spiral makes zooming and reopening a room predictable.
    for (let i = 0; i < 130; i++) {
      const angle = index * 1.73 + i * 2.39996
      const length = anchor ? 26 + Math.sqrt(i) * 4.7 : 48 + Math.sqrt(i) * 10
      const x = (anchor?.x ?? 180) + length * Math.cos(angle)
      const y = (anchor?.y ?? 135) + length * Math.sin(angle)
      if (x < 12 || x > 348 || y < 14 || y > 274 || (x > 256 && y > 238)) continue
      const pos = { x, y }
      if (
        hubs.some(
          (h) =>
            dist(h, pos) < h.r + 9 ||
            (Math.abs(h.x - x) < label(h.word).length * 3.4 + 11 && Math.abs(h.y + h.r + 12 - y) < 15),
        )
      )
        continue
      const gap = Math.min(32, ...placed.map((p) => dist(p, pos) - p.r))
      const pull = neighbors.length > 1 ? dist(neighbors[1], pos) * 0.075 : 0
      const value = gap - length * 0.38 - pull
      if (value > score) {
        best = pos
        score = value
      }
    }
    const node = {
      ...(best || { x: 24 + index * 6, y: 264 }),
      card,
      r: radius,
      color: anchor?.color ?? '#adc0d6',
      neighbors,
    }
    placed.push(node)
    for (const hub of neighbors) edges.push({ from: hub, to: node, key: hub.word + '-' + card.id })
    // Draw the strongest cross-cluster link even if its label is hidden.
    const link = placed
      .filter((p) => p !== node && p.neighbors[0] !== anchor)
      .map((p) => ({
        p,
        terms: p.card.topics.filter((w) => card.topics.includes(w) && w.length > 2),
      }))
      .filter((e) => e.terms.length)
      .sort((a, b) => b.terms.length - a.terms.length)[0]
    if (link) edges.push({ from: link.p, to: node, key: link.p.card.id + '-' + card.id, via: link.terms })
  }
  return { hubs, placed, edges }
}
function normalize(k, x, y) {
  k = bound(k, 1, 3.8)
  const dx = ((k - 1) * W) / 2,
    dy = ((k - 1) * H) / 2
  return { k, x: bound(x, -dx, dx), y: bound(y, -dy, dy) }
}
function interactive(name, action) {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': name,
    onClick: action,
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        action()
      }
    },
  }
}
export function MemoryGraph({ cards, topic, select, read }) {
  const { hubs, placed, edges } = useMemo(() => layout(cards), [cards])
  const [camera, set] = useState(view)
  const [hover, setHover] = useState('')
  const pointers = useRef(new Map())
  const drag = useRef(false)
  const active = topic || hover
  const lit = (node) => !active || node.word === active || node.card?.topics.includes(active)
  const point = (e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - rect.left) * W) / rect.width, y: ((e.clientY - rect.top) * H) / rect.height }
  }
  function zoom(factor, center = { x: W / 2, y: H / 2 }) {
    set((c) => {
      const k = bound(c.k * factor, 1, 3.8),
        ratio = k / c.k
      return normalize(
        k,
        c.x * ratio + (center.x - W / 2) * (1 - ratio),
        c.y * ratio + (center.y - H / 2) * (1 - ratio),
      )
    })
  }
  function down(e) {
    if (!pointers.current.size) drag.current = false
    const pos = point(e)
    pointers.current.set(e.pointerId, { ...pos, origin: pos })
    e.target.setPointerCapture?.(e.pointerId)
  }
  function move(e) {
    const map = pointers.current
    const before = map.get(e.pointerId)
    if (!before) return
    const next = point(e)
    const second = [...map.entries()].find(([id]) => id !== e.pointerId)?.[1]
    if (!second && !drag.current && dist(next, before.origin) < 4) return
    drag.current = true
    map.set(e.pointerId, { ...next, origin: before.origin })
    if (second) {
      const size = dist(second, before)
      if (size > 0)
        zoom(dist(next, second) / size, { x: (next.x + second.x) / 2, y: (next.y + second.y) / 2 })
    } else set((c) => normalize(c.k, c.x + next.x - before.x, c.y + next.y - before.y))
  }
  function up(e) {
    pointers.current.delete(e.pointerId)
  }
  function tap(fn) {
    return (event) => {
      if (!event || !drag.current) fn()
    }
  }
  return (
    <div className="memory-graph">
      <svg
        viewBox="0 0 360 288"
        role="group"
        aria-label="Linked memory graph"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onWheel={(e) => zoom(e.deltaY < 0 ? 1.18 : 0.85, point(e))}
      >
        <defs>
          <pattern id="memory-grid" width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="7" cy="7" r=".65" fill="#b5c8ec" opacity=".19" />
          </pattern>
        </defs>
        <rect width="360" height="288" fill="url(#memory-grid)" />
        <g
          transform={
            'translate(' +
            (180 + camera.x) +
            ' ' +
            (144 + camera.y) +
            ') scale(' +
            camera.k +
            ') translate(-180 -144)'
          }
        >
          {edges.map(({ from, to, key, via }) => (
            <line
              key={key}
              x1={from.x}
              x2={to.x}
              y1={from.y}
              y2={to.y}
              stroke={via ? '#a6bede' : from.color}
              strokeWidth={via ? 0.78 : 1.07}
              opacity={active ? (lit(from) && lit(to) ? 0.91 : 0.065) : via ? 0.26 : 0.48}
            />
          ))}
          {placed.map((n) => (
            <g
              key={n.card.id}
              {...interactive(
                'Open ' + n.card.by + ' · ' + n.card.text.slice(0, 42),
                tap(() => read(n.card)),
              )}
              transform={'translate(' + n.x + ' ' + n.y + ')'}
              opacity={lit(n) ? 1 : 0.21}
              className="memory-star"
            >
              <circle r="10" fill="transparent" />
              {n.r > 5 && <circle r={n.r + 2.6} stroke={n.color} fill="none" opacity=".7" />}
              <circle r={n.r} fill={n.color} stroke="#141a29" strokeWidth="1.1" />
              <title>
                {n.card.by} · {n.card.text}
              </title>
            </g>
          ))}
          {hubs.map((h) => (
            <g
              key={h.word}
              className="memory-hub"
              {...interactive(
                label(h.word) + ' · ' + h.members.length + ' memories',
                tap(() => select(topic === h.word ? '' : h.word)),
              )}
              onMouseEnter={() => setHover(h.word)}
              onMouseLeave={() => setHover('')}
              transform={'translate(' + h.x + ' ' + h.y + ')'}
              opacity={lit(h) ? 1 : 0.45}
            >
              <circle r={h.r + 10} fill={h.color} opacity=".08" />
              <circle
                r={h.r + 4}
                fill={h.color}
                fillOpacity=".15"
                stroke={h.color}
                strokeOpacity={active === h.word ? 1 : 0.4}
                strokeWidth="1"
              />
              <circle r={h.r} fill={h.color} />
              <text textAnchor="middle" y="3.7" fill="#141621" fontSize="10.6" fontWeight="800">
                {h.members.length}
              </text>
              <text
                textAnchor="middle"
                fill="#fcfcff"
                stroke="#111520"
                strokeWidth="4"
                paintOrder="stroke"
                y={h.r + 15}
                fontWeight="700"
                fontSize="11.5"
              >
                {label(h.word)}
              </text>
            </g>
          ))}
        </g>
      </svg>
      <div className="memory-zoom">
        <button onClick={() => zoom(0.74)} aria-label="Zoom out">
          <Minus />
        </button>
        <button onClick={() => set(view)} aria-label="Fit graph">
          <Maximize />
        </button>
        <button onClick={() => zoom(1.38)} aria-label="Zoom in">
          <Plus />
        </button>
      </div>
    </div>
  )
}
