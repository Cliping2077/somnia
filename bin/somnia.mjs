#!/usr/bin/env node
/**
 * Somnia CLI for setup, the Dream Journal, and local memory administration.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { createSomnia, resolveSomniaDir } from '../packages/core/src/somnia.js'
import { SEMANTIC_MODEL, downloadModel, modelDir, modelInstalled, semanticEnabled, semanticFor, setSemanticEnabled } from '../packages/core/src/semantic.js'
import { detectHosts, installHosts, uninstallHosts } from '../lib/installer.js'
import { startUiServer } from '../lib/ui-server.js'
import { createMcpServer, serveStdio } from '../packages/mcp/index.js'
import { createEnvGenerator, describeEnvProvider } from '../packages/mcp/llm.js'
import { privacyNotice, setupClient } from '../lib/setup.js'
import { migrateLegacyDsh } from '../lib/legacy-dsh-migration.js'

const argv = process.argv.slice(2)
const command = argv[0] || 'state'
const option = (name, fallback = undefined) => {
  const index = argv.indexOf(name)
  if (index < 0) return fallback
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`)
  return value
}
const hasFlag = (name) => argv.includes(name)
const targetHost = () => option('--host', argv[1]?.startsWith('-') ? undefined : argv[1])

const VERSION = '1.3.2'
const HELP_TEXT = `Somnia v${VERSION} — Sleep-stage memory & host-native sleep indicators for AI agents

Usage:
  somnia setup [--lang en|zh-CN]
  somnia install --host <host> [--dry-run] [--hooks] [--workspace <absolute path>]
  somnia uninstall --host <host> | --all
  somnia doctor
  somnia migrate-dsh [--apply|--rollback] [--source <path>] [--destination <path>]
  somnia ui [--port 0] [--no-open] [--lang en|zh-CN] [--provider env]
  somnia mcp [--host <name>] [--dir <path>] [--workspace <path>]
  somnia state | report | snapshots | restore <name>
  somnia list [--status foreground|background] [--host <host>]
  somnia search "<query>" [--host <host>]
  somnia semantic on | off | status   (optional local semantic recall; downloads a ~31 MB model on "on")
  somnia share <id> | unshare <id>
  somnia config [--minutes 10] [--host <host> --sharing smart|isolated|open] [--enable|--disable]
  somnia sync-rules --scope <project> [--out AGENTS.md|CLAUDE.md]
`

if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
  console.log(HELP_TEXT.trimEnd())
  process.exit(0)
}
if (argv.includes('--version') || argv.includes('-v') || argv[0] === 'version') {
  console.log(VERSION)
  process.exit(0)
}

try {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Somnia requires Node.js 22 or newer / Somnia 需要 Node.js 22 或更新版本。')
  const dir = resolveSomniaDir(option('--dir'))
  const somnia = createSomnia({ dir })
  switch (command) {
    case 'migrate-dsh': {
      if (hasFlag('--apply') && hasFlag('--rollback')) {
        throw new Error('Choose either --apply or --rollback. / 请选择迁移或回退。')
      }
      const mode = hasFlag('--apply') ? 'apply' : hasFlag('--rollback') ? 'rollback' : 'plan'
      const result = migrateLegacyDsh({ source: option('--source'), destination: option('--destination'), mode })
      console.log(JSON.stringify(result, null, 2))
      break
    }
    case 'setup': {
      if (!process.stdin.isTTY) throw new Error('Run setup in a terminal or use install --host. / 请在终端运行安装菜单，或用 install --host 指定客户端。')
      const prompt = createInterface({ input: process.stdin, output: process.stdout })
      try {
        const res = await setupClient({ ask: (label) => prompt.question(label), locale: option('--lang'), somniaDir: dir })
        for (const item of res?.installed || []) console.log(`✓ [${item.host}] installed / 已安装 → ${item.target}\n    ${item.note}`)
        if (res?.backupDir) console.log(`Settings backup / 配置备份 → ${res.backupDir}`)
        if (res?.installed?.length) for (const line of privacyNotice(res.installed.map((item) => item.host), option('--lang'))) console.log(line)
      } finally {
        prompt.close()
      }
      break
    }
    case 'mcp': {
      const host = option('--host', process.env.SOMNIA_HOST || 'mcp')
      const provider = option('--provider')
      if (provider && provider !== 'env') throw new Error('Use --provider env to explicitly enable a configured model provider.')
      const server = createMcpServer({
        dir, host,
        scope: option('--workspace'),
        allowProvider: provider === 'env',
        allowSampling: hasFlag('--sampling'),
      })
      serveStdio(server)
      break
    }
    case 'install':
    case 'init': {
      const host = targetHost()
      if (!host && process.stdin.isTTY && !hasFlag('--dry-run')) {
        const prompt = createInterface({ input: process.stdin, output: process.stdout })
        try {
          const res = await setupClient({ ask: (label) => prompt.question(label), locale: option('--lang'), somniaDir: dir })
          for (const item of res?.installed || []) console.log(`✓ [${item.host}] installed / 已安装 → ${item.target}\n    ${item.note}`)
          if (res?.backupDir) console.log(`Settings backup / 配置备份 → ${res.backupDir}`)
        } finally {
          prompt.close()
        }
        break
      }
      if (!host) throw new Error('Choose one client with --host. Run somnia doctor to list clients. / 请用 --host 指定一个客户端。')
      const dryRun = hasFlag('--dry-run')
      const res = installHosts({
        targets: [host], hooks: hasFlag('--hooks') ? true : undefined, dryRun,
        workspace: option('--workspace'), somniaDir: dir,
      })
      if (dryRun) {
        console.log(JSON.stringify(res.plan, null, 2))
        break
      }
      if (!res.installed.length) throw new Error('No client was installed / 未安装任何客户端。')
      for (const item of res.installed) console.log(`✓ [${item.host}] installed / 已安装 → ${item.target}\n    ${item.note}`)
      if (res.backupDir) console.log(`Settings backup / 配置备份 → ${res.backupDir}`)
      for (const line of privacyNotice(res.installed.map((item) => item.host), option('--lang'))) console.log(line)
      break
    }
    case 'uninstall': {
      const all = hasFlag('--all')
      const host = targetHost()
      const targets = host ? [host] : []
      if (!all && targets.length === 0) {
        throw new Error('usage: somnia uninstall <dsh|claude|codex|gemini|cursor|windsurf> | --all')
      }
      const res = uninstallHosts({ targets, all, somniaDir: dir })
      for (const item of res.removed) {
        console.log(`✓ [${item.host}] cleanly unhooked (${item.removed})`)
      }
      for (const file of res.preserved || []) console.log('Preserved / 已保留 → ' + JSON.stringify(file))
      if (res.backupDir) console.log(`Settings backup / 配置备份 → ${res.backupDir}`)
      for (const line of privacyNotice(res.installed.map((item) => item.host), option('--lang'))) console.log(line)
      console.log('Memory store preserved on disk at: ' + res.somniaDir)
      break
    }
    case 'doctor': {
      const hosts = detectHosts({ somniaDir: dir })
      const st = await somnia.action({ action: 'state' })
      console.log(`Somnia v${VERSION} · Node ${process.version}`)
      console.log(`Store: ${dir} (${st.entries} entries, ${st.episodes} episodes, idle=${st.idleMinutes}m)\n`)
      for (const h of hosts) {
        const hostCfg = somnia.hostConfig(h.id)
        const mark = h.managed ? '● managed   ' : h.installed ? '◐ configured' : h.detected ? '◐ detected  ' : '○ absent    '
        console.log(`${mark}  ${h.id.padEnd(9)} ${h.name.padEnd(28)} sharing=${hostCfg.sharing} (${h.reason})`)
      }
      break
    }
    case 'ui': {
      const port = Number(option('--port', '0')) || 0
      const openBrowser = !hasFlag('--no-open')
      // A model is used only when the user asks for it, exactly as with `somnia mcp --provider env`.
      const provider = option('--provider')
      if (provider && provider !== 'env') throw new Error('Use --provider env to explicitly enable a configured model provider.')
      const generate = provider === 'env' ? createEnvGenerator() : undefined
      if (provider === 'env' && !generate) throw new Error('--provider env needs an API key in the environment (SOMNIA_API_KEY, DEEPSEEK_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY).')
      const { url } = await startUiServer({ dir, port, openBrowser, locale: option('--lang'), generate, providerLabel: describeEnvProvider() || undefined })
      console.log(`Somnia Dream Journal running locally at ${url}\nPress Ctrl+C to close.`)
      console.log(generate
        ? `Privacy notice: Consolidate will send selected conversation excerpts and existing memories, for every connected client, to ${describeEnvProvider()}.`
        : 'No model provider is enabled: Consolidate only tidies existing memories and sends nothing anywhere. Add --provider env to use a configured provider.')
      break
    }
    case 'state':
      console.log(JSON.stringify(await somnia.action({ action: 'state' }), null, 2))
      break
    case 'list': {
      const entries = await somnia.action({
        action: 'list',
        status: option('--status'),
        host: option('--host'),
      })
      for (const entry of entries) {
        const hostTag = entry.originHost ? `@${entry.originHost}` : ''
        const visTag = entry.visibility === 'host-only' ? '🔒' : ''
        console.log(`${entry.status === 'foreground' ? '●' : '○'} [${entry.section}${hostTag}]${visTag} ${entry.text}  (${entry.id.slice(0, 8)})`)
      }
      console.log(`\n${entries.length} entries`)
      break
    }
    case 'search': {
      const query = option('--query') || argv.slice(1).find((value) => !value.startsWith('--'))
      if (!query) throw new Error('usage: somnia search "query" [--host <host>]')
      const semantic = semanticFor(dir, { onError: (error) => console.error(`Somnia: ${error.message}`) })
      const searcher = semantic ? createSomnia({ dir, semantic }) : somnia
      const entries = await searcher.action({ action: 'search', query, host: option('--host') })
      for (const entry of entries) console.log(`[${entry.section}${entry.originHost ? '@' + entry.originHost : ''}] ${entry.text}`)
      break
    }
    case 'semantic': {
      const sub = argv[1] || 'status'
      const where = modelDir()
      if (sub === 'on') {
        console.log(`Somnia semantic recall uses ${SEMANTIC_MODEL.repo} (${SEMANTIC_MODEL.license}), a static embedding model.`)
        console.log(`One-time download: about 31 MB from huggingface.co into ${where}. Embedding runs locally; no memory text is sent anywhere.`)
        await downloadModel({ dir: where, log: (line) => console.log('  ' + line) })
        setSemanticEnabled(dir, true)
        console.log('Semantic recall is on. Restart your MCP clients to use it. Turn it off any time with: somnia semantic off')
      } else if (sub === 'off') {
        setSemanticEnabled(dir, false)
        console.log(`Semantic recall is off; Somnia uses keyword search only. The model files stay in ${where} (delete that folder to remove them).`)
      } else if (sub === 'status') {
        const enabled = semanticEnabled(dir)
        const installed = modelInstalled(where)
        console.log(JSON.stringify({ enabled, modelInstalled: installed, model: SEMANTIC_MODEL.repo, revision: SEMANTIC_MODEL.revision, modelDir: where,
          active: enabled && installed, envOverride: process.env.SOMNIA_SEMANTIC ?? null }, null, 2))
      } else {
        throw new Error('usage: somnia semantic on | off | status')
      }
      break
    }
    case 'snapshots':
      console.log((await somnia.action({ action: 'snapshots' })).join('\n'))
      break
    case 'share':
    case 'unshare': {
      const id = argv[1]
      if (!id || id.startsWith('-')) throw new Error(`usage: somnia ${command} <id>`)
      const visibility = command === 'share' ? 'shared' : 'host-only'
      const result = await somnia.action({ action: 'edit', id, visibility })
      console.log(JSON.stringify(result, null, 2))
      break
    }
    case 'restore': {
      const name = option('--name') || argv[1]
      if (!name) throw new Error('usage: somnia restore <name>')
      console.log(JSON.stringify(await somnia.action({ action: 'restore', name }), null, 2))
      break
    }
    case 'report': {
      const file = path.join(dir, 'dream-report.md')
      console.log(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'no dream report yet')
      break
    }
    case 'sync-rules': {
      const outFile = option('--out', 'AGENTS.md')
      const scope = option('--scope')
      if (!scope?.trim() || scope.startsWith('--') || !['AGENTS.md', 'CLAUDE.md'].includes(outFile)) {
        throw new Error('usage: somnia sync-rules --scope project [--out AGENTS.md|CLAUDE.md]')
      }
      console.log(JSON.stringify(somnia.syncRules({ file: outFile, scope }), null, 2))
      break
    }
    case 'config': {
      const payload = { action: 'config' }
      if (hasFlag('--minutes')) payload.idleMinutes = Number(option('--minutes', '10'))
      if (hasFlag('--host')) payload.host = option('--host')
      if (hasFlag('--sharing')) payload.sharing = option('--sharing')
      if (hasFlag('--enable')) payload.enabled = true
      if (hasFlag('--disable')) payload.enabled = false
      if (payload.idleMinutes === undefined && !payload.host) payload.idleMinutes = 10
      console.log(JSON.stringify(await somnia.action(payload), null, 2))
      break
    }
    default:
      console.error(`unknown command "${command}"`)
      process.exit(1)
  }
} catch (error) {
  console.error(String(error.message || error))
  process.exit(1)
}
