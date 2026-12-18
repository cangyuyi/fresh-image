#!/bin/zsh
cd "${0:A:h}" || exit 1
url=http://127.0.0.1:4786
if /usr/bin/curl -fsS --max-time 2 "$url/api/jobs" >/dev/null 2>&1; then
  open "$url"
  exit
fi
if [[ ! -f .env ]]; then
  echo '首次启动请先将 .env.example 复制为 .env，填入 FRIMODEL_KEY 后再打开。'
  exit 1
fi
runtime='/Applications/ChatGPT.app/Contents/Resources/node'
if [[ ! -x "$runtime" ]]; then runtime=$(command -v node); fi
if [[ ! -x "$runtime" ]]; then echo "请安装 Node.js 24 后再试"; exit 1; fi
( for attempt in {1..30}; do
    sleep 0.3
    if /usr/bin/curl -fsS --max-time 1 "$url/api/jobs" >/dev/null 2>&1; then open "$url"; break; fi
  done ) &
echo '使用期间请保持窗口打开。按 Control + C 可停止服务。'
exec "$runtime" server.mjs
