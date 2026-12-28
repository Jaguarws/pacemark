import type { ClientModule } from 'claude-code'

// A clear layer over the drawn calendar: it runs where it is drawn, so the card follows the mouse with no delay.
type Props = {
  first: string
  end: string
  weeks: number
  left: number
  stepX: number
  stepY: number
  names: string[]
  /** tokens per day, one number for each of `names` */
  days: Record<string, number[]>
  /** '' for everything, a day, a month (2026-11), or '7d' / '30d' */
  sel: string
}
type State = { day: string }

const DAY_MS = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const add = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10)
const total = (n: number[] | undefined) => (n ?? []).reduce((a, b) => a + b, 0)
const short = (n: number) =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)}B`
  : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M`
  : n >= 1e3 ? `${Math.round(n / 1e3)}k`
  : `${n}`

const Board: ClientModule<Props, State> = (p, surface) => {
  const { Box, Text } = surface.elements
  const width = p.left + p.weeks * p.stepX
  const gridHeight = 7 * p.stepY
  const height = gridHeight + 1.3

  const weekAt = (x: number) => {
    const week = Math.floor((x - p.left) / p.stepX)
    return week >= 0 && week < p.weeks ? week : -1
  }
  const dayAt = (x: number, y: number) => {
    const week = weekAt(x)
    const row = Math.floor(y / p.stepY)
    if (week < 0 || row < 0 || row > 6) return ''
    const day = add(p.first, week * 7 + row)
    return day > p.end ? '' : day
  }
  // The month names sit under the grid; a click there takes the whole month.
  const monthAt = (x: number, y: number) =>
    y >= gridHeight && y < height && weekAt(x) >= 0 ? add(p.first, weekAt(x) * 7).slice(0, 7) : ''

  const hovered = surface.state?.day ?? ''
  surface.onPointer(e => {
    if (e.type === 'leave') {
      if (hovered) surface.setState({ day: '' })
      return
    }
    if (e.type === 'enter' || e.type === 'up') return
    const x = e.fine?.x ?? e.x + 0.5
    const y = e.fine?.y ?? e.y + 0.5
    if (e.type === 'down') {
      const hit = dayAt(x, y) || monthAt(x, y)
      if (hit) surface.post({ sel: hit === p.sel ? '' : hit })
      return
    }
    const day = dayAt(x, y)
    if (day !== hovered) surface.setState({ day })
  })

  if (!hovered) return <Box width={width} height={height} />

  const at = Math.round((Date.parse(hovered) - Date.parse(p.first)) / DAY_MS)
  const x = p.left + Math.floor(at / 7) * p.stepX
  const row = at % 7
  const y = row * p.stepY
  const n = p.days[hovered]
  const lines = p.names.length > 1 ? p.names.map((name, i) => [name, n?.[i] ?? 0] as const).filter(l => l[1] > 0) : []
  const rows = 2 + lines.length
  const w = p.stepX - 0.14
  const tall = p.stepY - 0.06
  // Beside the day, never over it, and always inside the calendar.
  const cardLeft = x + p.stepX + 20 > width ? x - 20 : x + p.stepX + 0.4
  const cardTop = Math.max(0, Math.min(y - 0.6, height - rows))

  return (
    <Box width={width} height={height}>
      <Box position="absolute" left={x - 0.08} top={y - 0.04} width={w} height={0.08} backgroundColor="text" />
      <Box position="absolute" left={x - 0.08} top={y + tall - 0.08} width={w} height={0.08} backgroundColor="text" />
      <Box position="absolute" left={x - 0.08} top={y - 0.04} width={0.17} height={tall + 0.04} backgroundColor="text" />
      <Box position="absolute" left={x + w - 0.25} top={y - 0.04} width={0.17} height={tall + 0.04} backgroundColor="text" />
      <Box position="absolute" left={cardLeft} top={cardTop} width={19.6} height={rows} flexDirection="column" paddingX={1} backgroundColor="#0c0c0f">
        <Text color="#b4b4bc">{`${WEEKDAYS[row]} ${Number(hovered.slice(8))} ${MONTHS[Number(hovered.slice(5, 7)) - 1]}`}</Text>
        <Text weight="bold" color="#ffffff">{total(n) > 0 ? `${short(total(n))} tokens` : 'No tokens'}</Text>
        {lines.map(([name, v]) => <Text color="#b4b4bc">{`${name} ${short(v)}`}</Text>)}
      </Box>
    </Box>
  )
}

export default Board
