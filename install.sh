#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"

if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; then
  echo "Somnia needs Node.js 22 or later. / Somnia 需要 Node.js 22 或更高版本。" >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  set -- setup
else
  set -- install "$@"
fi

if node "$DIR/bin/somnia.mjs" "$@"; then
  echo "Somnia command finished. / Somnia 命令已完成。"
else
  result=$?
  echo "Somnia setup failed. Review the error above. / Somnia 安装未成功，请查看上方错误。" >&2
  exit "$result"
fi
