#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { createMcpServer, serveStdio } from './index.js'
import { resolveSomniaDir } from './core.js'

const argv = process.argv.slice(2)
if (argv.includes('--version') || argv.includes('-v')) {
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  console.log(version)
  process.exit(0)
}
if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: somnia [--dir <memory-dir>] [--host <id>] [--workspace <scope>] [--provider env] [--sampling]

Starts the Somnia memory MCP server on stdio. Add it to an MCP client as:
  { "command": "npx", "args": ["-y", "@cliping2077/somnia"] }`)
  process.exit(0)
}
const opt = (flag, fallback) => {
  const i = argv.indexOf(flag)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

const dir = resolveSomniaDir(opt('--dir', undefined))
const host = opt('--host', process.env.SOMNIA_HOST || 'mcp')
const provider = opt('--provider')
if (argv.includes('--provider') && provider !== 'env') {
  console.error('Use --provider env to explicitly enable a configured model provider.')
  process.exit(1)
}
const server = createMcpServer({
  dir, host,
  scope: opt('--workspace'),
  allowProvider: provider === 'env',
  allowSampling: argv.includes('--sampling'),
})
serveStdio(server)
