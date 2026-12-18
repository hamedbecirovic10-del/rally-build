import { createBrowser } from './browser.mjs'
import { createWorkspace } from './workspace.mjs'

export function workspace(...args) {
  return createWorkspace(createBrowser, ...args)
}
