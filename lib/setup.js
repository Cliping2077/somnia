import { detectHosts, installHosts } from './installer.js'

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
