import { createChannels } from '../service/channels.mjs'

// Only the singleton workspace owns an outgoing socket. The first request
// starts it, then the alarm wakes a replacement instance even without traffic.
export function hostedDiscord(ctx, bridge, env, transport) {
  const token = env.DISCORD_BOT_TOKEN?.trim()
  if (!token) return
  const channels = createChannels(
    bridge,
    { DISCORD_BOT_TOKEN: token, DISCORD_HISTORY_LIMIT: env.DISCORD_HISTORY_LIMIT },
    transport,
  )
  let watch
  const schedule = () => ctx.storage.setAlarm(Date.now() + 120000)
  return {
    start() {
      if (watch) return
      watch = channels.startDiscord()
      ctx.waitUntil(schedule())
    },
    async alarm() {
      watch ??= channels.startDiscord()
      if (watch()) await schedule()
    },
    stop: channels.stop,
  }
}
