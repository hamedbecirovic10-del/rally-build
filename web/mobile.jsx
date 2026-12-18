import React, { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock3,
  ImagePlus,
  KeyRound,
  LayoutGrid,
  ListChecks,
  LockKeyhole,
  LogOut,
  MessageCircle,
  MessagesSquare,
  Network,
  PanelsTopLeft,
  Plus,
  Search,
  Settings,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { Bot } from './avatars'
import { MeetupLink } from './meetups'
import { GroupPhoto, ProfilePhoto } from './art'
import { Brand, Icon, Spin, ThemeToggle } from './ui'

const tabs = [
  ['Chats', MessageCircle],
  ['Plans', CalendarDays],
  ['Tasks', ListChecks],
  ['Settings', Settings],
]
function shortTime(stamp) {
  const time = new Date(stamp)
  const today = new Date()
  if (today.toDateString() === time.toDateString())
    return time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  today.setDate(today.getDate() - 1)
  if (today.toDateString() === time.toDateString()) return 'Yesterday'
  return time.toLocaleDateString('en', { month: 'short', day: 'numeric' })
}
function planDay(plan) {
  const date = new Intl.DateTimeFormat('en', {
    timeZone: plan.zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  })
  const local = Object.fromEntries(date.formatToParts().map(({ type, value }) => [type, Number(value)]))
  const delta = Date.parse(plan.date) - Date.UTC(local.year, local.month - 1, local.day)
  if (delta === 0) return 'Today'
  if (delta === 86400000) return 'Tomorrow'
  return new Date(plan.date + 'T12:00').toLocaleDateString('en', { month: 'short', day: 'numeric' })
}
export function PlanFacts({ plan: p }) {
  const date = new Date(p.date + 'T12:00').toLocaleDateString('en', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  })
  return (
    <div className="plan-facts">
      <div>
        <CalendarDays />
        <span>{date}</span>
        <small>{p.zone}</small>
      </div>
      <div>
        <Clock3 />
        <span>{p.start ? p.start + ' – ' + p.end : 'No time available'}</span>
        <small>{p.duration} min</small>
      </div>
      <div>
        <Users />
        <span>
          {p.party} {p.party === 1 ? 'person' : 'people'}
        </span>
        {p.price != null && <b>€{p.price} / person</b>}
      </div>
    </div>
  )
}
function highlightName(group) {
  if (!group) return 'Plan together'
  return group.plan.kind === 'meal' && group.plan.title.startsWith('Ember · ')
    ? 'Dinner at Ember'
    : group.plan.title
}
function Highlight({ group, hasGroups, open, switchRoom }) {
  const plan = group?.plan
  return (
    <button
      className="spotlight"
      onClick={() => (plan ? switchRoom(group.id, true) : open(hasGroups ? 'schedule' : 'create'))}
    >
      <span className="sky-bot">
        <Bot size={55} />
      </span>
      <span className="eyebrow">
        <CalendarDays />
        {plan ? 'Up next' : 'Get started'}
      </span>
      <strong>{highlightName(group)}</strong>
      <span className="spot-time">
        {plan
          ? planDay(plan) + ' · ' + plan.start
          : hasGroups
            ? 'Find a time that works'
            : 'Bring your people together'}
      </span>
      <span className="spot-go">
        {plan ? 'View plan' : hasGroups ? 'New plan' : 'New group'} <ArrowRight />
      </span>
    </button>
  )
}
function GroupList({ data, search, open, switchRoom }) {
  const [query, setQuery] = useState('')
  const groups = data.groups.filter(
    (g) =>
      !search ||
      [g.name, g.preview?.author, g.preview?.text]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <>
      {search && (
        <label className="group-search">
          <Search />
          <input
            placeholder="Groups or recent messages"
            type="search"
            aria-label="Search groups"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      )}
      <div className="section-title row spread">
        <h2>{search ? 'Results' : 'Your groups'}</h2>
        {!search && (
          <button className="accent-action" onClick={() => open('create')}>
            <Plus />
            New group
          </button>
        )}
      </div>
      <div className="chat-list">
        {groups.map((g) => {
          const m = g.preview
          const author = m?.actor === data.me.id ? 'You' : m?.author
          return (
            <button key={g.id} className="chat-row" onClick={() => switchRoom(g.id)}>
              <GroupPhoto group={g} size={52} />
              <span className="chat-info">
                <span className="row spread">
                  <b>{g.name}</b>
                  {m && <time dateTime={new Date(m.time).toISOString()}>{shortTime(m.time)}</time>}
                </span>
                <span className="snippet">
                  {m ? author + ': ' + (m.text || 'Attachment') : 'Start a conversation'}
                </span>
              </span>
            </button>
          )
        })}
        {!groups.length && (
          <div className="blank">
            <Bot variant={1} size={44} />
            <h2>{search ? 'No matching groups' : 'Your first group'}</h2>
            <p>
              {search
                ? 'Search by name or the latest group message.'
                : 'Create a group above or join one with an invite.'}
            </p>
            {!search && (
              <button className="outline" onClick={() => open('join')}>
                <KeyRound /> Join with invite
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
function Plans({ groups, plans, switchRoom, open, hasGroups }) {
  return (
    <>
      <div className="section-title row spread">
        <h1>Plans</h1>
        <button className="accent-action" onClick={() => open(hasGroups ? 'schedule' : 'create')}>
          <Plus />
          {hasGroups ? 'New plan' : 'New group'}
        </button>
      </div>
      {hasGroups && <MeetupLink groups={groups} open={open} />}
      {groups
        .filter((g) => g.meetups?.active || g.meetups?.matches)
        .map((g) => (
          <button key={g.id} className="mt-summary" onClick={() => open('meetups', g.id)}>
            <GroupPhoto group={g} size={29} />
            <span>
              <b>{g.name}</b>
              <small>
                {[
                  g.meetups.active > 0 &&
                    g.meetups.active + ' active ' + (g.meetups.active === 1 ? 'meetup' : 'meetups'),
                  g.meetups.matches > 0 && 'Private match',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
      {!plans.length && !groups.some((g) => g.meetups?.active || g.meetups?.matches) && (
        <div className="blank">
          <Bot variant={2} size={56} />
          <h2>No plans yet</h2>
          <p>Ask Rally to find a meeting time or plan a dinner with your group.</p>
        </div>
      )}
      {plans.map(({ id, name, plan, ...g }) => (
        <button key={id} className="plan-row" onClick={() => switchRoom(id, true)}>
          <span className="row">
            <GroupPhoto group={{ name, ...g }} size={28} />
            {name}
            <span className={'badge ' + plan.status}>
              {plan.canVote ? 'Your vote' : plan.status === 'stale' ? 'Outdated' : plan.status}
            </span>
          </span>
          <b>{plan.title}</b>
          <span className="row">
            <Clock3 />
            {planDay(plan)} {plan.start && ' · ' + plan.start + ' – ' + plan.end} · {plan.zone}
            <ChevronRight />
          </span>
        </button>
      ))}
    </>
  )
}
function Tasks({ groups, open, act, busy, switchRoom }) {
  const [done, setDone] = useState(false)
  const tasks = groups.flatMap((g) => g.tasks)
  const count = tasks.filter((t) => t.done).length
  return (
    <>
      <div className="section-title row spread">
        <h1>Tasks</h1>
        <button
          className="accent-action"
          onClick={() => {
            setDone(false)
            open(groups.length ? 'addTask' : 'create')
          }}
        >
          <Plus />
          {groups.length ? 'Add task' : 'New group'}
        </button>
      </div>
      <div className="phone-tabs">
        <button aria-pressed={!done} onClick={() => setDone(false)}>
          Open · {tasks.length - count}
        </button>
        <button aria-pressed={done} onClick={() => setDone(true)}>
          Done · {count}
        </button>
      </div>
      {groups.map((g) => {
        const filtered = g.tasks.filter((t) => t.done === done)
        if (!filtered.length) return null
        return (
          <section className="task-group" key={g.id}>
            <button className="row" onClick={() => switchRoom(g.id)}>
              <GroupPhoto group={g} size={30} />
              <b>{g.name}</b>
              <ChevronRight />
            </button>
            {filtered.map((task) => (
              <button
                key={task.id}
                role="checkbox"
                aria-checked={task.done}
                disabled={busy}
                onClick={() => act('task', { id: task.id, done: !task.done }, false, g.id)}
              >
                {task.done ? <CheckCircle2 /> : <Circle />} <span>{task.text}</span>
              </button>
            ))}
          </section>
        )
      })}
      {!tasks.some((t) => t.done === done) && (
        <div className="blank">
          <Bot size={50} mood="success" variant={3} />
          <h2>{done ? 'No completed tasks' : 'No open tasks'}</h2>
          <p>{done ? 'Check off a task to move it here.' : 'Tasks from all your groups appear here.'}</p>
        </div>
      )}
    </>
  )
}
function SettingsPage({ data, open, act, busy }) {
  return (
    <>
      <h1>Settings</h1>
      <button className="account-row" onClick={() => open('profile')}>
        <ProfilePhoto person={data.me} guest={data.guest} size={56} />
        <span>
          <b>{data.me.name}</b>
          <small>{data.guest ? 'Demo account' : data.me.email}</small>
        </span>
        <Camera />
      </button>
      <div className="setting-list">
        <div>
          <PanelsTopLeft /> Appearance <ThemeToggle />
        </div>
        <button onClick={() => open('apps')}>
          <LayoutGrid />
          Connected apps
          <ChevronRight />
        </button>
        <button onClick={() => open('join')}>
          <KeyRound />
          Join with invite
          <ChevronRight />
        </button>
        <button onClick={() => open('create')}>
          <Users />
          New group
          <ChevronRight />
        </button>
      </div>
      <small className="settings-note">
        {data.guest
          ? 'This demo belongs to this browser session. Signing out ends access to these groups. You can then create an account or start a fresh demo.'
          : 'Your profile photo is visible to members of your groups. Private preferences stay in their own group.'}
      </small>
      <button
        className="sign-out"
        disabled={busy}
        onClick={() => (data.guest ? open('leaveDemo') : act('logout'))}
      >
        <LogOut /> Sign out
      </button>
    </>
  )
}

export function MobileHome(props) {
  const { data, open, switchRoom } = props
  const [tab, setTab] = useState(() => new URLSearchParams(location.search).get('tab') || 'Chats')
  const [search, setSearch] = useState(false)
  function change(next) {
    setSearch(false)
    setTab(next)
    history.replaceState(null, '', next === 'Chats' ? location.pathname : '?tab=' + next)
  }
  const groups = [...data.groups].sort((a, b) => (b.preview?.time ?? 0) - (a.preview?.time ?? 0))
  const plans = groups
    .filter((g) => g.plan)
    .sort(
      (a, b) =>
        Number(!!b.plan.canVote) - Number(!!a.plan.canVote) ||
        (a.plan.date + a.plan.start).localeCompare(b.plan.date + b.plan.start),
    )
  const next = plans
    .filter((g) => ['pending', 'approved'].includes(g.plan.status))
    .sort((a, b) => (a.plan.date + a.plan.start).localeCompare(b.plan.date + b.plan.start))[0]
  return (
    <>
      <div className="home-scroll" key={tab}>
        {tab === 'Plans' ? (
          <Plans
            groups={groups}
            plans={plans}
            hasGroups={groups.length > 0}
            switchRoom={switchRoom}
            open={open}
          />
        ) : tab === 'Tasks' ? (
          <Tasks {...props} groups={groups} />
        ) : tab === 'Settings' ? (
          <SettingsPage {...props} />
        ) : (
          <>
            <header className="home-head">
              <Brand />
              {data.guest && <span className="demo-badge">Demo</span>}
              <Icon label="Memory map" onClick={() => open('memory')}>
                <Network />
              </Icon>
              <Icon label={search ? 'Close search' : 'Search'} onClick={() => setSearch(!search)}>
                {search ? <X /> : <Search />}
              </Icon>
              <Icon label="My profile" onClick={() => change('Settings')}>
                <ProfilePhoto person={data.me} guest={data.guest} />
              </Icon>
            </header>
            {!search && (
              <Highlight group={next} hasGroups={groups.length > 0} open={open} switchRoom={switchRoom} />
            )}
            {!search && !!groups.length && <MeetupLink groups={groups} open={open} />}
            <GroupList data={{ ...data, groups }} open={open} switchRoom={switchRoom} search={search} />
          </>
        )}
      </div>
      <nav className="tab-bar" aria-label="Main">
        {tabs.map(([label, Symbol]) => (
          <button key={label} aria-current={tab === label ? 'page' : undefined} onClick={() => change(label)}>
            <span>
              <Symbol />
              {label === 'Plans' && plans.some((g) => g.plan.canVote) && <i />}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </>
  )
}

export function RoomHeader({ room: r, open, direct, setDirect, goBack, planView }) {
  return (
    <header className="phone-head">
      <div className="row">
        <Icon label="Back to groups" onClick={goBack}>
          <ArrowLeft />
        </Icon>
        <button className="room-info" onClick={() => open('members')}>
          <GroupPhoto group={r} size={38} />
          <span>
            <b>{r.name}</b>
            <small>
              {r.members.length} {r.members.length === 1 ? 'member' : 'members'}
              <ChevronDown />
            </small>
          </span>
        </button>
        <ThemeToggle />
        <Icon label="Invite people" onClick={() => open('invite')}>
          <UserPlus />
        </Icon>
        <Icon label="Agent panel" onClick={() => open('rail')}>
          <Bot variant={r.avatar} size={28} />
        </Icon>
      </div>
      {!planView && (
        <div className="phone-tabs">
          <button aria-pressed={!direct} onClick={() => setDirect(false)}>
            <MessagesSquare /> Group chat
          </button>
          <button aria-pressed={direct} onClick={() => setDirect(true)}>
            <LockKeyhole /> Private agent chat
          </button>
        </div>
      )}
    </header>
  )
}

export function CreateItem({ kind, data, room, act, busy, close, switchRoom }) {
  const task = kind === 'addTask'
  const [id, setId] = useState(room?.id || data.groups[0].id)
  const [meal, setMeal] = useState(false)
  const [text, setText] = useState('')
  const [duration, setDuration] = useState('30')
  async function submit(event) {
    event.preventDefault()
    const title = text.trim()
    const message = meal
      ? '@Rally plan dinner https://menu.rally.example/ember'
      : '@Rally find ' + duration + ' minutes tomorrow' + (title ? ' for ' + title : '')
    const result = task
      ? await act('task', { text: title }, false, id)
      : await act('send', { text: message, private: false, nonce: crypto.randomUUID() }, false, id)
    if (!result) return
    close()
    if (!task && !room) switchRoom(id, true)
  }
  return (
    <form onSubmit={submit}>
      {!room && (
        <label>
          Group
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {data.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!task && (
        <div className="phone-tabs">
          <button type="button" aria-pressed={!meal} onClick={() => setMeal(false)}>
            Meeting
          </button>
          <button type="button" aria-pressed={meal} onClick={() => setMeal(true)}>
            Sample dinner
          </button>
        </div>
      )}
      {!meal && (
        <label>
          {task ? 'Task' : 'Meeting name'}
          <input
            placeholder={task ? 'What needs doing?' : 'Group meeting'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={task ? 300 : 100}
            required={task}
          />
        </label>
      )}
      {!task && !meal && (
        <label>
          Length
          <select value={duration} onChange={(e) => setDuration(e.target.value)}>
            {[15, 30, 45, 60, 90, 120, 180].map((n) => (
              <option key={n} value={n}>
                {n} minutes
              </option>
            ))}
          </select>
        </label>
      )}
      {!task && (
        <p className="muted">
          {meal
            ? 'Rally will check the sample menu at Ember for tomorrow. No booking will be made.'
            : 'Rally will look for a time tomorrow. No calendar invite will be sent.'}{' '}
          Your request will appear in the group chat.
        </p>
      )}
      <button className="primary full" disabled={busy || (task && !text.trim())}>
        {busy ? <Spin /> : task ? <Plus /> : <CalendarDays />}
        {task ? 'Add task' : 'Ask Rally to plan'}
      </button>
    </form>
  )
}

export function QuickActions({ direct, room, open, close, data, draft }) {
  const choices = direct
    ? [
        [Network, 'Memory map', null, 'memory'],
        [Users, 'Meetups', null, 'meetups'],
        [LockKeyhole, 'Set a budget', 'My max is €'],
        [Clock3, 'Set your availability', "I'm unavailable before "],
        [Trash2, 'Clear private limits', 'Clear my limits'],
      ]
    : [
        [Network, 'Memory map', null, 'memory'],
        [Users, 'Meetups', null, 'meetups'],
        [CalendarDays, 'New plan', null, 'schedule'],
        ...(room.plan ? [[Clock3, 'Update this plan', '@Rally replan']] : []),
        [ListChecks, 'Add task', null, 'addTask'],
        [BookOpen, 'Save a decision', '@Rally remember '],
        [MessagesSquare, 'Summarize chat', '@Rally recap'],
        ...(room.admin && data.demo ? [[Bot, 'Try a sample', null, 'demo']] : []),
      ]
  return (
    <div className="setting-list">
      {choices.map(([Symbol, title, value, modal]) => (
        <button
          key={title}
          onClick={(event) => {
            if (modal) return open(modal, modal === 'memory' ? { private: direct } : undefined)
            // Release the native focus trap before focusing the keyboard in this tap.
            event.currentTarget.closest('dialog').close()
            close()
            draft(value)
          }}
        >
          <Symbol size={23} />
          {title}
          <ChevronRight />
        </button>
      ))}
    </div>
  )
}

export function PhotoEditor({ room, data, kind, act, busy, close }) {
  const profile = kind === 'profile'
  const current = profile ? data.me : room
  const [image, setImage] = useState(undefined)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  async function choose(e) {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    setError('')
    if (file.size > 25 * 1024 * 1024) return setError('Choose a photo under 25 MB.')
    setLoading(true)
    let photo
    try {
      photo = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 512
      const side = Math.min(photo.width, photo.height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, 0, 0, 512, 512)
      setImage(canvas.toDataURL('image/jpeg', 0.85))
    } catch {
      setError('This photo could not be opened. Try a JPEG or PNG.')
    } finally {
      photo?.close()
      setLoading(false)
    }
  }
  const preview = { ...current, photo: image === undefined ? current.photo : image }
  return (
    <div className="photo-editor">
      {profile ? (
        <ProfilePhoto person={preview} guest={data.guest} size={104} />
      ) : (
        <GroupPhoto group={preview} size={104} />
      )}
      <h3>{current.name}</h3>
      <p className="muted">
        {profile ? 'Visible to people in your groups.' : 'Visible to members of this group.'} Photos are
        cropped to a square.
      </p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <label className="upload outline">
        <ImagePlus /> Choose photo
        <input
          type="file"
          accept="image/*"
          aria-label="Choose photo"
          disabled={busy || loading}
          onChange={choose}
        />
      </label>
      {preview.photo && (
        <button className="full outline" disabled={busy || loading} onClick={() => setImage(null)}>
          <Trash2 /> Remove photo
        </button>
      )}
      <button
        className="full primary"
        disabled={busy || loading || image === undefined || (!image && !current.photo)}
        onClick={async () => {
          if (await act('photo', { scope: profile ? 'profile' : 'group', image })) close()
        }}
      >
        {busy || loading ? <Spin /> : <Check />} Save changes
      </button>
    </div>
  )
}
