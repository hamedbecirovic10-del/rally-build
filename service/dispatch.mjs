// Canonicalize only while preparing the preview. Dispatch takes a fresh copy,
// requires an unchanged preview and never appends text or resolves recipients.
const mail = ['to', 'cc', 'bcc', 'subject', 'body']
const fieldsByKind = {
  gmail: mail,
  outlook: mail,
  googlecalendar: ['title', 'date', 'start', 'end', 'zone'],
  slack: ['channel', 'body'],
  github: ['repository', 'title', 'body'],
  todoist: ['title', 'body'],
}
const lengths = {
  to: 4000,
  cc: 4000,
  bcc: 4000,
  subject: 500,
  body: 16000,
  channel: 32,
  repository: 140,
  title: 500,
  date: 10,
  start: 5,
  end: 5,
  zone: 100,
}
const singleLine = /[\p{Cc}\p{Zl}\p{Zp}]/u
const invalidBody = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|\r(?!\n)/
const directionalControls = /[\u202a-\u202e\u2066-\u2069]/
const localPart = /^[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~.-]+$/
const domainPart = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function emailList(value, recipients) {
  if (!value) return ''
  return value
    .split(',')
    .map((entry) => {
      const address = entry.trim()
      const [local, domain, extra] = address.split('@')
      check(
        address.length <= 254 &&
          local.length <= 64 &&
          localPart.test(local) &&
          !local.startsWith('.') &&
          !local.endsWith('.') &&
          !local.includes('..') &&
          !local.includes('=?') &&
          extra === undefined &&
          domain?.includes('.') &&
          domain.split('.').every((part) => domainPart.test(part)),
        'Use complete email addresses separated by commas, without display names.',
      )
      const match = address.toLowerCase()
      check(!recipients.has(match), 'List each recipient only once across To, Cc and Bcc.')
      recipients.add(match)
      return address
    })
    .join(', ')
}

// Convert a wall time only if it resolves to exactly one instant. A missing
// or repeated hour during a clock change requires a new, unambiguous plan.
function calendarTime(format, date, time) {
  const invalid = 'Choose a valid, unambiguous event time.'
  check(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time), invalid)
  const stamp = date + 'T' + time + ':00'
  const wall = Date.parse(stamp + 'Z')
  check(Number.isFinite(wall) && new Date(wall).toISOString().startsWith(stamp), invalid)
  function local(ms) {
    const parts = Object.fromEntries(format.formatToParts(ms).map(({ type, value }) => [type, value]))
    return Date.parse(
      parts.year.padStart(4, '0') +
        '-' +
        parts.month +
        '-' +
        parts.day +
        'T' +
        parts.hour +
        ':' +
        parts.minute +
        ':' +
        parts.second +
        'Z',
    )
  }
  const offsets = new Set([wall - 86400000, wall, wall + 86400000].map((ms) => local(ms) - ms))
  const matches = [...offsets].map((offset) => wall - offset).filter((ms) => local(ms) === wall)
  check(matches.length === 1, invalid)
  return matches[0]
}

function calendarFields({ title, date, start, end, zone }) {
  check(title && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date), 'Use the approved title and calendar date.')
  const invalid = 'Use a valid IANA time zone.'
  check(/^[A-Za-z][A-Za-z0-9_+./-]*$/.test(zone), invalid)
  let format
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    throw new Error(invalid)
  }
  const from = calendarTime(format, date, start)
  const until = calendarTime(format, date, end)
  check(end > start && until > from, 'Choose an end time after the start on the same day.')
}

export function validateFields(kind, fields, partial = false) {
  check(typeof kind === 'string' && Object.hasOwn(fieldsByKind, kind), 'Choose a supported action.')
  const names = fieldsByKind[kind]
  check(
    fields &&
      typeof fields === 'object' &&
      !Array.isArray(fields) &&
      Object.keys(fields).every((name) => names.includes(name)),
    'Use only the fields shown for this action.',
  )
  const recipients = new Set()
  const draft = {}
  for (const name of names) {
    const raw = Object.hasOwn(fields, name) ? fields[name] : ''
    check(
      typeof raw === 'string' &&
        raw.isWellFormed() &&
        !directionalControls.test(raw) &&
        !(name === 'body' ? invalidBody : singleLine).test(raw),
      'Remove invalid characters or line breaks from the draft.',
    )
    let value = name === 'body' ? raw : raw.trim()
    if (['to', 'cc', 'bcc'].includes(name)) value = emailList(value, recipients)
    const limit = name === 'body' && kind === 'slack' ? 4000 : lengths[name]
    check(value.length <= limit, 'Shorten the ' + name + ' to ' + limit + ' characters or fewer.')
    if (
      !partial &&
      !['cc', 'bcc'].includes(name) &&
      !(name === 'body' && ['github', 'todoist'].includes(kind))
    ) {
      check(value.trim(), 'Complete the ' + name + ' field before sending.')
    }
    draft[name] = value
  }
  if (kind === 'googlecalendar') calendarFields(draft)
  if (kind === 'slack') {
    if (draft.channel)
      check(/^[CG][A-Z0-9]{2,31}$/.test(draft.channel), 'Use a Slack channel ID starting with C or G.')
    check(
      !/@(?:everyone|here|channel)\b|<!(?:channel|here|everyone|subteam)\b/i.test(draft.body),
      'Remove broadcast and group mentions before sending.',
    )
  }
  if (kind === 'github' && draft.repository) {
    check(
      /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?\/[a-zA-Z0-9_.-]{1,100}$/.test(draft.repository) &&
        !/\/\.{1,2}$/.test(draft.repository),
      'Enter a GitHub repository as owner/repository.',
    )
  }
  return draft
}

// RFC 2047 encoded words, folded only at UTF-8 character boundaries. At most
// 42 bytes per word keeps the first line including "Subject: " under 78 bytes.
function subjectHeader(subject) {
  const words = []
  let current = ''
  for (const symbol of subject) {
    if (Buffer.byteLength(current + symbol) > 42) {
      words.push(current)
      current = ''
    }
    current += symbol
  }
  words.push(current)
  return words.map((word) => '=?UTF-8?B?' + Buffer.from(word).toString('base64') + '?=').join('\r\n ')
}

function gmailBody(draft) {
  const mime = []
  for (const name of ['To', 'Cc', 'Bcc']) {
    const recipients = draft[name.toLowerCase()]
    if (recipients) mime.push(name + ': ' + recipients.replaceAll(', ', ',\r\n '))
  }
  mime.push(
    'Subject: ' + subjectHeader(draft.subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(draft.body)
      .toString('base64')
      .match(/.{1,76}/g)
      .join('\r\n'),
  )
  return { raw: Buffer.from(mime.join('\r\n')).toString('base64url') }
}

const recipients = (value) =>
  value ? value.split(', ').map((address) => ({ emailAddress: { address } })) : []

function requestFor(kind, draft) {
  switch (kind) {
    case 'googlecalendar':
      return [
        'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none',
        {
          summary: draft.title,
          start: { dateTime: draft.date + 'T' + draft.start + ':00', timeZone: draft.zone },
          end: { dateTime: draft.date + 'T' + draft.end + ':00', timeZone: draft.zone },
          visibility: 'private',
          reminders: { useDefault: false },
        },
      ]
    case 'gmail':
      return ['https://gmail.googleapis.com/gmail/v1/users/me/messages/send', gmailBody(draft)]
    case 'outlook':
      return [
        'https://graph.microsoft.com/v1.0/me/sendMail',
        {
          message: {
            subject: draft.subject,
            body: { contentType: 'Text', content: draft.body },
            toRecipients: recipients(draft.to),
            ccRecipients: recipients(draft.cc),
            bccRecipients: recipients(draft.bcc),
          },
        },
      ]
    case 'slack':
      return [
        'https://slack.com/api/chat.postMessage',
        {
          channel: draft.channel,
          text: draft.body,
          mrkdwn: false,
          parse: 'none',
          link_names: false,
          unfurl_links: false,
          unfurl_media: false,
          unfurl_app_links: false,
        },
      ]
    case 'github':
      return [
        'https://api.github.com/repos/' + draft.repository + '/issues',
        { title: draft.title, body: draft.body },
      ]
    case 'todoist':
      return ['https://api.todoist.com/api/v1/tasks', { content: draft.title, description: draft.body }]
  }
}

function uncertain() {
  return Object.assign(
    new Error('Delivery could not be confirmed. Check the connected app before retrying.'),
    { code: 'DELIVERY_UNCERTAIN' },
  )
}

// Composio's authorized proxy checks upstream status and authorization around
// the request. A 2xx alone is insufficient for APIs with body-level errors.
function receipt(kind, draft, result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw uncertain()
  check(
    !result.error && !result.errors?.length && result.ok !== false && result.success !== false,
    'The connected app rejected this request.',
  )
  if (kind === 'outlook') {
    // Graph sendMail accepts the request with HTTP 202 and no response body.
    if (Object.keys(result).length) throw uncertain()
    return {}
  }
  if (kind === 'slack') {
    if (
      result.ok !== true ||
      result.channel !== draft.channel ||
      typeof result.ts !== 'string' ||
      !/^\d{1,20}\.\d{1,10}$/.test(result.ts)
    )
      throw uncertain()
    return { receipt: result.ts }
  }
  if (kind === 'github') {
    if (!Number.isSafeInteger(result.number) || result.number <= 0) throw uncertain()
    return { receipt: String(result.number) }
  }
  if (kind === 'googlecalendar') {
    if (
      result.status === 'cancelled' ||
      typeof result.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,1024}$/.test(result.id)
    )
      throw uncertain()
    return { receipt: result.id }
  }
  if (typeof result.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(result.id)) throw uncertain()
  return { receipt: result.id }
}

export async function dispatch(apps, user, room, kind, accountId, fields, beforeWrite = () => {}) {
  const draft = validateFields(kind, fields)
  check(
    Object.entries(draft).every(
      ([name, value]) => value === (Object.hasOwn(fields, name) ? fields[name] : ''),
    ),
    'Review the updated draft before sending.',
  )
  check(typeof accountId === 'string' && accountId.trim(), 'Select a connected account before sending.')
  const [endpoint, body] = requestFor(kind, draft)
  let result
  try {
    const connection = await apps.authorized(user, room, kind, accountId)
    const verification = connection.validate()
    if (verification?.then) await verification
    const guard = beforeWrite()
    if (guard?.then) {
      await guard
      throw new Error('Final review must be synchronous.')
    }
    check(guard !== false, 'The action changed before sending.')
    result = await connection.proxy(endpoint, body, 'POST')
  } catch (error) {
    if (error?.code === 'DELIVERY_UNCERTAIN') throw uncertain()
    throw new Error('Unable to complete the request. Check the selected account and permissions.')
  }
  return receipt(kind, draft, result)
}
