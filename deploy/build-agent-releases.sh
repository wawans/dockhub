#!/usr/bin/env bash
set -euo pipefail

# Cross-compiles dockhub-agent for linux/amd64 and linux/arm64, writes SHA-256
# checksums and latest.json into /opt/dockhub/downloads for install-agent.sh
# and remote upgrade_agent dispatches.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${1:-/opt/dockhub/downloads}"
GIT_SHA="$(git -C "${ROOT_DIR}" rev-parse --short HEAD 2>/dev/null || echo 'local')"
BUILD_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
VERSION="${AGENT_VERSION:-0.2.0-staging.${GIT_SHA}}"

TMP_OUT="$(mktemp -d)"
trap 'rm -rf "${TMP_OUT}"' EXIT

echo "==> Building dockhub-agent ${VERSION} (amd64 + arm64)..."
docker run --rm \
  -v "${ROOT_DIR}/services/agent:/src" \
  -v "${TMP_OUT}:/out" \
  -w /src \
  golang:1.24-alpine sh -c "
    set -eu
    LDFLAGS='-s -w -X github.com/wawans/dockhub/services/agent/internal/version.Version=${VERSION} -X github.com/wawans/dockhub/services/agent/internal/version.Commit=${GIT_SHA} -X github.com/wawans/dockhub/services/agent/internal/version.BuildDate=${BUILD_DATE}'
    for ARCH in amd64 arm64; do
      CGO_ENABLED=0 GOOS=linux GOARCH=\${ARCH} go build -trimpath -ldflags \"\${LDFLAGS}\" -o /out/dockhub-agent-linux-\${ARCH} ./cmd/dockhub-agent
    done
  "

mkdir -p "${OUT_DIR}"
AMD64_SHA="$(sha256sum "${TMP_OUT}/dockhub-agent-linux-amd64" | awk '{print $1}')"
ARM64_SHA="$(sha256sum "${TMP_OUT}/dockhub-agent-linux-arm64" | awk '{print $1}')"

install -m 0755 "${TMP_OUT}/dockhub-agent-linux-amd64" "${OUT_DIR}/dockhub-agent-linux-amd64"
install -m 0755 "${TMP_OUT}/dockhub-agent-linux-arm64" "${OUT_DIR}/dockhub-agent-linux-arm64"
printf '%s  dockhub-agent-linux-amd64\n' "${AMD64_SHA}" >"${OUT_DIR}/dockhub-agent-linux-amd64.sha256"
printf '%s  dockhub-agent-linux-arm64\n' "${ARM64_SHA}" >"${OUT_DIR}/dockhub-agent-linux-arm64.sha256"
chmod 0644 "${OUT_DIR}/dockhub-agent-linux-amd64.sha256" "${OUT_DIR}/dockhub-agent-linux-arm64.sha256"

cat >"${OUT_DIR}/latest.json" <<EOF
{
  "version": "${VERSION}",
  "commit": "${GIT_SHA}",
  "built_at": "${BUILD_DATE}",
  "artifacts": {
    "amd64": {
      "filename": "dockhub-agent-linux-amd64",
      "sha256": "${AMD64_SHA}"
    },
    "arm64": {
      "filename": "dockhub-agent-linux-arm64",
      "sha256": "${ARM64_SHA}"
    }
  }
}
EOF
chmod 0644 "${OUT_DIR}/latest.json"

echo "==> Published dockhub-agent ${VERSION} to ${OUT_DIR}"
echo "    amd64 sha256: ${AMD64_SHA}"
echo "    arm64 sha256: ${ARM64_SHA}"
