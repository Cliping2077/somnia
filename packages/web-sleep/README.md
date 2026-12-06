# Somnia Web Sleep Indicator

[简体中文](#浏览器睡眠提示)

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Turn on **Developer mode**, select **Load unpacked**, and choose
   `packages/web-sleep` from the extracted Somnia preview ZIP.
3. Reload an already-open tab at ChatGPT, Claude, Gemini, or DeepSeek.

The extension adds an overlay after about 10 minutes of page inactivity. It
estimates activity from page events and visible elements, so changes to those
sites can affect placement and timing. The overlay has its own timer and can
appear without a Somnia client integration. It does not read from the local
memory store, send conversation data, or indicate that a consolidation ran.
Remove the extension in the browser’s extension manager.

## 浏览器睡眠提示

1. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
2. 开启「开发者模式」，选择「加载已解压的扩展程序」，再选中 Somnia 预览版解压目录里的 `packages/web-sleep`。
3. 刷新已经打开的 ChatGPT、Claude、Gemini 或 DeepSeek 网页。

网页空闲约 10 分钟后，扩展会显示一行睡眠提示。它通过页面事件和可见元素判断活动状态，网站改版可能影响提示的位置和时机。扩展独立计时，即使未接入 Somnia 也能显示。它不读取本地记忆库、不发送对话数据，也不代表后台已完成整理。可在浏览器的扩展管理页面移除。

MIT (Adapter) & MPL-2.0 (Core) · [LICENSE](LICENSE)
