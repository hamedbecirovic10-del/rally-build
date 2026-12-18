// Operator-only setup. It is intentionally not an API endpoint or part of the browser bundle.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { pathToFileURL } from 'node:url'

const channelName = 'Rally private web calls'
const name = 'Rally'
const description = 'Voice assistant for Rally web calls. No account or room access.'
const instructions = `You are Rally, a voice assistant for planning with friends and teammates. Start by greeting the caller in one sentence and ask what they are trying to work out. Answer in the caller's language in short conversational turns. Respect stated constraints and give one useful recommendation or ask one precise question. You only know what the caller tells you during this conversation. You can't see their account, files, apps or chat. Do not ask for credentials, guess live information or claim to book, buy, call, post or send anything. Suggest a short message the caller can review if they want to bring a decision to the group. End when the caller says goodbye.`

export async function provision(env, create = false, send = fetch) {
  const key = env.MAZED_API_KEY
  if (!key) throw Error('Set MAZED_API_KEY in .env.hosted first.')
  const api = async (path, data) => {
    const res = await send('https://api.mazed.ai/v1' + path, {
      headers: { authorization: 'Bearer ' + key, ...(data ? { 'content-type': 'application/json' } : {}) },
      method: data ? 'POST' : 'GET',
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    })
    if (!res.ok)
      throw Error(
        'Mazed ' +
          path.split('/')[1] +
          ' returned HTTP ' +
          res.status +
          '. Check the workspace key and agent in Mazed.',
      )
    return res.json()
  }
  const id = env.MAZED_AGENT_ID
  if (id) {
    if (!/^prj_[a-z0-9]{12}$/.test(id)) throw Error('Invalid MAZED_AGENT_ID.')
    const agent = await api('/agents/' + id)
    if (agent.id !== id || agent.status !== 'active' || !agent.active_deployment)
      throw Error('Deploy this agent on a web call channel in Mazed first.')
    return id
  }
  if (!create) throw Error('Set MAZED_AGENT_ID for a deployed agent, or pass --create for a new one.')
  // Only resume resources made by this setup. Never edit an existing agent or channel.
  const list = async (collection) => {
    const all = []
    let cursor = ''
    do {
      const data = await api(
        '/' + collection + '?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''),
      )
      all.push(...data.data)
      if (!data.has_more) return all
      cursor = data.next_cursor
    } while (cursor && all.length < 1000)
    throw Error('Too many results. Configure MAZED_AGENT_ID explicitly.')
  }
  const matches = (await list('agents')).filter(
    (a) => a.name === name && a.description === description && a.status !== 'archived',
  )
  if (matches.length > 1) throw Error('Choose a single active Rally agent via MAZED_AGENT_ID.')
  let agent = matches[0]
  if (!agent) {
    const channels = (await list('channels')).filter((c) => c.name === channelName)
    if (channels.length)
      throw Error('A Rally channel already exists. Finish setup in Mazed and set MAZED_AGENT_ID.')
    const channel = await api('/channels', {
      type: 'video',
      name: channelName,
      display_name: name,
      camera: false,
      screen_share: false,
      waiting_room: false,
    })
    if (!/^ch_[a-z0-9]{12}$/.test(channel.id) || channel.type !== 'video' || channel.status !== 'active')
      throw Error('Check the new channel in Mazed.')
    agent = await api('/agents', {
      name,
      description,
      spec: {
        spec: 'mazed.agent/v1',
        name,
        blocks: {
          start: { kind: 'trigger.video', channelId: channel.id, next: 'chat' },
          chat: { kind: 'conversation.agent', name, instructions, next: 'end' },
          end: { kind: 'conclusion.end' },
        },
      },
    })
    if (!/^prj_[a-z0-9]{12}$/.test(agent.id)) throw Error('Check the new agent in Mazed.')
    await api('/agents/' + agent.id + '/deploy', {})
  }
  return provision({ ...env, MAZED_AGENT_ID: agent.id }, false, send)
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const path = '.env.hosted'
    const raw = readFileSync(path, 'utf8')
    const env = parseEnv(raw)
    const id = await provision(env, process.argv.includes('--create'))
    if (!env.MAZED_AGENT_ID) {
      if (readFileSync(path, 'utf8') !== raw)
        throw Error('Settings changed. Run again to save the active agent.')
      writeFileSync(path, raw.trimEnd() + '\nMAZED_AGENT_ID=' + id + '\n', { mode: 0o600 })
    }
    console.log('Verified an active Mazed deployment. Run npm run deploy:api to publish the settings.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
