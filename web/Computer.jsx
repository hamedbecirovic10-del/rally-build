import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eraser,
  FlaskConical,
  Globe,
  LockKeyhole,
  Monitor,
  Power,
  RefreshCw,
  RotateCw,
  Terminal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Bot } from './avatars'
import './computer.css'

function Control({ label, children, ...props }) {
  return (
    <button type="button" className="icon" title={label} aria-label={label} {...props}>
      {children}
    </button>
  )
}

export function Computer({ room, act, sampleUrl }) {
  const [tab, setTab] = useState('Chrome')
  const browser = tab === 'Chrome'
  return (
    <section className="computer">
      <div className="computer-private">
        <LockKeyhole />
        Private · Only you here<span>{room.name}</span>
      </div>
      <div className="computer-tabs" role="tablist" aria-label="My computer">
        {['Chrome', 'Terminal'].map((name) => (
          <button
            key={name}
            type="button"
            id={'tool-' + name}
            role="tab"
            aria-controls={'screen-' + name}
            aria-selected={tab === name}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => setTab(name)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
              e.preventDefault()
              const next = browser ? 'Terminal' : 'Chrome'
              setTab(next)
              document.getElementById('tool-' + next).focus()
            }}
          >
            {name === 'Chrome' ? <Globe /> : <Terminal />}
            {name}
          </button>
        ))}
      </div>
      <div id="screen-Chrome" role="tabpanel" aria-labelledby="tool-Chrome" hidden={!browser}>
        {browser && <Browser room={room} act={act} sampleUrl={sampleUrl} />}
      </div>
      <div id="screen-Terminal" role="tabpanel" aria-labelledby="tool-Terminal" hidden={browser}>
        <Shell room={room} act={act} visible={!browser} />
      </div>
    </section>
  )
}

function Browser({ room, act, sampleUrl }) {
  const [view, setView] = useState(null)
  const [input, setInput] = useState(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [zoom, setZoom] = useState(false)
  const request = useRef(null)
  const currentAct = useRef(act)
  currentAct.current = act
  const address = input ?? view?.url ?? ''
  const screen =
    view?.active && typeof view.image === 'string' && view.image.startsWith('data:image/jpeg;base64,')
      ? view.image
      : null
  const busy = !!progress
  const active = view?.active === true

  async function run(op, fields = {}, auto = false) {
    // Polls never overlap a command. An explicit command supersedes any
    // pending poll and Stop may interrupt a pending navigation.
    if (request.current && (auto || (request.current.op !== 'status' && op !== 'stop'))) return
    const ticket = { op }
    request.current = ticket
    if (!auto) {
      setProgress(op)
      setError('')
    }
    try {
      const data = await currentAct.current('computer', { op, ...fields }, true)
      if (ticket !== request.current) return
      if (typeof data?.active !== 'boolean') throw Error('Could not verify the browser session.')
      setView(
        data.active
          ? {
              active: true,
              url: data.url,
              image: data.image,
              title: data.title,
              provider: data.provider,
              expires: data.expires,
            }
          : { active: false },
      )
      if (!data.active || op === 'open' || op === 'back') setZoom(false)
      if (op === 'stop' || op === 'open' || op === 'back' || op === 'refresh') setInput(null)
      if (auto)
        setError((prev) => (prev === 'Could not check the session. Refresh the view to retry.' ? '' : prev))
    } catch (e) {
      if (ticket !== request.current) return
      if (op === 'status' || op === 'stop') setView(null)
      setError(
        auto
          ? 'Could not check the session. Refresh the view to retry.'
          : e.message || 'Check the connection and try again.',
      )
    } finally {
      if (ticket === request.current) {
        request.current = null
        if (!auto) setProgress('')
      }
    }
  }

  useEffect(() => {
    const poll = () => {
      if (!document.hidden) void run('status', {}, true)
    }
    void run('status')
    const timer = setInterval(poll, 3000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      request.current = null
      clearInterval(timer)
      document.removeEventListener('visibilitychange', poll)
    }
  }, [])
  useEffect(() => {
    if (!Number.isFinite(view?.expires) || view.expires <= Date.now()) return
    const timer = setTimeout(
      () => {
        setView(null)
        setZoom(false)
        if (!document.hidden) void run('status', {}, true)
      },
      Math.max(0, view.expires - Date.now()) + 100,
    )
    return () => clearTimeout(timer)
  }, [view?.expires])
  return (
    <>
      <form
        className="computer-bar"
        onSubmit={(e) => {
          e.preventDefault()
          if (address.trim() && !busy) void run('open', { url: address.trim() })
        }}
      >
        <Control label="Back" onClick={() => run('back')} disabled={busy || !active}>
          <ArrowLeft />
        </Control>
        <Control label="Reload page" onClick={() => run('refresh')} disabled={busy || !active}>
          <RotateCw />
        </Control>
        <div className="computer-url">
          <Globe />
          <input
            aria-label="Page address"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            inputMode="url"
            spellCheck={false}
            maxLength={2048}
            value={address}
            disabled={busy && progress !== 'status'}
            placeholder="Enter a public HTTPS address"
            onChange={(e) => setInput(e.target.value)}
          />
          <button
            type="submit"
            className="icon"
            title="Open page"
            aria-label="Open page"
            disabled={busy || !address.trim()}
          >
            <ArrowRight />
          </button>
        </div>
      </form>
      {error && (
        <div className="computer-error" role="alert">
          {error}
        </div>
      )}
      <div className="computer-frame" aria-busy={busy}>
        {screen ? (
          <div className={'computer-screen' + (zoom ? ' zoom' : '')}>
            <img
              src={screen}
              alt={'Browser view of ' + (view.title || 'the current page')}
              draggable="false"
            />
          </div>
        ) : (
          <div className="computer-start">
            <Bot size={58} variant={room.avatar} mood={busy ? 'thinking' : 'idle'} />
            <h3>
              {busy
                ? 'Opening browser…'
                : active
                  ? 'Waiting for a screen'
                  : view
                    ? 'Open a page with Rally'
                    : 'Checking browser session'}
            </h3>
            <p>Read public pages in an isolated browser. Sign-ins, forms and scripts are disabled.</p>
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={() => run('open', { url: sampleUrl })}
            >
              <FlaskConical />
              Open sample menu
            </button>
          </div>
        )}
        {busy && screen && (
          <span className="computer-loading" role="status">
            <Bot variant={room.avatar} size={20} mood="thinking" />
            Updating view…
          </span>
        )}
      </div>
      <div className="computer-tools">
        <div className="computer-title">
          <Monitor />
          <div>
            <b>
              {active
                ? view.title || 'Browser view'
                : view
                  ? 'No active session'
                  : 'Session status unavailable'}
            </b>
            <small>{view?.provider && view.provider + ' · '}Read-only</small>
          </div>
        </div>
        <div className="computer-controls">
          <Control label="Refresh view" disabled={busy} onClick={() => run('status')}>
            <RefreshCw className={progress === 'status' ? 'spin' : ''} />
          </Control>
          <Control label={zoom ? 'Fit screen' : 'Zoom in'} disabled={!screen} onClick={() => setZoom(!zoom)}>
            {zoom ? <ZoomOut /> : <ZoomIn />}
          </Control>
          <Control label="Scroll up" disabled={!active || busy} onClick={() => run('scroll', { dy: -550 })}>
            <ArrowUp />
          </Control>
          <Control label="Scroll down" disabled={!active || busy} onClick={() => run('scroll', { dy: 550 })}>
            <ArrowDown />
          </Control>
        </div>
        <button
          className="outline computer-stop"
          type="button"
          disabled={progress === 'stop' || (!active && !busy && !error)}
          onClick={() => run('stop')}
        >
          <Power />
          End session
        </button>
      </div>
    </>
  )
}

// History belongs to this private dialog only. The room/account key on
// Workspace also discards it on navigation, logout and account changes.
function Shell({ act, room, visible }) {
  const [lines, setLines] = useState([])
  const [input, setInput] = useState('')
  const [index, setIndex] = useState(null)
  const [session, setSession] = useState(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [running, setRunning] = useState('')
  const draft = useRef('')
  const request = useRef(null)
  const prompt = useRef(null)
  const log = useRef(null)
  const currentAct = useRef(act)
  currentAct.current = act

  function clear() {
    setLines([])
    setIndex(null)
    setInput('')
    draft.current = ''
  }
  async function send(op, command) {
    if (request.current) return
    const ticket = {}
    request.current = ticket
    setProgress(op)
    setError('')
    if (op === 'run') {
      setRunning(command)
      setInput('')
      setIndex(null)
      draft.current = ''
    }
    if (op === 'stop') {
      clear()
      setRunning('')
    }
    try {
      const result = await currentAct.current('terminal', { op, command }, true)
      if (request.current !== ticket) return
      if (typeof result?.active !== 'boolean') throw Error('Could not verify the terminal session.')
      setSession({ active: result.active, expires: result.expires })
      if (!result.active) clear()
      if (op === 'run' && result.active) {
        const output = typeof result.output === 'string' ? result.output : ''
        setLines((prev) => [...prev.slice(-49), { command, output, exit: result.exitCode }])
      }
    } catch (e) {
      if (request.current !== ticket) return
      if (op === 'status') {
        clear()
        setSession(null)
      }
      if (op === 'run') setInput(command)
      setError(e.message || 'Could not reach the sandbox.')
    } finally {
      if (request.current === ticket) {
        request.current = null
        setProgress('')
        setRunning('')
      }
    }
  }
  useEffect(
    () => () => {
      request.current = null
    },
    [],
  )
  useEffect(() => {
    if (!visible) return
    const check = () => {
      if (!document.hidden) void send('status')
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => document.removeEventListener('visibilitychange', check)
  }, [visible])
  useEffect(() => {
    if (!session?.active || !Number.isFinite(session.expires)) return
    const timer = setTimeout(
      () => {
        clear()
        setSession({ active: false })
      },
      Math.max(0, session.expires - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [session])
  useEffect(() => {
    if (!visible) return
    log.current.scrollTop = log.current.scrollHeight
    if (!progress && session && document.activeElement?.getAttribute('role') !== 'tab') {
      prompt.current.focus({ preventScroll: true })
    }
  }, [lines, progress, visible, session])

  function navigate(e) {
    if (!lines.length || e.nativeEvent.isComposing || !['ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    if (index == null) draft.current = input
    const position = (index ?? lines.length) + (e.key === 'ArrowUp' ? -1 : 1)
    const next = Math.max(0, Math.min(lines.length, position))
    setIndex(next === lines.length ? null : next)
    setInput(lines[next]?.command ?? draft.current)
  }

  return (
    <div className="shell">
      <div className="shell-title">
        <Terminal />
        <b>Private Linux sandbox</b>
        <span role="status">
          {progress === 'run'
            ? 'Running…'
            : progress === 'stop'
              ? 'Stopping…'
              : progress === 'status'
                ? 'Checking…'
                : session?.active
                  ? 'Active'
                  : session
                    ? 'Idle'
                    : 'Unavailable'}
        </span>
      </div>
      <p className="shell-safety">No network access. Keep passwords and API keys out of commands.</p>
      <div className="shell-screen">
        <div ref={log} className="shell-log" role="log" aria-label="Terminal output" tabIndex={0}>
          {!lines.length && !running && (
            <p>
              Each command starts in your workspace. Files stay here until you stop the sandbox or it times
              out.
            </p>
          )}
          {lines.map(({ command, output, exit }, i) => (
            <div className="shell-entry" key={i}>
              <div>
                <span>$</span> {command}
              </div>
              {output && <pre>{output}</pre>}
              {Number.isInteger(exit) && exit !== 0 && <small>Exit code {exit}</small>}
            </div>
          ))}
          {running && (
            <div className="shell-entry">
              <div>
                <span>$</span> {running}
              </div>
              <Bot variant={room.avatar} size={22} mood="thinking" />
            </div>
          )}
        </div>
        {error && (
          <div className="computer-error" role="alert">
            {error}
          </div>
        )}
        <form
          className="shell-prompt"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault()
            if (session && !progress && input.trim()) void send('run', input)
          }}
        >
          <span>$</span>
          <input
            ref={prompt}
            aria-label="Command"
            disabled={!session || !!progress}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={4096}
            placeholder="Enter a command"
            value={input}
            onKeyDown={navigate}
            onChange={(e) => {
              setInput(e.target.value)
              setIndex(null)
            }}
          />
          <button
            aria-label="Run command"
            title="Run command"
            type="submit"
            className="icon"
            disabled={!input.trim() || !!progress || !session}
          >
            <ArrowRight />
          </button>
        </form>
      </div>
      <div className="computer-tools">
        <Control label="Refresh terminal" disabled={!!progress} onClick={() => send('status')}>
          <RefreshCw className={progress === 'status' ? 'spin' : ''} />
        </Control>
        <button
          className="outline computer-stop"
          type="button"
          disabled={!!progress || (!lines.length && !input)}
          onClick={clear}
        >
          <Eraser /> Clear
        </button>
        <button
          className="outline computer-stop shell-stop"
          type="button"
          disabled={!!progress || (!session?.active && !(session && error))}
          onClick={() => send('stop')}
        >
          <Power /> Stop terminal
        </button>
      </div>
    </div>
  )
}
