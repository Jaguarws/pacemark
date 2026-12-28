import type { EngineInterface } from 'claude-code'

let triedAt = -Infinity
/** Can what is kept be read? If not, a file that a power cut left empty is moved out of the way. Never throws. */
export async function mend($: EngineInterface) {
  const works = () => $.store.get('claimedAt').then(() => true, () => false)
  if (await works()) return true
  if (Date.now() - triedAt < 60_000) return false
  triedAt = Date.now()
  // Desktop apps on a Mac often start without Homebrew on their path, so look there too.
  for (const node of ['node', '/opt/homebrew/bin/node', '/usr/local/bin/node']) {
    const r = await $.process.run([node, `${$.plugin.root}/scripts/mend.mjs`]).catch(() => null)
    if (r?.exitCode === 0) break
  }
  return works()
}
