#!/usr/bin/env bash
set -euo pipefail

# Dockhub Control Plane Installer (`install-manager.sh`)
# - Self-contained fresh-VPS installer into /opt/dockhub with strict 0600 permissions for secrets & certs.
# - Auto-generates ECDSA P-256 Internal CA & Hub mTLS server certificate covering CONTROL_PLANE_MESH_IP.
# - Configures Traefik v3 (directory provider + panel.yml + authenticated HTTP provider).
# - Downloads & SHA-256 verifies `dockhub` CLI and worker agent binaries into /opt/dockhub/downloads.
# - Bootstraps the first Super Admin interactively via stdin (masked password; NEVER in .env or ps aux).

DOCKHUB_DIR="${DOCKHUB_DIR:-/opt/dockhub}"
DOCKHUB_VERSION="${DOCKHUB_VERSION:-latest}"
DOCKHUB_REPO="${DOCKHUB_REPO:-wawans/dockhub}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run install-manager.sh as root (sudo)." >&2
  exit 1
fi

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
chmod 700 "${DOCKHUB_DIR}/certs" "${DOCKHUB_DIR}/letsencrypt" "${DOCKHUB_DIR}/backups"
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
trap 'rm -f "${CHECKSUMS_FILE}"' EXIT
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

DEFAULT_MESH_IP="127.0.0.1"
if command -v tailscale >/dev/null 2>&1; then
  TS_IP="$(tailscale ip -4 2>/dev/null | head -n1 || true)"
  if [[ -n "${TS_IP}" ]]; then
    DEFAULT_MESH_IP="${TS_IP}"
  fi
fi

if [[ ! -f "${DOCKHUB_DIR}/.env" ]]; then
  echo "==> Generating secure random secrets in ${DOCKHUB_DIR}/.env (0600)..."
  APP_KEY="base64:$(openssl rand -base64 32)"
  DB_PASS="$(openssl rand -hex 24)"
  REDIS_PASS="$(openssl rand -hex 24)"
  HUB_SECRET="$(openssl rand -hex 32)"

  read -r -p "Control Plane Panel Domain (e.g. panel.example.com): " PANEL_DOMAIN
  PANEL_DOMAIN="$(printf '%s' "${PANEL_DOMAIN}" | tr '[:upper:]' '[:lower:]' | sed 's#^https\?://##; s#/.*##')"
  read -r -p "Control Plane Private Mesh IP for Agent Hub [${DEFAULT_MESH_IP}]: " MESH_IP
  MESH_IP="${MESH_IP:-${DEFAULT_MESH_IP}}"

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
EOF
  chmod 600 "${DOCKHUB_DIR}/.env"
else
  PANEL_DOMAIN="$(grep -E '^APP_URL=' "${DOCKHUB_DIR}/.env" | head -n1 | cut -d= -f2- | sed 's#^https\?://##; s#/.*##')"
  MESH_IP="$(grep -E '^CONTROL_PLANE_MESH_IP=' "${DOCKHUB_DIR}/.env" | head -n1 | cut -d= -f2- || echo "${DEFAULT_MESH_IP}")"
  HUB_SECRET="$(grep -E '^DOCKHUB_HUB_INTERNAL_SECRET=' "${DOCKHUB_DIR}/.env" | head -n1 | cut -d= -f2-)"
fi

# Generate Internal CA & Hub mTLS TLS 1.3 certificates if absent
if [[ ! -f "${DOCKHUB_DIR}/certs/ca.crt" || ! -f "${DOCKHUB_DIR}/certs/hub.crt" ]]; then
  echo "==> Generating ECDSA P-256 Internal CA & Hub mTLS certificates (SAN: 127.0.0.1, ${MESH_IP})..."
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
  chmod 600 "${DOCKHUB_DIR}/certs/ca.key" "${DOCKHUB_DIR}/certs/hub.key"
  chmod 644 "${DOCKHUB_DIR}/certs/ca.crt" "${DOCKHUB_DIR}/certs/hub.crt"
fi

if [[ ! -f "${DOCKHUB_DIR}/traefik/.env.traefik" ]]; then
  echo "==> Initializing ${DOCKHUB_DIR}/traefik/.env.traefik (0600)..."
  read -r -p "ACME Let's Encrypt Email: " ACME_EMAIL
  read -r -s -p "Cloudflare DNS API Token (optional, leave empty to configure later): " CF_TOKEN
  echo ""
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
docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" up -d --wait

echo "==> Running PostgreSQL 17 migrations & system seeders..."
docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api php artisan migrate --force
docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api php artisan db:seed --force

echo "==> Bootstrap first Super Admin account (masked password — never written to .env or process args):"
read -r -p "Super Admin Name: " ADMIN_NAME
read -r -p "Super Admin Email: " ADMIN_EMAIL
read -r -s -p "Super Admin Password (min 8 chars): " ADMIN_PASS
echo ""
printf '%s\n' "${ADMIN_PASS}" | docker compose --env-file "${DOCKHUB_DIR}/.env" -f "${DOCKHUB_DIR}/docker-compose.prod.yml" exec -T api \
  php artisan dockhub:init-admin --name="${ADMIN_NAME}" --email="${ADMIN_EMAIL}" --password-stdin
unset ADMIN_PASS

if [[ -f "${DOCKHUB_DIR}/systemd/dockhub-updater.service" ]]; then
  cp "${DOCKHUB_DIR}/systemd/dockhub-updater.service" /etc/systemd/system/dockhub-updater.service
  systemctl daemon-reload
fi

echo "==> Dockhub Control Plane installation complete!"
echo "    Panel URL : https://${PANEL_DOMAIN}"
echo "    Hub mTLS  : ${MESH_IP}:9443"
