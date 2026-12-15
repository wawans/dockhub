#!/usr/bin/env bash
set -euo pipefail

# Dockhub MVP v1.0 Production Readiness Automated Verification Gate
# Verifies all 4 CI scopes (web, api, agent, contracts) plus production packaging & 6-binary cross-compilation.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="${HOME}/.local/share/mise/shims:${HOME}/.local/bin:${PATH}"

PHP_BIN="$(command -v php || echo "${HOME}/.local/bin/php")"

echo "==> [1/5] Verifying contracts, repo hygiene & staging leak guards..."
if git -C "${ROOT_DIR}" ls-files --error-unmatch deploy/docker-compose.staging.yml >/dev/null 2>&1; then
  echo "ERROR: deploy/docker-compose.staging.yml must never be tracked in Git." >&2
  exit 1
fi
buf lint "${ROOT_DIR}/contracts/proto"
test -s "${ROOT_DIR}/contracts/openapi.yaml"

echo "==> [2/5] Verifying deploy packaging (bash syntax & docker-compose.prod.yml)..."
bash -n "${ROOT_DIR}/deploy/install-manager.sh"
bash -n "${ROOT_DIR}/deploy/install-agent.sh"
TMP_ENV="$(mktemp)"
trap 'rm -f "${TMP_ENV}"' EXIT
cat >"${TMP_ENV}" <<'EOF'
DB_PASSWORD=verify_db_pass
REDIS_PASSWORD=verify_redis_pass
DOCKHUB_HUB_INTERNAL_SECRET=verify_hub_secret
DOCKHUB_ALLOWED_ORIGINS=https://panel.example.com
CONTROL_PLANE_MESH_IP=100.64.0.1
EOF
docker compose --env-file "${TMP_ENV}" -f "${ROOT_DIR}/deploy/docker-compose.prod.yml" config --quiet

echo "==> [3/5] Verifying apps/api (Pint, Larastan level 6, full Pest suite)..."
(
  cd "${ROOT_DIR}/apps/api"
  "${PHP_BIN}" ./vendor/bin/pint --test
  "${PHP_BIN}" ./vendor/bin/phpstan analyse --memory-limit=512M
  "${PHP_BIN}" -d memory_limit=512M ./vendor/bin/pest --compact
)

echo "==> [4/5] Verifying services/agent (go vet, golangci-lint, race tests, 6 static binaries + SHA-256)..."
(
  cd "${ROOT_DIR}/services/agent"
  go vet ./...
  golangci-lint run ./...
  go test -race ./...
  TMP_DIST="$(mktemp -d)"
  trap 'rm -rf "${TMP_DIST}"' EXIT
  for bin in dockhub-agent dockhub-hub dockhub; do
    for arch in amd64 arm64; do
      CGO_ENABLED=0 GOOS=linux GOARCH="${arch}" go build -trimpath -ldflags="-s -w" \
        -o "${TMP_DIST}/${bin}-linux-${arch}" "./cmd/${bin}"
    done
  done
  (cd "${TMP_DIST}" && sha256sum dockhub-* > checksums.txt && sha256sum -c checksums.txt >/dev/null)
  echo "    Built & verified 6 static Linux binaries (amd64 + arm64)."
)

echo "==> [5/5] Verifying apps/web (Biome, tsc, Vitest, production Vite build)..."
(
  cd "${ROOT_DIR}/apps/web"
  npm run lint
  npm run typecheck
  npm run test
  npm run build
)

echo ""
echo "==> ALL PRODUCTION READINESS AUTOMATED CHECKS PASSED!"
