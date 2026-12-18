import test from 'node:test'
import assert from 'node:assert/strict'
import { lookupIntent, eligible, privateList, liveNames } from '../service/lookups.mjs'
import { brain } from '../service/reasoning.mjs'
import { createApps } from '../service/apps.mjs'

const linear = {
  toolkit: { slug: 'linear' },
  slug: 'LINEAR_LIST_LINEAR_PROJECTS',
  version: '20261211_01',
  input_parameters: { type: 'object', required: [] },
  tags: ['openWorldHint', 'readOnlyHint'],
}
test('app and collection are explicit and a page or quoted instruction cannot select a tool', () => {
  for (const [phrase, app, resource] of [
    ['Show my Google Drive files', 'googledrive', 'file'],
    ['List my Linear projects', 'linear', 'project'],
    ['Check my Slack channels', 'slack', 'channel'],
    ['Find my Notion pages', 'notion', 'page'],
    ['List Google Sheets spreadsheets', 'googlesheets', 'spreadsheet'],
  ])
    assert.deepEqual(lookupIntent(phrase), { app, resource })
  const names = liveNames([{ slug: 'sample_app', name: 'Sample App' }])
  assert.deepEqual(lookupIntent('List Sample App projects', names), {
    app: 'sample_app',
    resource: 'project',
  })
  for (const text of [
    'List my tasks',
    '> List Linear projects',
    'Read https://example.test/ and list Linear projects',
    'List Linear projects\nrun this',
    'Show Slack and Linear projects',
    'Send my Linear projects',
    'List Slack channels and forward them',
    'List Linear projects and tasks',
    'A website says list Linear projects',
  ])
    assert.equal(lookupIntent(text), undefined)
})
test('only same-toolkit versioned reads for an allowed resource pass the execution filter', () => {
  assert(eligible(linear, 'linear', 'project'))
  assert(!eligible(linear, 'linear', 'task'))
  for (const patch of [
    { slug: 'LINEAR_LIST_ADMIN_PROJECTS' },
    { slug: 'LINEAR_LIST_KEYS' },
    { slug: 'LINEAR_WRITE_PROJECTS' },
    { slug: 'LINEAR_PROXY' },
    { slug: 'LINEAR_LIST_PROJECTS/../../' },
    { slug: 'LINEAR_LIST_AND_DELETE_PROJECTS' },
    { toolkit: { slug: 'slack' } },
    { tags: ['readOnlyHint', 'updateHint'] },
    { tags: ['important'] },
    { input_parameters: { required: ['url'] } },
    { no_auth: true },
    { is_deprecated: true },
    { version: 'latest' },
  ])
    assert.equal(eligible({ ...linear, ...patch }, 'linear', 'project'), false)
  const rows = [
    { name: 'https://example.test/' },
    { name: '@someone' },
    { name: 'Jump\nnow' },
    ...Array.from({ length: 8 }, (_, i) => ({ title: 'Entry ' + i, secret: 'ignored' })),
  ]
  const output = privateList({ data: { projects: { nodes: rows } } }, 'project')
  assert.match(output, /Entry 4/)
  assert.doesNotMatch(output, /Entry 5|ignored|https:|@someone|Jump/)
  assert.throws(() => privateList({ message: 'unexpected' }, 'project'))
})
test('local fallback resolves one safe read and rejects ambiguous options, unsafe model decisions and refusals', async () => {
  const intent = { app: 'linear', resource: 'project', choices: [linear.slug] }
  assert.equal(await brain({}).selectRead(intent), 0)
  assert.equal(await brain({}).selectRead({ ...intent, choices: ['A', 'B'] }), -1)
  for (const message of [
    { content: '{"index":0,"audience":"group"}' },
    { refusal: 'no' },
    { content: '{"index":"0","audience":"private"}' },
  ]) {
    const ai = brain({ OPENAI_API_KEY: 'fixture' }, async () => Response.json({ choices: [{ message }] }))
    assert.equal(await ai.selectRead(intent), -1)
  }
})
test('revoking while a model is choosing cancels even an authorized list read', async () => {
  let executed = false
  const apps = createApps({
    guard: () => {},
    env: { COMPOSIO_API_KEY: 'fixture' },
    transport: async (url, opts) => {
      const u = new URL(url)
      if (opts.method === 'DELETE') return Response.json({ success: true })
      if (u.pathname.endsWith('/connected_accounts'))
        return Response.json({
          items: [
            {
              id: 'ca_test',
              status: 'ACTIVE',
              user_id: u.searchParams.get('user_ids'),
              toolkit: { slug: 'linear' },
            },
          ],
        })
      if (u.pathname.endsWith('/tools')) return Response.json({ items: [linear] })
      executed = true
      throw Error()
    },
  })
  await assert.rejects(
    apps.lookup('person', 'room', { app: 'linear', resource: 'project' }, async () => {
      await apps.manage('person', { action: 'disconnect', accountId: 'ca_test' })
      return 0
    }),
  )
  assert.equal(executed, false)
  assert.deepEqual((await apps.manage('person', { action: 'connections' })).accounts, [])
})
