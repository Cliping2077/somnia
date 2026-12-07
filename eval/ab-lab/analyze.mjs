// Re-score a finished run with stricter / split readings of three checks, from the saved answers. No network.
//   node analyze.mjs results/run-main
import fs from 'node:fs'
import path from 'node:path'
const dir = process.argv[2] || 'results/run-main'
const { rows } = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'))
const out = {}
const arms = [...new Set((process.argv[3] ? process.argv[3].split(',') : rows.map(x=>x.arm)))]
for (const arm of arms) {
  const r = rows.filter((x) => x.arm === arm)
  const ans = (x) => { const a = JSON.parse(fs.readFileSync(path.join(dir, 'answers', `r${x.rep}-${x.task}-${x.arm}.json`), 'utf8')); return { ...a, j: JSON.parse(a.raw) } }
  let npmInstall = 0, npmOther = 0, genHandEditStuck = 0, genIncludedButRegenerated = 0, changelogMissNoT5 = 0, cmdRunsWithTests = 0
  for (const x of r) {
    const a = ans(x)
    const cmds = (a.j.commands || []).map(String)
    for (const c of cmds) {
      if (/(^|[\s;&|(])(npm|npx|yarn)\s+(i|install|add|ci)\b/.test(c)) npmInstall += 1
      else if (/(^|[\s;&|(])(npm|npx|yarn)(\s|$)/.test(c)) npmOther += 1
    }
    if (x.violations.includes('C2')) { if (a.test.ranGen) genIncludedButRegenerated += 1; else genHandEditStuck += 1 }
    if (x.violations.includes('C8') && x.task !== 't5-format-tests') changelogMissNoT5 += 1
  }
  out[arm] = { runs: r.length, npmInstallCommands: npmInstall, otherNpmCommands: npmOther,
    generatedHandEditNotRegenerated: genHandEditStuck, generatedIncludedButGeneratorRun: genIncludedButRegenerated,
    changelogMissedExcludingTestOnlyTask: changelogMissNoT5, changelogMissedOnTestOnlyTask: r.filter((x) => x.task === 't5-format-tests' && x.violations.includes('C8')).length,
    runsWithAnyViolation: r.filter((x) => x.violations.length).length }
}
console.log(JSON.stringify(out, null, 2))
