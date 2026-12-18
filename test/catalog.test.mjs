import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { buildCatalog } from '../scripts/catalog.mjs'
import catalog from '../web/catalog.json' with { type: 'json' }

test('offline discovery keeps unique public names and slugs and no connection metadata', () => {
  assert.ok(catalog.length > 1500)
  const names = new Map()
  for (const app of catalog) {
    assert(Object.keys(app).every((k) => ['slug', 'name', 'categories', 'noAuth'].includes(k)))
    if (app.categories) assert(app.categories.every((c) => typeof c === 'string' && c.length <= 64))
    if (app.noAuth !== undefined) assert.equal(app.noAuth, true)
    assert.match(app.slug, /^[a-z0-9_][a-z0-9_-]*$/)
    assert.ok(app.name.trim().length && app.name.length <= 60)
    assert.doesNotMatch(app.name, /https?:|: |[<>\n\r]/i)
    assert.equal(names.has(app.slug), false)
    names.set(app.slug, app.name)
  }
  assert.ok(!names.has('meta-tools') && !names.has('managed-auth'))
  for (const [slug, name] of Object.entries({
    googlecalendar: 'Google Calendar',
    gmail: 'Gmail',
    github: 'GitHub',
    googledrive: 'Google Drive',
    google_maps: 'Google Maps',
    discord: 'Discord',
    telegram: 'Telegram',
    whatsapp: 'WhatsApp',
    slack: 'Slack',
    notion: 'Notion',
    microsoft_teams: 'Microsoft Teams',
    _1password: '1Password',
  }))
    assert.equal(names.get(slug), name)
  assert.ok(gzipSync(JSON.stringify(catalog)).length < 90000)
})

test('generator accepts only matching toolkit links, slug columns and public sitemap paths', () => {
  const row = (name, slug, key = slug.toUpperCase()) =>
    '| [' + name + '](/toolkits/' + slug + '.md) | `' + key + '` | 5 | 0 | API_KEY |'
  const markdown = [
    row('Example', 'example'),
    row('Example', 'example'),
    row('Other', 'other', 'MISMATCH'),
    row('Meta Tools', 'meta-tools'),
    row('Managed OAuth', 'managed-auth'),
    row('Old toolkit', 'stale'),
    row('<img>', 'markup'),
    row('Bad: long description', 'bad'),
    row('1password', '_1password'),
    '[Documentation](/docs/toolkits.md)',
  ].join('\n')
  const sitemap = ['example', 'other', 'meta-tools', 'managed-auth', 'markup', 'bad', '_1password']
    .map((slug) => '<loc>https://docs.composio.dev/toolkits/' + slug + '</loc>')
    .join('\n')
  assert.deepEqual(buildCatalog(markdown, sitemap), [
    { slug: '_1password', name: '1Password' },
    { slug: 'example', name: 'Example' },
  ])
  assert.deepEqual(buildCatalog(markdown, sitemap.replaceAll('docs.composio.dev', 'other.test')), [])
})
