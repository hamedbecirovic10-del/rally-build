import { createChannels } from '../service/channels.mjs'

// Adapt the existing signed webhooks to Fetch without starting a polling
// loop. Keep the original raw bytes for each platform's signature check.
export function webhooks(bridge, env, transport) {
  const channels = createChannels(bridge, env, transport)
  return async function hook(platform, request) {
    const req = {
      method: request.method,
      url: request.url,
      headers: Object.fromEntries(request.headers),
      iterator: () => request.body || [],
      resume() {},
    }
    let status = 500,
      headers,
      body
    const response = {
      writeHead(code, values) {
        status = code
        headers = values
      },
      end(value) {
        body = value
      },
    }
    await channels.hook(platform, req, response)
    return new Response(body, { status, headers })
  }
}
