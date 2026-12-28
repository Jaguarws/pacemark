// A computer that loses power while the app saves can leave a data file of this mod that is all zeros. The app then
// refuses every read of it. Such a file holds nothing: it is moved aside, never deleted, and the app makes a new one.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
const store = path.join(home, 'plugins', 'store')
const aside = path.join(os.homedir(), '.claude', 'pacemark')
const moved = []
let names = []
try { names = fs.readdirSync(store) } catch {}
for (const name of names.filter(n => /^pacemark_[\w-]+\.json$/.test(n))) {
  const file = path.join(store, name)
  try {
    if (fs.readFileSync(file).some(byte => byte !== 0)) continue
    fs.mkdirSync(aside, { recursive: true })
    fs.renameSync(file, path.join(aside, `${name}.zeros-${Date.now()}`))
    moved.push(name)
  } catch {}
}
process.stdout.write(JSON.stringify({ moved }))
