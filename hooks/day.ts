export const DAY_MS = 86_400_000

const two = (n: number) => String(n).padStart(2, '0')

/** The date on this computer's own clock, as 2026-12-31. */
export const localDay = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** The same with the time, as 2026-12-31 23:59. */
export const localTime = (ms: number) => {
  const d = new Date(ms)
  return `${localDay(ms)} ${two(d.getHours())}:${two(d.getMinutes())}`
}
