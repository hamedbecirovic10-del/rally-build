import React from 'react'
import { Bot, Portrait } from './avatars'

// Small pixel illustrations for the example groups. Real group photos always win.
const scenes = {
  'Dinner crew': (
    <>
      <path fill="#fdaa58" d="M12 14h2l9-10h2v2L14 17zM17 15l9-8h2v2l-11 8z" />
      <path fill="#ffe5b5" d="M7 6h2v3H7zm2-3h2v3H9zm2 6h2v2h-2zm2-4h2v4h-2z" />
      <path fill="#63323d" d="M4 13h3v-2h7v1h6v-1h5v2h3v6h-2v3h-2v2h-3v3H11v-3H8v-2H6v-3H4z" />
      <path fill="#ffb437" d="M6 15v-2h4v-1h4v2h5v-1h5v1h2v3H6z" />
      <path fill="#fff5c3" d="M8 12h1v-1h5v1h1v5H8zM5 16h22v3h-2v2h-2v2H9v-2H7v-2H5zM12 24h8v2h-8z" />
      <path fill="#ff7138" d="M10 13h3v3h-3zM6 18h20v1H6zM9 21h14v1H9z" />
      <path fill="#ed4930" d="M8 20h3v2H8zm5 0h3v2h-3zm5 0h3v2h-3zm5 0h1v2h-1z" />
      <path fill="#ffbf8f" d="M23 16h4v2h-4zM21 19h4v2h-4zM18 22h5v1h-5z" />
      <path fill="#77c386" d="M19 11h3v4h-3zm3 2h3v2h-3z" />
    </>
  ),
  'Weekend hike': (
    <>
      <path fill="#ffcf75" d="M20 5h4v1h2v5h-2v1h-4v-1h-1V6h1z" />
      <path fill="#54a494" d="M0 25l10-13 9 10 5-9 8 10v9H0z" />
      <path fill="#83d1bf" d="M4 24L16 7l13 17z" />
      <path fill="#387a75" d="M16 7l13 17H16z" />
      <path fill="#e1fff0" d="M10 16l6-9 7 9h-3l-2-2-2 2-2-2-2 2z" />
      <path fill="#235550" d="M0 23h3v-2h2v-3h4v2h3v2h3v2h4v-2h4v-1h5v1h4v10H0z" />
      <path
        fill="#102f36"
        d="M0 25h4l-3-1 4-5H3l3-6 3 6H7l4 5H8l3 2h11l-2-2 4-5h-2l3-6 3 6h-2l4 5h-2l4 1v7H0z"
      />
      <path fill="#5caf97" d="M17 24h3v1h-3v1h-3v1h5v2h3v3h-9v-2h3v-2h-5v-2h3v-1h3z" />
    </>
  ),
  'Launch crew': (
    <>
      <path fill="#ffe4ae" d="M6 8h1v4H6zm-1 1h3v2H5zM23 21h2v2h-2zM13 5h1v2h-1zM26 16h1v1h-1z" />
      <path fill="#ff704e" d="M6 17v-4h2v-2h7v7h6v6h-2v2h-4v-5H9v-4zM10 19h4v4l-5 4H5v-3z" />
      <path fill="#ffd075" d="M9 21h3v2l-4 2H7z" />
      <path fill="#faf2ff" d="M10 17v-2h2v-3h2V9h3V7h3V5h7v7h-2v3h-2v2h-3v2h-3v2h-3z" />
      <path fill="#bba4ef" d="M13 20l5-3h3v-2h2v-2h2v-1h1v3h-2v2h-2v2h-4v2h-4z" />
      <path fill="#fd7055" d="M19 6h2V5h6v6h-1v2zM10 17h4v3h-4z" />
      <path fill="#6b4a9a" d="M17 10h4v1h1v4h-1v1h-4v-1h-1v-4h1z" />
      <path fill="#64c8fd" d="M18 11h2v1h1v2h-1v1h-2v-1h-1v-2h1z" />
    </>
  ),
  'Game night': (
    <>
      <path fill="#242746" d="M4 13h1v-3h2V8h5v1h8V8h5v2h2v3h1v10h-2v2h-4l-4-4h-4l-4 4H6v-2H4z" />
      <path fill="#799deb" d="M4 14h2v-4h6v1h8v-1h6v4h2v8h-2v2h-4l-4-5h-4l-4 5H6v-2H4z" />
      <path fill="#d5e7ff" d="M5 14h1v-3h2V9h4v2h8V9h4v2h2v3h1v7h-1v1h-3l-4-4h-6l-4 4H6v-1H5z" />
      <path fill="#283356" d="M9 12h2v6H9zm-2 2h6v2H7zm8 2h2v1h-2z" />
      <path fill="#ee4672" d="M22 12h3v3h-3z" />
      <path fill="#7455dc" d="M19 15h3v3h-3z" />
      <path fill="#ffc776" d="M15 4h2v4h-2zm-1 1h4v2h-4z" />
    </>
  ),
  'Summer trip': (
    <>
      <path fill="#ffe186" d="M17 10h6v1h2v2h2v7H13v-7h2v-2h2z" />
      <path fill="#eb9258" d="M0 17h32v15H0z" />
      <path fill="#ffcf71" d="M13 18h14v1H13zm3 3h7v1h-7zm3 2h8v1h-8z" />
      <path fill="#905069" d="M0 20h9v1H0zm23 6h9v1h-9zm4-6h5v2h-5z" />
      <path
        fill="#392f4b"
        d="M0 25h5v-2h6v-6h1v-6H8v2H6v3H4v-6h2V8h5V7H9V5H6V4h6v1h2v3h1V6h3V5h5v2h-4v2h-3v1h3v2h2v4h-2v-2h-2v-2h-3v7h-1v5h4v2h3v2h12v4H0z"
      />
    </>
  ),
}
const backdrops = {
  'Dinner crew': '#733b32',
  'Weekend hike': '#357a7a',
  'Launch crew': '#4c387a',
  'Game night': '#304c85',
  'Summer trip': '#a45267',
}
export function GroupPhoto({ group, size = 50 }) {
  const scene = Object.hasOwn(scenes, group.name) && scenes[group.name]
  const style = { width: size, height: size, background: scene ? backdrops[group.name] : undefined }
  return (
    <span aria-hidden="true" className={'group-photo variant-' + group.avatar} style={style}>
      {group.photo ? (
        <img src={group.photo} alt="" />
      ) : scene ? (
        <svg viewBox="0 0 32 32" shapeRendering="crispEdges">
          {scene}
        </svg>
      ) : (
        <Bot size={size * 0.65} variant={group.avatar} />
      )}
    </span>
  )
}

export function ProfilePhoto({ person, size = 36, guest = false }) {
  if (person.photo) return <img className="portrait" src={person.photo} alt="" width={size} height={size} />
  if (!guest) return <Portrait name={person.name} size={size} />
  return (
    <svg
      aria-hidden="true"
      className="guest-pic"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      shapeRendering="crispEdges"
    >
      <path fill="#ffd19e" d="M0 0h24v24H0z" />
      <path fill="#372534" d="M5 10V7h1V5h2V3h8v1h2v1h2v7h-2v3H6v-5z" />
      <path fill="#764236" d="M7 6h2V4h5v1h-4v1H9v2H7z" />
      <path fill="#e68655" d="M5 11h14v4h-3v5H9v-4H7v-2H5z" />
      <path fill="#ffb476" d="M7 10h3V8h2v1h4v1h2v6h-2v1h-6v-1H8v-2H7z" />
      <path fill="#302436" d="M10 11h1v2h-1zm5 0h1v2h-1zm-3 4h2v1h-2z" />
      <path fill="#397077" d="M3 24v-3h2v-2h3v-1h2v1h5v-1h2v1h3v2h2v3z" />
      <path fill="#70c3ae" d="M6 21h3v3H6zm10-1h2v4h-2z" />
    </svg>
  )
}
