#!/bin/bash
set -euo pipefail

# 显式补齐 macOS 常见 PATH，确保 Finder 双击非交互 shell 也能找到 node/pnpm/brew/pg_isready
export PATH="$HOME/.local/bin:/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_DIR"

DO_BUILD=false
DO_OPEN=false
STOP_ONLY=false
PORT=3000

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build)
      DO_BUILD=true
      shift
      ;;
    --open)
      DO_OPEN=true
      shift
      ;;
    --stop)
      STOP_ONLY=true
      shift
      ;;
    --port)
      PORT="${2:-3000}"
      shift 2
      ;;
    -h|--help)
      echo "用法: bash scripts/restart.sh [--build] [--open] [--stop] [--port 3000]"
      exit 0
      ;;
    *)
      echo "未知参数: $1"
      echo "用法: bash scripts/restart.sh [--build] [--open] [--stop] [--port 3000]"
      exit 1
      ;;
  esac
done

mkdir -p "$PROJECT_DIR/data"
PID_FILE="$PROJECT_DIR/data/crm-server.pid"
LOG_FILE="$PROJECT_DIR/data/crm-server.log"

stop_existing() {
  local pids=()

  if [[ -f "$PID_FILE" ]]; then
    local file_pid
    file_pid="$(tr -d '[:space:]' < "$PID_FILE" || true)"
    if [[ "$file_pid" =~ ^[0-9]+$ ]] && kill -0 "$file_pid" 2>/dev/null; then
      pids+=("$file_pid")
    fi
  fi

  if command -v lsof >/dev/null 2>&1; then
    while IFS= read -r p; do
      if [[ "$p" =~ ^[0-9]+$ ]]; then
        local exists=false
        for existing in "${pids[@]:-}"; do
          if [[ "$existing" == "$p" ]]; then
            exists=true
            break
          fi
        done
        if [[ "$exists" == false ]]; then
          pids+=("$p")
        fi
      fi
    done < <(lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)
  fi

  if [[ ${#pids[@]} -gt 0 ]]; then
    echo "正在停止旧服务进程 (PID: ${pids[*]}) ..."
    for p in "${pids[@]}"; do
      kill -TERM "$p" 2>/dev/null || true
    done

    local i=0
    while [[ $i -lt 10 ]]; do
      local still_alive=false
      for p in "${pids[@]}"; do
        if kill -0 "$p" 2>/dev/null; then
          still_alive=true
          break
        fi
      done
      if [[ "$still_alive" == false ]]; then
        break
      fi
      sleep 0.5
      i=$((i + 1))
    done

    for p in "${pids[@]}"; do
      if kill -0 "$p" 2>/dev/null; then
        echo "进程 $p 未及时退出，执行强制结束..."
        kill -KILL "$p" 2>/dev/null || true
      fi
    done
  fi

  rm -f "$PID_FILE"
}

echo "=========================================="
echo "  智算盈 CRM · 一键启停工具"
echo "  目录: $PROJECT_DIR"
echo "=========================================="

stop_existing

if [[ "$STOP_ONLY" == true ]]; then
  echo "已停止端口 $PORT 上的 CRM 服务。"
  exit 0
fi

# 自动检查本地 PostgreSQL 17 服务
if [[ -f "$PROJECT_DIR/.env.local" ]] && grep -qE '^DATABASE_URL=.*(127\.0\.0\.1|localhost):5432' "$PROJECT_DIR/.env.local"; then
  if command -v pg_isready >/dev/null 2>&1; then
    if ! pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
      echo "检测到本地 PostgreSQL 17 未启动，尝试自动启动..."
      if command -v brew >/dev/null 2>&1; then
        brew services start postgresql@17 >/dev/null 2>&1 || true
      fi
      local_wait=0
      while [[ $local_wait -lt 20 ]]; do
        if pg_isready -h 127.0.0.1 -p 5432 >/dev/null 2>&1; then
          echo "PostgreSQL 17 已就绪。"
          break
        fi
        sleep 0.5
        local_wait=$((local_wait + 1))
      done
    else
      echo "PostgreSQL 17 运行正常。"
    fi
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "错误：未找到 node，请检查 Node.js 安装或 PATH 配置。"
  exit 1
fi

if ! command -v pnpm >/dev/null 2>&1; then
  echo "错误：未找到 pnpm，请先安装 pnpm。"
  exit 1
fi

if [[ "$DO_BUILD" == true ]] || [[ ! -f "$PROJECT_DIR/.next/BUILD_ID" ]]; then
  echo "正在构建生产版本 (pnpm build) ..."
  pnpm build
fi

echo "正在后台启动服务 (端口 $PORT) ..."
nohup pnpm exec next start -H 0.0.0.0 -p "$PORT" > "$LOG_FILE" 2>&1 < /dev/null &
SERVER_PID=$!
echo "$SERVER_PID" > "$PID_FILE"
disown "$SERVER_PID" 2>/dev/null || true

# 轮询健康检查（最多 20 秒）
READY=false
for _ in $(seq 1 40); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "错误：服务进程异常退出，最近日志如下："
    tail -n 30 "$LOG_FILE" 2>/dev/null || true
    rm -f "$PID_FILE"
    exit 1
  fi
  if curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/login" 2>/dev/null; then
    READY=true
    break
  fi
  sleep 0.5
done

if [[ "$READY" != true ]]; then
  echo "错误：服务启动超时（20 秒内未响应 /login），最近日志如下："
  tail -n 30 "$LOG_FILE" 2>/dev/null || true
  exit 1
fi

LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"

echo ""
echo "启动成功！"
echo "  本机访问:   http://localhost:${PORT}"
if [[ -n "$LAN_IP" ]]; then
  echo "  局域网访问: http://${LAN_IP}:${PORT}"
fi
echo "  进程 PID:   ${SERVER_PID}"
echo "  运行日志:   ${LOG_FILE}"
echo "=========================================="

if [[ "$DO_OPEN" == true ]]; then
  open "http://localhost:${PORT}" 2>/dev/null || true
fi
