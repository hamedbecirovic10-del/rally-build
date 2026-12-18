import { meetupSummary } from './meetups.mjs'
import { check, line, hash, uid } from './ledger-core.mjs'
import { personal, shared, affectsPlan, choose, clock, proposal } from './choices.mjs'
import { attach, decodeFiles, documents } from './files.mjs'
import { researchQuery, followUp } from './research.mjs'
import { prepareVoiceNote } from './voice-notes.mjs'
import { groupCalls } from './group-call.mjs'
import { createConsensus } from './consensus.mjs'
import { taskReviews, asksForReview } from './task-review.mjs'
import { brain } from './reasoning.mjs'
import { agentContext, localRecall } from './context.mjs'
import { briefingLanguage, localBriefing } from './briefing.mjs'
import { MENU_URL } from './menu.mjs'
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
const toRef = (...args) => hash(JSON.stringify(args))
const messageKey = (room, actor, priv, nonce) => toRef('app', room, actor, priv, line(nonce, 100))

export function createWorkspace(
  createBrowser,
  db,
  env = process.env,
  provider = fetch,
  appTransport = fetch,
  previewRecall,
) {
  const guard = (person, room) => db.require(person, room)
  const ai = brain(env, provider)
  const demo = env.RALLY_DEMO !== '0'
  const browser = createBrowser({ guard, env, activity: (room, event) => db.activity(room, event) })
  const apps = createApps({ guard, env, transport: appTransport })
  const book = accountBook(db, apps)
  const actions = actionDesk(db, apps, book, demo)
  const calls = groupCalls({
    db,
    env,
    provider,
    ask: async ({ room, id, name }, request) => {
      guard(id, room)
      const post = record(room, {
        actor: id,
        author: name,
        text: ('@Rally ' + request).trim(),
        spoken: true,
        platform: 'call',
      })
      if (!request) return answer(id, room, false, 'I’m listening. What would you like to know?')
      // A group microphone never authorizes use of a personal account or a private chat.
      return safeReply(id, room, post, false, true)
    },
  })
  const consensus = createConsensus(db)
  const reviews = taskReviews(db, ai, artifact)
  const working = new Map()
  // An HTTP server or state object owns one workspace. Reserve the private
  // post key before the first billable transcription. Committed posts remain
  // the source of truth for retries after the reservation or process ends.
  const pendingTurns = new Set()
  function reserveTurn(actor, room, nonce) {
    const key = messageKey(room, actor, true, nonce)
    check(!pendingTurns.has(key), 'That voice turn is already processing.', 409)
    check(
      !db.one('SELECT 1 FROM posts WHERE onceKey=?', key),
      'That turn is already in your private chat.',
      409,
    )
    pendingTurns.add(key)
    return () => pendingTurns.delete(key)
  }
  const personalApp = (text) => {
    const request = text.replace(tag, ' ').trim()
    return (
      !!actionIntent(request) ||
      privateCount.test(request) ||
      !!apps.intent(request) ||
      !!apps.contextIntent(request)
    )
  }
  const localOnly = (text) => personalApp(text) || Object.keys(personal(text)).length > 0

  function state(me, selected, overview = false) {
    const groups = me ? db.groups(me.id) : []
    for (const group of groups) {
      const summary = meetupSummary(db, group.id, me.id)
      if (summary) group.meetups = summary
      if (db.previewRoom?.(me.id, group.id)) group.memoryPreview = true
    }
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
        members: db
          .members(id)
          .map(({ name, id, photo, username, bio }) => ({ id, name, photo, username, bio })),
        working: working.has(id),
        call: calls.status(id),
        telegram:
          info.creator === me.id
            ? {
                configured: !!env.TELEGRAM_BOT_TOKEN && (!env.STATE || !!env.TELEGRAM_WEBHOOK_SECRET),
                username: /^[a-zA-Z0-9_]{5,32}$/.test(env.TELEGRAM_USERNAME) ? env.TELEGRAM_USERNAME : null,
              }
            : undefined,
        discord:
          info.creator === me.id
            ? {
                configured: !!env.DISCORD_BOT_TOKEN,
                client: /^[0-9]{10,22}$/.test(env.DISCORD_CLIENT_ID) ? env.DISCORD_CLIENT_ID : null,
              }
            : undefined,
        linq: info.creator === me.id ? linqStatus(env) : undefined,
        whatsapp: info.creator === me.id ? whatsappStatus(env) : undefined,
        sharedInviteExpiry: info.creator === me.id ? db.sharedInviteExpiry(me.id, id) : null,
        share: db.prefs(me.id, id, 'share'),
        messages: db.stream(me.id, id),
        private: db.stream(me.id, id, true),
        actions: actions.history(me.id, id),
        consensus: consensus.view(me.id, id),
        review: reviews.view(me.id, id),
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
    if (post && !post.artifact && affectsPlan(post.text)) db.bump(room)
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
  function localControl(me, room, text, spoken = false) {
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
    if (spoken && intent.publish) intent.preview = intent.publish
    if (!spoken && intent.publish) {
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
    if (!priv) {
      const result = consensus.start(person, room, post, request)
      if (result) return reply(result, { choiceOf: post.id })
    }
    if (!post.media?.length && asksForReview(request)) {
      if (external) return reply('Open the group in Rally and ask me to extract action items for review.')
      const result = await reviews.prepare(person, room, post, priv, personalApp)
      return reply(result.text, { model: result.model, reviewOf: post.id })
    }
    const intent = actionIntent(request)
    if (priv && post.media?.length && Object.keys(personal(request)).length && !intent)
      return reply('Your file stays here. Send a separate message for private constraints or sharing.', {
        control: true,
      })
    if (intent) {
      if (post.media?.length)
        return reply(
          'I can read files here. For an app action, review the details in a separate message without attachments.',
        )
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
    const list = /^(?:add tasks|(?:create |make )?(?:a )?checklist)\s*[:\n]\s*([\s\S]+)$/i.exec(request)
    if (list && !priv) {
      const tasks = [
        ...new Set(
          list[1]
            .split(/[;\n]+/)
            .map((x) => x.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, ''))
            .filter(Boolean),
        ),
      ]
      if (!tasks.length || tasks.length > 20 || tasks.some((t) => t.length > 300))
        return reply('Add up to 20 items, one per line, with 300 characters or fewer per item.')
      db.transaction(() => {
        for (const task of tasks) artifact(room, 'task', task, post)
      })
      return reply('Added ' + tasks.length + (tasks.length === 1 ? ' task' : ' tasks') + ' to our checklist.')
    }
    const command = /^(?:add (?:a )?task|todo|task|decision|remember)[: ]+(.{1,500})$/is.exec(request)
    if (command && !priv) {
      const note = /^(?:decision|remember)/i.test(request)
      artifact(room, note ? 'decision' : 'task', command[1], post)
      return reply(note ? 'Saved the decision with its source.' : 'Added to our checklist.')
    }
    if (/^(?:show|summarize|list)?\s*(?:our |the )?(?:decisions|notes)[.!?]?$/i.test(request)) {
      const decisions = db.collection(person, room, 'decision')
      const notes = decisions.map((t) => '• ' + t.text + (t.source.url ? ' ' + t.source.url : '')).join('\n')
      return reply(notes || 'No decisions recorded yet.')
    }
    if (/^(?:show|list)?\s*(?:our |the )?(?:tasks|checklist)[.!?]?$/i.test(request)) {
      const tasks = db.collection(person, room, 'task')
      const checklist = tasks.map((t) => (t.done ? '✓ ' : '○ ') + t.text).join('\n')
      return reply(checklist || 'Nothing on the checklist yet.')
    }
    const appQuery = apps.contextIntent(request)
    if (appQuery) {
      if (external || !priv) return reply('Ask me in your private Rally chat to check your connected apps.')
      const { text, model, pick } = await apps.context(person, room, appQuery, {
        book,
        accountId,
        summarize: ai.appSummary,
      })
      return reply(text, { control: true, model, pick })
    }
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
    // Planning still needs the latest public limit for every participant.
    // General questions use bounded retrieval instead.
    const planningRows = () =>
      db
        .stream(person, room, false, -1)
        .filter((m) => !m.bot && !m.artifact && !m.control && !/^\s*>/.test(m.text) && !personalApp(m.text))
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
    const recent = db
      .stream(person, room, false, 32)
      .filter((m) => !m.bot && !m.artifact && !m.control && !personalApp(m.text))
    const ping = !priv && !post.media?.length && /^[.!?\s]*$/.test(request)
    const prior = ping ? followUp(post, recent) : undefined
    const question = prior?.text?.replace(tag, ' ').trim() || (prior?.media?.length ? '' : request)
    const files = external ? [] : documents(db, person, room, post, prior)
    const planRequest =
      /^(?:replan|plan|when|update|find the best dinner slot|find a time|(?:please )?plan (?:a |our )?(?:dinner|meal)|check (?:the )?menu)[.!?]*$/i.test(
        request,
      )
    const meal =
      direct &&
      /\b(?:plan (?:a |our )?(?:dinner|meal)|book a table|prepare (?:a )?reservation|find (?:a |the best )?(?:dinner )?slot)\b/i.test(
        request.replace(direct, ' '),
      )
    if (
      !priv &&
      !files.length &&
      (direct === MENU_URL ||
        planRequest ||
        (meal && direct && !demo && !external) ||
        (ping && (!prior || messageLink(question) === MENU_URL)))
    ) {
      const relevant = planningRows()
      const link = direct ? post : relevant.findLast((m) => messageLink(m.text) === MENU_URL)
      const url = link && messageLink(link.text)
      if (url === MENU_URL || (direct && !external && !demo && meal))
        return schedule(person, room, relevant, link, url, null)
    }
    let page
    if (
      direct &&
      !external &&
      !files.length &&
      /\b(?:read|research|check|summarize|compare|open|browse|look at|review|what|menu|dinner|restaurant|price)\b/i.test(
        request.replace(direct, ' '),
      )
    ) {
      try {
        page = await browser.read(person, room, direct, priv)
      } catch {
        return reply('I couldn’t read that public page. Paste its text or attach the document here.')
      }
    }
    // Never invoke app actions or click through a previous participant’s link
    // on a bare ping. Only the current sender can delegate a public search.
    const turns = recent.filter(
      (m) => m.id !== post.id && m.time <= post.time && post.time - m.time < 30 * 60 * 1000,
    )
    const briefing = briefingLanguage(question)
    const search =
      !briefing &&
      !external &&
      !files.length &&
      !direct &&
      (!ping || prior?.actor === post.actor) &&
      env.RALLY_PUBLIC_WEB === '1' &&
      researchQuery(question, turns, [...db.members(room).map((m) => m.name), ...turns.map((m) => m.author)])
    if (search) {
      const found = await ai.search(search)
      if (found) return reply(found.value, { model: found.model, sources: found.sources })
    }
    // A recall receipt belongs only to a seeded, single-user local rehearsal.
    if (
      previewRecall &&
      !files.length &&
      !page &&
      !external &&
      !briefing &&
      !post.quote &&
      db.previewRoom?.(person, room)
    ) {
      const remembered = previewRecall(db, person, room, priv, question, post.id, {
        localOnly,
        excludePublic: personalApp,
      })
      return reply(
        priv && /^remember\b/i.test(question) ? 'Saved to your private memory.' : remembered.local(),
        {
          model: 'Local',
          memory: remembered.trace,
        },
      )
    }
    const input = agentContext({
      db,
      person,
      room,
      post,
      request:
        question ||
        (files.length ? 'Summarize these files.' : 'What is the group trying to decide right now?'),
      priv,
      localOnly,
      excludePublic: personalApp,
      page,
      briefing: !files.length && !post.quote && !!briefing,
      choice: consensus.view(person, room),
      web: search
        ? 'Live search failed. Do not claim verification.'
        : env.RALLY_PUBLIC_WEB !== '1' && !page
          ? 'No live search configured.'
          : undefined,
    })
    const result = await ai.respond(
      input,
      () => {
        if (files.length) return 'I couldn’t analyze the attachment right now. It’s still available here.'
        if (search) return 'I couldn’t verify live results right now. Try the search again shortly.'
        if (page) return page.title + '\n' + page.text.slice(0, 1200)
        const summary = !post.quote && briefing && localBriefing(input, briefing)
        if (summary) return summary
        const selected = localRecall(input)
        return selected.length
          ? 'Local recap\n' + selected.map((m) => m.by + ' · ' + m.body.slice(0, 250)).join('\n')
          : 'I can help with tasks, decisions and plans. Connect a model for open-ended questions.'
      },
      files,
      post.spoken === true,
    )
    return reply(result.value, { model: result.model })
  }

  async function safeReply(user, room, post, priv, external, accountId) {
    if (!priv) working.set(room, (working.get(room) || 0) + 1)
    try {
      return await respond(user, room, post, priv, external, accountId)
    } catch {
      return answer(
        user,
        room,
        priv,
        'I couldn’t complete that request. Check the latest messages before retrying.',
      )
    } finally {
      if (!priv) {
        const left = working.get(room) - 1
        if (left) working.set(room, left)
        else working.delete(room)
      }
    }
  }

  async function send(
    me,
    room,
    { text, private: priv, nonce, replyTo, accountId, files, voiceNote, spoken = false },
  ) {
    guard(me.id, room)
    check(
      typeof spoken === 'boolean' && (!spoken || priv === true),
      'Spoken requests start in private chat.',
      400,
    )
    if (spoken && typeof text === 'string') {
      text = text.trim().replace(/^(?:hey[ ,]+)?@?rally[,.:! ]+\s*/i, '')
    }
    if (voiceNote !== undefined)
      check(!files && !spoken && !accountId && !text && !replyTo, 'Send the recording separately.', 400)
    const uploads = voiceNote !== undefined ? [await prepareVoiceNote(voiceNote)] : decodeFiles(files)
    if (voiceNote !== undefined) guard(me.id, room)
    text = uploads.length && !text ? '' : line(text, 8000)
    check(typeof priv === 'boolean', 'Choose a conversation.', 400)
    if (accountId !== undefined)
      check(
        priv && typeof accountId === 'string' && accountId.length > 0 && accountId.length <= 128,
        'Select an account in private chat.',
        400,
      )
    const key = messageKey(room, me.id, priv, nonce)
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
        text: Array.from(original.text || (original.media?.[0]?.voice ? 'Voice message' : 'Attachment'))
          .slice(0, 200)
          .join(''),
      }
    }
    function save(recipient, write) {
      if (!uploads.length) return write()
      return db.transaction(() => {
        if (db.one('SELECT 1 FROM posts WHERE onceKey=?', key)) return
        fields.media = attach(db, room, recipient, uploads)
        return write()
      })
    }
    if (priv) {
      const control = localOnly(text) || uploads.length > 0
      const post = save(me.id, () => db.write(room, me.id, { ...fields, control, spoken }, key))
      if (!post || voiceNote !== undefined) return
      const local =
        actionIntent(text) || uploads.length
          ? db.prefs(me.id, room, 'share', null)
          : localControl(me, room, text, spoken)
      if (local) return answer(me.id, room, true, local, { control: true })
      return safeReply(me.id, room, post, true, false, accountId)
    }
    const mentioned = tag.test(text)
    const post = save('', () =>
      record(
        room,
        {
          ...fields,
          artifact:
            mentioned &&
            /^(?:add tasks?|(?:make |create )?(?:a )?checklist|todo|task|decision|remember)[: \n]/i.test(
              text.replace(tag, '').trim(),
            ),
        },
        key,
      ),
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
          db.saveUpload(room, file, bytes)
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
  return {
    state,
    send,
    reserveTurn,
    calls,
    share,
    sample,
    addTask,
    consensus,
    reviews,
    apps,
    book,
    actions,
    bridge,
    close: () => {
      calls.close()
      return browser.close()
    },
  }
}
