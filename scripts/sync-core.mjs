#!/usr/bin/env node
// Host adapters ship standalone copies of the @somnia/core files so each package
// or local plugin directory works with zero external runtime dependencies.
//
//   node scripts/sync-core.mjs          copy core files into all adapters
//   node scripts/sync-core.mjs --check  fail if any copy differs (used by npm test)
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const repo = fileURLToPath(new URL('../', import.meta.url))
const targets = ['dsh-memory', 'mcp', 'claude-memory', 'gemini-memory']
const pairs = targets.flatMap((pkg) => [
  ['packages/core/src/somnia.js', `packages/${pkg}/core.js`],
  ['packages/core/src/consolidate.js', `packages/${pkg}/consolidate.js`],
  ['packages/core/src/file-memory.js', `packages/${pkg}/file-memory.js`],
]).concat([
  // Optional local semantic recall ships only with the MCP package (and the runtime the installer copies from it).
  ['packages/core/src/semantic.js', 'packages/mcp/semantic.js'],
])
const check = process.argv.includes('--check')
const drifted = []

for (const [from, to] of pairs) {
  const source = readFileSync(join(repo, from))
  const target = join(repo, to)
  if (existsSync(target) && readFileSync(target).equals(source)) continue
  if (check) drifted.push(`${to} differs from ${from}`)
  else {
    writeFileSync(target, source)
    console.log(`synced ${from} -> ${to}`)
  }
}

if (drifted.length) {
  console.error('Core copies are out of sync. Edit packages/core/src, then run: npm run sync-core')
  for (const line of drifted) console.error(`  ${line}`)
  process.exit(1)
}
if (check) console.log('core copies in sync')
