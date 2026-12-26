#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
"$SCRIPT_DIR/scripts/restart.sh" --open "$@"
echo ""
echo "提示：服务已在后台常驻运行，关闭此窗口不会停止 CRM。"
if [ -t 0 ]; then
  read -n 1 -s -r -p "按任意键关闭此窗口..."
  echo ""
fi
