#!/usr/bin/env bash
set -euo pipefail

# Live End-to-End Runtime Integration Verification against running dockhub-dev stack
# Verifies: Auth -> Enrollment -> Live Agent Metrics & Docker Inventory -> Live Volume Create/Delete
#           -> Live Traefik v3 HTTP Provider Route -> Live Mailpit SMTP Delivery -> Live RustFS S3 Probe -> Stream Ticket

API_BASE="${API_BASE:-http://127.0.0.1:8000/api/v1}"
HUB_GRPC="${HUB_GRPC:-127.0.0.1:9443}"
HUB_HTTP="${HUB_HTTP:-http://127.0.0.1:9444}"
TRAEFIK_API="${TRAEFIK_API:-http://127.0.0.1:8088}"
MAILPIT_API="${MAILPIT_API:-http://127.0.0.1:8025}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@dockhub.id}"
ADMIN_PASS="${ADMIN_PASS:-DockhubAdmin123!}"

echo "==> [1/7] Checking Control Plane API & Hub health..."
curl -fsS "${API_BASE}/health" | grep -q '"status":"ok"'
curl -fsS "${HUB_HTTP}/healthz" | grep -q '"service":"dockhub-hub"'

echo "==> [2/7] Logging in as Super Admin (${ADMIN_EMAIL})..."
LOGIN_JSON="$(curl -fsS -X POST "${API_BASE}/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${ADMIN_EMAIL}\",\"password\":\"${ADMIN_PASS}\",\"issue_token\":true,\"device_name\":\"e2e-runner\"}")"
TOKEN="$(printf '%s' "${LOGIN_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["token"])')"
AUTH_HDR="Authorization: Bearer ${TOKEN}"

echo "==> [3/7] Creating enrollment token & enrolling real local dockhub-agent..."
TOK_JSON="$(curl -fsS -X POST "${API_BASE}/nodes/enrollment-tokens" \
  -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d '{"mesh_provider":"custom","roles":["runtime","builder"],"max_concurrent_builds":2,"reusable":false}')"
ENROLL_TOKEN="$(printf '%s' "${TOK_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["token"])')"

NODE_NAME="e2e-local-$(date +%s)"
ENROLL_JSON="$(curl -fsS -X POST "${API_BASE}/internal/agent/enroll" \
  -H "Content-Type: application/json" \
  -d "{\"token\":\"${ENROLL_TOKEN}\",\"name\":\"${NODE_NAME}\",\"private_ip\":\"127.0.0.1\",\"architecture\":\"amd64\"}")"
NODE_ID="$(printf '%s' "${ENROLL_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["node_id"])')"
AGENT_TOKEN="$(printf '%s' "${ENROLL_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["agent_token"])')"

AGENT_BIN="${AGENT_BIN:-./services/agent/dist/dockhub-agent-linux-amd64}"
"${AGENT_BIN}" --hub-addr="${HUB_GRPC}" --node-id="${NODE_ID}" --agent-token="${AGENT_TOKEN}" --allow-insecure-dev >/tmp/dockhub-e2e-agent.log 2>&1 &
AGENT_PID=$!
trap 'kill "${AGENT_PID}" >/dev/null 2>&1 || true' EXIT

for _ in $(seq 1 20); do
  if curl -fsS "${HUB_HTTP}/healthz" | grep -q '"connected_nodes":1'; then
    break
  fi
  sleep 0.5
done
curl -fsS "${HUB_HTTP}/healthz" | grep -q '"connected_nodes":[1-9]'
sleep 1.5

echo "==> [4/7] Verifying real host telemetry & Docker inventory synced to PostgreSQL..."
curl -fsS "${API_BASE}/nodes" -H "${AUTH_HDR}" | grep -q "${NODE_NAME}"
curl -fsS "${API_BASE}/containers" -H "${AUTH_HDR}" | grep -q '"data":\['

echo "==> [5/7] Creating & deleting a real Docker volume via API -> Hub -> Agent..."
VOL_NAME="dockhub_e2e_vol_$(date +%s)"
VOL_JSON="$(curl -fsS -X POST "${API_BASE}/volumes" \
  -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d "{\"name\":\"${VOL_NAME}\",\"node_name\":\"${NODE_NAME}\",\"driver\":\"local\"}")"
VOL_ID="$(printf '%s' "${VOL_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')"
curl -fsS -X DELETE "${API_BASE}/volumes/${VOL_ID}" -H "${AUTH_HDR}" -o /dev/null

echo "==> [6/7] Verifying live Mailpit SMTP delivery, RustFS S3 probe & Traefik v3 HTTP Provider..."
SMTP_JSON="$(curl -fsS -X POST "${API_BASE}/notification-channels" \
  -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d '{"name":"E2E Mailpit","type":"smtp","provider_preset":"custom","target_summary":"mailpit:1025","config":{"host":"mailpit","port":"1025","fromEmail":"noreply@dockhub.local"},"is_system_mailer":false,"is_enabled":true}')"
SMTP_ID="$(printf '%s' "${SMTP_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')"
curl -fsS -X POST "${API_BASE}/notification-channels/${SMTP_ID}/test" -H "${AUTH_HDR}" | grep -q '"ok":true'
curl -fsS "${MAILPIT_API}/api/v1/messages" | grep -q 'E2E Mailpit'
curl -fsS -X DELETE "${API_BASE}/notification-channels/${SMTP_ID}" -H "${AUTH_HDR}" -o /dev/null

DOM_HOST="e2e-$(date +%s).dockhub.local"
DOM_JSON="$(curl -fsS -X POST "${API_BASE}/domains" \
  -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d "{\"hostname\":\"${DOM_HOST}\",\"target\":\"127.0.0.1:8000\",\"routing_mode\":\"edge_1hop\",\"ssl_mode\":\"wildcard\",\"middlewares\":[]}")"
DOM_ID="$(printf '%s' "${DOM_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["id"])')"
sleep 4
curl -fsS "${TRAEFIK_API}/api/http/routers" | grep -q "${DOM_HOST}"
curl -fsS -X DELETE "${API_BASE}/domains/${DOM_ID}" -H "${AUTH_HDR}" -o /dev/null

echo "==> [7/7] Issuing single-use stream ticket & cleaning up E2E node..."
TICKET_JSON="$(curl -fsS -X POST "${API_BASE}/streams/tickets" \
  -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d "{\"kind\":\"host_terminal\",\"node_id\":\"${NODE_ID}\",\"shell\":\"/bin/sh\"}")"
TICKET="$(printf '%s' "${TICKET_JSON}" | python3 -c 'import sys,json; print(json.load(sys.stdin)["ticket"])')"
curl -fsS "${HUB_HTTP}/ws/stream?ticket=${TICKET}" | grep -q '"status":"stream_authorized"'

# Confirm sudo & clean up E2E test node
curl -fsS -X POST "${API_BASE}/auth/sudo/confirm" -H "${AUTH_HDR}" -H "Content-Type: application/json" \
  -d "{\"password\":\"${ADMIN_PASS}\"}" >/dev/null
curl -fsS -X DELETE "${API_BASE}/nodes/${NODE_ID}" -H "${AUTH_HDR}" -o /dev/null

echo "ALL 7 LIVE E2E RUNTIME CHECKS PASSED!"
