import { chromium, webkit } from 'playwright-core'
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { application } from '../service/http.mjs'

const wk = process.argv.includes('--webkit')
const web = wk
  ? await webkit.launch({ executablePath: process.env.RALLY_WEBKIT_PATH })
  : await chromium.launch({ channel: 'chrome' })
const dir = mkdtempSync(join(tmpdir(), 'rally-chat-'))
let terms
const service = application({
  directory: dir,
  env: { OPENAI_API_KEY: 'test', RALLY_PUBLIC_WEB: '1' },
  provider: async (url, o) => {
    if (url.endsWith('/responses')) {
      terms = JSON.parse(o.body).input
      return Response.json({
        status: 'completed',
        output: [
          { type: 'web_search_call', status: 'completed' },
          {
            type: 'message',
            content: [
              {
                type: 'output_text',
                text: 'Try the **€1.80** roll. [1]',
                annotations: [
                  {
                    type: 'url_citation',
                    url: 'https://example.org/menu',
                    title: 'Example menu',
                    start_index: 24,
                    end_index: 27,
                  },
                ],
              },
            ],
          },
        ],
      })
    }
    const input = JSON.parse(JSON.parse(o.body).messages.at(-1).content)
    return Response.json({
      choices: [
        {
          message: {
            content: input.attachments[0].text.includes('item')
              ? 'There are three items in the checklist.'
              : 'Unknown',
          },
        },
      ],
    })
  },
})
mkdirSync('qa', { recursive: true })
try {
  const origin = await service.listen()
  const p = await web.newPage({ viewport: { width: 1250, height: 840 } })
  p.setDefaultTimeout(7500)
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  const api = async (action, body) => {
    const res = await (body
      ? p.request.post(origin + '/api/' + action, { data: body })
      : p.request.get(origin + '/api/' + action))
    assert.ok(res.ok())
    return res.json()
  }
  await api('signup', { name: 'Casey', email: 'casey@example.test', password: randomUUID() })
  const actor = (await api('state')).me.id
  const { room } = await api('create', { name: 'Dinner club', actor })
  for (const text of ['Dinner today?', 'Just have 2 Euros', 'Find something in Vienna for a 2 euro budget'])
    await api('send', { actor, room, text, private: false, nonce: randomUUID() })
  await p.goto(origin + '/?room=' + room)
  await p.getByRole('button', { name: 'Mention Rally' }).click()
  const input = p.getByLabel('Group message', { exact: true })
  await input.press('End')
  await input.press('?')
  await input.press('Enter')
  await p.locator('.source-link').waitFor()
  assert.match(terms, /vienna.*2 euro.*dinner/i)
  assert.equal(await p.locator('.mine .rally-mention .bot').count(), 1)
  await p.locator('input[aria-label="Upload files"]').setInputFiles({
    name: 'Team checklist.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('item one\nitem two\nitem three'),
  })
  await p.locator('.queued-files').waitFor()
  await input.fill('@Rally How many items are there?')
  await p.screenshot({ path: 'qa/chat-upload.png' })
  await input.press('Enter')
  await p.getByText('There are three items in the checklist.').first().waitFor()
  const download = p.waitForEvent('download')
  await p.locator('a.file-chip').click()
  assert.equal((await download).suggestedFilename(), 'Team checklist.md')
  for (const width of [390, 320]) {
    await p.setViewportSize({ width, height: 790 })
    await p.waitForFunction(() => document.body.scrollWidth <= innerWidth)
    assert(await p.locator('.composer').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await p.screenshot({ path: 'qa/chat-upload-' + width + '.png' })
  }
  assert.deepEqual(errors, [])
  console.log(
    wk ? 'WebKit' : 'Chrome',
    'verified file review, download, avatar, search citation and phone layout',
  )
} finally {
  await web.close()
  await service.close()
  rmSync(dir, { recursive: true, force: true })
}
