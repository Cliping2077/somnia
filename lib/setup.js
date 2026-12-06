import { detectHosts, installHosts } from './installer.js'

/** Plain-language data notice shown after an install, so nobody learns about model calls from the README alone. */
export function privacyNotice(hostIds = [], locale) {
  const zh = /^zh/i.test(locale || Intl.DateTimeFormat().resolvedOptions().locale)
  const text = (en, zhText) => zh ? zhText : en
  const dsh = hostIds.includes('dsh')
  const lines = [
    text('Privacy: Somnia keeps memories in a folder on this computer and has no server of its own.',
      '隐私说明：Somnia 把记忆保存在这台电脑的文件夹里，自己没有服务器。'),
  ]
  if (dsh) {
    lines.push(text('DeepSeek Harness consolidates with the model you selected in Harness. If that is a remote provider, selected excerpts and memories are sent to it.',
      'DeepSeek Harness 使用你在 Harness 里选定的模型来整理记忆。如果那是远程服务商，选中的片段和记忆会发送给它。'))
  } else {
    lines.push(text('By default nothing is sent to any model.', '默认不会向任何模型发送数据。'))
  }
  lines.push(text((dsh ? 'For other clients a model' : 'A model') + ' is used only if you turn one on: `--provider env` sends selected conversation excerpts and existing memories to the provider behind the API key you set, and `--sampling` asks your client\'s own model.',
    (dsh ? '其他客户端' : '') + '只有在你主动开启时才会用模型：`--provider env` 会把选中的对话片段和现有记忆发送给你所设 API 密钥对应的服务商，`--sampling` 会请求你所用客户端自己的模型。'))
  return lines
}

export async function setupClient({ ask, print = console.log, locale, ...options }) {
  const zh = /^zh/i.test(locale || Intl.DateTimeFormat().resolvedOptions().locale)
  const text = (en, zhText) => zh ? zhText : en
  const hosts = detectHosts(options)
  const available = hosts.filter((host) => host.detected || host.installed || host.managed)
  let choices = available.length ? available : hosts
  let showAll = available.length === 0 || available.length === hosts.length
  let selected
  while (!selected) {
    print(showAll ? text('Supported clients', '支持的客户端') : text('Detected clients', '本机检测到的客户端'))
    choices.forEach((host, index) => print(`${index + 1}. ${host.name}`))
    if (!showAll) print(text('A. Show all supported clients', 'A. 显示全部支持的客户端'))
    const answer = (await ask(text('Choose a client, or press Enter to exit: ', '选择客户端，直接回车退出：')))?.trim().toLowerCase()
    if (!answer) return
    if (!showAll && answer === 'a') {
      choices = hosts
      showAll = true
      continue
    }
    selected = /^[1-9]\d*$/.test(answer) ? choices[Number(answer) - 1] : undefined
    if (!selected) print(text('Choose one of the listed numbers.', '请输入列表中的序号。'))
  }

  const args = { ...options, targets: [selected.id] }
  const { plan } = installHosts({ ...args, dryRun: true })
  print(text('Files that would change', '将改动的文件'))
  for (const file of plan.files) print(`  ${file}`)
  const answer = await ask(text(`Install for ${selected.name}? [y/N] `, `为 ${selected.name} 安装？[y/N] `))
  if (!/^y(?:es)?$/i.test(answer?.trim() || '')) return
  return installHosts(args)
}
