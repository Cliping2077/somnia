#!/usr/bin/env node
// Large public benchmarks are downloaded, never committed (GitHub rejects files over 100 MB).
// The verification suites in this repository run without them; the dataset-backed evals skip.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl'
const wanted = [
  {
    file: join(root, 'eval', 'locomo10.json'),
    url: 'https://raw.githubusercontent.com/snap-research/locomo/3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376/data/locomo10.json',
    gitBlobSha1: 'd95b872480b413d935821fdc3c84f8a8f5f29e73',
    note: 'LoCoMo (ACL 2024), snap-research/locomo',
  },
  {
    file: join(root, 'eval', 'longmemeval_s.json'),
    url: 'https://huggingface.co/datasets/xiaowu0162/longmemeval/resolve/main/longmemeval_s',
    note: 'LongMemEval-S, xiaowu0162/longmemeval (MIT)',
  },
]

const shouldDownload = process.argv.includes('--download')

async function downloadItem(item) {
  console.log('downloading ' + item.file + ' ...')
  const response = await fetch(item.url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${item.url}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (item.gitBlobSha1) {
    const sha1 = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
    if (sha1 !== item.gitBlobSha1) throw new Error(`SHA-1 mismatch for ${item.file}`)
  }
  mkdirSync(dirname(item.file), { recursive: true })
  writeFileSync(item.file, bytes)
  console.log('saved       ' + item.file + ` (${(bytes.length / 1048576).toFixed(2)} MB)`)
}

let missing = 0
for (const item of wanted) {
  if (existsSync(item.file)) {
    console.log('present  ' + item.file)
  } else if (shouldDownload) {
    await downloadItem(item)
  } else {
    missing += 1
    console.log('missing  ' + item.file)
    console.log('         ' + curlBin + ' -L -o "' + item.file + '" "' + item.url + '"')
    console.log('         (or run: node eval/fetch-datasets.mjs --download)')
    console.log('         source: ' + item.note)
  }
}
if (missing > 0) {
  console.log('\n' + missing + ' dataset(s) missing: dataset-backed evals will skip, everything else still runs.')
} else {
  console.log('\nall datasets present')
}
