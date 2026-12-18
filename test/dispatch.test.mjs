import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createApps } from '../service/apps.mjs'
import { dispatch, validateFields } from '../service/dispatch.mjs'

// Real account selection and proxy handling. Only the Composio transport is simulated.
function transport(kind, response) {
  const calls = []
  const apps = createApps({
    env: { COMPOSIO_API_KEY: randomUUID() },
    guard(user, room) {
      if (user !== 'member' || room !== 'studio') throw Error('wrong room')
    },
    async transport(url, options) {
      const path = new URL(url)
      if (path.pathname.endsWith('/connected_accounts')) {
        const account = {
          toolkit: { slug: kind },
          status: 'ACTIVE',
          user_id: path.searchParams.get('user_ids'),
        }
        return Response.json({
          items: [
            { ...account, id: 'other' },
            { ...account, id: 'selected' },
            { ...account, id: 'foreign', user_id: 'someone-else' },
            { ...account, id: 'disabled', is_disabled: true },
          ],
        })
      }
      calls.push({ url, method: options.method, ...JSON.parse(options.body) })
      if (response instanceof Error) throw response
      return Response.json(response)
    },
  })
  const send = (fields, account = 'selected') => dispatch(apps, 'member', 'studio', kind, account, fields)
  function request() {
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, 'https://backend.composio.dev/api/v3.1/tools/execute/proxy')
    assert.equal(calls[0].connected_account_id, 'selected')
    assert.equal(calls[0].method, 'POST')
    return calls[0]
  }
  return { send, request, calls }
}

const headers = {
  to: 'Pat+events@example.test, team@example.test',
  cc: 'case@example.test',
  bcc: 'hidden@example.test',
  subject: 'New run 🧭 and dates – ' + 'Zażółć 🚀 '.repeat(14).trim(),
  body: '  Leading spaces, emoji 🎨 and <b>literal text</b>\n\nBcc: just body text\n',
}

test('Gmail raw MIME round-trips exact approved Unicode text and all recipient lists', async () => {
  const { send, request } = transport('gmail', {
    status: 200,
    data: { id: 'a17f6', threadId: 'private', payload: {} },
  })
  const fields = validateFields('gmail', { ...headers, to: '  Pat+events@example.test,team@example.test  ' })
  assert.deepEqual(fields, headers)
  assert.deepEqual(await send(fields), { receipt: 'a17f6' })
  const { endpoint, body } = request()
  assert.equal(endpoint, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send')
  assert.deepEqual(Object.keys(body), ['raw'])
  assert.match(body.raw, /^[a-zA-Z0-9_-]+$/)
  const [lines, content] = Buffer.from(body.raw, 'base64url').toString('utf8').split('\r\n\r\n')
  assert.ok(lines.split('\r\n').every((line) => line.length <= 78))
  assert.ok(content.split('\r\n').every((line) => line.length <= 76))
  const parsed = Object.fromEntries(
    lines
      .replaceAll('\r\n ', ' ')
      .split('\r\n')
      .map((line) => line.split(': ')),
  )
  assert.deepEqual([parsed.To, parsed.Cc, parsed.Bcc], [headers.to, headers.cc, headers.bcc])
  assert.equal(parsed['Content-Type'], 'text/plain; charset=UTF-8')
  assert.equal(parsed['Content-Transfer-Encoding'], 'base64')
  const subject = parsed.Subject.split(' ')
    .map((word) => {
      assert.match(word, /^=\?UTF-8\?B\?.+\?=$/)
      return Buffer.from(word.slice(10, -2), 'base64').toString('utf8')
    })
    .join('')
  assert.equal(subject, headers.subject)
  assert.equal(Buffer.from(content, 'base64').toString('utf8'), headers.body)
})

test('Outlook posts plain text to the pinned Graph account and acknowledges a 202 without a fabricated ID', async () => {
  const { send, request } = transport('outlook', { status: 202, data: null })
  assert.deepEqual(await send(headers), {})
  const { endpoint, body } = request()
  assert.equal(endpoint, 'https://graph.microsoft.com/v1.0/me/sendMail')
  assert.deepEqual(body, {
    message: {
      subject: headers.subject,
      body: { contentType: 'Text', content: headers.body },
      toRecipients: [
        { emailAddress: { address: 'Pat+events@example.test' } },
        { emailAddress: { address: 'team@example.test' } },
      ],
      ccRecipients: [{ emailAddress: { address: headers.cc } }],
      bccRecipients: [{ emailAddress: { address: headers.bcc } }],
    },
  })
})

test('Slack keeps approved text and suppresses markup, group linking and all unfurls', async () => {
  const fields = { channel: 'C0123ABC', body: 'Review https://example.test/a?x=3&y=1\nDo *not* change.' }
  const { send, request } = transport('slack', {
    status: 200,
    data: { ok: true, channel: fields.channel, ts: '1782000000.000123', message: { text: 'unused' } },
  })
  assert.deepEqual(await send(fields), { receipt: '1782000000.000123' })
  const { endpoint, body } = request()
  assert.equal(endpoint, 'https://slack.com/api/chat.postMessage')
  assert.deepEqual(body, {
    channel: fields.channel,
    text: fields.body,
    mrkdwn: false,
    parse: 'none',
    link_names: false,
    unfurl_links: false,
    unfurl_media: false,
    unfurl_app_links: false,
  })
  for (const body of ['@CHANNEL please join', '<!here>', '@everyone', '<!subteam^S123|reviewers>']) {
    assert.throws(() => validateFields('slack', { ...fields, body }), /mentions/)
  }
})

test('GitHub creates one issue. Todoist uses the ordinary Inbox task endpoint without interpreting Quick Add syntax', async () => {
  const issue = transport('github', { status: 201, data: { number: 91, url: 'untrusted', user: {} } })
  const draft = { title: 'Review #release tomorrow', body: 'This should stay exactly as written.' }
  assert.deepEqual(await issue.send({ ...draft, repository: 'org-name/project.js' }), { receipt: '91' })
  assert.equal(issue.request().endpoint, 'https://api.github.com/repos/org-name/project.js/issues')
  assert.deepEqual(issue.request().body, draft)
  const todo = transport('todoist', { status: 200, data: { id: '6Task123', project_id: 'private' } })
  assert.deepEqual(await todo.send(draft), { receipt: '6Task123' })
  assert.equal(todo.request().endpoint, 'https://api.todoist.com/api/v1/tasks')
  assert.deepEqual(todo.request().body, { content: draft.title, description: draft.body })
})

test('Only previews accept missing fields. Invalid headers, hidden recipients and unapproved fields fail closed', async () => {
  assert.deepEqual(validateFields('gmail', { body: 'Hi' }, true), {
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: 'Hi',
  })
  assert.deepEqual(validateFields('todoist', { title: ' Fix issue ' }), { title: 'Fix issue', body: '' })
  assert.deepEqual(validateFields('github', { repository: 'test/name' }, true), {
    repository: 'test/name',
    title: '',
    body: '',
  })
  for (const [kind, fields] of [
    ['gmail', { ...headers, to: 'pat@example.test\r\nBcc: hidden@evil.test' }],
    ['gmail', { ...headers, subject: 'Hi\nFrom: other@example.test' }],
    ['gmail', { ...headers, bcc: 'TEAM@example.test' }],
    ['gmail', { ...headers, to: 'a@b.test,' }],
    ['gmail', { ...headers, to: 'a@b.test; c@x.test' }],
    ['gmail', { ...headers, to: 'Pat <pat@example.test>' }],
    ['outlook', { ...headers, subject: 'Subject\u2028next line' }],
    ['outlook', { ...headers, cc: [] }],
    ['outlook', { ...headers, from: 'unapproved@example.test' }],
    ['slack', { channel: 'D111111', body: 'Direct message' }],
    ['slack', { channel: '#general', body: 'Unsafe' }],
    ['github', { repository: 'owner/..', title: 'Oops' }],
    ['github', { repository: 'owner/name?body=alter', title: 'Oops' }],
    ['github', { repository: 'owner/name', title: 'Oops', assignees: ['another'] }],
    ['todoist', { title: 'subject', project_id: 'unauthorized' }],
    ['todoist', { title: '\u202ehidden' }],
    ['constructor', {}],
    ['unsupported', {}],
  ]) {
    assert.throws(() => validateFields(kind, fields, true))
  }
  let contacted = false
  const apps = {
    authorized() {
      contacted = true
    },
  }
  for (const fields of [
    { ...headers, to: '' },
    { ...headers, body: '     ' },
    { ...headers, subject: ' Untidy input' },
  ]) {
    await assert.rejects(dispatch(apps, 'member', 'studio', 'gmail', 'selected', fields))
  }
  assert.equal(contacted, false)
})

test('A draft is snapshotted before asynchronous authorization. No account fallback is possible', async () => {
  const f = transport('todoist', { status: 200, data: { id: '123' } })
  const fields = { title: 'Approved task', body: 'Approved details' }
  for (const account of ['foreign', 'disabled', '', 'unknown']) await assert.rejects(f.send(fields, account))
  assert.equal(f.calls.length, 0)
  const pending = f.send(fields)
  fields.title = 'Later edit'
  await pending
  assert.deepEqual(f.request().body, { content: 'Approved task', description: 'Approved details' })
})

test('Explicit rejections and unconfirmed sends stay distinct. No mutation is retried and no upstream content escapes', async () => {
  const channel = 'C0123ABC'
  for (const [response, uncertain] of [
    [{ status: 200, data: { ok: false, error: 'private detail' } }, false],
    [{ status: 403, data: { error: 'private detail' } }, false],
    [{ status: 200, data: { ok: true, channel: 'C999', ts: '1782000000.2' } }, true],
    [{ status: 200, data: { ok: true, channel, ts: 'private detail' } }, true],
    [{ status: 500, data: { error: 'private detail' } }, true],
    [new Error('private detail'), true],
  ]) {
    const f = transport('slack', response)
    await assert.rejects(f.send({ channel, body: 'Approved message' }), (error) => {
      assert.doesNotMatch(error.message, /private detail/)
      assert.equal(error.code === 'DELIVERY_UNCERTAIN', uncertain)
      return true
    })
    assert.equal(f.calls.length, 1)
  }
  const task = transport('todoist', { status: 200, data: { id: 'https://example.test/private' } })
  await assert.rejects(task.send({ title: 'No URL receipts' }), { code: 'DELIVERY_UNCERTAIN' })
})

const event = {
  title: 'Pitch rehearsal 🌍',
  date: '2028-02-29',
  start: '18:30',
  end: '19:15',
  zone: 'Europe/Zurich',
}

test('Google Calendar inserts only the approved private event on the selected primary calendar', async () => {
  const f = transport('googlecalendar', {
    status: 200,
    data: {
      id: 'ca1endar123',
      status: 'confirmed',
      htmlLink: 'https://calendar.example.test',
      organizer: { email: 'private@example.test' },
    },
  })
  assert.deepEqual(await f.send(event), { receipt: 'ca1endar123' })
  const { endpoint, body } = f.request()
  assert.equal(endpoint, 'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=none')
  assert.deepEqual(body, {
    summary: event.title,
    start: { dateTime: '2028-02-29T18:30:00', timeZone: 'Europe/Zurich' },
    end: { dateTime: '2028-02-29T19:15:00', timeZone: 'Europe/Zurich' },
    visibility: 'private',
    reminders: { useDefault: false },
  })
  for (const key of [
    'attendees',
    'guests',
    'guestsCanInviteOthers',
    'description',
    'location',
    'conferenceData',
    'visibility',
    'reminders',
    'calendarId',
    'sendUpdates',
  ]) {
    await assert.rejects(f.send({ ...event, [key]: 'unapproved' }))
  }
  assert.equal(f.calls.length, 1)
})

test('calendar rejects invalid dates, reversed or ambiguous times and invalid zones before authorization', async () => {
  let authorized = false
  const apps = {
    authorized() {
      authorized = true
    },
  }
  for (const patch of [
    { date: '2027-02-29' },
    { date: '2028-13-01' },
    { date: '2028-04-31' },
    { date: '2028-1-01' },
    { date: '0000-01-01' },
    { start: '18:60' },
    { end: '24:00' },
    { start: '20:00' },
    { end: '18:30' },
    { start: '9:30' },
    { start: 930 },
    { title: '' },
    { zone: 'No/Zone' },
    { zone: '+03:30' },
    { zone: '' },
    { zone: 'UTC\n' },
    { date: '2027-03-14', start: '02:10', end: '03:25', zone: 'America/New_York' },
    { date: '2027-11-07', start: '00:30', end: '01:20', zone: 'America/New_York' },
  ])
    await assert.rejects(dispatch(apps, 'me', 'room', 'googlecalendar', 'account', { ...event, ...patch }))
  assert.equal(authorized, false)
  for (const zone of ['UTC', 'Asia/Kathmandu', 'America/New_York', 'Pacific/Auckland']) {
    const fields = { ...event, zone, start: '00:00', end: '00:01' }
    assert.deepEqual(validateFields('googlecalendar', fields), fields)
  }
})

test('calendar receipt contains a safe event ID or remains uncertain without retry', async () => {
  for (const data of [
    {},
    { id: 'https://calendar.example.test/private' },
    { id: 123 },
    { id: 'event123', status: 'cancelled' },
  ]) {
    const f = transport('googlecalendar', { status: 200, data })
    await assert.rejects(f.send(event), { code: 'DELIVERY_UNCERTAIN' })
    assert.equal(f.calls.length, 1)
  }
})

test('the last approval check runs synchronously between validation and the one proxy call', async () => {
  const order = []
  const apps = {
    authorized: async () => ({
      validate() {
        order.push('validate')
        queueMicrotask(() => order.push('after validation'))
      },
      proxy() {
        order.push('proxy')
        return { id: 'event123' }
      },
    }),
  }
  await dispatch(apps, 'member', 'studio', 'googlecalendar', 'selected', event, () => {
    order.push('guard')
    queueMicrotask(() => order.push('after guard'))
  })
  assert.deepEqual(order, ['validate', 'guard', 'proxy', 'after validation', 'after guard'])
  for (const stop of [
    () => {
      throw Error('Stale')
    },
    () => false,
    async () => true,
  ]) {
    order.length = 0
    await assert.rejects(dispatch(apps, 'member', 'studio', 'googlecalendar', 'selected', event, stop))
    assert.ok(!order.includes('proxy'))
  }
})
