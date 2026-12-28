// Adds up this computer's Claude Code tokens per day from its own chat logs.
// Reads only numbers, dates and ids; prints JSON. Remembers what it has read, so later runs are quick.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = os.homedir()
const claude = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude')
const wanted = process.argv.find(a => a.startsWith('--chat='))?.slice(7) // also total this chat
const given = process.argv.slice(2).filter(a => !a.startsWith('--'))
const root = given[0] ?? path.join(claude, 'projects')
const cacheFile = given[1] ?? path.join(claude, 'pacemark', 'scan-cache.json')
const two = n => String(n).padStart(2, '0')
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` } // this computer's own days

const dir = path.dirname(cacheFile)
fs.mkdirSync(dir, { recursive: true })

let cache = { v: 4, files: {}, msgs: {}, sessions: {} }
try {
  const old = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  if (old.v === 4) cache = old
  // Older versions did not note a reply's chat or cache time: read the logs again, and keep what is no longer in them.
  if (old.v === 2 || old.v === 3) cache = { ...old, v: 4, files: {} }
} catch {}

const walk = dir => {
  let out = []
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out = out.concat(walk(p))
    else if (e.name.endsWith('.jsonl')) out.push(p)
  }
  return out
}

const NEEDLE = Buffer.from('"output_tokens"')
const CHUNK = 16 * 1024 * 1024
const num = x => (Number.isFinite(x) ? x : 0)

// A chat is a log straight inside a project's folder (deeper ones are its helpers'), from its first to its last day.
let chat = ''
let owner = '' // the chat a log belongs to, a helper's log too
const sawChat = day => {
  const s = (cache.sessions[chat] ??= [day, day])
  if (day < s[0]) s[0] = day
  if (day > s[1]) s[1] = day
}

const take = line => {
  let o
  try { o = JSON.parse(line) } catch { return }
  const m = o?.message
  const u = m?.usage
  if (o?.type !== 'assistant' || !u || !o.timestamp || m.model === '<synthetic>') return
  const t = Date.parse(o.timestamp)
  if (!Number.isFinite(t)) return
  const day = dayOf(t)
  if (chat) sawChat(day)
  // One reply is logged once per block, and copied into forked chats: count each reply once.
  const key = m.id ?? o.requestId ?? o.uuid
  const now = [num(u.input_tokens), num(u.output_tokens), num(u.cache_read_input_tokens), num(u.cache_creation_input_tokens)]
  const hour = num(u.cache_creation?.ephemeral_1h_input_tokens)
  const old = cache.msgs[key]
  if (old) {
    for (let i = 0; i < 4; i++) old[i + 1] = Math.max(old[i + 1], now[i])
    old[6] = Math.max(old[6] ?? 0, hour)
    old[7] = u.speed === 'fast' ? 1 : 0
    old[8] ??= owner
  }
  else cache.msgs[key] = [day, ...now, String(m.model ?? ''), hour, u.speed === 'fast' ? 1 : 0, owner]
}

const readFrom = (file, start) => {
  const fd = fs.openSync(file, 'r')
  let rest = Buffer.alloc(0)
  let pos = start
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    for (;;) {
      const n = fs.readSync(fd, buf, 0, CHUNK, pos)
      if (n === 0) break
      pos += n
      const data = Buffer.concat([rest, buf.subarray(0, n)])
      const end = data.lastIndexOf(10)
      if (end < 0) { rest = data; continue }
      let at = data.indexOf(NEEDLE)
      while (at >= 0 && at < end) {
        const from = data.lastIndexOf(10, at) + 1
        const to = data.indexOf(10, at)
        take(data.toString('utf8', from, to))
        at = data.indexOf(NEEDLE, to)
      }
      rest = Buffer.from(data.subarray(end + 1))
    }
  } finally { fs.closeSync(fd) }
  return pos - rest.length // a half-written last line is read again next time
}

const files = walk(root)
for (const f of files) {
  try {
    const { size, mtimeMs } = fs.statSync(f)
    const seen = cache.files[f] ?? 0
    if (size === seen) continue
    chat = path.dirname(path.dirname(f)) === path.resolve(root) ? path.basename(f, '.jsonl') : ''
    owner = (path.relative(root, f).split(path.sep)[1] ?? '').replace(/\.jsonl$/, '')
    cache.files[f] = readFrom(f, size < seen ? 0 : seen)
    // One Claude never answered still counts, on the day it was last written.
    if (chat && !cache.sessions[chat]) sawChat(dayOf(mtimeMs))
  } catch {}
}

// Dollars per million tokens: input, output, cache read. Writing to the cache costs 1.25 times the input for
// 5 minutes and 2 times for an hour; fast mode doubles everything.
// From https://platform.claude.com/docs/en/about-claude/pricing on 23 December 2026.
const PRICES = {
  'fable-5-2': [8, 40, 0.2], 'fable-5-1': [10, 50, 0.25], 'fable-5': [10, 50, 1],
  'mythos-5-2': [8, 40, 0.2], 'mythos-5-1': [10, 50, 0.25], 'mythos-5': [10, 50, 1],
  'opus-5-6': [4, 20, 0.2], 'opus-5-5': [4, 20, 0.2], 'opus-5': [5, 25, 0.5],
  'opus-4-8': [5, 25, 0.5], 'opus-4-7': [5, 25, 0.5], 'opus-4-6': [5, 25, 0.5], 'opus-4-5': [5, 25, 0.5],
  'opus-4-1': [15, 75, 1.5], 'opus-4': [15, 75, 1.5],
  'sonnet-5-6': [2, 10, 0.1], 'sonnet-5-5': [2, 10, 0.1], 'sonnet-5': [2, 10, 0.2],
  'sonnet-4-6': [3, 15, 0.3], 'sonnet-4-5': [3, 15, 0.3], 'sonnet-4': [3, 15, 0.3],
  'haiku-5-5': [0.1, 0.5, 0.01], 'haiku-4-5': [1, 5, 0.1],
}
const LONG = { 'haiku-5-5': [0.5, 2.5, 0.05] } // for prompts over 100,000 tokens

const costOf = (input, output, read, write, model, hour = 0, fast = 0) => {
  const id = /^claude-([a-z]+-\d+(?:-\d{1,2})?)(?:-\d{8})?(?:\[|$)/.exec(model)?.[1]
  const price = (input + read + write > 100_000 && LONG[id]) || PRICES[id]
  if (!price) return null
  const [i, o, r] = price
  return ((input * i + output * o + read * r + (write - hour) * i * 1.25 + hour * i * 2) / 1e6) * (fast ? 2 : 1)
}

const days = {}
const models = {}
const spend = {} // per day and model: all tokens, dollars where the price is known, and 1 where that is "at least"
for (const [d, a, b, c, w, model, hour, fast] of Object.values(cache.msgs)) {
  const n = [a, b, c, w]
  if (model) {
    const of = (models[d] ??= {})
    of[model] = (of[model] ?? 0) + a + b
    const cost = costOf(a, b, c, w, model, hour, fast)
    const sum = ((spend[d] ??= {})[model] ??= cost === null ? [0] : [0, 0])
    sum[0] += a + b + c + w
    if (cost !== null) sum[1] += cost
    // Counted before cache times were noted, and its log is gone: priced as the cheaper kind, so "at least".
    if (cost !== null && hour === undefined && w > 0) sum[2] = 1
  }
  const t = (days[d] ??= [0, 0, 0, 0])
  for (let i = 0; i < 4; i++) t[i] += n[i]
}

for (const of of Object.values(spend)) for (const sum of Object.values(of)) if (sum.length > 1) sum[1] = Math.round(sum[1] * 1e4) / 1e4

// How many chats share each first and last day: enough to count any stretch of days without naming a chat.
const sessions = {}
for (const [from, to] of Object.values(cache.sessions)) sessions[`${from}/${to}`] = (sessions[`${from}/${to}`] ?? 0) + 1

const tmp = `${cacheFile}.${process.pid}.tmp`
fs.writeFileSync(tmp, JSON.stringify(cache))
fs.renameSync(tmp, cacheFile)

// A Mac's name can change with its network, so keep the name it had on the first run.
const nameFile = path.join(dir, 'device-name.txt')
let host = ''
try { host = fs.readFileSync(nameFile, 'utf8').trim() } catch {}
if (!host) {
  try { fs.writeFileSync(nameFile, os.hostname(), { flag: 'wx' }) } catch {}
  host = fs.readFileSync(nameFile, 'utf8').trim() || os.hostname()
}

const inChat = wanted ? Object.values(cache.msgs).reduce((t, m) => (m[8] === wanted ? t + m[1] + m[2] + m[3] + m[4] : t), 0) : undefined
console.log(JSON.stringify({ host, platform: process.platform, files: files.length, days, models, sessions, spend, chat: inChat }))
