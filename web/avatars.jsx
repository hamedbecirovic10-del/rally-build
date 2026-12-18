import React from 'react'

const friends = [
  {
    accent: ['#ffab89', '#a83813'],
    paint: ['#ff6137', '#d93f1c', '#ffb28b'],
    crown: 'M10 7V1h8v1h2v3h-5V4h-3v3z',
    shell: 'M4 6h16v2h2v3h2v6h-2v2h-3v3h-5v-2h-4v2H5v-3H2v-2H0v-6h2V8h2z',
    trim: 'M0 13h2v4H0zm22 0h2v4h-2zM5 19h14v1H5zm0 2h5v1H5zm9 0h5v1h-5z',
  },
  {
    accent: ['#c4b4ff', '#5d3eb6'],
    paint: ['#856be9', '#6546ca', '#c4b8ff'],
    crown: 'M3 9V2h3v2h2v2h2v3zm11 0V6h2V4h2V2h3v7z',
    shell: 'M4 6h16v2h2v10h-2v2h-3v2h-3v-2h-4v2H7v-2H4v-2H2V8h2z',
    trim: 'M2 14h2v4H2zm18 0h2v4h-2zM4 18h16v1H4zM5 5h1v2H5zm13 0h1v2h-1z',
  },
  {
    accent: ['#74e2bd', '#00644d'],
    paint: ['#24ad87', '#12775d', '#87ebbe'],
    crown: 'M11 8V5H7V4H5V1h5v2h2v2h1V3h2V2h5v3h-2v1h-5v2z',
    shell: 'M5 6h14v2h2v2h2v8h-2v2h-2v2h-4v-2H9v2H5v-2H3v-2H1v-8h2V8h2z',
    trim: 'M1 14h2v4H1zm20 0h2v4h-2zM5 19h14v1H5z',
  },
  {
    accent: ['#91c7ff', '#165d9f'],
    paint: ['#4796ef', '#266fcb', '#b0ddff'],
    crown: 'M5 7V4h2v3zm12 0V4h2v3zM4 1h4v4H4zm12 0h4v4h-4z',
    shell: 'M5 6h14v2h2v3h3v5h-3v3h-2v2h-3v2h-3v-3h-2v3H8v-2H5v-2H3v-3H0v-5h3V8h2z',
    trim: 'M0 14h3v2H0zm21 0h3v2h-3zM5 19h14v1H5z',
  },
  {
    accent: ['#ffa4c4', '#a22c5a'],
    paint: ['#eb6496', '#ba386a', '#ffaecd'],
    crown: 'M6 7V4h3V2h2v2h2V1h3v3h2v3z',
    shell: 'M4 6h16v2h2v5h2v6h-3v2h-4v1h-3v-2h-4v2H7v-1H3v-2H0v-6h2V8h2z',
    trim: 'M0 16h2v3H0zm22 0h2v3h-2zM3 19h18v1H3z',
  },
  {
    accent: ['#ffd080', '#815007'],
    paint: ['#e7a639', '#c37918', '#ffed90'],
    crown: 'M9 7V3h2V1h3v2h2v2h-3V4h-1v3z',
    shell: 'M4 6h16v2h2V7h2v10h-2v2h-3v3h-4v-2H9v2H5v-3H2v-2H0V7h2v1h2z',
    trim: 'M0 10h2v3H0zm22 0h2v3h-2zM2 17h20v1H2zM5 20h4v1H5zm10 0h4v1h-4z',
  },
]

export function hashName(name = '') {
  return [...String(name)].reduce((acc, char) => (Math.imul(acc, 31) + char.charCodeAt(0)) >>> 0, 0)
}

function friendFor(variant) {
  return friends[variant % friends.length] || friends[0]
}

export function agentPalette(variant) {
  const { paint, accent } = friendFor(variant)
  return { '--agent-color': paint[0], '--agent-dark': accent[0], '--agent-light': accent[1] }
}

export function Bot({ variant = 0, size = 30, mood = 'idle', className = '' }) {
  const friend = friendFor(variant)
  const [main, dark, light] = friend.paint
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={main}
      shapeRendering="crispEdges"
      className={'bot bot-' + mood + ' ' + className}
    >
      <path d={friend.crown} className="antenna" />
      <path d={friend.shell} />
      <path fill={dark} d={friend.trim} />
      <path fill={light} d="M5 7h6v1H5zm-2 2h2v2H3z" />
      <path className="visor" fill="#281e24" d="M5 10h14v1h1v5h-1v1H5v-1H4v-5h1z" />
      <g fill="#fffbed" className="eyes">
        {mood === 'success' ? (
          <path d="M6 13h1v-1h1v-1h2v1h1v2H9v-1H8v1H6zm7-1h1v-1h2v1h1v1h1v1h-2v-1h-1v1h-2z" />
        ) : mood === 'thinking' ? (
          <>
            {[7, 11, 15].map((x) => (
              <rect key={x} x={x} y="13" width="2" height="2" />
            ))}
          </>
        ) : mood === 'approval' ? (
          <path d="M7 11h3v4H7zm7-1h2v4h-2zm0 5h2v1h-2z" />
        ) : (
          <path d="M8 11h2v4H8zm6 0h2v4h-2z" />
        )}
      </g>
      {mood === 'thinking' && (
        <g fill={light}>
          <path className="spark" d="M22 1h1v2h2v1h-2v2h-1V4h-2V3h2z" />
          <path className="spark" d="M1 3h1v1h1v1H2v1H1V5H0V4h1z" />
        </g>
      )}
    </svg>
  )
}

const inks = [
  ['#fde3ca', '#8e4a1f'],
  ['#dcdffb', '#4b4d99'],
  ['#d5ebe7', '#1d695d'],
  ['#f6dce5', '#993657'],
  ['#dcebf8', '#376b90'],
  ['#efe4c5', '#775927'],
]

export function Portrait({ name = '?', size = 32, photo }) {
  const [failed, setFailed] = React.useState()
  if (photo && failed !== photo)
    return (
      <img
        className="portrait user-photo"
        alt=""
        width={size}
        height={size}
        src={photo}
        onError={() => setFailed(photo)}
      />
    )
  const label = String(name || '?').trim()
  const [background, color] = inks[hashName(label) % inks.length]
  return (
    <span
      aria-hidden="true"
      className="portrait"
      style={{
        '--paper-tone': background,
        '--ink-tone': color,
        width: size,
        height: size,
        fontSize: Math.round(size * 0.37),
      }}
    >
      {label
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => [...word][0])
        .join('')
        .toUpperCase()}
    </span>
  )
}

export function RoomIcon({ room, size = 42, working = false }) {
  const [failed, setFailed] = React.useState()
  return (
    <span aria-hidden="true" className="room-icon" style={{ width: size, height: size }}>
      {room.photo && failed !== room.photo ? (
        <img alt="" src={room.photo} onError={() => setFailed(room.photo)} />
      ) : (
        <Bot size={Math.round(size * 0.86)} variant={room.avatar} mood={working ? 'thinking' : 'idle'} />
      )}
    </span>
  )
}
