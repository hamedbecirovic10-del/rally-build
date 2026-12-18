import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Globe,
  LockKeyhole,
  RotateCcw,
  Terminal,
  Users,
} from 'lucide-react'
import { Bot, Portrait, agentPalette } from './avatars'
import { Camp, RollCall } from './Camp'
import { commonChoice } from '../service/common-choice.mjs'
import './landing.css'

const arrivals = ['18:00', '18:30', '19:30']
const ceilings = [14, 16, 20]
const seatings = [
  { start: '18:00', end: '19:00' },
  { start: '18:30', end: '19:30' },
]

const work = [
  ['Mate', 'Record the walkthrough', 'I’ll record the walkthrough once the new build lands.', '14:08'],
  ['Hamed', 'Test the invite link', 'I’ve got the invite link. I’ll try it on my phone.', '14:12'],
  ['Lea', 'Upload the slides', 'Send me the final deck and I’ll upload the slides.', '14:19'],
]
const apps = [
  ['gmail', 'Gmail'],
  ['googlecalendar', 'Google Calendar'],
  ['github', 'GitHub'],
]
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches

function Label({ variant, children, done = false }) {
  return (
    <div className="story-label" style={agentPalette(variant)}>
      <Bot variant={variant} size={32} mood={done ? 'success' : 'idle'} />
      {children}
    </div>
  )
}

function Logo({ slug }) {
  return <img alt="" width="34" height="34" loading="lazy" src={'/assets/logos/' + slug + '.png'} />
}

const formats = ['Slides', 'Live build', 'Video']

function VoteExample({ enter }) {
  const [mine, setMine] = useState(formats)
  const toggle = (format) =>
    setMine((current) =>
      current.includes(format) ? current.filter((item) => item !== format) : [...current, format],
    )
  // Both teammates prefer slides and can also do a live build.
  const ballot = formats.map((format) => (mine.includes(format) ? '1' : '0')).join('')
  const winner = commonChoice(['210', '210', ballot])
  return (
    <section className="story vote-example" id="vote" aria-labelledby="vote-title" tabIndex={-1}>
      <div className="story-copy">
        <Label variant={0}>Private vote · Sample team</Label>
        <h2 id="vote-title">
          Say no <em>in private.</em>
        </h2>
        <p>
          Two teammates prefer slides. You won’t have time to make them. Uncheck Slides to see how Rally finds
          a format everyone accepts.
        </p>
        <button className="vote-start" onClick={() => enter(true)}>
          Create your group <ArrowRight size={17} />
        </button>
      </div>
      <div className="story-pane vote-pane">
        <header>
          <LockKeyhole size={17} />
          Your ballot <span>Private</span>
        </header>
        <div className="vote-options" role="group" aria-label="Acceptable pitch formats">
          {formats.map((format) => (
            <button
              type="button"
              role="checkbox"
              key={format}
              aria-checked={mine.includes(format)}
              onClick={() => toggle(format)}
            >
              <span>{mine.includes(format) && <Check size={14} strokeWidth={3} />}</span>
              {format}
            </button>
          ))}
        </div>
        <div className="vote-public">
          <header>
            <Users size={17} /> Group chat <span>3 of 3 voted</span>
          </header>
          <div className="vote-outcome" aria-live="polite" aria-atomic="true">
            <Bot size={46} mood={winner === null ? 'approval' : 'success'} />
            <div className="story-change" key={winner ?? 'none'}>
              <h3>{winner === null ? 'No overlap' : formats[winner]}</h3>
              <p>{winner === null ? 'Let’s try another format.' : 'Everyone can do this format.'}</p>
            </div>
          </div>
        </div>
        <div className="vote-note">
          <small>
            {winner === null
              ? 'Select Live build to find a match.'
              : winner === 1
                ? 'Uncheck Live build to try a conflict.'
                : 'Each change runs a new sample vote.'}
          </small>
          <button onClick={() => setMine(formats)} aria-label="Reset ballot">
            <RotateCcw size={15} />
            Reset
          </button>
        </div>
      </div>
    </section>
  )
}

function Dinner() {
  const [selected, select] = useState(0)
  const [budget, limit] = useState(1)
  const slot = seatings.find(
    (s) => s.start >= arrivals[selected] && s.end <= '20:00' && ceilings[budget] >= 15,
  )
  const reason = !slot
    ? 'No early table fits everyone. Try a different menu or another evening.'
    : slot.start === '18:30'
      ? 'The first table no longer works. This one still finishes before 20:00.'
      : 'The early menu fits the budget and leaves an hour to spare.'
  return (
    <section className="story dinner" id="example" aria-labelledby="dinner-title" tabIndex={-1}>
      <div className="story-copy">
        <Label variant={1}>Private planning</Label>
        <h2 id="dinner-title">
          What time works for <em>everyone?</em>
        </h2>
        <p>
          Change your arrival time or budget. Watch the plan update without telling the group whose limits
          changed.
        </p>
        <div className="arrival">
          <span>
            <LockKeyhole /> Only you and Rally
          </span>
          <div className="limit-row">
            Arrival
            <div className="story-switch" role="group" aria-label="Sample arrival time">
              <i style={{ transform: 'translateX(' + 100 * selected + '%)' }} />
              {arrivals.map((t, i) => (
                <button type="button" aria-pressed={i === selected} key={t} onClick={() => select(i)}>
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="limit-row">
            Budget
            <div className="story-switch" role="group" aria-label="Sample private budget">
              <i style={{ transform: 'translateX(' + 100 * budget + '%)' }} />
              {ceilings.map((n, i) => (
                <button type="button" aria-pressed={i === budget} key={n} onClick={() => limit(i)}>
                  €{n}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="story-pane dinner-chat">
        <header>
          <Bot size={32} />
          Dinner crew <span>Sample group chat</span>
        </header>
        <div className="chat-sample">
          <Portrait name="Hamed" size={32} />
          <div>
            <b>Hamed</b> <small>Telegram</small>
            <p>How about the early menu at Ember?</p>
          </div>
        </div>
        <div className="chat-sample">
          <Portrait name="Mate" size={32} />
          <div>
            <b>Mate</b> <small>Discord</small>
            <p>€20 max per person. I need to leave by 20:00.</p>
          </div>
        </div>
        <div className="landing-plan" aria-live="polite" aria-atomic="true">
          <div>
            <Bot size={26} mood={slot ? 'success' : 'approval'} />
            Rally<small>Not booked</small>
          </div>
          <div className="story-change" key={slot?.start || 'conflict'}>
            <h3>{slot ? slot.start + ' – ' + slot.end : 'No time works'}</h3>
            <p>{reason}</p>
          </div>
          <small>Sample menu &nbsp;·&nbsp; €15 per person &nbsp;·&nbsp; 60 min</small>
        </div>
      </div>
    </section>
  )
}

function Sprint() {
  const [todo, setTodo] = useState([])
  const [source, show] = useState(0)
  const [person, , message, clock] = work[source]
  return (
    <section id="memory" className="story sprint" aria-labelledby="sprint-title" tabIndex={-1}>
      <div className="story-copy">
        <Label variant={2} done={todo.length === work.length}>
          Group memory
        </Label>
        <h2 id="sprint-title">
          Who said they’d <em>do it?</em>
        </h2>
        <p>
          Rally turns promises in chat into a checklist. Follow a task back to the message where someone took
          it on.
        </p>
      </div>
      <div className="sprint-board">
        <div className="story-pane">
          <header>
            Hackathon demo{' '}
            <span aria-live="polite">{todo.length === 3 ? 'All done' : todo.length + ' of 3 done'}</span>
          </header>
          <div className="todo-meter">
            <i style={{ transform: 'scaleX(' + todo.length / work.length + ')' }} />
          </div>
          {work.map(([name, task], i) => (
            <div key={task} className="todo-line" data-selected={source === i}>
              <button
                role="checkbox"
                aria-label={task}
                aria-checked={todo.includes(i)}
                onClick={() => {
                  setTodo((list) => (list.includes(i) ? list.filter((j) => j !== i) : list.concat(i)))
                  show(i)
                }}
              >
                <span>
                  <Check />
                </span>
                {task}
              </button>
              <button
                aria-pressed={source === i}
                aria-label={'Show source from ' + name}
                onClick={() => show(i)}
              >
                <Portrait name={name} size={26} />
                <span>{name}</span>
                <ChevronRight />
              </button>
            </div>
          ))}
        </div>
        <div className="todo-source" aria-live="polite">
          <div key={source} className="story-change">
            <b>{person}</b>
            <small>Sample message · {clock}</small>
            <p>{message}</p>
          </div>
        </div>
      </div>
    </section>
  )
}

function AppsExample() {
  const [active, pick] = useState(0)
  const [approval, approve] = useState(false)
  const [slug, name] = apps[active]
  return (
    <section className="story integrations" id="integrations" aria-labelledby="apps-title" tabIndex={-1}>
      <div className="story-copy">
        <Label variant={4}>Connected apps</Label>
        <h2 id="apps-title">
          Your accounts. <em>Your call.</em>
        </h2>
        <p>
          Choose which accounts to connect once. Use them across groups. Check the exact sender, recipient and
          draft before you approve an email.
        </p>
        <div className="app-options" role="group" aria-label="App examples">
          {apps.map(([app, title], i) => (
            <button key={app} aria-pressed={i === active} onClick={() => pick(i)}>
              <Logo slug={app} />
              {title}
            </button>
          ))}
        </div>
      </div>
      <div className="story-pane app-example">
        <header>
          <Logo slug={slug} />
          {name}
          <span>
            <LockKeyhole /> Private sample
          </span>
        </header>
        <div key={slug} className="story-change">
          {active === 0 ? (
            <>
              <div className="mail-row">
                <span>From</span>me@example.com
              </div>
              <div className="mail-row">
                <span>To</span>lea@example.com
              </div>
              <div className="mail-body">
                <b>Demo rehearsal</b>
                <p>Hi Lea,</p>
                <p>Can we run through the slides at four? I’ll bring the laptop.</p>
              </div>
              <div className="mail-actions" aria-live="polite">
                <span>{approval ? 'Nothing was sent' : 'Demo only'}</span>
                {approval ? (
                  <>
                    <b>
                      <Check /> Approved
                    </b>
                    <button aria-label="Reset sample" onClick={() => approve(false)}>
                      <RotateCcw />
                    </button>
                  </>
                ) : (
                  <button onClick={() => approve(true)}>
                    Approve sample <ArrowRight />
                  </button>
                )}
              </div>
            </>
          ) : active === 1 ? (
            <>
              <div className="mail-body">
                <b>When can we rehearse?</b>
                <p>
                  Rally checks both calendars for an open half hour. Titles, guests and notes stay private.
                </p>
              </div>
              {['Personal', 'Work'].map((title, i) => (
                <div className="free-row" key={title}>
                  {title}
                  <span>
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <i key={n} data-free={i ? [1, 2, 3].includes(n) : [0, 2, 4, 5].includes(n)} />
                    ))}
                  </span>
                </div>
              ))}
              <div className="app-result">
                <Bot variant={4} size={28} />
                Everyone is free at 16:00.
              </div>
            </>
          ) : (
            <>
              <div className="mail-body">
                <b>How many open issues have I filed?</b>
                <p>Rally checks your selected account. The count stays in your private conversation.</p>
              </div>
              <div className="app-result">
                <Bot variant={4} size={28} />
                You have 3 open issues.
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

function ComputerExample() {
  const [shell, switchTo] = useState(false)
  return (
    <section className="story computer-story" id="computer" aria-labelledby="computer-title" tabIndex={-1}>
      <div className="story-copy">
        <Label variant={3}>My computer</Label>
        <h2 id="computer-title">
          A screen <em>only you</em> can see.
        </h2>
        <p>
          Inspect a page in read-only Chrome or run a command in a separate Linux sandbox. Even in the same
          group, everyone gets a private session.
        </p>
      </div>
      <div className="screen-frame">
        <div className="story-pane">
          <header>
            <div className="story-switch" role="group" aria-label="Computer preview">
              <i style={{ transform: shell ? 'translateX(100%)' : 'none' }} />
              <button aria-pressed={!shell} onClick={() => switchTo(false)}>
                <Globe />
                Chrome
              </button>
              <button aria-pressed={shell} onClick={() => switchTo(true)}>
                <Terminal />
                Terminal
              </button>
            </div>
            <span>Sample</span>
          </header>
          <div aria-live="polite">
            {shell ? (
              <div className="story-change sample-shell" key="linux">
                <pre>
                  <b>$</b> uname -s{'\n'}Linux{'\n\n'}
                  <b>$</b> printf "Ready for the demo"{'\n'}Ready for the demo{'\n\n'}
                  <b>$</b> <i />
                </pre>
              </div>
            ) : (
              <div className="story-change menu-sheet" key="menu">
                <div>
                  Sample restaurant <span>Menu</span>
                </div>
                <strong>
                  Ember
                  <i />
                </strong>
                <p>
                  Early menu <span>€15</span>
                </p>
                <small>Roast tomato soup and wild mushroom risotto</small>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function Start({ enter }) {
  return (
    <button onClick={() => enter(true)} className="landing-start">
      Start now <ArrowRight />
    </button>
  )
}

export function Landing({ enter }) {
  const scroll = useRef(null)
  const go = (id) => {
    const section = document.getElementById(id)
    if (!section) return
    section.focus({ preventScroll: true })
    section.scrollIntoView({
      block: section.offsetHeight > scroll.current.clientHeight ? 'start' : 'center',
      behavior: reduce() || scroll.current.dataset.keyboard ? 'instant' : 'smooth',
    })
  }
  useEffect(() => {
    const root = scroll.current
    const chapter = location.hash.slice(1)
    if (['vote', 'example', 'memory', 'integrations', 'computer'].includes(chapter)) {
      const section = document.getElementById(chapter)
      section?.scrollIntoView({
        block: section.offsetHeight > root.clientHeight ? 'start' : 'center',
        behavior: 'instant',
      })
    }
    if (!window.IntersectionObserver) return
    const reveal = new IntersectionObserver(
      (entries) => {
        for (const entry of entries)
          if (entry.isIntersecting) {
            if (!reduce() && !root.dataset.keyboard) entry.target.classList.add('in-view')
            reveal.unobserve(entry.target)
          }
      },
      { root, threshold: 0.08 },
    )
    root.querySelectorAll('.story,.landing-end').forEach((el) => reveal.observe(el))
    const scene = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) entry.target.toggleAttribute('data-paused', !entry.isIntersecting)
      },
      { root },
    )
    root.querySelectorAll('.camp').forEach((el) => scene.observe(el))
    return () => {
      reveal.disconnect()
      scene.disconnect()
    }
  }, [])
  return (
    <main
      className="landing"
      ref={scroll}
      onKeyDown={(e) => (e.currentTarget.dataset.keyboard = 'true')}
      onPointerDown={(e) => delete e.currentTarget.dataset.keyboard}
    >
      <section className="landing-hero">
        <header className="landing-bar">
          <div className="brand">
            <Bot size={38} />
            Rally
          </div>
          <nav aria-label="Explore Rally">
            <button onClick={() => go('vote')}>How it works</button>
            <button onClick={() => go('memory')}>Memory</button>
            <button onClick={() => go('integrations')}>Apps</button>
            <button onClick={() => go('computer')}>Computer</button>
          </nav>
          <button className="landing-login" onClick={() => enter(false)}>
            Sign in <ArrowUpRight />
          </button>
        </header>
        <div className="landing-copy">
          <h1>
            Meet Rally<span>.</span>
          </h1>
          <p>
            One AI assistant for your group.
            <br />A private space for each of you.
          </p>
          <div>
            <Start enter={enter} />
            <button className="landing-try" onClick={() => go('vote')}>
              Try a sample <ArrowDown />
            </button>
          </div>
        </div>
        <Camp go={go} />
      </section>
      <VoteExample enter={enter} />
      <Dinner />
      <Sprint />
      <AppsExample />
      <ComputerExample />
      <section className="landing-end">
        <Camp night />
        <div>
          <h2>Bring your crew.</h2>
          <Start enter={enter} />
        </div>
        <RollCall />
      </section>
      <footer>
        <span>
          <Bot size={24} />
          Rally
        </span>
        <button
          onClick={() => {
            scroll.current.scrollTo(0, 0)
            scroll.current.querySelector('.landing-login').focus({ preventScroll: true })
          }}
        >
          Back to top ↑
        </button>
      </footer>
    </main>
  )
}
