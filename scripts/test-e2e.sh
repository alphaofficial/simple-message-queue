#!/usr/bin/env bash
set -euo pipefail

# Unified E2E test runner for Simple Message Queue across all storage backends.
# Usage: ./scripts/test-e2e.sh [memory|sqlite|postgres|scylla|all]

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${SMQ_BIN:-$ROOT_DIR/bin/smq}"
TARGETS="${1:-all}"
PORT_BASE="${SMQ_E2E_PORT:-18080}"

if [[ ! -x "$BIN" ]]; then
  echo "Building $BIN..."
  (cd "$ROOT_DIR" && blood build --release smq_server.main -o "$BIN")
fi

if [[ ! -d "$ROOT_DIR/integration/node_modules" ]]; then
  echo "Installing integration test dependencies..."
  (cd "$ROOT_DIR/integration" && npm ci --no-audit --no-fund)
fi

SMQ_PID=""
DOCKER_CONTAINERS=()

cleanup() {
  if [[ -n "$SMQ_PID" ]]; then
    kill "$SMQ_PID" 2>/dev/null || true
    wait "$SMQ_PID" 2>/dev/null || true
    SMQ_PID=""
  fi
  for c in "${DOCKER_CONTAINERS[@]:-}"; do
    [[ -n "$c" ]] && docker rm -f "$c" >/dev/null 2>&1 || true
  done
  DOCKER_CONTAINERS=()
}
trap cleanup EXIT

wait_for_health() {
  local url="$1"
  for _ in $(seq 1 60); do
    if curl --noproxy '*' -fsS --max-time 2 "$url/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.25
  done
  echo "ERROR: SMQ did not become healthy at $url" >&2
  return 1
}

run_backend() {
  local backend="$1"
  local port="$2"
  local url="http://127.0.0.1:${port}"
  local tmp_db=""

  echo ""
  echo "============================================================"
  echo "  E2E SUITE: STORAGE_ADAPTER=${backend} (${url})"
  echo "============================================================"

  case "$backend" in
    memory)
      PORT="$port" BASE_URL="$url" STORAGE_ADAPTER="memory" \
        ADMIN_USERNAME="test-access-key" ADMIN_PASSWORD="test-secret-key" SMQ_AUTH_MODE="auto" \
        "$BIN" >/tmp/smq-e2e-memory.log 2>&1 &
      SMQ_PID=$!
      ;;
    sqlite)
      tmp_db="$(mktemp -t smq-e2e-XXXXXX).db"
      PORT="$port" BASE_URL="$url" STORAGE_ADAPTER="sqlite" SQLITE_DB_PATH="$tmp_db" \
        ADMIN_USERNAME="test-access-key" ADMIN_PASSWORD="test-secret-key" SMQ_AUTH_MODE="auto" \
        "$BIN" >/tmp/smq-e2e-sqlite.log 2>&1 &
      SMQ_PID=$!
      ;;
    postgres)
      local pg_url="${SMQ_E2E_PG_URL:-}"
      if [[ -z "$pg_url" ]]; then
        local pg_name="smq-e2e-pg-$$"
        docker run -d --rm --name "$pg_name" \
          -e POSTGRES_USER=smq -e POSTGRES_PASSWORD=smq -e POSTGRES_DB=smq_test \
          -p 15432:5432 postgres:17-alpine >/dev/null
        DOCKER_CONTAINERS+=("$pg_name")
        for _ in $(seq 1 60); do
          if docker exec "$pg_name" psql -h 127.0.0.1 -U smq -d smq_test -c "SELECT 1" >/dev/null 2>&1; then
            sleep 0.5
            if docker exec "$pg_name" psql -h 127.0.0.1 -U smq -d smq_test -c "SELECT 1" >/dev/null 2>&1; then
              break
            fi
          fi
          sleep 0.25
        done
        pg_url="postgres://smq:smq@127.0.0.1:15432/smq_test?sslmode=disable"
      fi
      PORT="$port" BASE_URL="$url" STORAGE_ADAPTER="postgres" DATABASE_URL="$pg_url" \
        ADMIN_USERNAME="test-access-key" ADMIN_PASSWORD="test-secret-key" SMQ_AUTH_MODE="auto" \
        "$BIN" >/tmp/smq-e2e-postgres.log 2>&1 &
      SMQ_PID=$!
      ;;
    scylla)
      local ddb_url="${SMQ_E2E_SCYLLA_URL:-}"
      if [[ -z "$ddb_url" ]]; then
        local ddb_name="smq-e2e-ddb-$$"
        # Use lightweight DynamoDB Local (Alternator wire-compatible) for fast CI/local runs
        docker run -d --rm --name "$ddb_name" \
          -p 18000:8000 amazon/dynamodb-local:latest -jar DynamoDBLocal.jar -inMemory -sharedDb >/dev/null
        DOCKER_CONTAINERS+=("$ddb_name")
        for _ in $(seq 1 60); do
          if curl --noproxy '*' -sS --max-time 1 http://127.0.0.1:18000/ >/dev/null 2>&1; then break; fi
          sleep 0.25
        done
        ddb_url="http://127.0.0.1:18000"
      fi
      PORT="$port" BASE_URL="$url" STORAGE_ADAPTER="scylla" SCYLLA_ENDPOINT="$ddb_url" \
        SCYLLA_ACCESS_KEY="test" SCYLLA_SECRET_KEY="test" SCYLLA_REGION="us-east-1" \
        ADMIN_USERNAME="test-access-key" ADMIN_PASSWORD="test-secret-key" SMQ_AUTH_MODE="auto" \
        "$BIN" >/tmp/smq-e2e-scylla.log 2>&1 &
      SMQ_PID=$!
      ;;
    *)
      echo "Unknown backend: $backend (expected memory|sqlite|postgres|scylla|all)" >&2
      exit 1
      ;;
  esac

  if ! wait_for_health "$url"; then
    cat "/tmp/smq-e2e-${backend}.log" >&2 || true
    exit 1
  fi

  local status=0
  (cd "$ROOT_DIR/integration" && AWS_REGION=us-east-1 SMQ_TEST_URL="$url" npx jest --runInBand) || status=$?

  kill "$SMQ_PID" 2>/dev/null || true
  wait "$SMQ_PID" 2>/dev/null || true
  SMQ_PID=""
  [[ -n "$tmp_db" ]] && rm -f "$tmp_db" "${tmp_db}-wal" "${tmp_db}-shm" || true

  if [[ "$status" -ne 0 ]]; then
    echo "FAILED on backend=${backend} (log: /tmp/smq-e2e-${backend}.log)" >&2
    tail -n 40 "/tmp/smq-e2e-${backend}.log" >&2 || true
    exit "$status"
  fi
}

if [[ "$TARGETS" == "all" ]]; then
  PIDS=()
  BACKENDS=(memory sqlite postgres scylla)
  LOG_DIR="$(mktemp -d -t smq-e2e-logs-XXXXXX)"
  for i in "${!BACKENDS[@]}"; do
    b="${BACKENDS[$i]}"
    (
      run_backend "$b" "$((PORT_BASE + i))"
    ) >"$LOG_DIR/${b}.out" 2>&1 &
    PIDS+=($!)
  done

  FAILED=0
  for i in "${!BACKENDS[@]}"; do
    b="${BACKENDS[$i]}"
    if wait "${PIDS[$i]}"; then
      echo "✓ E2E passed: ${b}"
    else
      echo "✗ E2E FAILED: ${b}" >&2
      cat "$LOG_DIR/${b}.out" >&2 || true
      FAILED=1
    fi
  done
  rm -rf "$LOG_DIR"
  if [[ "$FAILED" -ne 0 ]]; then
    exit 1
  fi
else
  run_backend "$TARGETS" "$PORT_BASE"
fi

echo ""
echo "ALL REQUESTED E2E BACKENDS PASSED (${TARGETS})"
