// Download only the toolkit marks used most often. No authenticated APIs.
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { rasterizeLogo } from '../service/logo-raster.mjs'
import catalog from '../web/catalog.json' with { type: 'json' }

const bundled = new Set([
  'gmail',
  'googlecalendar',
  'github',
  'googledrive',
  'notion',
  'slack',
  'linear',
  'googlesheets',
  'telegram',
  'discord',
  'whatsapp',
  'zoom',
  'trello',
  'todoist',
  'googledocs',
  'googleslides',
  'google_maps',
  'dropbox',
  'spotify',
  'figma',
  'microsoft_teams',
  'instagram',
  'youtube',
  'outlook',
  'stripe',
  'linkedin',
  'googlemeet',
  'jira',
  'vercel',
  'airtable',
  'googlephotos',
  'openai',
  'asana',
  'shopify',
  'supabase',
  'hubspot',
  'salesforce',
  'discordbot',
  'googleforms',
  'twitter',
  'calendly',
  ...catalog.filter((app) => /google/i.test(app.slug + ' ' + app.name)).map((app) => app.slug),
  ...catalog.slice(0, 36).map((app) => app.slug),
])
const folder = new URL('../web/public/assets/logos/', import.meta.url)
await mkdir(folder, { recursive: true })

async function save(slug) {
  if (!/^[a-z0-9_-]+$/.test(slug) || !catalog.some((app) => app.slug === slug))
    throw Error('Invalid toolkit ' + slug)
  const response = await fetch('https://logos.composio.dev/api/' + slug, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    credentials: 'omit',
  })
  if (!response.ok || !/^image\/(?:svg\+xml|png)\b/i.test(response.headers.get('content-type')))
    throw Error('Bad logo ' + slug)
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    if ((size += chunk.byteLength) > 256 * 1024) throw Error('Oversize logo ' + slug)
    chunks.push(chunk)
  }
  const bytes = await rasterizeLogo(Buffer.concat(chunks))
  await writeFile(new URL(slug + '.png', folder), bytes)
}

const queue = [...bundled].filter(
  (slug) => !process.argv.includes('--missing') || !existsSync(new URL(slug + '.png', folder)),
)
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const slug = queue.shift()
      try {
        await save(slug)
      } catch (error) {
        console.error('Could not generate logo for', slug, error.message)
        process.exitCode = 1
      }
    }
  }),
)
if (!process.exitCode) {
  await writeFile(
    new URL('../web/logo-slugs.json', import.meta.url),
    JSON.stringify([...bundled].sort()) + '\n',
  )
  console.log('Prepared ' + bundled.size + ' local PNGs.')
}
