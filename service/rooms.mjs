import { check, line, hash, uid } from './ledger.mjs'
import { personal, shared, explicit, choose, clock, proposal } from './choices.mjs'
import { brain } from './reasoning.mjs'
import { createBrowser, MENU_URL } from './browser.mjs'
import { accountBook } from './accounts.mjs'
import { actionDesk, actionIntent } from './actions.mjs'
import { createApps } from './apps.mjs'
import { whatsappStatus, linqStatus } from './channels.mjs'

const examples = {
  link: ['Hamed', 'telegram', MENU_URL],
  budget: ['Mate', 'discord', '€20 max per person; I have to leave by 20:00'],
  later: ['Hamed', 'telegram', 'I’m unavailable before 18:30.'],
  conflict: ['Mate', 'discord', 'I can arrive at 19:30.'],
}
const messageLink = (text) => text.match(/https:\/\/[^\s<>"\]]+/i)?.[0].replace(/[,.!)]+$/, '')
const tag = /(?:^|\s)@rally(?=[\s,.!?:]|$)/i
const privateCount =
  /unread (?:gmail|e-?mail|inbox)|unread messages?.*gmail|gmail.*unread|github issues|issues i (?:opened|created)/i
const summarize = (m) => ({
  by: m.author,
  body: m.text.slice(0, 1000),
  time: m.time,
  source: m.url,
  files: m.media?.map((f) => f.name),
})
const toRef = (...args) => hash(JSON.stringify(args))

export function workspace(db, env = process.env, provider = fetch, appTransport = fetch) {
  const guard = (person, room) => db.require(person, room)
  const ai = brain(env, provider)
  const demo = env.RALLY_DEMO !== '0'
  const browser = createBrowser({ guard, env, activity: (room, event) => db.activity(room, event) })
  const apps = createApps({ guard, env, transport: appTransport })
  const book = accountBook(db, apps)
  const actions = actionDesk(db, apps, book, demo)
  const working = new Map()
  const localOnly = (text) =>
    !!actionIntent(text) ||
    privateCount.test(text) ||
    !!apps.intent(text) ||
    Object.keys(personal(text)).length > 0

  function state(me, selected) {
    const groups = me ? db.groups(me.id) : []
    const top = { me: me && { ...me, photo: db.profilePhoto(me.id) }, groups, demo, model: ai.name }
    if (!me || (!selected && !groups.length)) return top
    const id = selected || groups[0].id
    const info = guard(me.id, id)
    return {
      ...top,
      room: {
        ...groups.find((g) => g.id === id),
        members: db.members(id).map(({ name, id, photo }) => ({ id, name, photo })),
        working: working.has(id),
        linq: info.creator === me.id ? linqStatus(env) : undefined,
        whatsapp: info.creator === me.id ? whatsappStatus(env) : undefined,
        share: db.prefs(me.id, id, 'share'),
        messages: db.stream(me.id, id),
        private: db.stream(me.id, id, true),
        actions: actions.history(me.id, id),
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
      .map(({ id }) => ({ id, calendar: db.calendarLink(id), limits: db.prefs(id, room, 'limits') }))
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
    const result = await choose(menu, constraints, party, (person, slots) =>
      apps.free(person, room, slots, db.calendarLink(person)),
    )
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

  async function respond(person, room, post, priv = false, external = false, accountId) {
    guard(person, room)
    const reply = (text, extra) => answer(person, room, priv, text, extra)
    const request = (priv ? post.text.replace(/^@rally\b/i, '') : post.text.replace(tag, ' '))
      .replace(/^[\s,:]+/, '')
      .trim()
    const intent = actionIntent(request)
    if (intent) {
      if (external) return reply('Open your private Rally chat to prepare a connected app action.')
      try {
        if (
          intent.brief &&
          !Object.keys(personal(intent.brief)).length &&
          !/[@\p{Sc}]|https?:|password|token|key\b|confidential|\bsecret\b|\d{7}/iu.test(intent.brief)
        ) {
          const draft = await ai.draftMail(intent.brief)
          if (draft) {
            intent.fields.body = draft.body
            if (!/\bsubject\b/i.test(request)) intent.fields.subject = draft.subject
          } else if (/^about /i.test(intent.brief))
            intent.fields.body =
              'Hi,\n\nCould we check in about ' +
              intent.brief.slice(6).replace(/[.?!]+$/, '') +
              '?\n\nThanks!'
        }
        await actions.prepare(
          person,
          room,
          { kind: intent.kind, fields: intent.fields, nonce: post.id, accountId },
          { partial: true, alias: intent.alias },
        )
        return priv
          ? 'Prepared privately.'
          : reply('A draft is ready in your private agent chat. Nothing has been sent.')
      } catch (error) {
        answer(
          person,
          room,
          true,
          error.publicStatus
            ? error.message
            : 'I couldn’t prepare this draft. Check your connection in Apps.',
          { control: true },
        )
        return priv ? 'Draft unavailable.' : reply('Check your private agent chat. Nothing has been sent.')
      }
    }
    const rows = db.stream(person, room, false, -1)
    const relevant = rows.filter((m) => !m.bot && !m.artifact && !/^\s*>/.test(m.text))
    const command = /^(?:add (?:a )?task|todo|task|decision|remember)[: ]+(.{1,500})$/is.exec(request)
    if (command && !priv) {
      const note = /^(?:decision|remember)/i.test(request)
      artifact(room, note ? 'decision' : 'task', command[1], post)
      return reply(note ? 'Saved the decision with its source.' : 'Added to our checklist.')
    }
    const tasks = db.collection(person, room, 'task')
    const decisions = db.collection(person, room, 'decision')
    const checklist = tasks.map((t) => (t.done ? '✓ ' : '○ ') + t.text).join('\n')
    const notes = decisions.map((t) => '• ' + t.text + (t.source.url ? ' ' + t.source.url : '')).join('\n')
    if (/^(?:show|summarize|list)?\s*(?:our |the )?(?:decisions|notes)[.!?]?$/i.test(request))
      return reply(notes || 'No decisions recorded yet.')
    if (/^(?:show|list)?\s*(?:our |the )?(?:tasks|checklist)[.!?]?$/i.test(request))
      return reply(checklist || 'Nothing on the checklist yet.')
    const lookup = apps.intent(request)
    if (privateCount.test(request) || lookup) {
      // An external channel identity never stands in for the room owner.
      if (external) return reply('Ask in your private Rally chat to check a personal app.')
      let result, pick
      const mail = /unread/i.test(request)
      const slug = lookup?.app || (mail ? 'gmail' : 'github')
      try {
        let selected = accountId ?? book.preferred(person, slug)
        const requested = /\s+(?:from|using)\s+["“]?([\p{L}\d _.@+-]{1,60})["”]?[?!]?$/iu
          .exec(request)?.[1]
          ?.trim()
        if (requested && !accountId && (!lookup || apps.intent(request.split(/\s+(?:from|using)\s+/i)[0]))) {
          const options = await book.list(person, slug)
          const matches = options.filter((a) =>
            [a.label, a.identity].some((name) => name?.toLowerCase() === requested.toLowerCase()),
          )
          if (matches.length !== 1) throw Object.assign(Error(), { code: 'ACCOUNT_REQUIRED' })
          selected = matches[0].id
        }
        if (lookup) result = await apps.lookup(person, room, lookup, ai.selectRead, selected)
        else {
          const n = await apps.count(person, room, slug, selected)
          result = (mail ? 'Unread inbox messages · ' : 'Open issues you authored · ') + n
        }
      } catch (error) {
        result = 'I couldn’t verify that lookup. Check the connection in Apps and try again.'
        if (error.code === 'ACCOUNT_REQUIRED') {
          const options = await book.list(person, slug).catch(() => [])
          if (options.length) {
            pick = { slug, request, options: options.map(({ id, label }) => ({ id, label })) }
            result = 'Which account should I use for this lookup?'
          }
        }
      }
      // Even if a group request asks for the result to be public, only a
      // fixed acknowledgement may cross the member boundary.
      answer(person, room, true, result, { control: true, pick })
      return priv ? result : reply('I answered in your private agent chat.')
    }
    const duration =
      /^find (\d{1,3}) min(?:ute)?s? tomorrow(?: for (?:(?:a|an|the) )?(.{1,100}?))?[.?!]?$/i.exec(request)
    if (!priv && duration) {
      const length = Number(duration[1])
      if (length < 15 || length > 180) return reply('Choose a length from 15 to 180 minutes.')
      const label = duration[2] || 'Group meeting'
      return schedule(person, room, relevant, post, null, {
        length,
        title: label[0].toUpperCase() + label.slice(1),
      })
    }
    if (!priv && /^replan[.!?]?$/i.test(request)) {
      const current = db.proposal(person, room)
      if (current?.kind === 'meeting')
        return schedule(person, room, relevant, current.sources[0], null, {
          length: current.duration,
          title: current.title,
        })
    }
    const direct = messageLink(request)
    const link = direct ? post : relevant.findLast((m) => messageLink(m.text) === MENU_URL)
    const url = link && messageLink(link.text)
    if (
      !priv &&
      (/\b(?:dinner|book a table|reservation|plan (?:a )?meal|restaurant|check menu)\b/i.test(request) ||
        (url === MENU_URL &&
          /^(?:replan|plan|when|update|find the best dinner slot|find a time)?[.!?]*$/i.test(request)))
    ) {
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
    const prior = rows.filter((m) => m.id !== post.id)
    const words = new Set((request.toLowerCase().match(/[\p{L}0-9]{4,}/gu) || []).slice(0, 10))
    const matches = prior.filter((m) => [...words].some((w) => m.text.toLowerCase().includes(w)))
    const evidence = [...new Set([...matches.slice(-6), ...prior.slice(-30)])].map(summarize)
    // Older rows can predate the control flag. Recheck user text and only
    // carry assistant replies that originated in a model conversation.
    const mine = priv
      ? db
          .stream(person, room, true, 18)
          .filter((p) => !p.control && p.id !== post.id && (p.bot ? p.model : !localOnly(p.text)))
          .map(summarize)
      : undefined
    const input = {
      request,
      visibility: priv ? 'Only the requester' : 'Shared across paired chats',
      evidence,
      mine,
      checklist: checklist.slice(-4000),
      notes: notes.slice(-4000),
      page,
    }
    const result = await ai.respond(input, () => {
      if (page) return page.title + '\n' + page.text.slice(0, 1200)
      const selected = (matches.length ? matches : prior).slice(-5)
      return selected.length
        ? 'Local recap\n' + selected.map((m) => m.author + ' · ' + m.text.slice(0, 250)).join('\n')
        : 'I can help with tasks, decisions and plans. Connect a model for open-ended questions.'
    })
    return reply(result.value, { model: result.model })
  }

  async function safeReply(user, room, post, priv, external, accountId) {
    if (!priv) working.set(room, (working.get(room) || 0) + 1)
    try {
      return await respond(user, room, post, priv, external, accountId)
    } catch {
      return answer(user, room, priv, 'I couldn’t verify those details. Please try again. Not booked.')
    } finally {
      if (!priv) {
        const left = working.get(room) - 1
        if (left) working.set(room, left)
        else working.delete(room)
      }
    }
  }

  async function send(me, room, { text, private: priv, nonce, replyTo, accountId }) {
    guard(me.id, room)
    text = line(text, 8000)
    check(typeof priv === 'boolean', 'Choose a conversation.', 400)
    if (accountId !== undefined)
      check(
        priv && typeof accountId === 'string' && accountId.length > 0 && accountId.length <= 128,
        'Select an account in private chat.',
        400,
      )
    const key = toRef('app', room, me.id, priv, line(nonce, 100))
    const fields = { text, author: me.name, actor: me.id }
    if (replyTo !== undefined) {
      check(!priv, 'Replies are available in group chat.', 400)
      const source = db.one(
        "SELECT body FROM posts WHERE room=? AND recipient='' AND id=?",
        room,
        line(replyTo, 60),
      )
      check(source, 'Original message unavailable.', 404)
      // Only a reference arrives from the client. Never trust a supplied quote or sender.
      const original = JSON.parse(source.body)
      fields.quote = {
        id: original.id,
        author: original.author,
        text: Array.from(original.text || 'Attachment')
          .slice(0, 200)
          .join(''),
      }
    }
    if (priv) {
      const control = localOnly(text)
      const post = db.write(room, me.id, { ...fields, control }, key)
      if (!post) return
      const local = actionIntent(text) ? db.prefs(me.id, room, 'share', null) : localControl(me, room, text)
      if (local) return answer(me.id, room, true, local, { control: true })
      return safeReply(me.id, room, post, true, false, accountId)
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
  return { state, send, share, sample, addTask, apps, book, actions, bridge, close: () => browser.close() }
}
