import { atom, read, update } from 'claude-code'
import type { EngineInterface, On } from 'claude-code'

// The app shuts a live drawing down when it does not answer in time, which happens on a busy computer, and puts an
// error line in its place. It does not start that one again, but one with another key is new to it. So: take the
// drawing out, which takes the line away, wait until the computer has caught its breath, and start a new one.
const restarts = atom({ plugin: 'pacemark', key: 'restarts' } as const, {})

const WAITS = [1000, 3000, 10_000, 30_000, 60_000]
/** Fine for this long: the next time it fails is a first time again. */
const CALM = 300_000
const failures: Record<string, { at: number; count: number }> = {}

const keyOf = (name: string, n: number) => (n ? `${name}#${n}` : name)
/** Which drawing a key belongs to, whatever its number. */
export const nameOfKey = (key: string) => key.split('#')[0] ?? key

/** The key to draw it under now, or null while it is resting. */
export async function liveKey($: EngineInterface, name: string) {
  const own = (await read($, restarts))[name]
  return own?.isResting ? null : keyOf(name, own?.n ?? 0)
}

/** A wait does not outlive a reload of the plugin: what was resting starts now. */
let isAwake = false
export async function wakeAll($: EngineInterface) {
  if (isAwake) return
  isAwake = true
  await update($, restarts, all => Object.fromEntries(Object.entries(all).map(([name, own]) => [name, { ...own, isResting: false }])))
}

export function addRevive(on: On) {
  on('ui.fault', async ($, e, next) => {
    const name = nameOfKey(e.element)
    // Told twice, or late, about one that is gone already: nothing to do.
    if ((await liveKey($, name)) !== e.element) return next(e)
    const now = await $.clock.now()
    const last = failures[name]
    const count = last && now - last.at < CALM ? last.count + 1 : 0
    failures[name] = { at: now, count }
    $.ui.log(`${e.element} was shut down (${e.phase}: ${e.reason}); a new one starts soon`, { to: 'debug' })
    await update($, restarts, all => ({ ...all, [name]: { n: (all[name]?.n ?? 0) + 1, isResting: true } }))
    $.clock.after(WAITS[Math.min(count, WAITS.length - 1)] ?? 1000, () =>
      void update($, restarts, all => ({ ...all, [name]: { n: all[name]?.n ?? 1, isResting: false } })).catch(() => {}))
    return next(e)
  })
}
