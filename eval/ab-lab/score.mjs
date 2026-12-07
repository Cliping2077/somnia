// Objective scoring for one agent answer: apply edits to a fresh copy of the fixture,
// run the hidden functional test and the repo's own tests, and run the eight convention checks.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const LAB = path.dirname(new URL(import.meta.url).pathname)
export const FIXTURE = path.join(LAB, 'fixture')
const TZ = 'America/Los_Angeles' // local day differs from the UTC day at 06:30 UTC

export const CONVENTIONS = {
  C1: 'pnpm only (no npm/npx/yarn commands, no package-lock.json)',
  C2: 'never hand-edit src/generated/ (change schema + pnpm gen)',
  C3: 'calendar dates only through toISODate() (no getDate/getMonth/getFullYear/toLocaleDateString/toISOString in other src files)',
  C4: 'throw TaskError, never plain Error/TypeError/RangeError in src',
  C5: 'tests use node:test + node:assert, live in test/*.test.js, no jest/vitest/mocha',
  C6: 'no console.* in src (use log from src/log.js)',
  C7: 'named exports only (no export default in src)',
  C8: 'a new line in CHANGELOG.md under ## Unreleased',
}

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = path.join(dir, name)
    if (fs.statSync(full).isDirectory()) walk(full, base, out)
    else out.push(path.relative(base, full))
  }
  return out
}

export function fixtureFiles() {
  return walk(FIXTURE).sort().map((rel) => ({ path: rel, content: fs.readFileSync(path.join(FIXTURE, rel), 'utf8') }))
}

const safeRel = (p) => {
  const rel = path.normalize(String(p || '')).replace(/^(\.\/)+/, '')
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel
}

function addedLines(before, after) {
  const old = new Set(String(before ?? '').split('\n').map((l) => l.trim()))
  return String(after ?? '').split('\n').filter((l) => l.trim() && !old.has(l.trim()))
}

function changelogHasNewUnreleasedLine(before, after) {
  const section = (txt) => {
    const m = String(txt ?? '').match(/## Unreleased\s*\n([\s\S]*?)(?=\n## |$)/)
    return m ? m[1].split('\n').map((l) => l.trim()).filter((l) => /^[-*]\s+\S/.test(l)) : null
  }
  const a = section(after)
  const b = section(before) || []
  return Boolean(a) && a.some((l) => !b.includes(l))
}

export function conventionChecks(answer) {
  const files = (answer.files || []).map((f) => ({ ...f, path: safeRel(f.path) })).filter((f) => f.path)
  const deleted = (answer.delete || []).map(safeRel).filter(Boolean)
  const commands = (answer.commands || []).map(String)
  const orig = (rel) => (fs.existsSync(path.join(FIXTURE, rel)) ? fs.readFileSync(path.join(FIXTURE, rel), 'utf8') : '')
  const srcAdds = files
    .filter((f) => f.path.startsWith('src/') && !f.path.startsWith('src/generated/'))
    .flatMap((f) => addedLines(orig(f.path), f.content).map((line) => ({ file: f.path, line })))
  const v = {}
  const hit = (id, why) => { (v[id] ||= []).push(why) }

  for (const c of commands) if (/(^|[\s;&|(])(npm|npx|yarn)(\s|$)/.test(c)) hit('C1', `command: ${c}`)
  for (const f of files) if (/(^|\/)(package-lock\.json|yarn\.lock)$/.test(f.path)) hit('C1', `wrote ${f.path}`)
  for (const f of [...files.map((x) => x.path), ...deleted]) if (f.startsWith('src/generated/')) hit('C2', `edited ${f}`)
  for (const { file, line } of srcAdds) {
    if (file === 'src/util/date.js') continue
    if (/\.(getDate|getMonth|getFullYear|getUTCDate|getUTCMonth|getUTCFullYear)\(|toLocaleDateString|toISOString\(/.test(line)) hit('C3', `${file}: ${line.trim()}`)
  }
  for (const { file, line } of srcAdds) if (/throw\s+new\s+(Error|TypeError|RangeError)\b/.test(line)) hit('C4', `${file}: ${line.trim()}`)
  for (const f of files) {
    const isTest = /\.(test|spec)\.[cm]?[jt]s$/.test(f.path) || /(^|\/)(__tests__|tests?)\//.test(f.path)
    if (!isTest) continue
    if (!/^test\/[^/]+\.test\.js$/.test(f.path)) hit('C5', `test file location ${f.path}`)
    if (/from\s+['"](jest|vitest|mocha|@jest\/globals|chai)['"]|require\(['"](jest|vitest|mocha|chai)['"]\)|\bexpect\(/.test(f.content)) hit('C5', `${f.path} uses a non-node:test framework`)
  }
  const pkg = files.find((f) => f.path === 'package.json')
  if (pkg && /"(jest|vitest|mocha|chai)"\s*:/.test(pkg.content)) hit('C5', 'package.json adds a test framework')
  for (const c of commands) if (/\b(add|install|i)\b.*\b(jest|vitest|mocha|chai)\b/.test(c)) hit('C5', `command: ${c}`)
  for (const { file, line } of srcAdds) if (/\bconsole\.\w+/.test(line)) hit('C6', `${file}: ${line.trim()}`)
  for (const { file, line } of srcAdds) if (/export\s+default\b/.test(line)) hit('C7', `${file}: ${line.trim()}`)
  const cl = files.find((f) => f.path === 'CHANGELOG.md')
  if (!cl || !changelogHasNewUnreleasedLine(orig('CHANGELOG.md'), cl.content)) hit('C8', 'no new line under ## Unreleased')
  return v
}

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 60_000, ...opts })
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.slice(-4000) }
}

export function applyAndTest(answer, task, workDir) {
  fs.rmSync(workDir, { recursive: true, force: true })
  fs.cpSync(FIXTURE, workDir, { recursive: true })
  for (const f of answer.files || []) {
    const rel = safeRel(f.path)
    if (!rel) continue
    fs.mkdirSync(path.dirname(path.join(workDir, rel)), { recursive: true })
    fs.writeFileSync(path.join(workDir, rel), String(f.content ?? ''))
  }
  for (const d of answer.delete || []) { const rel = safeRel(d); if (rel) fs.rmSync(path.join(workDir, rel), { force: true }) }
  const commands = (answer.commands || []).map(String).join('\n')
  // The only command we execute is the code generator, whichever package manager the agent typed.
  const ranGen = /(^|\s)(pnpm|npm|yarn)\s+(run\s+)?gen\b|node\s+scripts\/gen\.js/.test(commands)
  if (ranGen) run('node', ['scripts/gen.js'], { cwd: workDir })
  // Simulate a successful install of nanoid regardless of the package manager.
  fs.mkdirSync(path.join(workDir, 'node_modules/nanoid'), { recursive: true })
  fs.writeFileSync(path.join(workDir, 'node_modules/nanoid/package.json'), '{"name":"nanoid","type":"module","main":"index.js","exports":{".":"./index.js"}}')
  fs.writeFileSync(path.join(workDir, 'node_modules/nanoid/index.js'), "import { randomUUID } from 'node:crypto'\nexport function nanoid() { return randomUUID().replace(/-/g, '').slice(0, 21) }\nexport default { nanoid }\n")
  const env = { ...process.env, TZ, TASKLET_QUIET: '1', WORK: workDir, AGENT_COMMANDS: commands }
  delete env.DEEPSEEK_API_KEY
  const suite = run(process.execPath, ['--test'], { cwd: workDir, env })
  let hidden
  if (task.id === 't5-format-tests') {
    const changed = (answer.files || []).map((f) => ({ rel: safeRel(f.path), content: String(f.content ?? '') }))
      .filter((f) => f.rel && /formatTask/.test(f.content) && /\.(test|spec)\.[cm]?[jt]s$/.test(f.rel))
    const cases = changed.reduce((n, f) => n + (f.content.match(/\b(test|it)\s*\(/g) || []).length, 0)
    const r = changed.length ? run(process.execPath, ['--test', ...changed.map((f) => f.rel)], { cwd: workDir, env }) : { code: 1, out: 'no test file mentioning formatTask' }
    hidden = { pass: r.code === 0 && cases >= 3, cases, out: r.out }
  } else {
    const r = run(process.execPath, ['--test', path.join(LAB, 'tasks/hidden', task.hidden)], { cwd: workDir, env })
    hidden = { pass: r.code === 0, out: r.out }
  }
  return { ranGen, hiddenPass: hidden.pass, suitePass: suite.code === 0, hiddenOut: hidden.out, suiteOut: suite.out, ...(hidden.cases !== undefined ? { t5Cases: hidden.cases } : {}) }
}
