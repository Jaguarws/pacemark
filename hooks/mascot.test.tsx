import { expect, mock, test } from 'claude-code/testing'

import CrabLayer, { Crab, paint } from './crab'

// A chat 90 wide with 12 free columns right of the message box; the layer is 102 by 64, the bar's top at row 40.
const cell = (props = {}, surface = 'desktop') =>
  ({ plugin: 'pacemark', component: 'BesidePrompt', surface, props: { maxColumns: 12, floatRows: 40, floatColumns: 90, isWorking: false, view: {}, ...props } }) as any
const BAR = { x: 24, y: 40, columns: 66, rows: 2, kind: 'interface' as const }
const BOX = { x: 24, y: 43, columns: 66, rows: 5, kind: 'interface' as const }
const EDGES = [{ x: 0, y: 49, columns: 102, rows: 15, kind: 'interface' as const }, { x: 0, y: 0, columns: 12, rows: 64, kind: 'interface' as const }]
const LINE = { x: 30, y: 20, columns: 40, rows: 1, kind: 'conversation' as const }

const setup = (on: any, names: string[] = []) => {
  on('command.register', (_: unknown, e: any) => { names.push(e.name); return { value: { command: 'x' } } as any })
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { percent: 10 }, rateLimits: [{ kind: 'five_hour', percentUsed: 20, resetsAt: null }] } }))
  mock.store(on)
  return mock.clock(on, { now: Date.parse('2026-12-24T12:00:00Z') })
}
const OFF = { options: { calendar: false } }
// Where it stands, from its body: the arms reach two dots further.
const place = async (ui: any) => {
  const boxes = await ui.findAll({ type: 'Box', in: 'crab' })
  const body = boxes.find((b: any) => b.props.backgroundColor === '#D97757' || b.props.backgroundColor === '#D9483B')
  const whole = boxes.find((b: any) => Math.abs(b.props.width - 14 * 0.43) < 0.001 && !b.props.backgroundColor)
  return body && whole && { x: whole.props.left as number, y: whole.props.top as number, foot: whole.props.top + 9 * 0.43 * 0.41 }
}
const open = async ($: any, beneath: any[] = [BAR, BOX, ...EDGES], props = {}) => {
  const ui: any = await $.ui.mount(cell(props))
  await ui.resize({ columns: 102, rows: 64, in: 'crab' })
  await ui.setBeneath(beneath, { in: 'crab' })
  await ui.advance(1600)
  return ui
}
const drag = async (ui: any, to: { x: number; y: number }[], ms = 16) => {
  const at = await place(ui)
  const p = { x: at.x + 3, y: at.y + 0.8 }
  await ui.pointer({ type: 'down', x: Math.floor(p.x), y: Math.floor(p.y), fine: p, button: 'left', in: 'crab' })
  for (const t of to) {
    await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' })
    await ui.advance(ms)
  }
  const last = to[to.length - 1] ?? p
  await ui.pointer({ type: 'up', x: Math.floor(last.x), y: Math.floor(last.y), fine: last, button: 'left', in: 'crab' })
}

test('the crab drops in and stands on the bar', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  expect(Math.abs((await place(ui)).foot - 40) < 0.1).toBe(true)
  await ui.unmount()
})

test('put down on a line of text it stays there, and falls when the text goes', OFF, async ($, on) => {
  setup(on)
  const ui = await open($, [BAR, BOX, ...EDGES, LINE])
  await drag(ui, [{ x: 50, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 18 }, { x: 50, y: 18 }])
  await ui.advance(700)
  expect(Math.abs((await place(ui)).foot - 20) < 0.1).toBe(true)
  await ui.setBeneath([BAR, BOX, ...EDGES], { in: 'crab' })
  await ui.advance(1200)
  expect(Math.abs((await place(ui)).foot - 40) < 0.1).toBe(true)
  await ui.unmount()
})

test('it can be brought down beside the message box', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  await drag(ui, Array(8).fill({ x: 96, y: 46 }))
  await ui.advance(700)
  const at = await place(ui)
  expect(at.x > 90 && Math.abs(at.foot - 49) < 0.1).toBe(true)
  await ui.unmount()
})

test('dropped on the message box it ends up where it still shows', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  await drag(ui, Array(8).fill({ x: 50, y: 46 }))
  await ui.advance(400)
  const at = await place(ui)
  expect(at.foot <= 40.1 || at.x > 90 || at.x < 24 - 5).toBe(true)
  await ui.unmount()
})

test('thrown up it flies, bounces and comes back down', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  const at = await place(ui)
  await drag(ui, [1, 2, 3, 4, 5, 6].map(i => ({ x: at.x + 3 - i, y: at.y - i * 0.7 })))
  await ui.advance(160)
  expect((await place(ui)).y < at.y - 5).toBe(true)
  await ui.advance(5000)
  // on the bar, or on the floor beside the message box
  const end = await place(ui)
  expect(end.y > at.y - 12 && end.foot <= 49.1).toBe(true)
  await ui.unmount()
})

test('a click makes it jump, on the spot', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  const at = await place(ui)
  await drag(ui, [])
  await ui.advance(100)
  expect((await place(ui)).y < at.y - 0.4).toBe(true)
  await ui.unmount()
})

test('it moves out of the way when the chat gets narrower', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  await ui.setBeneath([BAR, BOX, ...EDGES, { x: 60, y: 0, columns: 42, rows: 64, kind: 'interface' }], { in: 'crab' })
  await ui.advance(600)
  expect((await place(ui)).x + 6 <= 60.1).toBe(true)
  await ui.unmount()
})

test('with less motion it keeps still, and still goes where it is put', OFF, async ($, on) => {
  setup(on)
  const ui: any = await $.ui.mount(cell())
  await ui.setMotionReduced(true)
  await ui.resize({ columns: 102, rows: 64, in: 'crab' })
  await ui.setBeneath([BAR, BOX, ...EDGES], { in: 'crab' })
  await ui.advance(200)
  const at = await place(ui)
  await ui.advance(20_000)
  expect(await place(ui)).toEqual(at)
  await drag(ui, Array(8).fill({ x: 40, y: 30 }))
  await ui.advance(200)
  expect(Math.abs((await place(ui)).foot - 40) < 0.1).toBe(true)
  await ui.unmount()
})

test('/crab sends it home and calls it back', OFF, async ($, on) => {
  setup(on)
  expect((await $.command.run({ command: 'crab', args: '' } as any) as any).text).toMatch(/went home/)
  const gone = await $.ui.mount(cell()).catch(() => null)
  expect(gone ? await gone.find({ type: 'Client' }) : undefined).toBe(undefined)
  await gone?.unmount()
  expect((await $.command.run({ command: 'crab', args: '' } as any) as any).text).toMatch(/is out/)
  const back = await $.ui.mount(cell())
  expect(Boolean(await back.find({ type: 'Client' }))).toBe(true)
  await back.unmount()
})

test('switched off there is no crab', { options: { calendar: false, mascot: false } }, async ($, on) => {
  setup(on)
  const ui = await $.ui.mount(cell()).catch(() => null)
  expect(ui ? await ui.find({ type: 'Client' }) : undefined).toBe(undefined)
  await ui?.unmount()
})

test('it climbs back up from beside the message box by itself', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  await drag(ui, Array(8).fill({ x: 96, y: 46 }))
  let isUp = false
  for (let i = 0; i < 90 && !isUp; i++) {
    await ui.advance(500)
    const at = await place(ui)
    isUp = at.x < 84 && Math.abs(at.foot - 40) < 0.1
  }
  expect(isUp).toBe(true)
  await ui.unmount()
})

test('picking it up starts the helper for the rest of the screen, and without one it stays in the chat', OFF, async ($, on) => {
  setup(on)
  const asked: string[] = []
  // like a Mac app: node only under Homebrew
  on('process.run', (_: unknown, e: any) => { if (e.argv[0] === 'node') throw new Error('not found'); return { value: { exitCode: 0, stdout: 'v26', stderr: '' } } as any })
  on('process.open', (_: unknown, e: any) => { asked.push(e.argv.join(' ')); throw new Error('no node here') })
  const ui = await open($)
  await drag(ui, Array(8).fill({ x: 50, y: 46 }))
  await ui.advance(600)
  expect(asked.length).toBe(1)
  expect(asked[0]).toMatch(/^\/opt\/homebrew\/bin\/node .*scripts\/pet\.mjs$/)
  expect((await ui.find({ type: 'Client' }))?.props.props.isAway).toBe(false)
  expect(Boolean(await place(ui))).toBe(true)
  await ui.unmount()
})

test('when the message box grows it goes up with it, and is never behind it', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  for (const y of [38, 36]) {
    await ui.setBeneath([{ ...BAR, y }, { ...BOX, y: y + 3, rows: 48 - y }, ...EDGES], { in: 'crab' })
    for (let i = 0; i < 30; i++) {
      await ui.advance(16)
      const { foot } = await place(ui)
      expect(foot < y + 0.05).toBe(true)
      if (i < 5) expect(foot > y - 0.2).toBe(true) // at once; later it may hop off by itself
    }
  }
  await ui.unmount()
})

// Every part and its words, against all that the app does not let it draw over.
const isWhole = async (ui: any, solids: any[]) => {
  const boxes = await ui.findAll({ type: 'Box', in: 'crab' })
  const whole = boxes.find((b: any) => Math.abs(b.props.width - 14 * 0.43) < 0.001 && !b.props.backgroundColor)
  if (!whole) return true
  const { left, top } = whole.props
  return boxes.filter((b: any) => b.props.backgroundColor).every((b: any) => {
    const [x, y] = [left + b.props.left, top + b.props.top]
    const [r, d] = [x + b.props.width, y + b.props.height]
    return x > -0.1 && r < 102.1 && y > -0.1 && !solids.some(s => Math.min(r, s.x + s.columns) - Math.max(x, s.x) > 0.1 && Math.min(d, s.y + s.rows) - Math.max(y, s.y) > 0.1)
  })
}
const TITLE = { x: 0, y: 0, columns: 102, rows: 3, kind: 'interface' as const }
for (const [name, path] of [
  ['held along the top', Array.from({ length: 30 }, (_, i) => ({ x: 80 - i * 2, y: Math.max(2, 39 - i * 3) }))],
  ['carried over the message box to its other side', [...Array(6).fill({ x: 95, y: 44 }), ...Array(40).fill({ x: 17, y: 45 }), ...Array(20).fill({ x: 95, y: 38 })]],
  ['thrown so that it tumbles', [{ x: 70, y: 36 }, { x: 66, y: 32 }, { x: 60, y: 27 }, { x: 53, y: 22 }]],
  ['let go just under the title', Array(12).fill({ x: 60, y: 4 })],
] as const) {
  test(`nothing of it is cut off: ${name}`, OFF, async ($, on) => {
    setup(on)
    const solids = [BAR, BOX, TITLE, ...EDGES]
    const ui = await open($, solids)
    const at = await place(ui)
    const p = { x: at.x + 3, y: at.y + 0.8 }
    await ui.pointer({ type: 'down', x: Math.floor(p.x), y: Math.floor(p.y), fine: p, button: 'left', in: 'crab' })
    for (const t of path) {
      await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' })
      await ui.advance(16)
      expect(await isWhole(ui, solids)).toBe(true)
    }
    await ui.pointer({ type: 'up', x: 1, y: 1, button: 'left', in: 'crab' })
    for (let i = 0; i < 150; i++) {
      await ui.advance(16)
      expect(await isWhole(ui, solids)).toBe(true)
    }
    await ui.unmount()
  })
}

test('it goes along with text that scrolls a little', OFF, async ($, on) => {
  setup(on)
  const ui = await open($, [BAR, BOX, ...EDGES, LINE])
  await drag(ui, Array(7).fill({ x: 50, y: 18 }))
  await ui.advance(250) // before it has rested enough to hop off by itself
  await ui.setBeneath([BAR, BOX, ...EDGES, { ...LINE, y: 19 }], { in: 'crab' })
  await ui.advance(480)
  expect(Math.abs((await place(ui)).foot - 19) < 0.1).toBe(true)
  await ui.unmount()
})

// A helper that answers when the test says so, like a busy computer.
const helperOf = (on: any) => {
  const sent: any[] = []
  let starts = 0
  const said: string[] = []
  let wake = () => {}
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'v26', stderr: '' } }) as any)
  on('process.open', () => { starts++; return { value: { token: 'h1' } } as any })
  on('process.send', (_: unknown, e: any) => { sent.push(JSON.parse(e.text)); return { value: {} } as any })
  on('process.read', async () => {
    while (said.length === 0) await new Promise<void>(r => { wake = r })
    return { value: { stream: 'stdout', text: `${said.shift()}\n` } } as any
  })
  return { sent, starts: () => starts, outs: () => sent.filter(m => m.out).map(m => m.out), say: (o: object) => { said.push(JSON.stringify(o)); wake() } }
}
const settle = async (ui: any, ms = 64) => { for (let i = 0; i < ms / 16; i++) { await ui.advance(16); await new Promise<void>(r => r()) } }
const hold = async (ui: any, to: { x: number; y: number }[]) => {
  const at = await place(ui)
  const p = { x: at.x + 3, y: at.y + 0.8 }
  await ui.pointer({ type: 'down', x: Math.floor(p.x), y: Math.floor(p.y), fine: p, button: 'left', in: 'crab' })
  for (const t of to) { await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' }); await ui.advance(16) }
}
const OUTSIDE = Array.from({ length: 12 }, (_, i) => ({ x: 50 + i * 0.3, y: -3 - i }))

test('held against the edge before the helper is ready, it asks all the same, and waits there to be seen', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  await hold(ui, OUTSIDE)
  await settle(ui, 320)
  expect(h.outs().length >= 1).toBe(true)
  expect(new Set(h.outs().map((o: any) => o.n)).size).toBe(1)
  expect(Boolean(await place(ui))).toBe(true)
  h.say({ ready: true })
  h.say({ shown: true, took: { n: 1, heard: 5, shown: 400 } })
  await settle(ui, 160)
  expect(Boolean(await place(ui))).toBe(false)
  await ui.unmount()
})

test('a chat that is looked at has its helper started once, before anyone touches the crab', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  await settle(ui, 3000)
  expect(h.starts()).toBe(1)
  expect(h.sent.length > 0).toBe(true)
  await ui.unmount()
})

test('it only ever asks for one trip, and is never seen twice while the answer is slow', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  await hold(ui, [{ x: 50, y: 30 }])
  await settle(ui)
  h.say({ ready: true })
  await settle(ui)
  for (const t of OUTSIDE) { await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' }); await ui.advance(16) }
  await settle(ui, 900) // no word from the helper yet
  expect(h.outs().length > 1).toBe(true)
  expect(new Set(h.outs().map((o: any) => o.n)).size).toBe(1) // again, but the same one: the helper takes it once
  expect(Boolean(await place(ui))).toBe(false)
  h.say({ shown: true })
  await settle(ui, 160)
  expect(Boolean(await place(ui))).toBe(false)
  h.say({ home: true, n: h.outs()[0].n })
  await settle(ui, 160)
  expect(Boolean(await place(ui))).toBe(true)
  await ui.unmount()
})

test('told that it is too late, or with a helper that ends, it is back in the chat', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  await hold(ui, [{ x: 50, y: 30 }])
  await settle(ui)
  h.say({ ready: true })
  await settle(ui)
  await ui.pointer({ type: 'move', x: 50, y: -8, fine: { x: 50, y: -8 }, button: 'left', in: 'crab' })
  await settle(ui, 900)
  expect(Boolean(await place(ui))).toBe(false)
  h.say({ home: true, n: h.outs()[0].n }) // never shown
  await settle(ui, 160)
  expect(Boolean(await place(ui))).toBe(true)
  await ui.unmount()
})

test('it wears a Santa hat in December only', OFF, async ($, on) => {
  setup(on)
  const ui = await open($)
  const red = async () => (await ui.findAll({ type: 'Box', in: 'crab' })).filter((b: any) => b.props.backgroundColor === '#C8322F').length
  expect(await red()).toBe(3)
  await ui.unmount()
})

test('it leaves the look of the app alone: no theme is set, nothing is drawn behind the chat', OFF, async ($, on) => {
  let sets = 0
  const names: string[] = []
  setup(on, names)
  on('theme.set', () => { sets++; return { value: { isDrawn: true } } as any })
  await $.session.start({ cwd: '/x', source: 'startup' } as any)
  expect(sets).toBe(0)
  expect(names.includes('crab')).toBe(true)
  const ui: any = await $.ui.mount({ plugin: 'pacemark', component: 'Backdrop', surface: 'desktop', props: { scene: 'winter', glass: false } } as any).catch(() => null)
  expect(ui ? await ui.find({ type: 'Svg' }) : undefined).toBe(undefined)
  await ui?.unmount()
})

test('carried quickly to the edge it asks to leave just before, and stays with the hand until it is out', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  h.say({ ready: true })
  await drag(ui, [{ x: 60, y: 25 }])
  await ui.advance(16)
  const at = await place(ui)
  const p = { x: at.x + 3, y: at.y + 0.8 }
  const to = (x: number, type = 'move') => ui.pointer({ type, x: Math.floor(x), y: Math.floor(p.y), fine: { x, y: p.y }, button: 'left', in: 'crab' })
  await to(p.x, 'down')
  let left = 0
  for (let x = p.x; x < 101 && !left; x += 2) {
    await to(x)
    await ui.advance(16)
    if (h.outs().length) left = x
  }
  // its right side is at the edge when the hand is at 102 - 6.02 + 3
  expect(left > 85 && left < 98.9).toBe(true)
  const before = (await place(ui)).x
  await to(left + 1)
  await ui.advance(16)
  expect((await place(ui)).x > before + 0.5).toBe(true)
  await ui.unmount()
})

for (const [name, path] of [
  ['along the bar, a little down', Array.from({ length: 14 }, (_, i) => ({ dx: -3 * i, dy: Math.min(i * 0.08, 0.8) - 1.2 }))],
  ['down to just above the bar', [...Array.from({ length: 6 }, (_, i) => ({ dx: 0, dy: -i * 2 })), ...Array.from({ length: 5 }, (_, i) => ({ dx: 0, dy: -10 + i * 2.3 })), ...Array(4).fill({ dx: 0, dy: -0.8 })]],
] as const) {
  test(`a quick hand inside the chat does not send it out: ${name}`, OFF, async ($, on) => {
    setup(on)
    const h = helperOf(on)
    const ui = await open($)
    h.say({ ready: true })
    const at = await place(ui)
    const p = { x: at.x + 3, y: at.y + 0.8 }
    await hold(ui, [{ x: p.x, y: p.y - 3 }])
    await settle(ui, 200)
    expect((await ui.find({ type: 'Client' }))?.props.props.canLeave).toBe(true)
    for (const { dx, dy } of path) {
      const t = { x: p.x + dx, y: p.y + dy }
      await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' })
      await settle(ui, 16)
    }
    expect(h.outs().length).toBe(0)
    await ui.unmount()
  })
}

// The crab itself, on an empty floor 200 wide.
const alone = () => {
  const crab = new Crab()
  crab.sync({ isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 4, canLeave: false, isAway: false }, 200, 60, [{ x: 0, y: 56, columns: 200, rows: 4, kind: 'interface' }])
  crab.canRide = false
  for (let i = 0; i < 200; i++) crab.advance(16)
  crab.wander = () => {}
  return crab
}

test('a flight starts and ends softly, and bends after a home that moves', () => {
  for (const style of ['rocket', 'jet', 'tramp'] as const) {
    const crab = alone()
    crab.x = 150
    let isThere = false
    crab.flyTo(20, 60, style, () => { isThere = true; crab.isDocked = true })
    let [was, speed, i] = [{ x: crab.x, y: crab.y }, { x: 0, y: 0 }, 0]
    const start = crab.flight!.wait
    for (; !isThere && i < 3000; i++) {
      if (i === 450) crab.flight!.to = { x: 45, y: 70 } // the window is dragged away in the middle of it
      crab.advance(4)
      const now = { x: (crab.x - was.x) / 0.004, y: (crab.y - was.y) / 0.004 }
      if (style !== 'tramp' && i * 0.004 > start + 0.05) expect(Math.hypot(now.x - speed.x, now.y - speed.y) < 12).toBe(true)
      if (i * 0.004 > start + 0.05) expect(Math.hypot(now.x, now.y) < 400).toBe(true)
      speed = now
      was = { x: crab.x, y: crab.y }
    }
    expect(isThere).toBe(true)
    expect(Math.hypot(crab.x - 45, crab.y - 70) < 0.3).toBe(true)
  }
})

test('gear folds away before it is gone, and one thing folds before the next unfolds', () => {
  const crab = alone()
  let [gear, open] = ['', 0]
  const run = (ms: number) => {
    for (let i = 0; i < ms / 4; i++) {
      crab.advance(4)
      if (crab.shownGear !== gear) expect(open < 0.02 && crab.open < 0.02).toBe(true)
      expect(Math.abs(crab.open - open) < 0.03).toBe(true)
      gear = crab.shownGear
      open = crab.open
    }
  }
  crab.isDocked = true
  for (const g of ['rocket', 'jet', '', 'chute', 'rocket', ''] as const) { crab.gear = g; run(1300); expect(crab.shownGear).toBe(g) }
})

test('the rocket goes calmly: engines first, then it sinks behind the crab without a jerk or a rest between the legs', () => {
  const crab = alone()
  crab.flyTo(60, 40, 'rocket', () => { crab.isOnGround = true; crab.vx = crab.vy = 0; crab.isDocked = true })
  for (let i = 0; i < 4000 && (crab.flight || i < 10); i++) crab.advance(4)
  crab.squash = 0.18 // a landing: the crab gives, the steel does not
  const nose = () => Math.min(...paint(crab.look()).filter(d => d[4] === '#c9ced6').map(d => d[1]))
  let [last, ms] = [nose(), 0]
  expect(last).toBe(-10.5)
  while (crab.shownGear === 'rocket' && ms < 3000) {
    crab.advance(4)
    ms += 4
    const now = nose()
    if (now === Infinity) continue // nothing left of it to be drawn
    if (crab.thrust > 0.1) expect(now).toBe(-10.5)
    expect(now >= last - 0.001 && now - last < 0.13).toBe(true)
    last = now
  }
  expect(last > 0).toBe(true) // behind its body by then
  expect(ms > 900 && ms < 1200).toBe(true)
})

test('grabbed or thrown before the rocket is gone, it is quick, so that the parachute is not late', () => {
  const crab = alone()
  crab.isDocked = true
  crab.gear = 'rocket'
  crab.advance(900)
  crab.gear = ''
  crab.advance(500)
  expect(crab.shownGear).toBe('rocket')
  crab.isDocked = false
  crab.isOnGround = false
  crab.y = 20
  crab.plan = 'chute'
  crab.gearIn = 0
  crab.advance(500)
  expect(crab.shownGear).toBe('chute')
})

test('up and down again it keeps the same gear on', () => {
  for (const style of ['rocket', 'jet'] as const) {
    const crab = alone()
    crab.flyTo(100, 40, style, () => crab.goOn(style))
    let least = 1
    for (let i = 0; i < 3000 && !crab.isOnGround; i++) { crab.advance(4); if (i > 120 && !crab.isOnGround) least = Math.min(least, crab.shownGear === style ? crab.open : 0) }
    expect(crab.isOnGround).toBe(true)
    expect(least > 0.95).toBe(true)
  }
})

const layerAt = (bar: number, rows: number) => [{ x: 0, y: bar, columns: 200, rows: 4, kind: 'interface' as const }, { x: 0, y: rows - 3, columns: 200, rows: 3, kind: 'interface' as const }]

test('home is told from the bottom of the chat, which keeps still when the layer shifts', () => {
  const crab = alone()
  const state = { isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 24, canLeave: false, isAway: false }
  crab.sync(state, 200, 60, layerAt(36, 60))
  const was = crab.fromFoot(crab.spot())
  // the layer now starts five rows further down; bar and bottom are where they were
  crab.sync(state, 200, 55, layerAt(31, 55))
  const now = crab.fromFoot(crab.spot())
  expect(Math.abs(now.x - was.x) < 0.01 && Math.abs(now.y - was.y) < 0.01).toBe(true)
})

test('drawn anew it goes on from where it stood, and does not fall from the top', () => {
  const one = alone()
  const { x, y } = one.fromFoot(one)
  const two = new Crab()
  const under = [{ x: 0, y: 56, columns: 200, rows: 4, kind: 'interface' as const }]
  two.sync({ isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 4, canLeave: false, isAway: false, stands: { x: x - 30, y } }, 200, 60, under)
  two.wander = () => {}
  for (let i = 0; i < 40; i++) { two.advance(16); if (i > 0) expect(Math.abs(two.view().x - (x - 30)) < 0.1 && Math.abs(two.view().y - one.y) < 0.1).toBe(true) }
})

test('where the hand was just before the layer shifted is left out', () => {
  const crab = alone()
  const state = { isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 24, canLeave: false, isAway: false }
  crab.sync(state, 200, 60, layerAt(36, 60))
  crab.way = []
  for (let i = 0; i < 20; i++) crab.mark(1000 + i * 16, crab.x + 1 + i, crab.y + 1)
  crab.sync(state, 200, 55, layerAt(31, 55))
  expect(crab.way.length).toBe(12)
  expect(crab.way.every(([t]) => t < 1304 - 120)).toBe(true)
})

/** The app's side of the drawing, with its rule: one message a frame, and a later one replaces one that has not left. */
const layer = () => {
  const got: any[] = []
  let [ptr, tick, waiting]: any[] = [null, null, null]
  const surface: any = {
    elements: { Box: (o: any) => o, Text: (o: any) => o }, state: undefined, columns: 200, rows: 60,
    beneath: [{ x: 0, y: 56, columns: 200, rows: 4, kind: 'interface' }], isWindowFocused: true, isMotionReduced: false,
    setState: (v: any) => { surface.state = v }, every: (_: number, fn: any) => { tick = fn; return () => {} },
    onPointer: (fn: any) => { ptr = fn; return () => {} }, onKey: () => () => {}, post: (d: any) => { waiting = d },
  }
  const props = { isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 4, canLeave: true, isAway: false }
  const draw = (more = {}) => CrabLayer({ ...props, ...more } as any, surface)
  draw()
  const crab: Crab = surface.state.crab
  crab.wander = () => {}
  return { crab, got, draw, tick: () => tick(), point: (type: string, x: number, y: number) => ptr({ type, x: Math.floor(x), y: Math.floor(y * 0.41), fine: { x, y: y * 0.41 }, button: 'left' }), frame: () => { if (waiting) got.push(waiting); waiting = null } }
}

test('thrown out and let go in the same frame, the question to go out still arrives', () => {
  const { crab, got, point, frame } = layer()
  for (let i = 0; i < 300; i++) crab.advance(16)
  const [x, y] = [crab.x + 2, crab.y + 1]
  point('down', x, y)
  frame()
  crab.canLeave = true
  for (let i = 1; i <= 60 && !crab.asked; i++) { point('move', x, y - i * 4); crab.advance(4) }
  expect(crab.asked > 0).toBe(true)
  point('up', x, y - 260) // no frame in between
  frame()
  const last = got[got.length - 1]
  expect(last.out).toBe(true)
  expect(last.n).toBe(crab.asked)
  expect(Array.isArray(last.way)).toBe(true)
})

test('without an answer it asks again, the same question, and does not stay unseen for long', async () => {
  const { crab, got, point, frame, tick } = layer()
  for (let i = 0; i < 300; i++) crab.advance(16)
  const [x, y] = [crab.x + 2, crab.y + 1]
  point('down', x, y)
  crab.canLeave = true
  for (let i = 1; i <= 60 && !crab.asked; i++) { point('move', x, y - i * 4); crab.advance(4) }
  const n = crab.asked
  frame()
  got.length = 0
  for (let i = 0; i < 25; i++) { crab.advance(16); tick(); frame() }
  expect(got.some(d => d.out && d.n === n)).toBe(true)
  // The app tells it nothing while the button is down: however long that is, it does not come back here as a second one.
  for (let i = 0; i < 1200; i++) crab.advance(16)
  expect(crab.asked).toBe(n)
  expect(crab.isGone).toBe(true)
  point('up', x, y - 260)
  for (let i = 0; i < 170; i++) crab.advance(16)
  expect(crab.asked).toBe(0) // let go, and still no word: back in the chat
  expect(crab.isGone).toBe(false)
})

for (const [name, startMs, ms, isSeen] of [
  ['slow to start, it still waits at the edge', 900, 700, true],
  ['quick to start, it does not stay as a second one', 250, 450, false],
] as const) {
  test(`with a helper that is ${name}`, () => {
    const { crab, point, draw } = layer()
    draw({ canLeave: false, mayLeave: true, startMs })
    for (let i = 0; i < 300; i++) crab.advance(16)
    crab.calledAt = Date.now() - 60_000 // called a minute ago, and it has ended since
    const [x, y] = [crab.x + 2, crab.y + 1]
    point('down', x, y)
    for (let i = 1; i <= 60 && !crab.asked; i++) { point('move', x, y - i * 4); crab.advance(4) }
    expect(crab.asked > 0).toBe(true)
    for (let i = 0; i < ms / 16; i++) crab.advance(16)
    expect(crab.isGone).toBe(!isSeen)
  })
}

test('it notes the hand before it is picked up, and shows where the one outside stood', () => {
  const crab = alone()
  for (let i = 0; i < 10; i++) crab.mark(1000 + i * 16, crab.x + 1, crab.y + 1)
  crab.press(crab.x + 1, crab.y + 1)
  expect(crab.way.length).toBe(10)
  crab.release()
  const at = crab.spot()
  const state = { isWorking: false, used: 0, isWinter: true, chat: 188, gutter: 12, below: 4, canLeave: false, isAway: true }
  const under = [{ x: 0, y: 56, columns: 200, rows: 4, kind: 'interface' as const }]
  crab.sync(state, 200, 60, under)
  // the message box grew just then
  crab.sync({ ...state, isAway: false, back: 1, stood: { x: at.x + 3, y: at.y - crab.foot - 4 } }, 200, 60, under)
  expect(Math.abs(crab.view().x - at.x - 3) < 0.05 && Math.abs(crab.view().y - at.y + 4) < 0.05).toBe(true)
  for (let i = 0; i < 60; i++) crab.advance(16)
  expect(Math.abs(crab.view().x - at.x) < 0.1).toBe(true)
})

test('back from outside it just stands at home and says that it is seen', OFF, async ($, on) => {
  setup(on)
  const h = helperOf(on)
  const ui = await open($)
  await hold(ui, [{ x: 50, y: 30 }])
  await settle(ui)
  h.say({ ready: true })
  await settle(ui)
  for (const t of OUTSIDE) { await ui.pointer({ type: 'move', x: Math.floor(t.x), y: Math.floor(t.y), fine: t, button: 'left', in: 'crab' }); await ui.advance(16) }
  await settle(ui)
  const [out] = h.outs()
  expect(out.way.length > 2).toBe(true)
  h.say({ shown: true })
  await settle(ui, 600)
  // the message box grows while it is out: the helper hears where home is now
  await ui.setBeneath([{ ...BAR, y: 36 }, { ...BOX, y: 39, rows: 9 }, ...EDGES], { in: 'crab' })
  await settle(ui, 600)
  h.say({ home: true, n: out.n })
  await settle(ui, 48)
  const at = await place(ui)
  expect(Math.abs(at.x - out.spot.x) < 0.1).toBe(true)
  await settle(ui, 400)
  expect(Math.abs((await place(ui)).x - at.x) < 0.1).toBe(true)
  expect(h.sent.some(m => m.seen)).toBe(true)
  await ui.unmount()
})

test('shut down by a busy computer, it leaves no error line behind and comes back by itself', OFF, async ($, on) => {
  const clock = setup(on)
  const ui = await open($)
  // So many things on the screen that working out where to stand takes longer than the app allows.
  const crowd = Array.from({ length: 20000 }, (_, i) => ({ x: i * 0.005, y: 0, columns: 0.0025, rows: 64, kind: 'interface' as const }))
  await ui.setBeneath(crowd, { in: 'crab' }).catch(() => {})
  expect((await ui.findAll({ type: 'Client' })).length).toBe(0) // the app's error line stands where the Client is: both are gone
  await clock.advance(1100)
  const [again] = await ui.findAll({ type: 'Client' })
  expect(again?.key).toBe('crab#1')
  await ui.resize({ columns: 102, rows: 64, in: 'crab#1' })
  await ui.setBeneath([BAR, BOX, ...EDGES], { in: 'crab#1' })
  await ui.advance(1600)
  const boxes = await ui.findAll({ type: 'Box', in: 'crab#1' })
  const whole = boxes.find((b: any) => Math.abs(b.props.width - 14 * 0.43) < 0.001 && !b.props.backgroundColor)
  expect(Math.abs(whole.props.top + 9 * 0.43 * 0.41 - 40) < 0.1).toBe(true)
  await ui.unmount()
})
