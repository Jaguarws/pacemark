export type Tally = { input: number; output: number; cacheRead: number; cacheWrite: number; turns: number }

export type Limit = { kind: string; percent: number; resetsAt: string | null }

export type Glance = {
  at: number
  startedAt: number
  limits: Limit[]
  contextPercent: number | null
  costUsd: number | null
  today: Tally
}

/** fresh input, output, cache read, cache write */
export type Day = [number, number, number, number]

export type Device = { host: string; label: string; updatedAt: number; days: Record<string, Day>
  /** input + output tokens per model, per day; missing from computers on an older version */
  models?: Record<string, Record<string, number>>
  /** how many chats run from one day to another, keyed "first/last"; missing from computers on an older version */
  sessions?: Record<string, number>
  /** per day and model: all tokens, then dollars at API prices where the price is known, then 1 if that is "at least"; missing from computers before 1.1 */
  spend?: Record<string, Record<string, [number, number?, number?]>>
}

declare module 'claude-code' {
  interface PluginState {
    'pacemark': { glance: Glance | null; session: Tally; chatTokens: number | null; warned: string[]; devices: Device[]; note: string; pick: string; sel: string; isCrabOut: boolean; isAway: boolean; back: number; stood: { x: number; y: number } | null; stands: { x: number; y: number } | null; canLeave: boolean; mayLeave: boolean; startMs: number; restarts: Record<string, { n: number; isResting: boolean }> }
  }
}
