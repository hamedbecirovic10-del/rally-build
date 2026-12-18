import { privateScope } from './commands.mjs'
import { createBrowser } from './browser.mjs'
import { createWorkspace } from './workspace.mjs'

export function workspace(db, env, provider, appTransport, computer, previewRecall) {
  const privateReader =
    computer && ((member, room, url) => computer(privateScope(db, member, room), { op: 'open', url }))
  return createWorkspace(
    (options) => createBrowser({ ...options, privateReader }),
    db,
    env,
    provider,
    appTransport,
    previewRecall,
  )
}
