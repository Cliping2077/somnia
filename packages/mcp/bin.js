#!/usr/bin/env node
import { createMcpServer, serveStdio } from './index.js'
import { resolveSomniaDir } from './core.js'

const argv = process.argv.slice(2)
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
