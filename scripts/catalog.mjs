// Run `node scripts/catalog.mjs` to refresh the discovery-only offline snapshot.
// Public documentation only. An entry does not imply a connection is available.
import { writeFile } from 'node:fs/promises'

const docs = 'https://docs.composio.dev'
const excluded = new Set(['meta-tools', 'meta_tools', 'managed-auth', 'managed_auth'])
// Some display names include descriptive taglines. Retain the product name only.
const labels = new Map([
  ['_1password', '1Password'],
  ['_21risk', '21RISK'],
  ['_2chat', '2Chat'],
  ['bewary__scam__phishing_and_fraud_detection_mcp', 'Bewary MCP'],
  ['corehost_game_servers_mcp', 'CoreHost MCP'],
  ['goodapi_plant_trees', 'GoodAPI'],
  ['googlecontacts', 'Google Contacts'],
  ['googleforms', 'Google Forms'],
  ['hitl', 'Human Approval'],
  ['initialed_ai__quotes_and_contracts_for_small_business_mcp', 'Initialed AI MCP'],
  ['intelliswarm_agent_marketplace_mcp', 'IntelliSwarm MCP'],
  ['linkedin_ads', 'LinkedIn Ads'],
  ['mazdek_ai_mcp', 'mazdek AI MCP'],
  ['microsoft_power_bi', 'Microsoft Power BI'],
  ['mytime', 'MyTime Partners API'],
  ['obm_mcp', 'Open Brazil Market MCP'],
  ['rallyprop__sbir__ota_mcp', 'RallyProp MCP'],
  ['tiktok', 'TikTok'],
])

export function buildCatalog(markdown, sitemap) {
  const links = new Set(
    [...sitemap.matchAll(/<loc>https:\/\/docs\.composio\.dev\/toolkits\/([a-z0-9_-]+)<\/loc>/g)].map(
      (m) => m[1],
    ),
  )
  const items = new Map()
  // Require exact agreement between the toolkit row, its slug column and the sitemap.
  const row = /^\| \[([^\]\r\n]+)\]\(\/toolkits\/([a-z0-9_-]+)\.md\) \| `([A-Z0-9_-]+)` \|/gm
  for (const [, label, slug, column] of markdown.matchAll(row)) {
    if (slug !== column.toLowerCase() || !links.has(slug) || excluded.has(slug)) continue
    const name = labels.get(slug) || label.trim()
    if (!/^[\p{L}\p{M}\p{N} &.'!()+,/_|:-]{1,60}$/u.test(name) || /: |https?:/i.test(name)) continue
    items.set(slug, { slug, name })
  }
  return [...items.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.slug.localeCompare(b.slug, 'en'),
  )
}

async function source(path) {
  const result = await fetch(docs + path, {
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
    credentials: 'omit',
  })
  if (!result.ok) throw new Error('Public toolkit documentation unavailable.')
  return result.text()
}

if (import.meta.main) {
  const [index, catalog, sitemap] = await Promise.all(
    ['/llms-index.txt', '/toolkits.md', '/sitemap.xml'].map(source),
  )
  const items = buildCatalog(catalog, sitemap)
  if (
    !index.includes(docs + '/toolkits.md') ||
    items.length < 1000 ||
    !['gmail', 'github', 'googlecalendar'].every((slug) => items.some((app) => app.slug === slug))
  ) {
    throw new Error('Incomplete toolkit list. Existing offline snapshot preserved.')
  }
  await writeFile(new URL('../web/catalog.json', import.meta.url), JSON.stringify(items) + '\n')
  console.log('Saved ' + items.length + ' public toolkit names and slugs.')
}
