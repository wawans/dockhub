#!/usr/bin/env bash
set -euo pipefail

# Dockhub Control Plane Installer (`install-manager.sh`)
# - Safe for both `curl -fsSL ... | sudo bash` (reads interactive prompts from /dev/tty) and direct execution.
# - Self-contained fresh-VPS installer into /opt/dockhub with strict permissions for secrets & certs.
# - Auto-generates ECDSA P-256 Internal CA & Hub mTLS server certificate covering CONTROL_PLANE_MESH_IP.
# - Configures Traefik v3 (directory provider + panel.yml + authenticated HTTP provider).
# - Downloads & SHA-256 verifies `dockhub` CLI and worker agent binaries into /opt/dockhub/downloads.
# - Bootstraps the first Super Admin interactively via stdin (masked password; NEVER in .env or ps aux).
# - Optional `--standalone` mode (or `DOCKHUB_STANDALONE=1`) also enrolls a local `dockhub-agent`
#   with runtime+builder roles so a single VPS can deploy apps immediately without a mesh VPN.

DOCKHUB_DIR="${DOCKHUB_DIR:-/opt/dockhub}"
DOCKHUB_VERSION="${DOCKHUB_VERSION:-latest}"
DOCKHUB_REPO="${DOCKHUB_REPO:-wawans/dockhub}"
CHECKSUMS_FILE=""
ENROLL_JSON_TMP=""
AGENT_SCRIPT_TMP=""
TTY_INPUT=""
STANDALONE_MODE="${DOCKHUB_STANDALONE:-}"

cleanup() {
  if [[ -n "${CHECKSUMS_FILE:-}" ]]; then
    rm -f "${CHECKSUMS_FILE}"
  fi
  if [[ -n "${ENROLL_JSON_TMP:-}" ]]; then
    rm -f "${ENROLL_JSON_TMP}"
  fi
  if [[ -n "${AGENT_SCRIPT_TMP:-}" ]]; then
    rm -f "${AGENT_SCRIPT_TMP}"
  fi
}
trap cleanup EXIT

detect_tty() {
  if [[ -t 0 ]]; then
    TTY_INPUT="/dev/stdin"
  elif ( : </dev/tty ) 2>/dev/null; then
    TTY_INPUT="/dev/tty"
  else
    TTY_INPUT=""
  fi
}

require_tty() {
  if [[ -z "${TTY_INPUT}" ]]; then
    echo "ERROR: Interactive input requires a controlling terminal (/dev/tty)." >&2
    echo "       Run this installer in an interactive SSH/terminal session, or download and run it directly:" >&2
    echo "       curl -fsSL https://raw.githubusercontent.com/${DOCKHUB_REPO}/main/deploy/install-manager.sh -o install-manager.sh && sudo bash install-manager.sh" >&2
    exit 1
  fi
}

prompt_line() {
  local __var_name="$1"
  local __prompt="$2"
  local __default="${3:-}"
  local __val=""

  require_tty
  if ! IFS= read -r -p "${__prompt}" __val <"${TTY_INPUT}"; then
    echo "" >&2
    echo "ERROR: Input aborted." >&2
    exit 1
  fi
  # Trim leading/trailing whitespace and carriage returns
  __val="$(printf '%s' "${__val}" | tr -d '\r' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')"
  if [[ -z "${__val}" ]]; then
    __val="${__default}"
  fi
  printf -v "${__var_name}" '%s' "${__val}"
}

prompt_secret() {
  local __var_name="$1"
  local __prompt="$2"
  local __val=""

  require_tty
  if ! IFS= read -r -s -p "${__prompt}" __val <"${TTY_INPUT}"; then
    echo "" >&2
    echo "ERROR: Input aborted." >&2
    exit 1
  fi
  printf '\n'
  __val="$(printf '%s' "${__val}" | tr -d '\r')"
  printf -v "${__var_name}" '%s' "${__val}"
}

sanitize_domain() {
  printf '%s' "$1" \
    | tr -d '\r' \
    | tr '[:upper:]' '[:lower:]' \
    | sed 's/^[[:space:]]*//; s/[[:space:]]*$//; s#^https\?://##; s#/.*##; s#:[0-9]*$##'
}

is_valid_domain() {
  local d="$1"
  [[ -n "${d}" && "${d}" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$ ]]
}

is_valid_ip() {
  local ip="$1"
  if [[ "${ip}" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]]; then
    local o1="${BASH_REMATCH[1]}" o2="${BASH_REMATCH[2]}" o3="${BASH_REMATCH[3]}" o4="${BASH_REMATCH[4]}"
    (( o1 <= 255 && o2 <= 255 && o3 <= 255 && o4 <= 255 ))
    return $?
  fi
  # Basic IPv6 literal check (hex digits and colons, at least two colons)
  if [[ "${ip}" == *:*:* && "${ip}" =~ ^[0-9a-fA-F:]+$ ]]; then
    return 0
  fi
  return 1
}

read_env_value() {
  local file="$1"
  local key="$2"
  (grep -E "^${key}=" "${file}" || true) | head -n1 | cut -d= -f2- | tr -d '\r'
}

upsert_env_value() {
  local file="$1"
  local key="$2"
  local value="$3"
  local tmp
  tmp="$(mktemp "${file}.XXXXXX")"
  if [[ -f "${file}" ]]; then
    grep -v -E "^${key}=" "${file}" >"${tmp}" || true
  fi
  printf '%s=%s\n' "${key}" "${value}" >>"${tmp}"
  chmod 600 "${tmp}"
  mv -f "${tmp}" "${file}"
}

normalize_bool() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    1|true|yes|y) printf '1' ;;
    0|false|no|n) printf '0' ;;
    *) printf '' ;;
  esac
}

detect_mesh_ip() {
  local ip=""
  if command -v tailscale >/dev/null 2>&1; then
    ip="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
    if [[ -n "${ip}" ]] && is_valid_ip "${ip}"; then
      printf '%s' "${ip}"
      return 0
    fi
  fi
  if command -v ip >/dev/null 2>&1; then
    ip="$(ip -o -4 addr show 2>/dev/null | awk '$2 ~ /^(tailscale|wg)/ {split($4, a, "/"); print a[1]; exit}' || true)"
    if [[ -n "${ip}" ]] && is_valid_ip "${ip}"; then
      printf '%s' "${ip}"
      return 0
    fi
  fi
  return 0
}

detect_docker_bridge_gateway() {
  local gw=""
  if command -v docker >/dev/null 2>&1; then
    gw="$(docker network inspect bridge --format '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null | head -n1 | tr -d '\r' || true)"
    if [[ -n "${gw}" ]] && is_valid_ip "${gw}"; then
      printf '%s' "${gw}"
      return 0
    fi
  fi
  if command -v ip >/dev/null 2>&1; then
    gw="$(ip -o -4 addr show dev docker0 2>/dev/null | awk '{split($4, a, "/"); print a[1]; exit}' || true)"
    if [[ -n "${gw}" ]] && is_valid_ip "${gw}"; then
      printf '%s' "${gw}"
      return 0
    fi
  fi
  printf '172.17.0.1'
}

warn_low_ram_standalone() {
  if [[ ! -r /proc/meminfo ]]; then
    return 0
  fi
  local mem_kb
  mem_kb="$(awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo 2>/dev/null || true)"
  if [[ -n "${mem_kb}" && "${mem_kb}" =~ ^[0-9]+$ ]] && (( mem_kb < 3600000 )); then
    local mem_gb
    mem_gb="$(awk -v kb="${mem_kb}" 'BEGIN {printf "%.1f", kb / 1048576}')"
    echo "WARNING: This host has ~${mem_gb} GB RAM (< 4 GB recommended for standalone mode)." >&2
    echo "         Running the Control Plane together with app builds on < 4 GB RAM may trigger OOM kills." >&2
    echo "         Consider adding swap, upgrading to 4 GB+ RAM, or moving builds to a dedicated server later." >&2
  fi
}

is_cgnat_ip() {
  local ip="$1"
  if [[ "${ip}" =~ ^100\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]]; then
    local o2="${BASH_REMATCH[1]}"
    (( o2 >= 64 && o2 <= 127 ))
    return $?
  fi
  return 1
}

main() {
  for arg in "$@"; do
    case "${arg}" in
      --standalone) STANDALONE_MODE="1" ;;
      --help|-h)
        echo "Usage: install-manager.sh [--standalone]"
        echo "  --standalone    Also enroll this server as a local runtime+builder node (no mesh VPN required)."
        echo "  Env: DOCKHUB_STANDALONE=1 enables standalone mode for unattended installs."
        exit 0
        ;;
      *)
        echo "Unknown option: ${arg}" >&2
        echo "Usage: install-manager.sh [--standalone]" >&2
        exit 1
        ;;
    esac
  done
  STANDALONE_MODE="$(normalize_bool "${STANDALONE_MODE}")"

  if [[ "${EUID}" -ne 0 ]]; then
    echo "Please run install-manager.sh as root (sudo)." >&2
    exit 1
  fi

  detect_tty

  ARCH="$(uname -m)"
  case "${ARCH}" in
    x86_64|amd64) GOARCH="amd64" ;;
    aarch64|arm64) GOARCH="arm64" ;;
    *) echo "Unsupported architecture: ${ARCH}" >&2; exit 1 ;;
  esac

  for bin in curl openssl; do
    if ! command -v "${bin}" >/dev/null 2>&1; then
      echo "Required tool '${bin}' is not installed. Please install it first." >&2
      exit 1
    fi
  done

  echo "==> Preparing Dockhub Control Plane directory: ${DOCKHUB_DIR}"
  mkdir -p \
    "${DOCKHUB_DIR}/traefik/dynamic" \
    "${DOCKHUB_DIR}/letsencrypt" \
    "${DOCKHUB_DIR}/certs" \
    "${DOCKHUB_DIR}/downloads" \
    "${DOCKHUB_DIR}/backups" \
    "${DOCKHUB_DIR}/systemd"
  chmod 700 "${DOCKHUB_DIR}/letsencrypt" "${DOCKHUB_DIR}/backups"
  chown root:65532 "${DOCKHUB_DIR}/certs"
  chmod 750 "${DOCKHUB_DIR}/certs"
  touch "${DOCKHUB_DIR}/letsencrypt/acme.json"
  chmod 600 "${DOCKHUB_DIR}/letsencrypt/acme.json"

  if ! command -v docker >/dev/null 2>&1; then
    echo "==> Docker Engine not found. Installing Docker..."
    curl -fsSL https://get.docker.com | sh
  fi

  if [[ "${DOCKHUB_VERSION}" == "latest" ]]; then
    RELEASE_BASE_URL="https://github.com/${DOCKHUB_REPO}/releases/latest/download"
    RAW_REF="main"
  else
    RELEASE_BASE_URL="https://github.com/${DOCKHUB_REPO}/releases/download/${DOCKHUB_VERSION}"
    RAW_REF="${DOCKHUB_VERSION}"
  fi

  # Fetch production compose & updater systemd unit if not already present locally
  if [[ ! -f "${DOCKHUB_DIR}/docker-compose.prod.yml" ]]; then
    echo "==> Downloading docker-compose.prod.yml (${RAW_REF})..."
    curl -fsSL "https://raw.githubusercontent.com/${DOCKHUB_REPO}/${RAW_REF}/deploy/docker-compose.prod.yml" \
      -o "${DOCKHUB_DIR}/docker-compose.prod.yml"
  fi
  if [[ ! -f "${DOCKHUB_DIR}/systemd/dockhub-updater.service" ]]; then
    curl -fsSL "https://raw.githubusercontent.com/${DOCKHUB_REPO}/${RAW_REF}/deploy/systemd/dockhub-updater.service" \
      -o "${DOCKHUB_DIR}/systemd/dockhub-updater.service" || true
  fi

  # Download & SHA-256 verify dockhub CLI and worker agent binaries for /downloads
  echo "==> Fetching release checksums & binaries from ${RELEASE_BASE_URL}..."
  CHECKSUMS_FILE="$(mktemp)"
  if curl -fsSL "${RELEASE_BASE_URL}/checksums.txt" -o "${CHECKSUMS_FILE}" 2>/dev/null; then
    verify_and_install() {
      local name="$1"
      local dest="$2"
      local expected
      expected="$(awk -v f="${name}" '$2 == f || $2 == ("*" f) {print tolower($1); exit}' "${CHECKSUMS_FILE}")"
      if [[ -z "${expected}" ]]; then
        echo "==> Warning: ${name} missing from checksums.txt, skipping." >&2
        return 1
      fi
      local tmp
      tmp="$(mktemp)"
      if curl -fsSL "${RELEASE_BASE_URL}/${name}" -o "${tmp}"; then
        local actual
        actual="$(sha256sum "${tmp}" | awk '{print tolower($1)}')"
        if [[ "${actual}" != "${expected}" ]]; then
          rm -f "${tmp}"
          echo "ERROR: SHA-256 mismatch for ${name} (expected ${expected}, got ${actual})" >&2
          exit 1
        fi
        chmod 0755 "${tmp}"
        mv -f "${tmp}" "${dest}"
        return 0
      fi
      rm -f "${tmp}"
      return 1
    }

    verify_and_install "dockhub-linux-${GOARCH}" "/usr/local/bin/dockhub" || true

    AMD64_SHA=""
    ARM64_SHA=""
    if verify_and_install "dockhub-agent-linux-amd64" "${DOCKHUB_DIR}/downloads/dockhub-agent-linux-amd64"; then
      AMD64_SHA="$(sha256sum "${DOCKHUB_DIR}/downloads/dockhub-agent-linux-amd64" | awk '{print tolower($1)}')"
      printf '%s  dockhub-agent-linux-amd64\n' "${AMD64_SHA}" >"${DOCKHUB_DIR}/downloads/dockhub-agent-linux-amd64.sha256"
    fi
    if verify_and_install "dockhub-agent-linux-arm64" "${DOCKHUB_DIR}/downloads/dockhub-agent-linux-arm64"; then
      ARM64_SHA="$(sha256sum "${DOCKHUB_DIR}/downloads/dockhub-agent-linux-arm64" | awk '{print tolower($1)}')"
      printf '%s  dockhub-agent-linux-arm64\n' "${ARM64_SHA}" >"${DOCKHUB_DIR}/downloads/dockhub-agent-linux-arm64.sha256"
    fi
    if [[ -n "${AMD64_SHA}" || -n "${ARM64_SHA}" ]]; then
      cat >"${DOCKHUB_DIR}/downloads/latest.json" <<EOF
{
  "version": "${DOCKHUB_VERSION}",
  "commit": "",
  "built_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "artifacts": {
    "amd64": { "filename": "dockhub-agent-linux-amd64", "sha256": "${AMD64_SHA}" },
    "arm64": { "filename": "dockhub-agent-linux-arm64", "sha256": "${ARM64_SHA}" }
  }
}
EOF
    fi
  else
    echo "==> Note: Official release checksums not yet published at ${RELEASE_BASE_URL}; continuing with local files if present."
  fi

  DETECTED_MESH_IP="$(detect_mesh_ip)"
  DEFAULT_MESH_IP="${DETECTED_MESH_IP:-127.0.0.1}"

  if [[ ! -f "${DOCKHUB_DIR}/.env" ]]; then
    echo "==> Generating secure random secrets in ${DOCKHUB_DIR}/.env (0600)..."
    APP_KEY="base64:$(openssl rand -base64 32)"
    DB_PASS="$(openssl rand -hex 24)"
    REDIS_PASS="$(openssl rand -hex 24)"
    HUB_SECRET="$(openssl rand -hex 32)"

    PANEL_DOMAIN="$(sanitize_domain "${PANEL_DOMAIN:-}")"
    while ! is_valid_domain "${PANEL_DOMAIN}"; do
      if [[ -n "${PANEL_DOMAIN}" ]]; then
        echo "    Invalid domain '${PANEL_DOMAIN}'. Enter a hostname such as panel.example.com." >&2
      fi
      prompt_line PANEL_DOMAIN "Control Plane Panel Domain (e.g. panel.example.com): "
      PANEL_DOMAIN="$(sanitize_domain "${PANEL_DOMAIN}")"
    done

    if [[ -z "${STANDALONE_MODE}" ]]; then
      if [[ -n "${TTY_INPUT}" ]]; then
        STANDALONE_ANSWER=""
        prompt_line STANDALONE_ANSWER "Also run apps on this server? [y/N]: " "N"
        if [[ "$(normalize_bool "${STANDALONE_ANSWER}")" == "1" ]]; then
          STANDALONE_MODE="1"
        else
          STANDALONE_MODE="0"
        fi
      else
        STANDALONE_MODE="0"
      fi
    fi

    MESH_IP="${MESH_IP:-${CONTROL_PLANE_MESH_IP:-}}"
    if [[ "${STANDALONE_MODE}" == "1" ]]; then
      warn_low_ram_standalone
      if [[ -z "${MESH_IP}" ]]; then
        if [[ -n "${DETECTED_MESH_IP}" ]]; then
          if [[ -n "${TTY_INPUT}" ]]; then
            USE_DETECTED_MESH=""
            prompt_line USE_DETECTED_MESH "Detected private mesh IP ${DETECTED_MESH_IP}. Use it so this server is multi-node ready? [Y/n]: " "Y"
            if [[ "$(normalize_bool "${USE_DETECTED_MESH}")" == "0" ]]; then
              MESH_IP="127.0.0.1"
            else
              MESH_IP="${DETECTED_MESH_IP}"
            fi
          else
            MESH_IP="${DETECTED_MESH_IP}"
          fi
        else
          MESH_IP="127.0.0.1"
          echo "==> Standalone mode: no private mesh interface detected; binding Agent Hub to 127.0.0.1:9443."
        fi
      fi
    elif [[ -z "${MESH_IP}" ]]; then
      prompt_line MESH_IP "Control Plane Private Mesh IP for Agent Hub [${DEFAULT_MESH_IP}]: " "${DEFAULT_MESH_IP}"
    fi
    while ! is_valid_ip "${MESH_IP}"; do
      echo "    Invalid IP address '${MESH_IP}'. Enter a valid IPv4/IPv6 address (e.g. ${DEFAULT_MESH_IP})." >&2
      prompt_line MESH_IP "Control Plane Private Mesh IP for Agent Hub [${DEFAULT_MESH_IP}]: " "${DEFAULT_MESH_IP}"
    done

    cat >"${DOCKHUB_DIR}/.env" <<EOF
APP_NAME=Dockhub
APP_ENV=production
APP_DEBUG=false
APP_URL=https://${PANEL_DOMAIN}
APP_KEY=${APP_KEY}
DB_CONNECTION=pgsql
DB_HOST=postgres
DB_PORT=5432
DB_DATABASE=dockhub
DB_USERNAME=dockhub
DB_PASSWORD=${DB_PASS}
REDIS_CLIENT=phpredis
REDIS_HOST=redis
REDIS_PORT=6379
REDIS_PASSWORD=${REDIS_PASS}
CACHE_STORE=redis
QUEUE_CONNECTION=redis
SESSION_DRIVER=redis
DOCKHUB_VERSION=${DOCKHUB_VERSION}
DOCKHUB_HUB_INTERNAL_URL=http://hub:9444
DOCKHUB_HUB_INTERNAL_SECRET=${HUB_SECRET}
DOCKHUB_ALLOWED_ORIGINS=https://${PANEL_DOMAIN}
DOCKHUB_TRAEFIK_DIR=/opt/dockhub/traefik
DOCKHUB_DOWNLOADS_DIR=/opt/dockhub/downloads
CONTROL_PLANE_MESH_IP=${MESH_IP}
DOCKHUB_STANDALONE=${STANDALONE_MODE}
EOF
    chmod 600 "${DOCKHUB_DIR}/.env"
  else
    PANEL_DOMAIN="$(sanitize_domain "$(read_env_value "${DOCKHUB_DIR}/.env" "APP_URL")")"
    MESH_IP="$(read_env_value "${DOCKHUB_DIR}/.env" "CONTROL_PLANE_MESH_IP")"
    MESH_IP="${MESH_IP:-${DEFAULT_MESH_IP}}"
    HUB_SECRET="$(read_env_value "${DOCKHUB_DIR}/.env" "DOCKHUB_HUB_INTERNAL_SECRET")"
    ENV_STANDALONE="$(normalize_bool "$(read_env_value "${DOCKHUB_DIR}/.env" "DOCKHUB_STANDALONE")")"
    if [[ -z "${STANDALONE_MODE}" ]]; then
      STANDALONE_MODE="${ENV_STANDALONE:-0}"
    elif [[ "${STANDALONE_MODE}" == "1" && "${ENV_STANDALONE}" != "1" ]]; then
      upsert_env_value "${DOCKHUB_DIR}/.env" "DOCKHUB_STANDALONE" "1"
    fi
    if [[ "${STANDALONE_MODE}" == "1" ]]; then
      warn_low_ram_standalone
    fi

    if ! is_valid_domain "${PANEL_DOMAIN}"; then
      echo "ERROR: Existing ${DOCKHUB_DIR}/.env has an invalid APP_URL ('${PANEL_DOMAIN}')." >&2
      echo "       Fix APP_URL in ${DOCKHUB_DIR}/.env or remove ${DOCKHUB_DIR}/.env and re-run the installer." >&2
      exit 1
    fi
    if ! is_valid_ip "${MESH_IP}"; then
      echo "ERROR: Existing ${DOCKHUB_DIR}/.env has an invalid CONTROL_PLANE_MESH_IP ('${MESH_IP}')." >&2
      echo "       Fix CONTROL_PLANE_MESH_IP in ${DOCKHUB_DIR}/.env or remove ${DOCKHUB_DIR}/.env and re-run the installer." >&2
      exit 1
    fi
    if [[ -z "${HUB_SECRET}" ]]; then
      echo "ERROR: Existing ${DOCKHUB_DIR}/.env is missing DOCKHUB_HUB_INTERNAL_SECRET." >&2
      exit 1
    fi
  fi

  # Generate Internal CA & Hub mTLS TLS 1.3 certificates if absent
  if [[ ! -f "${DOCKHUB_DIR}/certs/ca.crt" || ! -f "${DOCKHUB_DIR}/certs/hub.crt" ]]; then
    SAN_SUMMARY="127.0.0.1"
    if [[ "${MESH_IP}" != "127.0.0.1" ]]; then
      SAN_SUMMARY="${SAN_SUMMARY}, ${MESH_IP}"
    fi
    echo "==> Generating ECDSA P-256 Internal CA & Hub mTLS certificates (SAN: ${SAN_SUMMARY})..."
    openssl ecparam -name prime256v1 -genkey -noout -out "${DOCKHUB_DIR}/certs/ca.key"
    openssl req -x509 -new -key "${DOCKHUB_DIR}/certs/ca.key" -sha256 -days 3650 \
      -subj "/CN=Dockhub Internal CA" \
      -addext "basicConstraints=critical,CA:TRUE" \
      -addext "keyUsage=critical,keyCertSign,cRLSign" \
      -out "${DOCKHUB_DIR}/certs/ca.crt"

    HUB_SAN="DNS:hub,DNS:localhost,IP:127.0.0.1"
    if [[ -n "${MESH_IP}" && "${MESH_IP}" != "127.0.0.1" ]]; then
      HUB_SAN="${HUB_SAN},IP:${MESH_IP}"
    fi
    openssl ecparam -name prime256v1 -genkey -noout -out "${DOCKHUB_DIR}/certs/hub.key"
    openssl req -new -key "${DOCKHUB_DIR}/certs/hub.key" -subj "/CN=dockhub-hub" -out "${DOCKHUB_DIR}/certs/hub.csr"
    openssl x509 -req -in "${DOCKHUB_DIR}/certs/hub.csr" \
      -CA "${DOCKHUB_DIR}/certs/ca.crt" -CAkey "${DOCKHUB_DIR}/certs/ca.key" -CAcreateserial \
      -sha256 -days 825 \
      -extfile <(printf "subjectAltName=%s\nextendedKeyUsage=serverAuth\n" "${HUB_SAN}") \
      -out "${DOCKHUB_DIR}/certs/hub.crt"
    rm -f "${DOCKHUB_DIR}/certs/hub.csr" "${DOCKHUB_DIR}/certs/ca.srl"
  fi

  # Enforce least-privilege cert permissions:
  # - dockhub-hub runs as distroless nonroot (65532:65532) and needs read access to ca.crt, hub.crt, hub.key.
  # - ca.key remains strictly 0600 root:root (readable only by Control Plane API).
  chown root:65532 "${DOCKHUB_DIR}/certs"
  chmod 750 "${DOCKHUB_DIR}/certs"
  chown root:root "${DOCKHUB_DIR}/certs/ca.key"
  chmod 600 "${DOCKHUB_DIR}/certs/ca.key"
  chown root:65532 "${DOCKHUB_DIR}/certs/hub.key"
  chmod 640 "${DOCKHUB_DIR}/certs/hub.key"
  chown root:65532 "${DOCKHUB_DIR}/certs/ca.crt" "${DOCKHUB_DIR}/certs/hub.crt"
  chmod 644 "${DOCKHUB_DIR}/certs/ca.crt" "${DOCKHUB_DIR}/certs/hub.crt"

  if [[ ! -f "${DOCKHUB_DIR}/traefik/.env.traefik" ]]; then
    echo "==> Initializing ${DOCKHUB_DIR}/traefik/.env.traefik (0600)..."
    ACME_EMAIL="${ACME_EMAIL:-}"
    if [[ -z "${ACME_EMAIL}" ]]; then
      prompt_line ACME_EMAIL "ACME Let's Encrypt Email: "
    fi
    CF_TOKEN="${CF_TOKEN:-${CF_DNS_API_TOKEN:-}}"
    if [[ -z "${CF_TOKEN}" && -n "${TTY_INPUT}" ]]; then
      prompt_secret CF_TOKEN "Cloudflare DNS API Token (optional, leave empty to configure later): "
    fi
    cat >"${DOCKHUB_DIR}/traefik/.env.traefik" <<EOF
CF_DNS_API_TOKEN=${CF_TOKEN}
EOF
    chmod 600 "${DOCKHUB_DIR}/traefik/.env.traefik"

    cat >"${DOCKHUB_DIR}/traefik/traefik.yml" <<EOF
api:
  dashboard: false
entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"
providers:
  http:
    endpoint: "http://api:8000/api/v1/internal/traefik/config"
    pollInterval: "3s"
    headers:
      X-Dockhub-Hub-Secret: "${HUB_SECRET}"
  file:
    directory: "/etc/traefik/dynamic"
    watch: true
certificatesResolvers:
  dns01:
    acme:
      email: "${ACME_EMAIL}"
      storage: "/letsencrypt/acme.json"
      dnsChallenge:
        provider: cloudflare
        resolvers:
          - "1.1.1.1:53"
          - "8.8.8.8:53"
EOF
    chmod 600 "${DOCKHUB_DIR}/traefik/traefik.yml"
    printf "# Custom Traefik dynamic configuration (hot-reloaded automatically)\n" >"${DOCKHUB_DIR}/traefik/dynamic/custom.yml"
  fi

  if [[ ! -f "${DOCKHUB_DIR}/traefik/dynamic/panel.yml" && -n "${PANEL_DOMAIN}" ]]; then
    echo "==> Generating initial Traefik panel routing (${PANEL_DOMAIN})..."
    cat >"${DOCKHUB_DIR}/traefik/dynamic/panel.yml" <<EOF
http:
  routers:
    dockhub-panel-api:
      entryPoints:
        - websecure
      rule: "Host(\`${PANEL_DOMAIN}\`) && (PathPrefix(\`/api\`) || Path(\`/install-agent.sh\`) || PathPrefix(\`/downloads\`))"
      priority: 100
      service: dockhub-api
      tls:
        certResolver: dns01
    dockhub-panel-ws:
      entryPoints:
        - websecure
      rule: "Host(\`${PANEL_DOMAIN}\`) && PathPrefix(\`/ws\`)"
      priority: 100
      service: dockhub-hub
      tls:
        certResolver: dns01
    dockhub-panel-web:
      entryPoints:
        - websecure
      rule: "Host(\`${PANEL_DOMAIN}\`)"
      priority: 10
      service: dockhub-web
      tls:
        certResolver: dns01

  services:
    dockhub-api:
      loadBalancer:
        servers:
          - url: "http://api:8000"
    dockhub-hub:
      loadBalancer:
        servers:
          - url: "http://hub:9444"
    dockhub-web:
      loadBalancer:
        servers:
          - url: "http://web:80"
EOF
  fi

  echo "==> Starting Dockhub Control Plane containers..."
  docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" up -d --wait </dev/null

  echo "==> Running PostgreSQL 17 migrations & system seeders..."
  docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api php artisan migrate --force </dev/null
  docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api php artisan db:seed --force </dev/null

  HAS_ADMIN="$(docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
    php -r 'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap(); echo App\Domains\Auth\Models\User::query()->where("is_super_admin", true)->exists() ? "yes" : "no";' </dev/null 2>/dev/null || echo "no")"

  if [[ "${HAS_ADMIN}" == "yes" ]]; then
    echo "==> Super Admin account already exists; skipping bootstrap (use 'dockhub server reset-password' if needed)."
  else
    echo "==> Bootstrap first Super Admin account (masked password — never written to .env or process args):"
    ADMIN_NAME="${ADMIN_NAME:-}"
    while [[ -z "${ADMIN_NAME}" ]]; do
      prompt_line ADMIN_NAME "Super Admin Name: "
    done
    ADMIN_EMAIL="${ADMIN_EMAIL:-}"
    while [[ -z "${ADMIN_EMAIL}" || "${ADMIN_EMAIL}" != *@* ]]; do
      if [[ -n "${ADMIN_EMAIL}" ]]; then
        echo "    Please enter a valid email address." >&2
      fi
      prompt_line ADMIN_EMAIL "Super Admin Email: "
    done
    ADMIN_PASS=""
    while true; do
      prompt_secret ADMIN_PASS "Super Admin Password (min 8 chars): "
      if [[ "${#ADMIN_PASS}" -lt 8 ]]; then
        echo "    Password must be at least 8 characters." >&2
        continue
      fi
      prompt_secret ADMIN_PASS_CONFIRM "Confirm Super Admin Password: "
      if [[ "${ADMIN_PASS}" != "${ADMIN_PASS_CONFIRM}" ]]; then
        echo "    Passwords do not match. Please try again." >&2
        continue
      fi
      unset ADMIN_PASS_CONFIRM
      break
    done
    printf '%s\n' "${ADMIN_PASS}" | docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
      php artisan dockhub:init-admin --name="${ADMIN_NAME}" --email="${ADMIN_EMAIL}" --password-stdin
    unset ADMIN_PASS
  fi

  if [[ -f "${DOCKHUB_DIR}/systemd/dockhub-updater.service" ]]; then
    cp "${DOCKHUB_DIR}/systemd/dockhub-updater.service" /etc/systemd/system/dockhub-updater.service
    systemctl daemon-reload
  fi

  LOCAL_NODE_PRIVATE_IP=""
  LOCAL_NODE_NAME=""
  if [[ "${STANDALONE_MODE}" == "1" ]]; then
    if [[ -f /etc/dockhub/agent-enrollment.json && -f /etc/systemd/system/dockhub-agent.service ]]; then
      echo "==> Standalone local dockhub-agent is already enrolled; skipping duplicate enrollment."
      LOCAL_BIN_SRC="${DOCKHUB_DIR}/downloads/dockhub-agent-linux-${GOARCH}"
      if [[ -r "${LOCAL_BIN_SRC}" ]]; then
        TMP_AGENT_BIN="$(mktemp /usr/local/bin/.dockhub-agent.XXXXXX)"
        cp "${LOCAL_BIN_SRC}" "${TMP_AGENT_BIN}"
        chmod 0755 "${TMP_AGENT_BIN}"
        mv -f "${TMP_AGENT_BIN}" /usr/local/bin/dockhub-agent
        systemctl restart dockhub-agent.service || true
      fi
    else
      echo "==> Standalone mode: enrolling this server as a local runtime + builder node..."
      LOCAL_NODE_NAME="$(hostname -s)"
      if [[ "${MESH_IP}" != "127.0.0.1" && "${MESH_IP}" != "::1" ]]; then
        LOCAL_NODE_PRIVATE_IP="${MESH_IP}"
        if is_cgnat_ip "${MESH_IP}"; then
          LOCAL_MESH_PROVIDER="tailscale"
        else
          LOCAL_MESH_PROVIDER="custom"
        fi
      else
        LOCAL_NODE_PRIVATE_IP="$(detect_docker_bridge_gateway)"
        LOCAL_MESH_PROVIDER="custom"
      fi

      LOCAL_ENROLL_TOKEN="$(docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
        php artisan dockhub:create-enrollment-token \
          --roles=runtime,builder \
          --max-concurrent-builds=1 \
          --mesh="${LOCAL_MESH_PROVIDER}" \
          --control-plane \
          --raw </dev/null | tr -d '\r\n')"
      if [[ -z "${LOCAL_ENROLL_TOKEN}" ]]; then
        echo "ERROR: Failed to generate standalone enrollment token." >&2
        exit 1
      fi

      ENROLL_JSON_TMP="$(mktemp)"
      chmod 600 "${ENROLL_JSON_TMP}"
      docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
        curl -fsSL -X POST "http://127.0.0.1:8000/api/v1/internal/agent/enroll" \
          -H "Content-Type: application/json" \
          -H "Accept: application/json" \
          -d "{\"token\":\"${LOCAL_ENROLL_TOKEN}\",\"name\":\"${LOCAL_NODE_NAME}\",\"private_ip\":\"${LOCAL_NODE_PRIVATE_IP}\",\"architecture\":\"${GOARCH}\"}" \
        </dev/null >"${ENROLL_JSON_TMP}"

      AGENT_INSTALLER=""
      SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" 2>/dev/null && pwd || true)"
      if [[ -n "${SCRIPT_DIR}" && -r "${SCRIPT_DIR}/install-agent.sh" ]]; then
        AGENT_INSTALLER="${SCRIPT_DIR}/install-agent.sh"
      else
        AGENT_SCRIPT_TMP="$(mktemp)"
        chmod 700 "${AGENT_SCRIPT_TMP}"
        docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
          curl -fsSL "http://127.0.0.1:8000/install-agent.sh" </dev/null >"${AGENT_SCRIPT_TMP}"
        AGENT_INSTALLER="${AGENT_SCRIPT_TMP}"
      fi

      AGENT_ARGS=(
        "--api-url=https://${PANEL_DOMAIN}"
        "--hub-addr=127.0.0.1:9443"
        "--mesh=${LOCAL_MESH_PROVIDER}"
        "--name=${LOCAL_NODE_NAME}"
        "--private-ip=${LOCAL_NODE_PRIVATE_IP}"
        "--enrollment-file=${ENROLL_JSON_TMP}"
      )
      if [[ -r "${DOCKHUB_DIR}/downloads/dockhub-agent-linux-${GOARCH}" ]]; then
        AGENT_ARGS+=("--local-binary=${DOCKHUB_DIR}/downloads/dockhub-agent-linux-${GOARCH}")
      fi

      bash "${AGENT_INSTALLER}" "${AGENT_ARGS[@]}" </dev/null
    fi
  fi

  echo "==> Dockhub Control Plane installation complete!"
  echo "    Panel URL : https://${PANEL_DOMAIN}"
  echo "    Hub mTLS  : ${MESH_IP}:9443"
  if [[ "${STANDALONE_MODE}" == "1" ]]; then
    echo "    Mode      : Standalone (local runtime + builder agent on 127.0.0.1:9443)"
    if [[ -n "${LOCAL_NODE_PRIVATE_IP}" ]]; then
      echo "    App Bind  : ${LOCAL_NODE_PRIVATE_IP} (local Docker routing)"
    fi
    if [[ "${MESH_IP}" == "127.0.0.1" ]]; then
      echo "    Scale Out : Connect Tailscale/Headscale/WireGuard and run:"
      echo "                sudo dockhub server enable-mesh --mesh-ip <your-mesh-ip>"
    fi
  fi
}

main "$@"
