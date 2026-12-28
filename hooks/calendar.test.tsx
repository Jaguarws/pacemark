import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'pacemark',
  component: 'Pane',
  requestId: 'usage-grid',
  surface: 'desktop',
  props: { title: 'Token usage', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const NOW = Date.parse('2026-12-22T12:00:00Z')
const note = (d: object) => 'x\n```json\n' + JSON.stringify(d) + '\n```\n'
const LAPTOP_MODELS = { '2026-12-22': { 'claude-opus-5-6': 10 }, '2026-10-01': { 'claude-opus-5-5': 900 } }
// 1 chat in October, 2 that ran from the 19th to the 22nd, 1 on the 22nd alone
const LAPTOP_SESSIONS = { '2026-10-01/2026-10-01': 1, '2026-12-19/2026-12-22': 2, '2026-12-22/2026-12-22': 1 }
const MAC = { host: 'mini', label: 'Mac', updatedAt: NOW - 3_600_000, days: { '2026-12-22': [0, 0, 5_000_000, 0], '2026-12-20': [0, 0, 7_000_000, 0] } }
const LAPTOP_DAYS = { '2026-12-22': [0, 1_000_000, 1_000_000, 0], '2026-11-01': [0, 0, 40_000_000, 0] }

const setup = (on: any, o: { platform: string; vault: 'server' | 'folder' | 'down' | 'none'; late?: number; hasNode?: boolean; mac?: object; full?: object; spend?: object; isWiped?: boolean }) => {
  const wrote: { path: string; text: string }[] = []
  const opened: string[] = []
  on('command.register', () => ({ value: { command: 'usage-grid' } }))
  on('session.id', () => ({ value: 's1' }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: { percent: 10 }, rateLimits: [] } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('ui.open', (_: unknown, e: any) => { opened.push(e.id); return { value: { isPlaced: true } } })
  const clock = mock.clock(on, { now: NOW })
  if (o.isWiped) for (const call of ['store.get', 'store.set', 'store.keys', 'store.delete'] as const) on(call, () => { throw new Error('Unexpected token in JSON at position 0') })
  else mock.store(on)
  mock.env(on, { HOME: '/home/j' })
  on('process.run', () => {
    if (o.hasNode === false) throw new Error('ENOENT')
    return { value: { exitCode: 0, stdout: JSON.stringify({ host: o.platform === 'darwin' ? 'mini' : 'desk', platform: o.platform, days: LAPTOP_DAYS, models: LAPTOP_MODELS, sessions: LAPTOP_SESSIONS, spend: o.spend, chat: 3_000_000 }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.exists', () => ({ value: o.vault === 'folder' }))
  on('fs.list', () => ({ value: [{ name: 'Mac - mini.md', kind: 'file', size: 1, mtimeMs: 1, isLink: false }] }))
  on('fs.read', () => ({ value: note(o.mac ?? MAC) }))
  on('fs.write', (_: unknown, e: any) => { wrote.push({ path: e.path, text: e.text }); return { value: undefined } })
  on('mcp.call', (_: unknown, e: any) => {
    if (o.late && o.late-- > 0) throw new Error('no tool "vault_list"')
    if (o.vault === 'down') throw new Error('connect timed out')
    const say = (v: unknown) => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify(v) }] } })
    if (e.tool === 'vault_list') return say({ files: e.args.path === 'Sources' ? ['Claude Usage/'] : o.full ? ['Mac - mini (new).md', 'Mac - mini.md'] : ['Mac - mini.md'] })
    if (e.tool === 'vault_read') return say({ content: note(e.args.path.includes('(new)') ? o.full! : o.mac ?? MAC) })
    wrote.push({ path: e.args.path, text: e.args.content })
    return say({ version: 'a' })
  })
  return { wrote, clock, opened }
}

const open = async ($: any, clock: any) => {
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 12; i++) await clock.advance(5000)
  return $.ui.mount(PANE)
}

test('laptop: adds the Mac from the vault server and saves its own note', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'win32', vault: 'server' })
  const ui = await open($, clock)
  // laptop 2M + 40M, Mac 5M + 7M
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  expect(wrote.length).toBe(1)
  expect(wrote[0]?.path).toBe('Sources/Claude Usage/Claude usage - Laptop - desk.md')
  await ui.unmount()
})

test('vault server that connects late is waited for', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'win32', vault: 'server', late: 3 })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  expect(wrote.length).toBe(1)
  await ui.unmount()
})

test('shared folder: adds up through it, and days never shrink', { options: { syncFolder: '~/Shared/usage/' } }, async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'darwin', vault: 'folder' })
  const ui = await open($, clock)
  // own older note has 5M for 22 Dec and 7M for 20 Dec; new count has 2M and 40M
  expect((await ui.find({ type: 'Text', text: /^52\.0M$/ }))?.text).toBe('52.0M')
  expect(wrote[0]?.path.replace(/\\/g, '/').replace(/^[A-Z]:/, '')).toBe('/home/j/Shared/usage/Claude usage - Mac - mini.md')
  await ui.unmount()
})

test('vault offline: still shows this computer and says so', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'down' })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^42\.0M$/ }))?.text).toBe('42.0M')
  expect((await ui.find({ type: 'Text', text: /Other computers not updated/ })) != null).toBe(true)
  await ui.unmount()
})

test('no Node: says this computer was not counted', { options: { syncFolder: '~/Shared/usage/' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'darwin', vault: 'folder', hasNode: false })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /needs Node\.js/ })) != null).toBe(true)
  await ui.unmount()
})

test('a chat already open when the mod arrives syncs after its next reply', { options: { syncFolder: '~/Shared/usage/' } }, async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'darwin', vault: 'folder' })
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
  await $.turn.complete({ answer: 'hi', turnId: 't', reason: 'answer', durationMs: 1 } as any)
  for (let i = 0; i < 3; i++) await clock.advance(5000)
  expect(wrote.length).toBe(1)
})

test('hovering shows a card, clicking a day or month opens its details', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'server' })
  const ui = await open($, clock)
  // 22 Dec 2026 is a Tuesday: last column, third row
  const step = Math.round(((70 * 0.95 - 4) / 26) * 100) / 100
  const at = { x: Math.floor(4 + 25 * step) + 1, y: 2 }
  await ui.pointer({ type: 'move', ...at, fine: { x: 4 + 25.4 * step, y: 2.4 * step * 0.41 } })
  expect((await ui.find({ type: 'Text', text: /^Tue 22 Dec$/, in: 'board' }))?.text).toBe('Tue 22 Dec')
  expect((await ui.find({ type: 'Text', text: /^7\.0M tokens$/, in: 'board' }))?.text).toBe('7.0M tokens')
  await ui.pointer({ type: 'down', button: 'left', ...at, fine: { x: 4 + 25.4 * step, y: 2.4 * step * 0.41 } })
  expect((await ui.find({ type: 'Text', text: /22 December 2026/ })) !== undefined).toBe(true)
  expect((await ui.find({ type: 'Text', text: /^5\.0M$/ }))?.text).toBe('5.0M')
  await ui.press({ key: 'prev-day' })
  expect((await ui.find({ type: 'Text', text: /21 December 2026/ })) !== undefined).toBe(true)
  await ui.pointer({ type: 'leave', ...at })
  expect((await ui.find({ type: 'Text', text: /^Tue 22 Dec$/, in: 'board' })) === undefined).toBe(true)
  await ui.pointer({ type: 'down', button: 'left', x: at.x, y: 6, fine: { x: 4 + 25.4 * step, y: 7 * step * 0.41 + 0.6 } })
  expect((await ui.find({ type: 'Text', text: /^December 2026$/ }))?.text).toBe('December 2026')
  await ui.unmount()
})

test('typing the command in an older chat opens it and never reaches Claude', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'server' })
  let reached = 0
  on('prompt.submit', (_: unknown, e: any) => { reached++; return { text: e.text } })
  const r = await $.prompt.submit({ text: '/usage-grid' } as any)
  expect((r as any).drop).toBe('Opened the usage calendar.')
  await $.prompt.submit({ text: 'hello' } as any)
  expect(reached).toBe(1)
  for (let i = 0; i < 6; i++) await clock.advance(5000)
})

test('the button in the usage bar opens the calendar', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock, opened } = setup(on, { platform: 'win32', vault: 'server' })
  const ui = await $.ui.mount({ plugin: 'pacemark', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as any)
  await ui.press({ key: 'calendar' })
  for (let i = 0; i < 6; i++) await clock.advance(5000)
  expect(opened.join()).toBe('usage-grid')
  await ui.unmount()
})

test('/usage-grid shows the live calendar in the chat', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'server' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 12; i++) await clock.advance(5000)
  const row = (command: string) =>
    ({ plugin: 'pacemark', component: 'CommandOutput', requestId: 'r1', surface: 'desktop', props: { command, args: '', text: 'plain', isErrored: false } }) as any
  const ui = await $.ui.mount(row('usage-grid'))
  expect((await ui.find({ type: 'Client' })) !== undefined).toBe(true)
  await ui.press({ key: 'go-7' })
  expect((await ui.find({ type: 'Text', text: /^Last 7 days$/ }))?.text).toBe('Last 7 days')
  expect((await ui.find({ type: 'Text', text: /^14\.0M$/ }))?.text).toBe('14.0M')
  await ui.unmount()
})

test('favorite model and sessions follow the period and the computer', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'server' })
  const ui = await open($, clock)
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
  expect(await has(/^Opus 5\.5$/)).toBe(true)
  // the Mac's note is from an older version, without sessions
  expect(await has(/^4\+$/)).toBe(true)
  await ui.press({ key: 'pick-desk' })
  expect(await has(/^4$/)).toBe(true)
  await ui.press({ key: 'go-7' })
  expect(await has(/^Opus 5\.6$/)).toBe(true)
  expect(await has(/^3$/)).toBe(true)
  await ui.press({ key: 'go-today' })
  expect((await ui.find({ key: 'prev-day' }) as any)?.props?.label).toBe('\u2039')
  await ui.press({ key: 'prev-day' })
  expect(await has(/^2$/)).toBe(true)
  await ui.unmount()
})

test('a note written by an older version does not lose sessions and models', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const o = { platform: 'win32', vault: 'server' as const, mac: { ...MAC, models: { '2026-12-22': { 'claude-fable-5-2': 5000 } }, sessions: { '2026-12-22/2026-12-22': 7 } } as object }
  const { clock } = setup(on, o)
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^11$/ }))?.text).toBe('11')
  // an old chat on the Mac now overwrites the note: newer, more tokens, neither of the two
  o.mac = { ...MAC, updatedAt: NOW + 60_000, days: { ...MAC.days, '2026-12-22': [0, 0, 6_000_000, 0] } }
  for (let i = 0; i < 8; i++) await clock.advance(5 * 60_000)
  expect((await ui.find({ type: 'Text', text: /^55\.0M$/ }))?.text).toBe('55.0M')
  expect((await ui.find({ type: 'Text', text: /^11$/ }))?.text).toBe('11')
  expect((await ui.find({ type: 'Text', text: /^Fable 5\.2$/ }))?.text).toBe('Fable 5.2')
  await ui.unmount()
})

test('the full note counts even when an older version wrote its own note later', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const full = { ...MAC, models: { '2026-12-22': { 'claude-fable-5-2': 5000 } }, sessions: { '2026-12-22/2026-12-22': 7 } }
  const { clock } = setup(on, { platform: 'win32', vault: 'server', full, mac: { ...MAC, updatedAt: NOW - 60_000 } })
  const ui = await open($, clock)
  // one computer, two notes: its tokens are counted once
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  expect((await ui.find({ type: 'Text', text: /^11$/ }))?.text).toBe('11')
  expect((await ui.find({ type: 'Text', text: /^Fable 5\.2$/ }))?.text).toBe('Fable 5.2')
  await ui.unmount()
})

test('out of the box it counts this computer and writes nothing', async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'win32', vault: 'none' })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^42\.0M$/ }))?.text).toBe('42.0M')
  expect((await ui.find({ key: 'pick-all' })) == null).toBe(true)
  expect((await ui.find({ type: 'Text', text: /not updated/ })) == null).toBe(true)
  expect(wrote.length).toBe(0)
  await ui.unmount()
})

test('/usage-sync turns sharing on, says where, and off again', async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'win32', vault: 'folder' })
  const ui = await open($, clock)
  const say = async (args: string) => String(((await $.command.run({ command: 'usage-sync', args } as any)) as any).text)
  expect(wrote.length).toBe(0)
  expect(await say('')).toMatch(/this computer only/)
  expect(await say('"~/Shared/usage"')).toMatch(/Sharing totals through ~\/Shared/)
  await clock.advance(1000)
  expect(wrote.length).toBe(1)
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  expect(await say('')).toMatch(/Sharing totals through .*Shared/)
  expect(await say('off')).toMatch(/this computer only/)
  await clock.advance(1000)
  expect((await ui.find({ type: 'Text', text: /^42\.0M$/ }))?.text).toBe('42.0M')
  expect(wrote.length).toBe(1)
  await ui.unmount()
})

test('/usage-sync refuses a folder that is not there', async ($, on) => {
  const { wrote, clock } = setup(on, { platform: 'win32', vault: 'none' })
  const ui = await open($, clock)
  expect(String(((await $.command.run({ command: 'usage-sync', args: '~/nope' } as any)) as any).text)).toMatch(/Not changed: the folder ~\/nope was not found/)
  expect(wrote.length).toBe(0)
  await ui.unmount()
})

test('a damaged file in the shared folder is ignored, bad days inside one too', { options: { syncFolder: '~/Shared/usage' } }, async ($, on) => {
  const mac = { ...MAC, days: { ...MAC.days, '2026-12-19': ['<b>', 1, 2, 3], nonsense: [1, 1, 1, 1], '2026-12-18': [0, 0, -5, 0] }, models: 'x', sessions: { a: 1 } }
  const { clock } = setup(on, { platform: 'win32', vault: 'folder', mac })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  await ui.unmount()
})

const bar = { plugin: 'pacemark', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {} } } as any

test('with the calendar switched off the bar has no calendar button', { options: { calendar: false } }, async ($, on) => {
  setup(on, { platform: 'win32', vault: 'none' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount(bar)
  expect((await ui.find({ type: 'Text', text: /limits show after/ })) != null).toBe(true)
  expect((await ui.find({ key: 'calendar' })) == null).toBe(true)
  await ui.unmount()
})

test('with the bar switched off the calendar still works', { options: { bar: false } }, async ($, on) => {
  const { clock } = setup(on, { platform: 'win32', vault: 'none' })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^42\.0M$/ }))?.text).toBe('42.0M')
  await ui.unmount()
})

const SPEND = {
  '2026-12-22': { 'claude-opus-5-6': [1_500_000, 3], 'claude-haiku-5-5': [500_000, 0.25] },
  '2026-11-01': { 'claude-opus-5-5': [40_000_000, 97] },
}
const SYNCED = { options: { syncServer: 'my-vault:Sources/Claude Usage' } }
const withSpend = (on: any, mac: object) => setup(on, { platform: 'win32', vault: 'server', mac, spend: SPEND })

test('cost and models add up both computers and follow the period', SYNCED, async ($, on) => {
  const { clock } = withSpend(on, { ...MAC, spend: { '2026-12-22': { 'claude-opus-5-6': [5_000_000, 10] }, '2026-12-20': { 'claude-opus-5-6': [7_000_000, 2.5] } } })
  const ui = await open($, clock)
  // laptop 3 + 0.25 + 97, Mac 12.50
  expect(await ui.find({ type: 'Text', text: /^\$113$/ })).toBeTruthy()
  expect((await ui.find({ type: 'Text', text: /^\$15\.50/ }))?.text).toBe('$15.50 · 13.5M')
  await ui.press({ key: 'go-today' })
  expect(await ui.find({ type: 'Text', text: /^\$13\.25$/ })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /^\$97/ })).toBeFalsy()
  await ui.unmount()
})

test('a cost that leaves something out says it is at least that', SYNCED, async ($, on) => {
  // The Mac still runs a version without costs.
  const { clock } = withSpend(on, MAC)
  const ui = await open($, clock)
  expect(await ui.find({ type: 'Text', text: /^\$100\+$/ })).toBeTruthy()
  await ui.unmount()
})

test('a cost counted from logs that are gone says it is at least that', SYNCED, async ($, on) => {
  const { clock } = withSpend(on, { ...MAC, spend: { '2026-12-22': { 'claude-opus-5-6': [5_000_000, 10, 1] } } })
  const ui = await open($, clock)
  expect(await ui.find({ type: 'Text', text: /^\$110\+$/ })).toBeTruthy()
  await ui.unmount()
})

test('compares the last 7 days with the 7 before', SYNCED, async ($, on) => {
  const { clock } = withSpend(on, { ...MAC, days: { '2026-12-22': [0, 0, 1_000_000, 0], '2026-12-12': [0, 0, 4_000_000, 0] } })
  const ui = await open($, clock)
  expect((await ui.find({ type: 'Text', text: /^Most active month$/ }))).toBeTruthy()
  await ui.press({ key: 'go-7' })
  // 3M now against 4M before
  expect((await ui.find({ type: 'Text', text: /^\u221225%$/ }))?.text).toBe('\u221225%')
  await ui.unmount()
})

test('today in the bar is every chat on every computer, the same as the calendar', SYNCED, async ($, on) => {
  const { clock } = withSpend(on, MAC)
  await open($, clock)
  const ui = await $.ui.mount({ ...bar, props: { ...bar.props, bodyColumns: 120 } })
  // laptop 2M, Mac 5M; this chat from its own logs
  expect((await ui.find({ type: 'Text', text: /today/ }))?.text).toBe('3M chat · 7M today')
  await ui.unmount()
  expect((await $.command.run({ command: 'tokens', args: '' } as any) as any).text).toMatch(/Today: 7M tokens \(Laptop 2M, Mac 5M\)/)
})

test('nothing that was kept can be read: the button still opens the calendar, and the totals are there', { options: { syncServer: 'my-vault:Sources/Claude Usage' } }, async ($, on) => {
  const { wrote, clock, opened } = setup(on, { platform: 'win32', vault: 'server', isWiped: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true } as any)
  const bar: any = await $.ui.mount({ plugin: 'pacemark', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, bodyColumns: 120, view: {} } } as any)
  await bar.press({ key: 'calendar' })
  expect(opened).toEqual(['usage-grid'])
  for (let i = 0; i < 12; i++) await clock.advance(5000)
  const ui: any = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /^54\.0M$/ }))?.text).toBe('54.0M')
  expect(wrote.length).toBe(0) // nor is it known whether sharing was switched off: it only looks
  await ui.unmount()
  await bar.unmount()
})
