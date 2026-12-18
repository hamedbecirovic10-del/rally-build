import { check, hash, line, uid } from './ledger-core.mjs'
import { dispatch, validateFields } from './dispatch.mjs'

const supported = new Set(['gmail', 'outlook', 'slack', 'github', 'todoist', 'googlecalendar'])
const open = new Set(['pending', 'draft'])
const ttl = 30 * 60 * 1000
const isMail = (kind) => kind === 'gmail' || kind === 'outlook'
const context = ({ person, room, id, revision }) => JSON.stringify(['action', person, room, id, revision])
const demoId = 'rally-demo-preview'
const currentPlan = (db, user, room, id) => {
  const p = db.proposal(user, room)
  return p?.id === id && p.status === 'approved' ? p : null
}
function checked(kind, fields, partial) {
  try {
    return validateFields(kind, fields, partial)
  } catch (e) {
    check(false, e.message || 'Check the action details.', 400)
  }
}

// A text request may only create a preview. Neither models nor incoming
// messages can name an action ID to approve or provide an API endpoint.
export function actionIntent(raw) {
  const text = raw
    .trim()
    .replace(/^(?:hey\s+)?(?:@rally\b[\s,:-]*)?/i, '')
    .replace(/^(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, '')
  const mail =
    /^(?:(?:draft|write|prepare|compose|send)\s+(?:(?:me|out)\s+)?(?:(?:an?|the)\s+)?)?(?:(gmail|outlook)\s+)?(?:e-?mail|mail)\b[\s:,-]*/i.exec(
      text,
    ) ||
    /^(?:draft|write|prepare|compose|send)\s+(?:an?\s+)?(gmail|outlook)\s+(?=to\s|from\s|[^\s]+@)/i.exec(text)
  if (mail) {
    let rest = text.slice(mail[0].length).trim()
    const kind = mail[1]?.toLowerCase() === 'outlook' ? 'outlook' : 'gmail'
    // Match routing only in the envelope. Words such as "from Work" inside
    // the subject or message are part of the text the user wants to send.
    const before = /^from\s+["“]?([\p{L}\d _@+.-]{1,60}?)["”]?\s+to\s+/iu.exec(rest)
    rest = before ? rest.slice(before[0].length) : rest.replace(/^to\s+/i, '')
    const fields = { to: '' }
    const addresses =
      /^[^\s<>,:;@]+@[^\s<>,:;@]+\.[a-z]{2,}(?:\s*[,;]\s*[^\s<>,:;@]+@[^\s<>,:;@]+\.[a-z]{2,})*(?=[\s,;:]|$)/i
    function recipients(key) {
      const raw = addresses.exec(rest)?.[0]
      if (!raw) return false
      fields[key] = raw.replaceAll(';', ',')
      rest = rest
        .slice(raw.length)
        .trim()
        .replace(/^[,;:-]\s*/, '')
      return true
    }
    const addressed = recipients('to')
    const after =
      addressed &&
      !before &&
      /^from\s+["“]?([\p{L}\d _@+.-]{1,60}?)["”]?(?=\s+(?:saying|about|that|subject|body|message|cc|bcc|with|asking|to ask|telling)\b|[:\n]|$)/iu.exec(
        rest,
      )
    if (after) rest = rest.slice(after[0].length).trim().replace(/^:\s*/, '')
    if (addressed)
      for (const key of ['cc', 'bcc']) {
        const prefix = new RegExp('^' + key + '\\b[\\s:]+', 'i').exec(rest)
        if (!prefix) continue
        const prior = rest
        rest = rest.slice(prefix[0].length)
        if (!recipients(key)) {
          rest = prior
          fields.to = ''
          break
        }
      }
    const header =
      /^(?:with\s+(?:the\s+)?)?subject\s*:?\s*(.+?)(?:\n|\s+(?:and\s+)?(?:body|message|saying)\s*:?\s+|$)/i.exec(
        rest,
      )
    if (header) {
      fields.subject = header[1].trim()
      rest = rest.slice(header[0].length)
    }
    const brief = /^(?:about|asking|to ask|telling)\b/i.test(rest)
    const body = rest.replace(/^(?:body|message|saying|that|say)\s*:?\s+/i, '').trim()
    fields.body = body
    if (!fields.subject && body)
      fields.subject =
        (brief ? body.replace(/^about\s+/i, '') : body)
          .split(/[\n.!?]/)[0]
          .slice(0, 75)
          .trim() || 'Quick update'
    const alias = before?.[1] || after?.[1]
    return { kind, fields, alias: alias?.trim(), brief: brief && !!fields.to ? body : undefined }
  }
  const slack =
    /^(?:(?:send|post|write|draft)\s+(?:a\s+)?)?(?:message\s+(?:on|to)\s+)?slack(?:\s+message)?\b\s*(?:(?:to|in)\s+)?(?:#?([CG][A-Z0-9]{2,31})\b)?[\s,:-]*(.*)$/is.exec(
      text,
    )
  if (slack) {
    const channel = /^[CG][A-Z0-9]{2,31}$/.test(slack[1] || '') ? slack[1] : ''
    return {
      kind: 'slack',
      fields: { channel, body: channel ? slack[2] : [slack[1], slack[2]].filter(Boolean).join(' ') },
    }
  }
  const issue =
    /^(?:(?:create|open|file|draft)\s+(?:an?\s+)?)?github issue\b\s*(?:(?:in|for|on)\s+)?([\w.-]+\/[\w.-]+)?[\s,:-]*(.*)$/is.exec(
      text,
    )
  if (issue) {
    const [title, ...body] = issue[2].split('\n')
    return { kind: 'github', fields: { repository: issue[1] || '', title, body: body.join('\n') } }
  }
  const task = /^(?:(?:create|add|draft)\s+(?:a\s+)?)?todoist(?:\s+task)?[\s,:-]+(.+)$/is.exec(text)
  if (task) {
    const [title, ...body] = task[1].split('\n')
    return { kind: 'todoist', fields: { title, body: body.join('\n') } }
  }
}

export function actionDesk(db, apps, book, demo) {
  function card(row) {
    const data = db.open(context(row), row.data)
    let status = row.status
    if (open.has(status)) {
      if (row.expires <= Date.now()) status = 'expired'
      else if (data.demo !== demo || (data.planId && !currentPlan(db, row.person, row.room, data.planId)))
        status = 'stale'
    }
    return { ...data, id: row.id, revision: row.revision, status, created: row.created, expires: row.expires }
  }
  function history(person, room) {
    db.require(person, room)
    return db
      .rows(
        'SELECT * FROM app_actions WHERE person=? AND room=? ORDER BY created DESC,rowid DESC LIMIT 50',
        person,
        room,
      )
      .map(card)
  }
  function active(person, room, body) {
    db.require(person, room)
    const row = db.one(
      'SELECT * FROM app_actions WHERE person=? AND room=? AND id=?',
      person,
      room,
      line(body.id, 60),
    )
    check(row, 'Action unavailable.', 404)
    const current = card(row)
    check(
      open.has(current.status) && row.revision === body.revision,
      'This card changed or closed. Review the latest version.',
      409,
    )
    return current
  }
  async function sender(person, room, kind, id) {
    const client = await apps.authorized(person, room, kind, id)
    const gmail = kind === 'gmail'
    const profile = await client.proxy(
      gmail
        ? 'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress'
        : 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',
      undefined,
      'GET',
    )
    const address = gmail ? profile?.emailAddress : profile?.mail || profile?.userPrincipalName
    check(
      typeof address === 'string' && /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address),
      'Check this mailbox connection.',
      409,
    )
    return address
  }
  async function prepare(person, room, input, { partial = false, prior, alias, example = false } = {}) {
    db.require(person, room)
    const kind = prior?.kind || input.kind
    check(supported.has(kind), 'Choose a supported app.', 400)
    check(!example || demo, 'Samples are disabled.', 409)
    const once = prior ? null : hash(JSON.stringify(['action', room, person, line(input.nonce, 140)]))
    const existing = () => once && db.one('SELECT id FROM app_actions WHERE onceKey=?', once)
    if (existing()) return existing()
    const planId = prior ? prior.planId : input.planId
    const calendar = kind === 'googlecalendar'
    if (calendar) check(planId, 'Choose an approved plan to save.', 409)
    let fields = input.fields
    if (calendar) {
      const p = currentPlan(db, person, room, line(planId, 60))
      check(p, 'This plan needs the group’s approval.', 409)
      fields = { title: p.title, date: p.date, start: p.start, end: p.end, zone: p.zone }
      if (input.fields)
        check(
          Object.keys(input.fields).every((k) => Object.hasOwn(fields, k) && fields[k] === input.fields[k]),
          'Save the exact approved plan.',
          400,
        )
      if (!prior) partial = true
    } else if (planId && !prior) {
      check(isMail(kind), 'Choose a mail app.', 400)
      const p = currentPlan(db, person, room, line(planId, 60))
      check(p, 'This plan needs the group’s approval.', 409)
      fields = {
        to: '',
        subject: p.title,
        body: [
          p.title,
          p.date + ' · ' + p.start + '–' + p.end + ' · ' + p.zone,
          p.price != null ? '€' + p.price + ' per person' : '',
          p.sample ? 'Sample plan.' : '',
          p.kind === 'meal' ? 'Not booked.' : 'No invitation sent.',
        ]
          .filter(Boolean)
          .join('\n'),
      }
      partial = true
    }
    const normalized = checked(kind, fields, partial)
    let complete = true
    if (partial)
      try {
        validateFields(kind, normalized)
      } catch {
        complete = false
      }
    let selected, from
    if (example || (demo && input.accountId === demoId)) {
      selected = { id: demoId, label: isMail(kind) ? 'demo@example.test' : 'Demo account' }
    } else {
      const owned = await book.list(person, kind).catch((error) => {
        if (!demo || input.accountId || alias) throw error
        return []
      })
      if (alias) {
        const matches = owned.filter((a) =>
          [a.label, a.identity].some((name) => name?.toLowerCase() === alias.toLowerCase()),
        )
        if (matches.length === 1) selected = matches[0]
      } else if (input.accountId) {
        selected = owned.find((a) => a.id === input.accountId)
        check(selected, 'That account is no longer available.', 409)
      } else if (owned.length === 1) selected = owned[0]
      else if (owned.length) selected = owned.find((a) => a.isDefault)
      else if (demo) selected = { id: demoId, label: isMail(kind) ? 'demo@example.test' : 'Demo account' }
      if (!partial) check(selected, 'Choose an account for this action.', 409)
    }
    if (selected && isMail(kind) && !demo) {
      try {
        from = await sender(person, room, kind, selected.id)
      } catch {
        check(false, 'Rally couldn’t verify the sending address. Reconnect this mailbox in Apps.', 409)
      }
    }
    const agent = db.require(person, room).agent
    if (planId) check(currentPlan(db, person, room, planId), 'The group plan has changed.', 409)
    const payload = {
      kind,
      fields: normalized,
      accountId: selected?.id,
      label: selected?.label,
      from,
      demo,
      planId,
    }
    const id = prior?.id || uid(),
      revision = uid()
    const now = Date.now()
    const data = db.seal(context({ person, room, id, revision }), payload)
    const status = complete && selected ? 'pending' : 'draft'
    const fingerprint = selected ? book.key(person, selected.id) : null
    return db.transaction(() => {
      if (prior) {
        active(person, room, prior)
        db.run(
          'UPDATE app_actions SET fingerprint=?,revision=?,status=?,expires=?,data=? WHERE id=?',
          fingerprint,
          revision,
          status,
          now + ttl,
          data,
          id,
        )
      } else {
        const previous = existing()
        if (previous) return previous
        db.run(
          'INSERT INTO app_actions VALUES(?,?,?,?,?,?,?,?,?,?)',
          id,
          room,
          person,
          fingerprint,
          revision,
          status,
          now,
          now + ttl,
          data,
          once,
        )
        db.write(room, person, {
          actor: agent,
          bot: true,
          author: 'Rally',
          text: '',
          actionId: id,
          control: true,
        })
      }
      return { id }
    })
  }
  async function handle(person, room, body) {
    db.require(person, room)
    if (body.op === 'prepare') return prepare(person, room, body)
    if (body.op === 'example')
      return prepare(
        person,
        room,
        {
          kind: 'gmail',
          nonce: body.nonce,
          fields: {
            to: 'mate@example.test',
            subject: 'Final pitch rehearsal',
            body: 'Hey Mate,\n\nCan we run through the demo together at 18:30? I’ll bring the laptop and the backup video.\n\nThanks!',
          },
        },
        { example: true },
      )
    const review = active(person, room, body)
    if (body.op === 'edit')
      return prepare(
        person,
        room,
        { ...body, accountId: body.accountId ?? review.accountId },
        { prior: review },
      )
    check(['decline', 'approve'].includes(body.op), 'Unknown review action.', 400)
    check(
      Object.keys(body).every((k) => ['room', 'actor', 'op', 'id', 'revision'].includes(k)),
      'Edit and review the new details first.',
      400,
    )
    if (body.op === 'decline') {
      db.run("UPDATE app_actions SET status='declined' WHERE id=?", review.id)
      return {}
    }
    check(review.status === 'pending', 'Complete this draft first.', 409)
    const { id, revision, kind, accountId, fields } = review
    const calendar = kind === 'googlecalendar'
    const target = calendar ? hash(JSON.stringify([room, person, review.planId, accountId])) : null
    if (!demo) {
      check(accountId !== demoId, 'Choose a connected account.', 409)
      if (calendar) {
        check(
          fields.zone === Intl.DateTimeFormat().resolvedOptions().timeZone,
          'Time zone changed. Replan first.',
          409,
        )
        const instant = (t) => new Date(fields.date + 'T' + t + ':00').toISOString()
        const slots = [{ start: instant(fields.start), end: instant(fields.end) }]
        const result = await apps.free(person, room, slots, db.calendarLink(person)).catch(() => null)
        check(
          result?.[0] === true,
          'That time is busy or could not be verified. Check your calendars and replan.',
          409,
        )
      }
      if (isMail(kind)) {
        let from
        try {
          from = await sender(person, room, kind, accountId)
        } catch {}
        check(
          from && from === review.from,
          'Sending address changed or unavailable. Edit this draft and review it again.',
          409,
        )
      }
    }
    // A single atomic claim precedes all external writes. Replays, concurrent
    // clicks and prior revisions cannot acquire it, even after a restart.
    active(person, room, body)
    db.transaction(() => {
      if (calendar && !demo)
        check(
          db.run('INSERT OR IGNORE INTO calendar_saves VALUES(?,?)', target, id).changes === 1,
          'This plan is already saved or awaiting confirmation.',
          409,
        )
      const claim = db.run(
        "UPDATE app_actions SET status=? WHERE id=? AND revision=? AND status='pending' AND expires>?",
        demo ? 'simulated' : 'sending',
        id,
        revision,
        Date.now(),
      )
      check(claim.changes === 1, 'This approval has already been handled.', 409)
    })
    if (demo) return {}
    let status = 'uncertain',
      receipt
    try {
      const result = await dispatch(
        apps,
        person,
        room,
        kind,
        accountId,
        fields,
        () =>
          review.expires > Date.now() && (!review.planId || !!currentPlan(db, person, room, review.planId)),
      )
      receipt = result.receipt
      status = 'sent'
    } catch (error) {
      if (error.code !== 'DELIVERY_UNCERTAIN') status = 'failed'
    }
    db.transaction(() => {
      if (calendar && status === 'failed') db.run('DELETE FROM calendar_saves WHERE action=?', id)
      const row = db.one('SELECT * FROM app_actions WHERE id=?', id)
      const data = db.seal(context(row), {
        ...db.open(context(row), row.data),
        receipt,
        finished: Date.now(),
      })
      db.run("UPDATE app_actions SET status=?,data=? WHERE id=? AND status='sending'", status, data, id)
    })
    return {}
  }
  return { history, prepare, handle }
}
