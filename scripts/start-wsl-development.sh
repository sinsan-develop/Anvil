#!/usr/bin/env bash
# WSL 개발 환경의 HTTPS 인증서 발급, 최초 등록 자료 생성, 서비스 시작을 한 번에 수행한다.
# 사람이 직접 실행한다. 비밀값은 화면에 출력하지 않으며 발급용 CA 개인키는 발급 직후 지운다.
set -euo pipefail
umask 077

ROOT="${ANVIL_DEV_ROOT:-$HOME/.local/share/anvil-dev}"
NODE="${ANVIL_NODE:-/opt/node-v24.22.1-linux-x64/bin/node}"
REPO="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
UNIT=/etc/systemd/system/anvil-dev.service
TLS="$ROOT/tls"

[ -f "$ROOT/app.json" ] || { echo "DB 설정이 없습니다: setup-wsl-development.ts --create-db 를 먼저 실행하세요"; exit 1; }
[ -f "$REPO/apps/web/dist/index.html" ] || { echo "화면 빌드가 없습니다: npm run build 를 먼저 실행하세요"; exit 1; }
mkdir -p "$ROOT/artifacts" "$ROOT/exports"

if [ ! -e "$TLS" ]; then
  WORK="$(mktemp -d "$ROOT/tls-new.XXXXXX")"
  trap 'rm -rf "$WORK"' EXIT
  openssl ecparam -name prime256v1 -genkey -noout -out "$WORK/ca.key"
  openssl req -x509 -new -key "$WORK/ca.key" -sha256 -days 365 \
    -subj "/CN=Anvil WSL Development CA $(date +%Y%m%d)" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;DNS:localhost,permitted;IP:127.0.0.1/255.255.255.255" \
    -out "$WORK/ca.crt"
  openssl ecparam -name prime256v1 -genkey -noout -out "$WORK/server.key"
  openssl req -new -key "$WORK/server.key" -subj "/CN=localhost" -out "$WORK/server.csr"
  printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n' > "$WORK/ext"
  openssl x509 -req -in "$WORK/server.csr" -CA "$WORK/ca.crt" -CAkey "$WORK/ca.key" -CAcreateserial \
    -sha256 -days 360 -extfile "$WORK/ext" -out "$WORK/server.crt" 2>/dev/null
  openssl verify -purpose sslserver -verify_hostname localhost -CAfile "$WORK/ca.crt" "$WORK/server.crt" >/dev/null
  rm -f "$WORK/ca.key" "$WORK/ca.srl" "$WORK/server.csr" "$WORK/ext"
  mv "$WORK" "$TLS"
  trap - EXIT
  echo "인증서를 새로 발급했습니다"
fi

if [ ! -e "$ROOT/auth.json" ]; then
  ANVIL_DEV_ROOT="$ROOT" "$NODE" "$REPO/scripts/setup-wsl-development.ts" --init-auth
fi

sudo tee "$UNIT" >/dev/null <<EOF
[Unit]
Description=Anvil v3 development server (loopback only)
After=docker.service network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$REPO
Environment=ANVIL_TLS_KEY=$TLS/server.key
Environment=ANVIL_TLS_CERT=$TLS/server.crt
Environment=ANVIL_DB_CONFIG=$ROOT/app.json
Environment=ANVIL_AUTH_CONFIG=$ROOT/auth.json
Environment=ANVIL_ARTIFACT_ROOT=$ROOT/artifacts
Environment=ANVIL_EXPORT_ROOT=$ROOT/exports
ExecStart=$NODE apps/server/main.ts
Restart=on-failure
RestartSec=5
StartLimitBurst=5
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
sudo chmod 644 "$UNIT"
sudo systemctl daemon-reload
sudo systemctl enable anvil-dev >/dev/null 2>&1
sudo systemctl restart anvil-dev

for _ in $(seq 1 20); do
  if curl -fsS --cacert "$TLS/ca.crt" https://localhost:3830/api/v1/health >/dev/null 2>&1; then
    echo "Anvil 개발 서버 정상: https://localhost:3830"
    openssl x509 -in "$TLS/ca.crt" -noout -fingerprint -sha1 -enddate
    exit 0
  fi
  sleep 1
done
echo "Anvil이 시작되지 않았습니다. 확인: sudo journalctl -u anvil-dev -n 30"
exit 1
