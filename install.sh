#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; then
  echo "Somnia needs Node.js 22 or later. / Somnia 需要 Node.js 22 或更高版本。" >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  if [ ! -t 0 ]; then
    echo "Select one host. / 请选择一个客户端。 Usage: ./install.sh <host>" >&2
    exit 2
  fi
  echo "Select one host. / 请选择一个客户端。"
  echo "1) DeepSeek Harness   2) Claude   3) Codex"
  echo "4) Gemini / Antigravity   5) Cursor   6) Windsurf"
  echo "Enter to exit. / 直接回车退出。"
  read -r -p 'Host / 客户端 [1–6]: ' selection
  case "$selection" in
    1) set -- dsh ;;
    2) set -- claude ;;
    3) set -- codex ;;
    4) set -- gemini ;;
    5) set -- cursor ;;
    6) set -- windsurf ;;
    '') exit 0 ;;
    *) echo "Unknown host. / 无法识别所选客户端。" >&2; exit 2 ;;
  esac
fi

if node "$DIR/bin/somnia.mjs" install "$@"; then
  echo "Somnia command finished. / Somnia 命令已完成。"
else
  result=$?
  echo "Somnia setup failed. Review the error above. / Somnia 安装未成功，请查看上方错误。" >&2
  exit "$result"
fi
