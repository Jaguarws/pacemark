import type { Register } from 'claude-code'

import { addBar, addTurn, wakeBar } from './bar'
import { addCalendar, recount, wakeCalendar } from './calendar'
import { addMascot, wakeMascot } from './mascot'
import { mend } from './mend'
import { addRevive, wakeAll } from './revive'

export const register: Register = (on, options) => {
  const hasBar = options.bar !== false
  const hasCalendar = options.calendar !== false
  const hasMascot = options.mascot !== false

  // A chat that was already open when the mod arrived never sees session.start,
  // so any later sign of life sets it up too.
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await mend($)
    await wakeAll($)
    if (hasBar) await wakeBar($)
    if (hasCalendar) await wakeCalendar($)
    if (hasMascot) await wakeMascot($)
    return started
  })

  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    await mend($)
    await wakeAll($)
    if (hasBar) await wakeBar($)
    if (hasCalendar) await wakeCalendar($)
    if (hasMascot) await wakeMascot($)
    return attached
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (hasBar && e.usage) await addTurn($, e.usage, !e.agentId)
    await mend($)
    await wakeAll($)
    if (hasBar) await wakeBar($)
    if (hasCalendar) await wakeCalendar($)
    if (hasMascot) await wakeMascot($)
    if (hasCalendar) void recount($, e.agentId ? 30_000 : 0)
    return done
  })

  if (hasBar) addBar(on, hasCalendar)
  if (hasMascot) addMascot(on)
  addRevive(on)
  if (hasCalendar) addCalendar(on, { syncFolder: String(options.syncFolder ?? ''), syncServer: String(options.syncServer ?? '') })
}
