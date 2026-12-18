import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  HandHeart,
  Heart,
  LockKeyhole,
  MapPin,
  Plus,
  Route,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
import { Bot } from './avatars'
import { Spin } from './ui'

const tools = {
  flex: [HandHeart, 'I’m in if…', 'Find time for everyone'],
  quiet: [Heart, 'Quiet Invites', 'Match in private'],
  travel: [Route, 'Take Turns Traveling', 'Find a fair spot'],
  turnout: [Users, 'Minimum Turnout', 'Set a headcount'],
}
const time = (n) => [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':')
const day = (d) =>
  new Date(d + 'T12:00').toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' })
const money = (n) => (n === 0 ? 'Free' : '€' + n)
const bestVenue = (view) => view.travel.venues.find((v) => v.id === view.travel.best)?.name
function Tile({ kind }) {
  const Symbol = tools[kind][0]
  return (
    <span className={'mt-icon ' + kind}>
      <Symbol />
    </span>
  )
}
export function MeetupLink({ groups, open }) {
  const matches = groups.reduce((n, g) => n + (g.meetups?.matches || 0), 0)
  const active = groups.reduce((n, g) => n + (g.meetups?.active || 0), 0)
  return (
    <button
      className="mt-entry"
      onClick={() => open('meetups', matches ? groups.find((g) => g.meetups?.matches)?.id : undefined)}
    >
      <span className="mt-stack">
        <Bot size={23} variant={1} />
        <Bot size={23} variant={2} />
      </span>
      <span>
        <b>Meetups</b>
        <small>
          {matches
            ? 'You have a private match'
            : active
              ? active + ' active · Plan with friends'
              : 'Private invites, fair spots & more'}
        </small>
      </span>
      <ChevronRight />
    </button>
  )
}
function Intro({ kind, children }) {
  return (
    <div className="mt-intro">
      <Tile kind={kind} />
      <div>
        <h3>{tools[kind][1]}</h3>
        <p>{children}</p>
      </div>
    </div>
  )
}
function Hint({ children, good = false, locked = false }) {
  return (
    <div className={'mt-hint' + (good ? ' ok' : '')} role="status">
      {locked ? <LockKeyhole /> : good ? <Check /> : <Sparkles />}
      <span>{children}</span>
    </div>
  )
}
function Submit({ busy, children }) {
  return (
    <button type="submit" className="primary full" disabled={busy}>
      {busy ? <Spin /> : null}
      {children}
    </button>
  )
}
function Field({ label, ...props }) {
  return (
    <label>
      {label}
      <input required maxLength={80} {...props} />
    </label>
  )
}
function Amount({ label = 'Cost per person (€)', value = 0, ...props }) {
  return (
    <Field
      label={label}
      type="number"
      inputMode="numeric"
      min="0"
      max="100000"
      defaultValue={value}
      {...props}
    />
  )
}
function Times({ from, until, startLabel = 'From', endLabel = 'Until' }) {
  return (
    <div className="mt-pair">
      <Field type="time" name="from" label={startLabel} defaultValue={from} />
      <Field type="time" name="until" label={endLabel} defaultValue={until} />
    </div>
  )
}
function DateField({ view, value }) {
  return <Field type="date" name="date" label={'Date · ' + view.zone} defaultValue={value || view.tomorrow} />
}
function DayTime({ date, zone }) {
  return (
    <span className="mt-date">
      <CalendarDays />
      {day(date)} · {zone}
    </span>
  )
}
function dataOf(e) {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget))
}
function removeButton(text, fn, busy) {
  return (
    <button type="button" className="mt-remove" title={text} aria-label={text} onClick={fn} disabled={busy}>
      <Trash2 />
    </button>
  )
}
function status(e) {
  if (e.status === 'confirmed') return 'Confirmed'
  if (e.status === 'past') return 'Ended'
  if (e.status === 'conflict') return 'No overlap'
  if (e.status === 'declined') return 'On hold'
  if (e.kind === 'turnout') return e.count + ' of ' + e.min + ' in'
  if (e.status === 'collecting') return e.reply ? 'Waiting' : 'Reply privately'
  if (!e.vote) return 'Review'
  return e.vote.yes ? 'You’re in' : 'Passed'
}
function EventRow({ event: e, go }) {
  return (
    <button className="mt-row" onClick={() => go('event', e.id)}>
      <Tile kind={e.kind} />
      <span>
        <b>{e.core.title}</b>
        <small>
          {day(e.date)} · {time(e.start ?? e.core.start)}
        </small>
      </span>
      <span className={'mt-status ' + e.status}>{status(e)}</span>
      <ChevronRight />
    </button>
  )
}

export function Meetups({ data, room, modal, act, busy, open, switchRoom }) {
  const sample = data.groups.find((g) => g.meetups?.sample)
  const [id, setId] = useState(
    modal.item || room?.id || sample?.id || (data.guest ? '' : data.groups[0]?.id) || '',
  )
  const [loaded, setLoaded] = useState(null)
  const [reload, setReload] = useState(0)
  const [page, setPage] = useState({ key: 'hub' })
  const panel = useRef(null)
  const group = data.groups.find((g) => g.id === id)
  const view = loaded?.id === id ? loaded.view : null
  const serial = useRef(0)
  const go = (key = 'hub', event) => setPage({ key, event })
  const choose = (roomId) => {
    setId(roomId)
    go()
  }
  useEffect(() => {
    if (!id) return
    const seq = ++serial.current
    act('meetups', { op: 'read' }, true, id).then((result) => {
      if (seq === serial.current) setLoaded({ id, view: result?.view })
    })
    return () => {
      ++serial.current
    }
  }, [id, group?.rosterKey, group?.meetups?.key, reload])
  useEffect(() => {
    const dialog = panel.current?.closest('dialog')
    if (dialog) dialog.scrollTop = 0
  }, [page, id])
  async function send(fields) {
    ++serial.current
    const response = await act('meetups', fields, false, id)
    if (response) setLoaded({ id, view: response.view })
    else setReload((v) => v + 1)
    if (!response || ['reply', 'signal', 'trip', 'estimates', 'vote', 'accept'].includes(fields.op)) {
      panel.current?.closest('dialog')?.scrollTo(0, 0)
    }
    return response
  }
  async function demo() {
    const result = await act('meetupDemo')
    if (result) {
      setLoaded({ id: result.room, view: result.view })
      choose(result.room)
    }
  }
  function launch(kind) {
    if (['quiet', 'travel'].includes(kind)) return go(kind)
    const active = view.events.filter((e) => e.kind === kind && e.status !== 'past')
    if (active.length === 1) return go('event', active[0].id)
    if (!active.length) return go(kind)
    go('list', kind)
  }
  const hub = page.key === 'hub'
  const selected = view?.events.find((e) => e.id === page.event)
  const shared = { view, send, busy, go, group, me: data.me }
  const groupSelect = !room && data.groups.length > 0 && (
    <select aria-label="Meetup group" value={id} onChange={(e) => choose(e.target.value)} disabled={busy}>
      {data.guest && !sample && <option value="">Choose a group</option>}
      {data.groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
          {g.meetups?.sample ? ' · Demo' : ''}
        </option>
      ))}
    </select>
  )
  return (
    <div className="mt" ref={panel}>
      {!hub && (
        <button className="mt-back" disabled={busy} onClick={() => go()}>
          <ArrowLeft /> {group?.name}
        </button>
      )}
      {hub && id && groupSelect}
      {!id ? (
        <>
          {data.guest && (
            <>
              <div className="mt-sky">
                <strong>Get the crew together</strong>
                <span>Four ways to plan with friends</span>
                <Bot variant={1} size={47} />
              </div>
              <div className="mt-features">
                {Object.entries(tools).map(([kind, [, name, desc]]) => (
                  <div key={kind}>
                    <Tile kind={kind} />
                    <span>
                      <b>{name}</b>
                      <small>{desc}</small>
                    </span>
                  </div>
                ))}
              </div>
              <button className="primary full" onClick={demo} disabled={busy}>
                {busy ? <Spin /> : <Sparkles />}Try with sample friends
              </button>
              <p className="mt-note">Adds a demo group with four fictional friends and simulated replies.</p>
            </>
          )}
          {groupSelect && (
            <>
              <h4>Or use one of your groups</h4>
              {groupSelect}
            </>
          )}
          {!data.groups.length && (
            <button className="outline full" onClick={() => open('create')}>
              Create a group
            </button>
          )}
        </>
      ) : !view ? (
        loaded?.id === id ? (
          <button className="outline full" onClick={() => setReload((x) => x + 1)}>
            Reload meetups
          </button>
        ) : (
          <div className="mt-loading">
            <Spin />
          </div>
        )
      ) : hub ? (
        <>
          <div className="mt-topline">
            <span>
              {view.members.length} {view.members.length === 1 ? 'member' : 'members'}
            </span>
            {view.sample ? <span>Demo · Simulated replies</span> : <span>{view.zone}</span>}
          </div>
          {view.members.length < 2 && (
            <>
              <Hint>Invite a friend to this group to start matching and planning.</Hint>
              <button className="outline full" onClick={() => (room ? open('invite') : switchRoom(id))}>
                {room ? 'Invite a friend' : 'Open group to invite friends'}
              </button>
            </>
          )}
          <div className="mt-grid">
            {Object.entries(tools).map(([kind, [, name, desc]]) => {
              const matches = kind === 'quiet' && view.quiet.filter((s) => s.match).length
              return (
                <button
                  key={kind}
                  onClick={() => launch(kind)}
                  disabled={kind !== 'travel' && view.members.length < 2}
                >
                  <Tile kind={kind} />
                  <b>{name}</b>
                  <small>
                    {matches ? matches + ' private ' + (matches === 1 ? 'match' : 'matches') : desc}
                  </small>
                </button>
              )
            })}
          </div>
          {view.events.length > 0 && (
            <>
              <h4>Group meetups</h4>
              {view.events.map((e) => (
                <EventRow event={e} key={e.id} go={go} />
              ))}
            </>
          )}
          {data.guest && !view.sample && !room && (
            <button className="mt-text" onClick={sample ? () => choose(sample.id) : demo} disabled={busy}>
              <Sparkles /> Try with sample friends
            </button>
          )}
          {view.sample && (
            <p className="mt-note">
              {view.events.some((e) => e.status !== 'past')
                ? 'Try coffee with Mia tomorrow in Quiet Invites. Sample friends respond automatically.'
                : 'These examples have ended. Start a new meetup or try a fresh sample group.'}
            </p>
          )}
          {view.sample && data.guest && !room && !view.events.some((e) => e.status !== 'past') && (
            <button className="outline full" disabled={busy} onClick={demo}>
              Start fresh examples
            </button>
          )}
        </>
      ) : page.key === 'quiet' ? (
        <Quiet {...shared} />
      ) : page.key === 'travel' ? (
        <Travel {...shared} />
      ) : page.key === 'event' ? (
        selected ? (
          <Event {...shared} key={selected.id} event={selected} />
        ) : (
          <Hint>This meetup has closed.</Hint>
        )
      ) : page.key === 'list' ? (
        <>
          {view.events
            .filter((e) => e.kind === page.event)
            .map((e) => (
              <EventRow event={e} key={e.id} go={go} />
            ))}
          <button className="primary full" onClick={() => go(page.event)}>
            <Plus /> New meetup
          </button>
        </>
      ) : (
        <NewEvent {...shared} kind={page.key} />
      )}
    </div>
  )
}

function NewEvent({ kind, view, send, busy, go }) {
  const flexible = kind === 'flex'
  const [extra, setExtra] = useState(false)
  const spot = bestVenue(view)
  async function submit(e) {
    const f = dataOf(e)
    const result = await send({
      op: 'create',
      kind,
      date: f.date,
      from: f.from,
      until: f.until,
      title: f.title,
      place: f.place,
      duration: Number(f.duration),
      price: Number(f.price),
      min: Number(f.min),
      extra: extra
        ? {
            title: f.extraTitle,
            place: f.extraPlace,
            from: f.extraTime,
            duration: Number(f.extraDuration),
            price: Number(f.extraPrice),
          }
        : null,
    })
    if (result) go('event', result.created)
  }
  return (
    <form onSubmit={submit}>
      <Intro kind={kind}>
        {flexible
          ? 'Pick the part everyone should be there for. Rally will find a time from private replies.'
          : 'Choose a time and the number of people needed. The meetup confirms as soon as enough friends join.'}
      </Intro>
      <Field
        name="title"
        label={flexible ? 'What should everyone join?' : 'Meetup name'}
        placeholder={flexible ? 'Birthday wishes & photo' : 'Five-a-side football'}
      />
      <Field name="place" label="Meeting spot" placeholder="Where to meet" defaultValue={spot || ''} />
      {spot && <p className="mt-note">Suggested from your group’s travel times. You can change it.</p>}
      <DateField view={view} />
      {flexible ? (
        <Times from="18:00" until="20:00" startLabel="Earliest start" endLabel="Latest finish" />
      ) : (
        <div className="mt-pair">
          <Field type="time" label="Start time" name="from" defaultValue="19:00" />
          <Amount
            label="People needed"
            min="2"
            max={view.members.length}
            name="min"
            value={Math.min(3, view.members.length)}
          />
        </div>
      )}
      <div className="mt-pair">
        <Amount name="duration" label="Minutes" min="5" max="720" value={flexible ? 20 : 60} />
        <Amount name="price" label="€ per person" />
      </div>
      {flexible && (
        <label className="mt-check">
          <input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} />
          Add an optional activity afterward
        </label>
      )}
      {extra && (
        <div className="mt-box">
          <Field name="extraTitle" label="Optional activity" placeholder="Dinner" />
          <Field name="extraPlace" label="Where" placeholder="Restaurant name" />
          <Field name="extraTime" type="time" label="Start time" defaultValue="20:00" />
          <div className="mt-pair">
            <Amount name="extraDuration" label="Minutes" min="5" max="720" value={60} />
            <Amount name="extraPrice" label="Extra € each" value={18} />
          </div>
          <p>Rally leaves at least five minutes between activities. Allow more for travel if needed.</p>
        </div>
      )}
      <p>
        Everyone in {view.sample ? 'this demo group' : 'the group'} can see these details in Meetups.{' '}
        {view.sample ? 'Sample friends will reply automatically.' : 'Only confirmed votes count.'}
      </p>
      <Submit busy={busy}>
        Create meetup <ArrowRight />
      </Submit>
    </form>
  )
}

function Reply({ event: e, send, done, busy, sample }) {
  const old = e.reply
  async function save(form) {
    const result = await send({ op: 'reply', id: e.id, ...form, previous: old })
    if (result) done()
  }
  return (
    <form
      onSubmit={(ev) => {
        const f = dataOf(ev)
        save({ ...f, cap: Number(f.cap) })
      }}
    >
      <h4>
        <LockKeyhole /> Your private reply
      </h4>
      <Times
        from={time(old?.start ?? (sample && e.core.title === 'Mia’s birthday' ? 1170 : e.core.start))}
        until={time(old?.end ?? (e.extra ? e.extra.start + e.extra.duration : e.end))}
        startLabel="I can arrive at"
        endLabel="Leave by"
      />
      <Amount label="Maximum total spend (€)" name="cap" value={old?.cap ?? e.core.price} />
      <p>
        Rally checks your private group limits too. Your answers stay out of chat. Friends may still guess
        from the result.
      </p>
      {old && <p>Changing your reply resets approvals for everyone.</p>}
      <Submit busy={busy}>
        {old ? 'Save my reply' : 'Find a time for everyone'}
        <ArrowRight />
      </Submit>
      <button className="mt-text" type="button" disabled={busy} onClick={() => save({ pass: true })}>
        I’ll pass this time
      </button>
      {old && (
        <button type="button" className="outline full" onClick={done}>
          Keep previous reply
        </button>
      )}
    </form>
  )
}

function Stop({ leg, start, extra = false, end }) {
  return (
    <div className="mt-stop">
      <span className="mt-pin">
        <MapPin />
      </span>
      <div>
        <strong>
          {extra ? 'Optional · ' : ''}
          {leg.title}
        </strong>
        <span>
          {time(start ?? leg.start)}–{time(start != null ? start + leg.duration : end)} · {money(leg.price)}
          {leg.price ? ' each' : ''}
        </span>
        <small>{leg.place}</small>
      </div>
    </div>
  )
}
function Event({ event: e, view, busy, send, go }) {
  const [editing, setEditing] = useState(false)
  const [closing, setClosing] = useState(false)
  const flex = e.kind === 'flex'
  const confirmed = e.status === 'confirmed'
  const past = e.status === 'past'
  const approved = e.vote?.yes
  const proposed = e.start != null
  const shouldReply = flex && !past && (editing || !e.reply)
  const vote = (yes, extra = false) => send({ op: 'vote', id: e.id, token: e.token, yes, extra })
  return (
    <>
      <div className="mt-title">
        <Tile kind={e.kind} />
        <div>
          <h3>{tools[e.kind][1]}</h3>
          <DayTime date={e.date} zone={view.zone} />
        </div>
      </div>
      <div className="mt-box">
        {!proposed && <div className="mt-cap">{e.core.duration} minutes together in this window</div>}
        <Stop leg={e.core} start={e.start} end={e.end} />
        {e.extra && <Stop leg={e.extra} start={e.extra.start} extra />}
        {confirmed && (
          <div className="mt-good">
            <Check />
            Confirmed · {e.count} going{e.extra ? ' · ' + e.extraCount + ' staying after' : ''}
          </div>
        )}
      </div>
      {view.sample && <p className="mt-note">Demo · Four fictional friends and simulated replies.</p>}
      {shouldReply ? (
        <Reply event={e} busy={busy} send={send} sample={view.sample} done={() => setEditing(false)} />
      ) : past ? (
        <Hint>This meetup has ended.</Hint>
      ) : (
        <>
          {e.status === 'collecting' && (
            <Hint locked>
              {e.reply?.pass ? 'You passed privately.' : 'Reply saved.'} Rally is waiting for the rest of the
              group.
            </Hint>
          )}
          {e.status === 'conflict' && (
            <Hint>
              {e.reply?.pass ? 'You passed privately. ' : ''}This plan doesn’t fit everyone. Try another date
              or change your own reply.
            </Hint>
          )}
          {e.status === 'declined' && (
            <Hint>
              The whole group hasn’t agreed. This meetup is on hold until everyone approves or the organizer
              tries another date.
            </Hint>
          )}
          {!flex && (
            <div className="mt-meter">
              <b>
                {e.count} of {e.min} needed
              </b>
              <progress value={Math.min(e.min, e.count)} max={e.min} />
              <p>
                {confirmed
                  ? 'You can still change your RSVP. Dropping below the minimum reopens the meetup.'
                  : 'Rally confirms automatically at ' + e.min + ' yes votes.'}
              </p>
            </div>
          )}
          {proposed && (
            <>
              {approved ? (
                <Hint good>
                  You’re in{e.vote.extra ? ' for both parts' : e.extra ? ' for the shared activity only' : ''}
                  .{' '}
                  {confirmed
                    ? 'No booking or invite was sent.'
                    : flex
                      ? e.status === 'declined'
                        ? 'Your reply is saved.'
                        : 'Waiting for everyone to approve.'
                      : 'Your vote counts toward the minimum.'}
                </Hint>
              ) : e.vote ? (
                <Hint locked>You passed. You can still change your mind.</Hint>
              ) : flex && e.status !== 'declined' ? (
                <Hint good>All {e.min} can make the shared activity. Choose what to join.</Hint>
              ) : null}
              {!e.canJoin && <Hint locked>Your private limits conflict with this meetup.</Hint>}
              {e.extra && !e.canAdd && (
                <Hint locked>The extra activity falls outside your time or spending limit.</Hint>
              )}
              {e.canJoin && !approved && (
                <button className="primary full" disabled={busy} onClick={() => vote(true)}>
                  <Check />
                  {e.extra ? 'Join just the shared activity' : flex ? 'Approve meetup' : 'Count me in'} ·{' '}
                  {money(e.core.price)}
                </button>
              )}
              {e.canAdd && !e.vote?.extra && (
                <button className="outline full" disabled={busy} onClick={() => vote(true, true)}>
                  Join both · {money(e.core.price + e.extra.price)}
                </button>
              )}
              {e.vote?.extra && (
                <button className="outline full" disabled={busy} onClick={() => vote(true)}>
                  Switch to shared activity only
                </button>
              )}
              {(approved || !e.vote) && (
                <button className="mt-text" disabled={busy} onClick={() => vote(false)}>
                  {approved ? 'Withdraw my RSVP' : 'Pass privately'}
                </button>
              )}
            </>
          )}
          {flex && e.reply && (
            <button className="outline full" onClick={() => setEditing(true)} disabled={busy}>
              <LockKeyhole />
              Change my private reply
            </button>
          )}
          <p className="mt-note">Uses stated limits and replies. Check your own calendar before joining.</p>
        </>
      )}
      <div className="mt-tail">
        <button onClick={() => go(e.kind)} disabled={busy}>
          <Plus /> New meetup
        </button>
        {e.owner && !closing && <button onClick={() => setClosing(true)}>Close meetup</button>}
      </div>
      {closing && (
        <div className="mt-box">
          <b>Remove this meetup for everyone?</b>
          <div className="mt-tail">
            <button onClick={() => setClosing(false)}>Keep meetup</button>
            <button
              className="mt-danger"
              disabled={busy}
              onClick={async () => {
                if (await send({ op: 'cancel', id: e.id })) go()
              }}
            >
              Remove meetup
            </button>
          </div>
        </div>
      )}
    </>
  )
}

// Put the unique handle first so a long display name cannot conceal it in
// the native phone picker. The stable member ID remains the invite target.
function friendLabel(member) {
  return member ? '@' + member.username + ' · ' + member.name : 'Former member'
}

function Quiet({ view, me, send, busy }) {
  const friends = view.members.filter((m) => m.id !== me.id)
  const [friend, setFriend] = useState(friends[0]?.id)
  const editor = useRef()
  const existing = view.quiet.find((s) => s.friend === friend)
  async function submit(ev) {
    const f = dataOf(ev)
    await send({ op: 'signal', ...f, friend, id: existing?.id })
  }
  return (
    <>
      <Intro kind="quiet">
        Choose a friend, an activity and a day. Only a mutual choice with 30 minutes in common reveals a
        suggestion to you both.
      </Intro>
      {view.quiet.map((s) => {
        const match = s.match
        const name = friendLabel(friends.find((m) => m.id === s.friend))
        return (
          <div key={s.id} className={'mt-box mt-match' + (match ? ' mutual' : '')}>
            <div className="mt-cap">
              <Heart />
              {match ? (match.confirmed ? 'Confirmed for two' : 'It’s a match') : 'Only you can see this'}
            </div>
            <h3>
              {s.activity} with {name}
            </h3>
            <p>
              {day(s.date)} · {time(match?.start ?? s.start)}–{time(match ? match.start + 30 : s.end)} ·{' '}
              {view.zone}
            </p>
            {match &&
              (match.approved ? (
                <Hint good>
                  {match.confirmed
                    ? 'You both said yes. Agree on a spot directly.'
                    : 'You accepted. Waiting for your friend.'}
                </Hint>
              ) : null)}
            {match && (
              <button
                className={match.approved ? 'outline full' : 'primary full'}
                disabled={busy}
                onClick={() => send({ op: 'accept', id: s.id, token: match.token, yes: !match.approved })}
              >
                {match.approved ? 'Undo acceptance' : 'Accept this time'}
              </button>
            )}
            <div className="mt-tail">
              <button
                onClick={() => {
                  setFriend(s.friend)
                  editor.current?.scrollIntoView({ block: 'start' })
                }}
              >
                Edit below
              </button>
              <button disabled={busy} onClick={() => send({ op: 'forget', id: s.id })}>
                Withdraw invite
              </button>
            </div>
          </div>
        )
      })}
      {view.sample && !view.quiet.length && (
        <Hint>Try coffee with Mia tomorrow between 15:00 and 17:00. Her demo reply is already in.</Hint>
      )}
      <form ref={editor} onSubmit={submit}>
        <label>
          Friend
          <select value={friend} onChange={(ev) => setFriend(ev.target.value)}>
            {friends.map((f) => (
              <option key={f.id} value={f.id}>
                {friendLabel(f)}
              </option>
            ))}
          </select>
        </label>
        <div key={existing?.id || friend}>
          <label>
            Activity
            <select name="activity" defaultValue={existing?.activity || 'Coffee'}>
              {['Coffee', 'Walk', 'Dinner', 'Catch up'].map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <DateField view={view} value={existing?.date} />
          <Times from={time(existing?.start ?? 900)} until={time(existing?.end ?? 1020)} />
        </div>
        <p>
          {existing ? 'Replacing your invite clears both approvals. ' : ''}Nothing is posted to chat. Rally
          checks stated availability only. The invite expires at the end of your window.
        </p>
        <Submit busy={busy}>
          <LockKeyhole />
          {existing ? 'Replace private invite' : 'Save private invite'}
        </Submit>
      </form>
    </>
  )
}

function Travel({ view, send, busy, go, group }) {
  const { venues, trips, times } = view.travel
  const best = bestVenue(view)
  const [saved, setSaved] = useState(false)
  const [logged, setLogged] = useState(false)
  const [removing, setRemoving] = useState(null)
  async function addPlace(ev) {
    const node = ev.currentTarget
    if (await send({ op: 'venue', ...dataOf(ev) })) {
      node.reset()
      setSaved(false)
    }
  }
  async function estimates(ev) {
    const fields = dataOf(ev)
    const values = Object.fromEntries(
      venues.map((v) => [v.id, fields[v.id] === '' ? null : Number(fields[v.id])]),
    )
    if (await send({ op: 'estimates', times: values })) setSaved(true)
  }
  async function log(ev) {
    const node = ev.currentTarget
    const f = dataOf(ev)
    if (await send({ op: 'trip', venue: f.venue, minutes: Number(f.minutes) })) {
      node.reset()
      setLogged(true)
    }
  }
  return (
    <>
      <Intro kind="travel">
        Take the pressure off whoever has been traveling the most. Enter minutes, no addresses needed.
      </Intro>
      {logged && <Hint good>Trip logged. Your last three trips count toward the next pick.</Hint>}
      {best ? (
        <div className="mt-box mt-pick">
          <div className="mt-cap">
            <Route />
            Rally’s pick
          </div>
          <h3>{best}</h3>
          <p>
            Including the last three trips, this spot keeps the longest combined travel time as low as
            possible.
          </p>
          {view.sample && !logged && (
            <p className="mt-note">Try logging a 120-minute trip below to see how the pick changes.</p>
          )}
          <button className="outline full" onClick={() => go('flex')}>
            Plan here <ArrowRight />
          </button>
        </div>
      ) : (
        <Hint>
          Add two or more spots. Rally needs complete estimates from at least two friends to compare them.
        </Hint>
      )}
      {venues.length > 0 && (
        <form onSubmit={estimates} onChange={() => setSaved(false)}>
          <h4>
            <LockKeyhole /> Your one-way estimates
          </h4>
          <p>
            Only the spot names and suggestion are shared. Clear a time to leave yourself out of the
            comparison.
          </p>
          {venues.map((v) => (
            <div key={v.id}>
              <div className="mt-est">
                <label>
                  <span>{v.name}</span>
                  <input
                    type="number"
                    min="0"
                    max="720"
                    name={v.id}
                    placeholder="Min"
                    inputMode="numeric"
                    defaultValue={times[v.id] ?? ''}
                  />
                </label>
                {group?.admin && removeButton('Remove ' + v.name, () => setRemoving(v), busy)}
              </div>
              {removing?.id === v.id && (
                <div className="mt-box">
                  <b>Remove this spot and everyone’s estimates?</b>
                  <div className="mt-tail">
                    <button type="button" onClick={() => setRemoving(null)}>
                      Keep spot
                    </button>
                    <button
                      type="button"
                      className="mt-danger"
                      disabled={busy}
                      onClick={async () => {
                        if (await send({ op: 'deleteVenue', id: v.id })) setRemoving(null)
                      }}
                    >
                      Remove spot
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
          <Submit busy={busy}>
            {saved ? (
              <>
                <Check /> Estimates saved
              </>
            ) : (
              'Save estimates'
            )}
          </Submit>
        </form>
      )}
      {venues.length < 8 && (
        <form className="mt-add" onSubmit={addPlace}>
          <Field name="name" label="Add a group meeting spot" placeholder="Park or café" />
          <button type="submit" className="outline" aria-label="Add spot" disabled={busy}>
            <Plus />
          </button>
        </form>
      )}
      {(venues.length > 0 || trips.length > 0) && (
        <>
          <h4>
            <LockKeyhole /> My last three trips
          </h4>
          <p>
            Log how long it took to get there after each meetup. The next suggestion updates automatically.
          </p>
          {trips.map((t) => (
            <div className="mt-trip" key={t.id}>
              <span>{t.place}</span>
              <b>{t.minutes} min</b>
              {removeButton('Delete trip to ' + t.place, () => send({ op: 'removeTrip', id: t.id }), busy)}
            </div>
          ))}
          {!!venues.length && (
            <form onSubmit={log}>
              <div className="mt-pair">
                <label>
                  Meeting spot
                  <select name="venue">
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                <Field label="Minutes" name="minutes" type="number" inputMode="numeric" min="0" max="720" />
              </div>
              <button className="outline full" disabled={busy}>
                <Plus />
                Log trip
              </button>
            </form>
          )}
        </>
      )}
    </>
  )
}
