import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Eraser,
  ExternalLink,
  FlaskConical,
  Globe,
  Link2,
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
  const focusInput = useRef(true)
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
            onClick={(event) => {
              focusInput.current = event.detail > 0
              setTab(name)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
              e.preventDefault()
              focusInput.current = false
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
        {browser && <Browser focusInput={focusInput} room={room} act={act} sampleUrl={sampleUrl} />}
      </div>
      <div id="screen-Terminal" role="tabpanel" aria-labelledby="tool-Terminal" hidden={browser}>
        <Shell focusInput={focusInput} room={room} act={act} visible={!browser} />
      </div>
    </section>
  )
}

function Browser({ room, act, sampleUrl, focusInput }) {
  const [view, setView] = useState(null)
  const [input, setInput] = useState(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [zoom, setZoom] = useState(false)
  const [showLinks, setShowLinks] = useState(false)
  const [sampleOnly, setSampleOnly] = useState(false)
  const request = useRef(null)
  const currentAct = useRef(act)
  currentAct.current = act
  const field = useRef(null)
  const address = input ?? view?.url ?? ''
  let liveUrl
  try {
    const raw = address.trim()
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw)
    if (
      raw &&
      !/\s/.test(raw) &&
      !url.username &&
      !url.password &&
      url.hostname.includes('.') &&
      !url.hostname.endsWith('.example') &&
      !url.hostname.endsWith('.invalid')
    )
      liveUrl = url.href
  } catch {
    /* Still typing. */
  }
  const screen =
    view?.active && typeof view.image === 'string' && view.image.startsWith('data:image/jpeg;base64,')
      ? view.image
      : null
  const busy = !!progress
  const active = view?.active === true
  const links = view?.links ?? []
  const listing = showLinks && links.length > 0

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
      setSampleOnly(data.publicWeb === false)
      setView(
        data.active
          ? {
              active: true,
              url: data.url,
              image: data.image,
              title: data.title,
              provider: data.provider,
              expires: data.expires,
              links: Array.isArray(data.links) ? data.links : [],
            }
          : { active: false },
      )
      if (!data.active || op === 'open' || op === 'back' || op === 'refresh') {
        setZoom(false)
        setShowLinks(false)
      }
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
    // After the native dialog opens, desktop users can type immediately.
    // Never summon the mobile keyboard or interrupt arrow-key tab navigation.
    const frame = requestAnimationFrame(() => {
      if (focusInput.current && matchMedia('(pointer: fine)').matches)
        field.current?.focus({ preventScroll: true })
      focusInput.current = false
    })
    const timer = setInterval(poll, 3000)
    document.addEventListener('visibilitychange', poll)
    return () => {
      request.current = null
      cancelAnimationFrame(frame)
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
          if (!address.trim() || (busy && progress !== 'status')) return
          if (/\s/.test(address.trim())) {
            setError('Enter a website like wikipedia.org. To search the web, ask Rally in chat.')
            return
          }
          void run('open', { url: address.trim() })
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
            ref={field}
            aria-label="Page address"
            enterKeyHint="go"
            onFocus={(event) => {
              if (input == null) event.currentTarget.select()
            }}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            inputMode="url"
            spellCheck={false}
            maxLength={2048}
            value={address}
            disabled={busy && progress !== 'status'}
            placeholder={sampleOnly ? 'Sample menu only' : 'Enter a public web address'}
            onChange={(e) => setInput(e.target.value)}
          />
          <button
            type="submit"
            className="icon"
            title="Open page"
            aria-label="Open page"
            disabled={(busy && progress !== 'status') || !address.trim()}
          >
            <ArrowRight />
          </button>
        </div>
        {!!links.length && (
          <button
            type="button"
            className="computer-links-trigger"
            aria-expanded={listing}
            aria-label="Page links"
            title="Page links"
            disabled={busy}
            onClick={() => setShowLinks(!listing)}
          >
            <Link2 />
            <span>Links</span>
            {links.length}
          </button>
        )}
      </form>
      {error && (
        <div className="computer-error" role="alert">
          {error}
        </div>
      )}
      {liveUrl && (
        <a className="live-site" target="_blank" rel="noopener noreferrer" href={liveUrl}>
          <ExternalLink size={15} /> Open live site in your browser{' '}
          <small>Scripts and animations · outside Rally</small>
        </a>
      )}
      <div className="computer-frame" aria-busy={busy}>
        {listing ? (
          <nav className="computer-links" aria-label="Links from this page">
            {links.map(({ label, url }) => (
              <button type="button" key={url} disabled={busy} onClick={() => run('open', { url })}>
                <span>
                  <b>{label}</b>
                  <small dir="ltr">{url}</small>
                </span>
                <ArrowRight />
              </button>
            ))}
          </nav>
        ) : screen ? (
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
            <p>
              {sampleOnly
                ? 'Public browsing is off on this server. You can still explore the sample menu.'
                : 'Type a website above, then press Enter. Choose Links to explore a page. Scripts and sign-ins stay off.'}
            </p>
            <div className="computer-starters">
              {!sampleOnly && view && (
                <button
                  type="button"
                  className="outline"
                  disabled={busy}
                  onClick={() => run('open', { url: 'https://www.wikipedia.org/' })}
                >
                  <Globe />
                  Open Wikipedia
                </button>
              )}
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
          <Control
            label={zoom ? 'Fit screen' : 'Zoom in'}
            disabled={!screen || listing}
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? <ZoomOut /> : <ZoomIn />}
          </Control>
          <Control
            label="Scroll up"
            disabled={!active || busy || listing}
            onClick={() => run('scroll', { dy: -550 })}
          >
            <ArrowUp />
          </Control>
          <Control
            label="Scroll down"
            disabled={!active || busy || listing}
            onClick={() => run('scroll', { dy: 550 })}
          >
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
function Shell({ act, room, visible, focusInput }) {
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
      if (!result.active && (op !== 'status' || session?.active)) clear()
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
    if (
      !progress &&
      session &&
      (focusInput.current || document.activeElement?.getAttribute('role') !== 'tab')
    ) {
      if (matchMedia('(pointer: fine)').matches) prompt.current.focus({ preventScroll: true })
      focusInput.current = false
    }
  }, [lines, progress, visible, session])

  function navigate(e) {
    if (e.ctrlKey && e.key === 'l') {
      e.preventDefault()
      clear()
      return
    }
    if (e.ctrlKey && e.key === 'd' && !input) {
      e.preventDefault()
      void send('stop')
      return
    }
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
        <div
          ref={log}
          className="shell-log"
          role="log"
          aria-label="Terminal output"
          tabIndex={0}
          onClick={(event) => {
            if (event.target === event.currentTarget && !window.getSelection()?.toString())
              prompt.current?.focus()
          }}
        >
          {!lines.length && !running && (
            <div className="shell-starters">
              <p>
                Type a command below or pick one to try. Press Enter to run it. Type exit to stop your
                sandbox.
              </p>
              <div>
                {['pwd', 'ls -la', 'uname -s'].map((example) => (
                  <button
                    type="button"
                    key={example}
                    disabled={!session || !!progress}
                    onClick={() => {
                      setInput(example)
                      setIndex(null)
                      prompt.current?.focus()
                    }}
                  >
                    {example}
                  </button>
                ))}
              </div>
              <p>Each command starts in your workspace. Files last up to five minutes.</p>
            </div>
          )}
          {lines.map(({ command, output, exit }, i) => (
            <div className="shell-entry" key={i}>
              <div>
                <span>$</span> {command}
              </div>
              {output && <pre>{output}</pre>}
              {!output?.trim() && exit === 0 && <small className="shell-ok">Done · no output</small>}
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
            if (!session || progress || !input.trim()) return
            if (input.trim() === 'clear') return clear()
            if (/^exit(?:\s+\d+)?;?$/.test(input.trim())) return void send('stop')
            void send('run', input)
          }}
        >
          <span>$</span>
          <input
            ref={prompt}
            aria-label="Command"
            enterKeyHint="go"
            disabled={!session || !!progress}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={4096}
            placeholder={running ? 'Running…' : 'Enter a command'}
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
            Run <ArrowRight />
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
