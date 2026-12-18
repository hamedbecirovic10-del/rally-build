import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, LoaderCircle, Minus, Plus, RotateCcw, Trash2, Users } from 'lucide-react'
import { Portrait } from './avatars'
import './photo-editor.css'

const SIZE = 512
const MAX_BYTES = 15_000_000
const MAX_PIXELS = 48_000_000
const initialView = { x: 0.5, y: 0.5, zoom: 1 }
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

async function readPhoto(file) {
  if (file.size > MAX_BYTES) throw new Error('Choose a photo no larger than 15 MB.')
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const startsWith = (...signature) => signature.every((b, i) => bytes[i] === b)
  const jpeg = startsWith(0xff, 0xd8, 0xff)
  const png = startsWith(137, 80, 78, 71, 13, 10, 26, 10)
  const webp = startsWith(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8)) === 'WEBP'
  const type = jpeg ? 'image/jpeg' : png ? 'image/png' : webp ? 'image/webp' : null
  if (!type || (file.type && file.type !== type)) {
    throw new Error('Choose a JPEG, PNG or WebP photo.')
  }

  let image
  try {
    // The bitmap is oriented once, then used for both the preview and the final JPEG.
    image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('This photo could not be opened. Try a different file.')
  }
  if (image.width * image.height > MAX_PIXELS) {
    image.close()
    throw new Error('Choose a smaller photo, up to 48 megapixels.')
  }
  return image
}

// Store the focal point in source coordinates so zooming preserves the chosen subject.
function frame(image, view) {
  const size = Math.min(image.width, image.height) / view.zoom
  const x = clamp(view.x * image.width - size / 2, 0, image.width - size)
  const y = clamp(view.y * image.height - size / 2, 0, image.height - size)
  return { x, y, size }
}

function boundView(image, view) {
  const { x, y, size } = frame(image, view)
  return { x: (x + size / 2) / image.width, y: (y + size / 2) / image.height, zoom: view.zoom }
}

function draw(canvas, image, view) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Photo editing is unavailable in this browser.')
  const { x, y, size } = frame(image, view)
  ctx.fillStyle = '#f6f3ed'
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, x, y, size, size, 0, 0, SIZE, SIZE)
}

function encode(canvas) {
  for (const quality of [0.92, 0.84, 0.72]) {
    const url = canvas.toDataURL('image/jpeg', quality)
    if (url.startsWith('data:image/jpeg;base64,') && url.length <= 700_000) return url
  }
  throw new Error('Could not prepare this photo. Try a different image.')
}

export function PhotoEditor({ name, photo, group = false, onSave, busy, onClose }) {
  const picker = useRef(null)
  const canvas = useRef(null)
  const drag = useRef(null)
  const generation = useRef(0)
  const hint = useId()
  const [image, setImage] = useState(null)
  const [view, setView] = useState(initialView)
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const locked = busy || saving || reading

  useEffect(
    () => () => {
      generation.current++
    },
    [],
  )
  useEffect(() => () => image?.close(), [image])
  useLayoutEffect(() => {
    if (!image) return
    try {
      draw(canvas.current, image, view)
    } catch (err) {
      setError(err.message)
      setImage(null)
    }
  }, [image, view])

  async function choose(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy || saving) return
    const id = ++generation.current
    setReading(true)
    setError('')
    drag.current = null
    try {
      const bitmap = await readPhoto(file)
      if (id !== generation.current) {
        bitmap.close()
        return
      }
      setView(initialView)
      setImage(bitmap)
    } catch (err) {
      if (id === generation.current) setError(err.message)
    } finally {
      if (id === generation.current) setReading(false)
    }
  }

  async function save(remove = false) {
    if (locked || (!image && !remove)) return
    setSaving(true)
    setError('')
    try {
      await onSave(remove ? null : encode(canvas.current))
    } catch (err) {
      setError(err.message || 'Could not save your photo. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  function zoom(value) {
    if (!locked) setView((v) => boundView(image, { ...v, zoom: clamp(value, 1, 4) }))
  }

  function pan(origin, dx, dy) {
    const { size } = frame(image, origin)
    setView(
      boundView(image, {
        x: origin.x - (dx * size) / image.width,
        y: origin.y - (dy * size) / image.height,
        zoom: origin.zoom,
      }),
    )
  }

  function startDrag(e) {
    if (locked || !e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, view }
  }

  function moveDrag(e) {
    const start = drag.current
    if (locked || start?.id !== e.pointerId) return
    const { width } = e.currentTarget.getBoundingClientRect()
    pan(start.view, (e.clientX - start.x) / width, (e.clientY - start.y) / width)
  }

  function moveKey(e) {
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
    if (locked || !arrows[e.key]) return
    e.preventDefault()
    const [dx, dy] = arrows[e.key]
    const step = e.shiftKey ? 0.1 : 0.025
    pan(view, dx * step, dy * step)
  }

  return (
    <div className="photo-editor" aria-busy={!!locked}>
      <input
        ref={picker}
        type="file"
        hidden
        data-testid="photo-input"
        accept="image/jpeg,image/png,image/webp"
        aria-label="Photo file"
        onChange={choose}
        disabled={!!locked}
      />
      <div className={'photo-stage' + (image ? ' editing' : '')}>
        {image ? (
          <canvas
            width={SIZE}
            height={SIZE}
            data-testid="photo-crop"
            ref={canvas}
            tabIndex={0}
            aria-label="Reposition photo"
            aria-describedby={hint}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onLostPointerCapture={() => {
              drag.current = null
            }}
            onKeyDown={moveKey}
          />
        ) : (
          <button
            type="button"
            className="photo-current"
            disabled={!!locked}
            onClick={() => picker.current.click()}
            aria-label="Select a new picture"
          >
            {photo ? (
              <img src={photo} alt={name} draggable={false} />
            ) : group ? (
              <Users className="photo-group-icon" />
            ) : (
              <Portrait name={name} size={116} />
            )}
            <span>
              <Camera />
            </span>
          </button>
        )}
      </div>
      {image && (
        <>
          <div className="photo-zoom">
            <button
              type="button"
              className="icon"
              aria-label="Zoom out"
              disabled={locked || view.zoom <= 1}
              onClick={() => zoom(view.zoom - 0.1)}
            >
              <Minus />
            </button>
            <input
              type="range"
              min="1"
              max="4"
              step="0.01"
              value={view.zoom}
              aria-label="Zoom photo"
              aria-valuetext={Math.round(view.zoom * 100) + '%'}
              disabled={!!locked}
              onChange={(e) => zoom(e.target.valueAsNumber)}
            />
            <button
              type="button"
              className="icon"
              aria-label="Zoom in"
              disabled={locked || view.zoom >= 4}
              onClick={() => zoom(view.zoom + 0.1)}
            >
              <Plus />
            </button>
            <output>{Math.round(view.zoom * 100)}%</output>
            <button
              type="button"
              className="icon"
              aria-label="Reset crop"
              title="Reset crop"
              disabled={!!locked}
              onClick={() => setView(initialView)}
            >
              <RotateCcw />
            </button>
          </div>
          <small id={hint}>Drag or use the arrow keys to reposition.</small>
        </>
      )}
      <div className="photo-options">
        <button type="button" className="outline" disabled={!!locked} onClick={() => picker.current.click()}>
          {reading ? <LoaderCircle className="spin" /> : <ImagePlus />}
          {image ? 'Change photo' : 'Choose photo'}
        </button>
        {photo && !image && (
          <button type="button" className="photo-remove" disabled={!!locked} onClick={() => save(true)}>
            <Trash2 />
            Remove photo
          </button>
        )}
      </div>
      {!image && <small>JPEG, PNG or WebP · Up to 15 MB</small>}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <small className="photo-visibility">
        <Users />
        {group
          ? 'Everyone in this group can see this photo.'
          : 'People in all your groups can see this photo.'}
      </small>
      <div className="photo-actions">
        <button type="button" className="outline" disabled={busy || saving} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!image || locked} onClick={() => save()}>
          {saving && image && <LoaderCircle className="spin" />}Save photo
        </button>
      </div>
    </div>
  )
}
