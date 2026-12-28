import { expect, mock, test } from 'claude-code/testing'

const NOW = Date.parse('2026-12-22T12:00:00Z')
const band = (surface: string, props = {}) =>
  ({ plugin: 'pacemark', component: 'AbovePrompt', surface, props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 80, scroll: { offset: 0, bodyRows: 10 }, view: {}, ...props } }) as any

const LIMITS = [{ kind: 'five_hour', percentUsed: 75, resetsAt: '2026-12-22T14:49:00Z' }, { kind: 'seven_day', percentUsed: 34, resetsAt: '2026-12-27T10:00:00Z' }]

const setup = (on: any, o: { surfaces: string[]; usage?: 'ok' | 'fails' | 'empty'; limits?: object[] }) => {
  on('command.register', () => ({ value: { command: 'tokens' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('session.surfaces', () => ({ value: o.surfaces }))
  on('session.usage', () => {
    if (o.usage === 'fails') throw new Error('not measured yet')
    return { value: { startedAt: NOW, context: { percent: 10 }, rateLimits: o.usage === 'empty' ? [] : (o.limits ?? LIMITS) } }
  })
  mock.clock(on, { now: NOW })
  mock.store(on)
}
const start = ($: any) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

test('draws when no app was attached at start and no attach event came', async ($, on) => {
  setup(on, { surfaces: [] })
  await start($)
  const ui = await $.ui.mount(band('desktop'))
  expect((await ui.find({ type: 'Text', text: /75%/ }))?.text).toBe(' 75%')
  await ui.unmount()
})

test('draws before any refresh has run', async ($, on) => {
  setup(on, { surfaces: ['desktop'] })
  const ui = await $.ui.mount(band('desktop'))
  expect((await ui.find({ type: 'Text', text: /34%/ }))?.text).toBe(' 34%')
  await ui.unmount()
})

test('still draws a row when usage cannot be read', async ($, on) => {
  setup(on, { surfaces: ['desktop'], usage: 'fails' })
  await start($)
  const ui = await $.ui.mount(band('desktop'))
  expect((await ui.find({ type: 'Text', text: /limits show after/ }))?.text).toBe('limits show after the first reply')
  await ui.unmount()
})

test('draws on the phone app too', async ($, on) => {
  setup(on, { surfaces: ['mobile'] })
  await start($)
  const ui = await $.ui.mount(band('mobile'))
  expect((await ui.find({ type: 'Text', text: /75%/ }))?.text).toBe(' 75%')
  await ui.unmount()
})


test('the line fits at every width, and the percentages always stay', async ($, on) => {
  setup(on, { surfaces: ['desktop'] })
  await start($)
  let last = 0
  for (let cols = 34; cols <= 140; cols += 2) {
    const ui = await $.ui.mount(band('desktop', { bodyColumns: cols }))
    const texts = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text as string)
    const bars = (await ui.findAll({ type: 'Svg' })).map((s: any) => Number(s.props.width)).filter((w: number) => w !== 16)
    const used = texts.join('').length + bars.reduce((a: number, b: number) => a + b, 0) / 6.9 + 5
    expect(used <= cols).toBe(true)
    expect(texts.includes(' 75%') && texts.includes(' 34%')).toBe(true)
    expect(texts.some((t: string) => /full in/.test(t))).toBe(false)
    last = bars[0]!
    await ui.unmount()
  }
  expect(last).toBe(96)
})
