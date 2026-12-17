#!/usr/bin/env bash
set -euo pipefail

# Dockhub Worker/Builder Agent Installer (`install-agent.sh`)
# Usage:
#   curl -fsSL https://<panel>/install-agent.sh | sudo bash -s -- \
#     --api-url=https://<panel> --hub-addr=<hub_mesh_ip:9443> --mesh=tailscale --token=<enrollment_token>

TOKEN=""
HUB_ADDR=""
API_URL=""
MESH_PROVIDER="tailscale"
NODE_NAME="$(hostname -s)"
PRIVATE_IP=""
MESH_IFACE=""
LOCAL_BINARY=""
ENROLLMENT_FILE=""

for arg in "$@"; do
  case "${arg}" in
    --token=*) TOKEN="${arg#*=}" ;;
    --hub-addr=*) HUB_ADDR="${arg#*=}" ;;
    --api-url=*) API_URL="${arg#*=}" ;;
    --mesh=*) MESH_PROVIDER="${arg#*=}" ;;
    --name=*) NODE_NAME="${arg#*=}" ;;
    --private-ip=*) PRIVATE_IP="${arg#*=}" ;;
    --mesh-iface=*) MESH_IFACE="${arg#*=}" ;;
    --local-binary=*) LOCAL_BINARY="${arg#*=}" ;;
    --enrollment-file=*) ENROLLMENT_FILE="${arg#*=}" ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run install-agent.sh as root (sudo)." >&2
  exit 1
fi
if [[ -z "${API_URL}" || ( -z "${TOKEN}" && -z "${ENROLLMENT_FILE}" ) ]]; then
  echo "Missing required flags: --token=..., --api-url=..." >&2
  exit 1
fi

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64|amd64) GOARCH="amd64" ;;
  aarch64|arm64) GOARCH="arm64" ;;
  *) echo "Unsupported architecture: ${ARCH}" >&2; exit 1 ;;
esac

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sh
fi

if ! command -v git >/dev/null 2>&1; then
  echo "==> Installing git..."
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git ca-certificates
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q git ca-certificates
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q git ca-certificates
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache git ca-certificates
  fi
fi

if ! command -v restic >/dev/null 2>&1; then
  echo "==> Installing restic (best-effort for native volume backups; Docker fallback also supported)..."
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq restic || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y -q restic || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y -q restic || true
  elif command -v apk >/dev/null 2>&1; then
    apk add --no-cache restic || true
  fi
fi

if [[ -z "${PRIVATE_IP}" ]]; then
  if [[ "${MESH_PROVIDER}" == "tailscale" ]] && command -v tailscale >/dev/null 2>&1; then
    PRIVATE_IP="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  elif [[ -n "${MESH_IFACE}" ]]; then
    PRIVATE_IP="$(ip -4 addr show dev "${MESH_IFACE}" 2>/dev/null | awk '/inet /{print $2}' | cut -d/ -f1 | head -n1 || true)"
  fi
fi
if [[ -z "${PRIVATE_IP}" ]]; then
  PRIVATE_IP="$(hostname -I | awk '{print $1}')"
fi

mkdir -p /etc/dockhub/certs
chmod 700 /etc/dockhub /etc/dockhub/certs

if [[ -n "${ENROLLMENT_FILE}" ]]; then
  if [[ ! -r "${ENROLLMENT_FILE}" ]]; then
    echo "ERROR: Cannot read enrollment file: ${ENROLLMENT_FILE}" >&2
    exit 1
  fi
  echo "==> Configuring local node '${NODE_NAME}' (${GOARCH}, ip=${PRIVATE_IP}, mesh=${MESH_PROVIDER})..."
  cp "${ENROLLMENT_FILE}" /etc/dockhub/agent-enrollment.json
  chmod 600 /etc/dockhub/agent-enrollment.json
else
  echo "==> Enrolling worker node '${NODE_NAME}' (${GOARCH}, ip=${PRIVATE_IP}, mesh=${MESH_PROVIDER})..."
  ENROLL_RES="$(curl -fsSL -X POST "${API_URL%/}/api/v1/internal/agent/enroll" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json" \
    -d "{\"token\":\"${TOKEN}\",\"name\":\"${NODE_NAME}\",\"private_ip\":\"${PRIVATE_IP}\",\"architecture\":\"${GOARCH}\"}")"

  printf '%s\n' "${ENROLL_RES}" >/etc/dockhub/agent-enrollment.json
  chmod 600 /etc/dockhub/agent-enrollment.json
fi

MTLS_FLAGS=""
if command -v python3 >/dev/null 2>&1; then
  if python3 - "${API_URL%/}" "${HUB_ADDR}" <<'PY' 2>/dev/null; then
import json, os, sys
api_url, hub_addr = sys.argv[1], sys.argv[2]
p = "/etc/dockhub/agent-enrollment.json"
d = json.load(open(p))
changed = False
if api_url and d.get("api_url") != api_url:
    d["api_url"] = api_url
    changed = True
if hub_addr and d.get("hub_addr") != hub_addr:
    d["hub_addr"] = hub_addr
    changed = True
if changed:
    with open(p, "w") as f:
        json.dump(d, f)
        f.write("\n")
    os.chmod(p, 0o600)
if d.get("ca_cert_pem") and d.get("client_cert_pem") and d.get("client_key_pem"):
    open("/etc/dockhub/certs/ca.crt", "w").write(d["ca_cert_pem"])
    open("/etc/dockhub/certs/node.crt", "w").write(d["client_cert_pem"])
    open("/etc/dockhub/certs/node.key", "w").write(d["client_key_pem"])
    os.chmod("/etc/dockhub/certs/node.key", 0o600)
    os.chmod("/etc/dockhub/certs/ca.crt", 0o644)
    os.chmod("/etc/dockhub/certs/node.crt", 0o644)
    raise SystemExit(0)
raise SystemExit(1)
PY
    MTLS_FLAGS=" --cert=/etc/dockhub/certs/node.crt --key=/etc/dockhub/certs/node.key --ca=/etc/dockhub/certs/ca.crt"
  fi
fi

cat >/etc/systemd/system/dockhub-agent.service <<EOF
[Unit]
Description=Dockhub Worker & Builder Agent (mTLS outbound gRPC)
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/dockhub-agent run --config=/etc/dockhub/agent-enrollment.json${MTLS_FLAGS}
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload

if [[ -n "${LOCAL_BINARY}" && -r "${LOCAL_BINARY}" ]]; then
  echo "==> Installing pre-verified dockhub-agent (${GOARCH}) from ${LOCAL_BINARY}..."
  if [[ -r "${LOCAL_BINARY}.sha256" ]]; then
    EXPECTED_SHA="$(awk '{print tolower($1); exit}' "${LOCAL_BINARY}.sha256")"
    ACTUAL_SHA="$(sha256sum "${LOCAL_BINARY}" | awk '{print tolower($1)}')"
    if [[ -n "${EXPECTED_SHA}" && "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]]; then
      echo "ERROR: SHA-256 mismatch for local binary ${LOCAL_BINARY} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA})" >&2
      exit 1
    fi
    echo "==> Verified SHA-256 (${ACTUAL_SHA:0:12}...)"
  fi
  TMP_BIN="$(mktemp /usr/local/bin/.dockhub-agent.XXXXXX)"
  cp "${LOCAL_BINARY}" "${TMP_BIN}"
  chmod 0755 "${TMP_BIN}"
  mv -f "${TMP_BIN}" /usr/local/bin/dockhub-agent
else
  BINARY_URL="${API_URL%/}/downloads/dockhub-agent-linux-${GOARCH}"
  CHECKSUM_URL="${BINARY_URL}.sha256"
  echo "==> Downloading dockhub-agent (${GOARCH}) from ${BINARY_URL}..."
  TMP_BIN="$(mktemp /usr/local/bin/.dockhub-agent.XXXXXX)"
  if curl -fsSL "${BINARY_URL}" -o "${TMP_BIN}"; then
    EXPECTED_SHA="$(curl -fsSL "${CHECKSUM_URL}" 2>/dev/null | awk '{print $1}' | tr '[:upper:]' '[:lower:]' || true)"
    if [[ -n "${EXPECTED_SHA}" ]]; then
      ACTUAL_SHA="$(sha256sum "${TMP_BIN}" | awk '{print $1}' | tr '[:upper:]' '[:lower:]')"
      if [[ "${ACTUAL_SHA}" != "${EXPECTED_SHA}" ]]; then
        rm -f "${TMP_BIN}"
        echo "ERROR: SHA-256 mismatch for dockhub-agent-linux-${GOARCH} (expected ${EXPECTED_SHA}, got ${ACTUAL_SHA})" >&2
        exit 1
      fi
      echo "==> Verified SHA-256 (${ACTUAL_SHA:0:12}...)"
    fi
    chmod 0755 "${TMP_BIN}"
    mv -f "${TMP_BIN}" /usr/local/bin/dockhub-agent
  else
    rm -f "${TMP_BIN}"
    echo "==> Warning: Could not download binary from ${BINARY_URL}." >&2
  fi
fi

if [[ -x /usr/local/bin/dockhub-agent ]]; then
  systemctl enable --now dockhub-agent.service
  systemctl restart dockhub-agent.service
  echo "==> dockhub-agent enrolled and started!"
else
  echo "==> Worker agent configured. Place dockhub-agent-linux-${GOARCH} at /usr/local/bin/dockhub-agent and run: systemctl enable --now dockhub-agent"
fi
