#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { createMcpServer, serveStdio } from './index.js'
import { resolveSomniaDir } from './core.js'
import { describeEnvProvider } from './llm.js'
import { SEMANTIC_MODEL, downloadModel, modelDir, modelInstalled, semanticEnabled, setSemanticEnabled } from './semantic.js'

const argv = process.argv.slice(2)
if (argv.includes('--version') || argv.includes('-v')) {
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  console.log(version)
  process.exit(0)
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: somnia [--dir <memory-dir>] [--host <id>] [--workspace <scope>] [--provider env] [--sampling]
       somnia semantic on | off | status   (optional local semantic recall, ~31 MB one-time download)

Starts the Somnia memory MCP server on stdio. Add it to an MCP client as:
  { "command": "npx", "args": ["-y", "@cliping2077/somnia"] }`)
  process.exit(0)
}
const opt = (flag, fallback) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

// `somnia semantic on|off|status`: optional local semantic recall. MCP clients never pass this word first.
if (argv[0] === 'semantic') {
  const somniaDir = resolveSomniaDir(opt('--dir', undefined))
  const where = modelDir()
  const sub = argv[1] || 'status'
  try {
    if (sub === 'on') {
      console.log(`Somnia semantic recall uses ${SEMANTIC_MODEL.repo} (${SEMANTIC_MODEL.license}), a static embedding model.`)
      console.log(`One-time download: about 31 MB from huggingface.co into ${where}. Embedding runs locally; no memory text is sent anywhere.`)
      await downloadModel({ dir: where, log: (line) => console.log('  ' + line) })
      setSemanticEnabled(somniaDir, true)
      console.log('Semantic recall is on. Restart your MCP clients to use it. Turn it off any time with: somnia semantic off')
    } else if (sub === 'off') {
      setSemanticEnabled(somniaDir, false)
      console.log(`Semantic recall is off; Somnia uses keyword search only. The model files stay in ${where} (delete that folder to remove them).`)
    } else if (sub === 'status') {
      const enabled = semanticEnabled(somniaDir)
      const installed = modelInstalled(where)
      console.log(JSON.stringify({ enabled, modelInstalled: installed, active: enabled && installed, model: SEMANTIC_MODEL.repo, modelDir: where }, null, 2))
    } else {
      throw new Error('usage: somnia semantic on | off | status')
    }
    process.exit(0)
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}

const dir = resolveSomniaDir(opt('--dir', undefined))
const host = opt('--host', process.env.SOMNIA_HOST || 'mcp')
const provider = opt('--provider')
if (argv.includes('--provider') && provider !== 'env') {
  console.error('Use --provider env to explicitly enable a configured model provider.')
  process.exit(1)
}
// Stdout carries the protocol, so notices go to stderr.
if (provider === 'env') {
  const target = describeEnvProvider()
  console.error(target
    ? `Somnia privacy notice: consolidation will send selected conversation excerpts and existing memories to ${target}.`
    : 'Somnia: --provider env is set but no API key was found, so nothing will be sent to a model.')
}
if (argv.includes('--sampling')) {
  console.error("Somnia privacy notice: consolidation will send selected conversation excerpts and existing memories to your client's own model (MCP sampling).")
}
const server = createMcpServer({
  dir, host,
  scope: opt('--workspace'),
  allowProvider: provider === 'env',
  allowSampling: argv.includes('--sampling'),
})
serveStdio(server)
