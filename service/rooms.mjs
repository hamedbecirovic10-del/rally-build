import { check, line, hash, uid } from './ledger.mjs'
import { personal, shared, explicit, choose, clock, proposal } from './choices.mjs'
import { meetupSummary } from './meetups.mjs'
import { recall, localOnly, privateCount } from './memory.mjs'
import { brain } from './reasoning.mjs'
import { createBrowser, MENU_URL } from './browser.mjs'
import { createApps } from './apps.mjs'
import { whatsappStatus } from './channels.mjs'

const examples = {
  link: ['Hamed', 'telegram', MENU_URL],
  budget: ['Mate', 'discord', '€20 max per person; I have to leave by 20:00'],
  later: ['Hamed', 'telegram', 'I’m unavailable before 18:30.'],
  conflict: ['Mate', 'discord', 'I can arrive at 19:30.'],
}
const messageLink = (text) => text.match(/https:\/\/[^\s<>"\]]+/i)?.[0].replace(/[,.!)]+$/, '')
const tag = /(?:^|\s)@rally(?=[\s,.!?:]|$)/i
const toRef = (...args) => hash(JSON.stringify(args))

export function workspace(db, env = process.env, provider = fetch) {
  const guard = (person, room) => db.require(person, room)
  const ai = brain(env, provider)
  const demo = env.RALLY_DEMO !== '0'
  const browser = createBrowser({ guard, env, activity: (room, event) => db.activity(room, event) })
  const apps = createApps({ guard, env, consent: (p, r) => !!guard(p, r).calendar })

  function state(me, selected, overview = false) {
    const groups = me ? db.groups(me.id) : []
    for (const group of groups) group.meetups = meetupSummary(db, group.id, me.id)
    const top = { me: me && { ...me, photo: db.profilePhoto(me.id) }, groups, demo, model: ai.name }
    if (!me || (!selected && !groups.length)) return top
    // The phone's tabs need public summaries, never another room's private
    // messages, pending shares, evidence screenshots or calendar settings.
    if (!selected && overview) {
      for (const group of groups) {
        const plan = db.proposal(me.id, group.id)
        if (plan) {
          const { id, title, kind, start, end, date, zone, status, canVote } = plan
          group.plan = { id, title, kind, start, end, date, zone, status, canVote }
        }
        group.tasks = db
          .rows("SELECT id,text,done FROM artifacts WHERE room=? AND kind='task' ORDER BY rowid", group.id)
          .map((task) => ({ ...task, done: !!task.done }))
      }
      return top
    }
    const id = selected || groups[0].id
    const info = guard(me.id, id)
    return {
      ...top,
      room: {
        ...groups.find((g) => g.id === id),
        members: db.members(id).map(({ name, id, photo }) => ({ id, name, photo })),
        calendar: !!info.calendar,
        whatsapp: info.creator === me.id ? whatsappStatus(env) : undefined,
        share: db.prefs(me.id, id, 'share'),
        messages: db.stream(me.id, id),
        private: db.stream(me.id, id, true),
        plan: db.proposal(me.id, id),
        tasks: db.collection(me.id, id, 'task'),
        decisions: db.collection(me.id, id, 'decision'),
        channels: db.rows('SELECT id,platform,title,history FROM feeds WHERE room=?', id),
        activity: db.rows('SELECT at,title,detail,image FROM logbook WHERE room=? ORDER BY rowid DESC', id),
      },
    }
  }

  function record(room, data, onceKey) {
    const post = db.write(room, '', data, onceKey)
    if (
      post &&
      !post.artifact &&
      (Object.keys(explicit(post.text)).length ||
        /\d|€|https?:|dinner|menu|tonight|tomorrow|can't|available|cancel|busy/i.test(post.text))
    )
      db.bump(room)
    return post
  }
  function artifact(room, kind, text, source) {
    db.run(
      'INSERT INTO artifacts VALUES(?,?,?,?,?,?)',
      uid(),
      room,
      kind,
      line(text, 500),
      0,
      JSON.stringify(source),
    )
  }
  function addTask(me, room, text, sample = false) {
    guard(me.id, room)
    const source = record(room, { actor: me.id, author: me.name, text, artifact: true, sample })
    artifact(room, 'task', text, source)
  }
  function sample(me, room, step) {
    db.require(me.id, room, true)
    check(demo, 'Demo controls are disabled.')
    if (step === 'sprint') {
      const existing = db.collection(me.id, room, 'task')
      for (const task of [
        'Hamed · Prepare a backup demo',
        'Mate · Rehearse the pitch',
        'Test the projector and audio',
      ]) {
        if (!existing.some((t) => t.text === task)) addTask(me, room, task, true)
      }
      return
    }
    check(Object.hasOwn(examples, step), 'Sample unavailable.', 400)
    const [author, platform, text] = examples[step]
    record(room, { author, platform, text, actor: 'demo-' + author, sample: true })
  }
  function answer(person, room, priv, text, extra = {}) {
    const { agent } = guard(person, room)
    db.write(room, priv ? person : '', { actor: agent, bot: true, author: 'Rally', text, ...extra })
    return text
  }
  function share(me, room, id, yes) {
    const pending = db.prefs(me.id, room, 'share')
    check(pending && pending.id === id && pending.expires > Date.now(), 'Sharing request expired.', 409)
    db.transaction(() => {
      db.prefs(me.id, room, 'share', null)
      if (yes) record(room, { author: me.name, actor: me.id, text: pending.text })
      answer(me.id, room, true, yes ? 'Shared that message.' : 'Kept private.')
    })
  }
  function localControl(me, room, text) {
    const intent = personal(text, db.prefs(me.id, room, 'limits'))
    db.prefs(me.id, room, 'share', null)
    if ('limits' in intent) {
      db.prefs(me.id, room, 'limits', intent.limits)
      return intent.limits
        ? 'Saved privately. I’ll apply this to future plans without naming you or sharing the limit.'
        : 'Your private limits are cleared.'
    }
    if (intent.clarifyBudget)
      return 'Kept private. I couldn’t confirm a spending limit. To set one, say “My maximum is €…” with the amount per person.'
    if (intent.hold) return 'Kept private. No changes were made to your limits.'
    if (intent.publish) {
      record(room, { author: me.name, actor: me.id, text: intent.publish })
      return 'Shared only “' + intent.publish + '” in the group.'
    }
    if (intent.preview) {
      db.prefs(me.id, room, 'share', { id: uid(), text: intent.preview, expires: Date.now() + 600000 })
      return 'Can I share this with the group?'
    }
  }

  async function schedule(user, room, rows, link, url, meeting) {
    const rev = guard(user, room).revision
    const party = db
      .members(room)
      .map(({ id, calendar }) => ({ id, calendar, limits: db.prefs(id, room, 'limits') }))
    const [menu, hints] = await Promise.all([
      meeting
        ? {
            verified: true,
            meeting: true,
            offers: [
              {
                title: meeting.title,
                price: 0,
                duration: meeting.length,
                slots: Array.from({ length: Math.floor((720 - meeting.length) / 15) + 1 }, (_, i) =>
                  clock(540 + i * 15),
                ),
              },
            ],
          }
        : browser.inspect(user, room, url),
      meeting ? { value: [], model: 'Local' } : ai.facts(rows),
    ])
    const constraints = shared(rows, hints.value)
    const result = await choose(menu, constraints, party, (person, slots) => apps.free(person, room, slots))
    const outcome = meeting ? 'No invite sent.' : 'Not booked.'
    const stale = () => rev !== guard(user, room).revision
    const retry = () =>
      answer(user, room, false, 'New information arrived. Please tag me again to update the plan. ' + outcome)
    if (stale()) return retry()
    if (result.winner) await menu.showChoice?.(result.winner.offer)
    if (stale()) return retry()
    const previous = db.proposal(user, room)
    const sameTopic = meeting
      ? previous?.kind === 'meeting' && previous.title === meeting.title
      : previous?.kind !== 'meeting'
    const plan = proposal(
      result,
      menu,
      constraints,
      link,
      sameTopic ? previous : undefined,
      Math.max(menu.sample ? 2 : 1, party.length),
    )
    plan.kind = meeting ? 'meeting' : 'meal'
    plan.zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (meeting) {
      delete plan.price
      delete plan.budget
      plan.evidence =
        'Checked 15-minute starts from 09:00 to 21:00 against stated limits and connected calendars. Other calendars are unverified.'
    } else {
      if (menu.sample) plan.title = 'Ember · ' + plan.title
      plan.evidence = (menu.sample ? 'Read in isolated Chrome · ' : 'Static public menu · ') + plan.evidence
    }
    const summary = plan.start
      ? plan.title +
        ' · ' +
        plan.start +
        '–' +
        plan.end +
        (meeting ? ' · ' + plan.zone : ' · €' + plan.price + ' each') +
        '. ' +
        plan.reason
      : plan.reason
    const sources = plan.sources
      .filter((p) => p.url)
      .slice(-5)
      .map((p) => p.platform + ' · ' + p.url)
    db.transaction(() => {
      db.run('INSERT INTO proposals VALUES(?,?,?,?)', plan.id, room, rev, JSON.stringify(plan))
      answer(user, room, false, summary + ' ' + outcome, { model: hints.model, planId: plan.id })
    })
    return [
      summary,
      plan.date + ' · ' + plan.zone + ' · ' + plan.party + ' people · ' + plan.duration + ' min',
      plan.sample ? 'Sample menu and seatings.' : '',
      plan.evidence,
      ...sources,
      outcome,
    ]
      .filter(Boolean)
      .join('\n')
  }

  async function respond(person, room, post, priv = false, external = false) {
    guard(person, room)
    const reply = (text, extra) => answer(person, room, priv, text, extra)
    const request = post.text
      .replace(tag, ' ')
      .replace(/^[\s,:]+/, '')
      .trim()
    // Only the deterministic scheduling path needs all the current constraints.
    const planningRows = () =>
      db.stream(person, room, false, -1).filter((m) => !m.bot && !m.artifact && !/^\s*>/.test(m.text))
    const command = /^(?:add (?:a )?task|todo|task|decision|remember)[: ]+(.{1,500})$/is.exec(request)
    if (command && priv && /^(?:decision|remember)/i.test(request)) {
      return reply('Saved to your private memory.', { control: true })
    }
    if (command && !priv) {
      const note = /^(?:decision|remember)/i.test(request)
      artifact(room, note ? 'decision' : 'task', command[1], post)
      return reply(note ? 'Saved the decision with its source.' : 'Added to our checklist.')
    }
    if (/^(?:show|summarize|list)?\s*(?:our |the )?(?:decisions|notes)[.!?]?$/i.test(request)) {
      const notes = db
        .collection(person, room, 'decision')
        .map((t) => '• ' + t.text + (t.source.url ? ' ' + t.source.url : ''))
        .join('\n')
      return reply(notes || 'No decisions recorded yet.')
    }
    if (/^(?:show|list)?\s*(?:our |the )?(?:tasks|checklist)[.!?]?$/i.test(request)) {
      const checklist = db
        .collection(person, room, 'task')
        .map((t) => (t.done ? '✓ ' : '○ ') + t.text)
        .join('\n')
      return reply(checklist || 'Nothing on the checklist yet.')
    }
    if (priv && privateCount.test(request)) {
      const mail = /unread/i.test(request)
      const n = await apps.count(person, room, mail ? 'gmail' : 'github').catch(() => null)
      return reply(
        n == null
          ? 'Check the connection in My apps.'
          : (mail ? 'Unread inbox messages · ' : 'Open issues you authored · ') + n,
        { control: true },
      )
    }
    const duration =
      /^find (\d{1,3}) min(?:ute)?s? tomorrow(?: for (?:(?:a|an|the) )?(.{1,100}?))?[.?!]?$/i.exec(request)
    if (!priv && duration) {
      const length = Number(duration[1])
      if (length < 15 || length > 180) return reply('Choose a length from 15 to 180 minutes.')
      const label = duration[2] || 'Group meeting'
      return schedule(person, room, planningRows(), post, null, {
        length,
        title: label[0].toUpperCase() + label.slice(1),
      })
    }
    if (!priv && /^replan[.!?]?$/i.test(request)) {
      const current = db.proposal(person, room)
      if (current?.kind === 'meeting')
        return schedule(person, room, planningRows(), current.sources[0], null, {
          length: current.duration,
          title: current.title,
        })
    }
    const direct = messageLink(request)
    const planning =
      /\b(?:dinner|book a table|reservation|plan (?:a )?meal|restaurant|check menu)\b/i.test(request) &&
      !/^(?:recall|search|look up|remind|who|what|when|where|why|how|did|was|do you remember)\b/i.test(
        request,
      )
    const update = /^(?:replan|plan|when|update|find the best dinner slot|find a time)?[.!?]*$/i.test(request)
    const relevant = !priv && (planning || update) ? planningRows() : []
    const link = direct ? post : relevant.findLast((m) => messageLink(m.text) === MENU_URL)
    const url = link && messageLink(link.text)
    if (!priv && (planning || (url === MENU_URL && update))) {
      if (!url) return reply('Add the sample menu or include a menu link with your request. Not booked.')
      if (url !== MENU_URL && (external || url !== direct || demo))
        return reply('Only the sample menu is available in demo chats. Not booked.')
      return schedule(person, room, relevant, link, url, null)
    }
    let page
    if (direct && !external && /\b(?:read|research|check|summarize|compare)\b/i.test(request)) {
      try {
        page = await browser.read(person, room, direct)
      } catch {
        return reply('I couldn’t read that public page. Paste its text here or check the web settings.')
      }
    }
    const memory = recall(db, person, room, priv, request, post.id)
    const input = {
      request,
      visibility: priv ? 'Only the requester' : 'Shared across paired chats',
      ...memory.messages,
      page,
    }
    const result = await ai.respond(input, () =>
      page ? page.title + '\n' + page.text.slice(0, 1200) : memory.local(),
    )
    return reply(result.value, { model: result.model, memory: memory.trace })
  }

  async function safeReply(user, room, post, priv, external) {
    try {
      return await respond(user, room, post, priv, external)
    } catch {
      return answer(user, room, priv, 'I couldn’t verify those details. Please try again. Not booked.')
    }
  }

  async function send(me, room, { text, private: priv, nonce }) {
    guard(me.id, room)
    text = line(text, 8000)
    check(typeof priv === 'boolean', 'Choose a conversation.', 400)
    const key = toRef('app', room, me.id, priv, line(nonce, 100))
    const fields = { text, author: me.name, actor: me.id }
    if (priv) {
      const control = localOnly(text)
      const post = db.write(room, me.id, { ...fields, control }, key)
      if (!post) return
      const local = localControl(me, room, text)
      if (local) return answer(me.id, room, true, local, { control: true })
      return safeReply(me.id, room, post, true, false)
    }
    const mentioned = tag.test(text)
    const post = record(
      room,
      {
        ...fields,
        artifact:
          mentioned && /^(?:add task|todo|task|decision|remember)[: ]/i.test(text.replace(tag, '').trim()),
      },
      key,
    )
    if (post && mentioned) return safeReply(me.id, room, post, false, false)
  }

  const bridge = {
    lookup: (platform, chat) => db.feed(platform, chat)?.room,
    pair: (input) => db.pair(input),
    history: (platform, chat, room, info) =>
      db.run(
        'UPDATE feeds SET history=? WHERE room=? AND platform=? AND chat=?',
        info,
        room,
        platform,
        String(chat),
      ),
    async receive(event) {
      const { platform, chat, author, id, mentioned, history } = event
      const feed = db.feed(platform, chat)
      if (!feed) return null
      const room = feed.room
      const admin = db.one('SELECT creator FROM rooms WHERE id=?', room).creator
      db.require(admin, room, true)
      const key = toRef('chat', room, platform, String(chat), String(id))
      if (db.one('SELECT 1 FROM posts WHERE onceKey=?', key)) return null
      const post = db.transaction(() => {
        const media = (event.media || []).map(({ name, bytes }) => {
          if (!bytes?.length) return { name: name + ' (unavailable)' }
          const file = uid()
          db.run('INSERT INTO uploads VALUES(?,?,?)', room, file, bytes)
          return { name, url: '/api/media?room=' + room + '&id=' + file }
        })
        return record(
          room,
          {
            platform,
            author,
            actor: toRef(room, platform, event.actor),
            text: event.text || '',
            media,
            time: event.time || Date.now(),
            url: event.url,
            history: !!history,
          },
          key,
        )
      })
      if (post && mentioned && !history) return safeReply(admin, room, post, false, true)
      return null
    },
  }
  return { state, send, share, sample, addTask, apps, bridge, close: () => browser.close() }
}
