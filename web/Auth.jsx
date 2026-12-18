import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Pause,
  Play,
  Users,
} from 'lucide-react'
import { Bot } from './avatars'
import { Camp } from './Camp'
import { Landing } from './Landing'
import './auth.css'

const examples = [
  {
    title: 'Bring the group together',
    note: 'One conversation across your paired chats. Mention Rally when you want a hand.',
    rows: [
      ['Hamed', 'Telegram', 'Anyone up for dinner at Ember tonight?'],
      ['Mate', 'Discord', 'I need to leave by eight.'],
      ['Lea', 'Rally', '@Rally can you find a table that works?'],
      ['Rally', 'Group chat', 'The early menu at 18:30 fits everyone. Nothing booked.'],
    ],
  },
  {
    title: 'Keep your reasons private',
    note: 'Set a limit in a private chat. Rally uses it to find a plan your group can agree on.',
    rows: [
      ['You', 'Private chat', 'Keep dinner under €18 for me. Please keep that between us.'],
      ['Echo', 'Private chat', 'I’ll use that limit without telling the group.'],
      ['Echo', 'Group chat', 'Ember has a €15 early menu. How about 18:30?'],
    ],
  },
  {
    title: 'Remember who promised what',
    note: 'Turn messages into a shared checklist. Each task leads back to the original conversation.',
    rows: [
      ['Mate', '14:08', 'I’ll record the walkthrough.'],
      ['Hamed', '14:12', 'I’ll test the invite link on mobile.'],
      ['Lea', '14:19', 'I can upload the final slides.'],
      ['Sprout', 'Group chat', 'Three tasks on the demo checklist.'],
    ],
  },
]

function Showcase() {
  const [index, show] = useState(0)
  const [paused, pause] = useState(false)
  const [pointing, hover] = useState(false)
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [keyboard, immediate] = useState(false)
  const example = examples[index]
  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(motion.matches)
    motion.addEventListener('change', update)
    return () => motion.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (paused || pointing || reduced) return
    const id = setInterval(() => {
      if (!document.hidden && matchMedia('(min-width: 871px)').matches) {
        immediate(false)
        show((i) => (i + 1) % examples.length)
      }
    }, 8500)
    return () => clearInterval(id)
  }, [paused, pointing, reduced])
  function move(e, n) {
    immediate(e.detail === 0)
    pause(true)
    show((n + examples.length) % examples.length)
  }
  return (
    <aside
      aria-label="Rally examples"
      aria-roledescription="carousel"
      className="auth-showcase"
      onMouseEnter={() => hover(true)}
      onMouseLeave={() => hover(false)}
      onFocus={(e) => {
        if (e.target.matches(':focus-visible')) pause(true)
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault()
          move(e, index + (e.key === 'ArrowRight' ? 1 : -1))
        }
      }}
    >
      <Camp scenic />
      <div
        key={index}
        className={'auth-slide' + (keyboard ? ' immediate' : '')}
        role="group"
        aria-roledescription="slide"
        aria-label={index + 1 + ' of ' + examples.length}
      >
        <h2>{example.title}</h2>
        <p>{example.note}</p>
        <div className="auth-messages">
          {example.rows.map(([from, source, body], i) => {
            const bot = ['Rally', 'Echo', 'Sprout'].indexOf(from)
            return (
              <div key={i} style={{ '--wait': 50 * i + 'ms' }}>
                {bot !== -1 && <Bot variant={bot} mood="success" size={30} />}
                <div>
                  <b>{from}</b>
                  <small>
                    {source === 'Private chat' && <LockKeyhole />}
                    {source}
                  </small>
                  <p>{body}</p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <div className="auth-pages">
        <button aria-label="Previous example" onClick={(e) => move(e, index - 1)}>
          <ChevronLeft />
        </button>
        {examples.map(({ title }, i) => (
          <button key={title} aria-label={title} aria-pressed={i === index} onClick={(e) => move(e, i)}>
            <i />
          </button>
        ))}
        <button aria-label="Next example" onClick={(e) => move(e, index + 1)}>
          <ChevronRight />
        </button>
        {!reduced && (
          <button aria-label={paused ? 'Play examples' : 'Pause examples'} onClick={() => pause(!paused)}>
            {paused ? <Play /> : <Pause />}
          </button>
        )}
      </div>
    </aside>
  )
}

export function Auth({ onSuccess, request, joinCode, theme, preview }) {
  const params = new URLSearchParams(location.search)
  const [signup, setSignup] = useState(!params.has('login'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, reveal] = useState(false)
  const [invite, setInvite] = useState(joinCode)
  // Opening a member link on the landing page can be a same-document navigation.
  // Read its fragment immediately, including when a user follows another invite.
  useEffect(() => {
    const followInvite = () => {
      setInvite(joinCode())
      setError('')
    }
    window.addEventListener('hashchange', followInvite)
    return () => window.removeEventListener('hashchange', followInvite)
  }, [joinCode])
  const starting = preview || params.has('start') || params.has('login') || params.has('room') || invite
  useEffect(() => {
    // Discard any legacy registration fragment, preserving member invitations.
    if (!invite && new URLSearchParams(location.hash.slice(1)).has('access'))
      history.replaceState(null, '', location.pathname + location.search)
  }, [invite])
  if (!starting) return <Landing enter={(create) => location.assign(create ? '/?start' : '/?login')} />
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const data = Object.fromEntries(new FormData(e.currentTarget))
      if (signup && invite) data.access = invite
      if (!data.username) delete data.username
      const result = await request(signup ? 'signup' : 'login', data)
      history.replaceState(null, '', location.pathname + (result.joined ? '' : location.hash))
      await onSuccess()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="auth">
      <header>
        <button className="auth-home" aria-label="Rally home" onClick={() => location.assign('/')}>
          <Bot size={24} />
          Rally
        </button>
        <nav aria-label="Learn about Rally">
          <a href="/#example">How it works</a>
          <a href="/#integrations">Apps</a>
          <a href="/#computer">Computer</a>
          {theme}
        </nav>
      </header>
      <Showcase />
      <article>
        <form onSubmit={submit}>
          <h1>{signup ? 'Create your account' : 'Welcome back to Rally'}</h1>
          {invite && (
            <div className="auth-joining">
              <Users />
              <span>You have a group invitation.</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setInvite('')
                  setError('')
                  history.replaceState(null, '', signup ? '/?start' : '/?login')
                }}
              >
                Skip invite
              </button>
            </div>
          )}
          {signup && (
            <label key="name">
              Display name
              <input autoComplete="name" name="name" placeholder="Your name" required maxLength={48} />
            </label>
          )}
          {signup && (
            <label key="username">
              Username
              <input
                name="username"
                placeholder="Auto-assigned if left blank"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                minLength={3}
                maxLength={24}
                pattern="[a-zA-Z0-9_]{3,24}"
                title="3 to 24 letters, numbers or underscores"
              />
            </label>
          )}
          <label key="email">
            Email
            <input
              type="email"
              name="email"
              autoComplete="email"
              maxLength={254}
              placeholder="name@example.com"
              required
            />
          </label>
          <div className="auth-password">
            <label htmlFor="account-password">Password</label>
            <input
              id="account-password"
              type={visible ? 'text' : 'password'}
              name="password"
              placeholder={signup ? 'At least 8 characters' : 'Your password'}
              autoComplete={signup ? 'new-password' : 'current-password'}
              required
              maxLength={256}
              minLength={signup ? 8 : 1}
            />
            <button
              type="button"
              aria-label={visible ? 'Hide password' : 'Show password'}
              aria-pressed={visible}
              onClick={() => reveal(!visible)}
            >
              {visible ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {error && (
            <div role="alert" className="error">
              {error}
            </div>
          )}
          <button type="submit" className="primary full" disabled={busy} aria-busy={busy}>
            {signup ? 'Create account' : 'Sign in'}{' '}
            {busy ? <LoaderCircle className="spin" /> : <ArrowRight />}
          </button>
          {preview && !joinCode() && (
            <button
              type="button"
              className="outline full guest-start"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await request('preview', {})
                  history.replaceState(null, '', location.pathname)
                  await onSuccess()
                } catch (err) {
                  setError(err.message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              <Bot size={24} /> Start a fresh demo
            </button>
          )}
          <div className="switch">
            {signup ? 'Already have an account?' : 'New to Rally?'}{' '}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                history.replaceState(null, '', (signup ? '/?login' : '/?start') + location.hash)
                setSignup(!signup)
                setError('')
                reveal(false)
              }}
            >
              {signup ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      </article>
    </main>
  )
}
