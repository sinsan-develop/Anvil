#!/bin/bash
# 운영 서버에 Anvil을 설치하고 백업·복원한다. 전용 DB 컨테이너와 전용 폴더만 쓰고 다른 서비스는 건드리지 않는다.
# 서버는 그 컴퓨터 안(127.0.0.1)에서만 듣는다. 밖에서는 SSH 통로로 접속한다. 인증서는 사람이 먼저 만든다.
# 도메인으로 쓰려면 install 때 ANVIL_PRODUCTION_ORIGIN=https://도메인 과 ANVIL_PRODUCTION_NETWORK=중계 서버(Nginx Proxy Manager)의
# Docker 망 이름을 준다. 그 망의 게이트웨이 주소에서만 듣는다. 중계 서버가 host 망이면 host라고 적는다. 정한 값은 적어 두고 다음에도 쓴다.
#  install          : 빈 상태로 DB와 스키마를 만든다. 이미 있으면 아무것도 바꾸지 않고 멈춘다
#  first-login      : 첫 사용자 등록 자료를 만든다. 30분 안에 쓴다. 등록 전이면 다시 만들 수 있다
#  service          : 사용자 서비스로 등록하고 켠다. 관리자 권한은 쓰지 않는다
#  backup <폴더>    : 전체 백업 파일 하나를 만들고 14일 지난 것을 지운다. 파일은 잠기지 않는다
#  restore <파일>   : 설치되지 않은 서버에 백업을 되살린다. 덮어쓰지 않는다
#  update           : 백업한 뒤 새 이관을 적용하고 다시 켠다. 코드는 먼저 새 tag로 바꾸고 빌드해 둔다
#  status           : 상태를 본다
#  remove <이름>    : 서비스, DB, 자료를 모두 지운다. 이름을 그대로 적어야 한다
set -euo pipefail
# 연결이 끊겨도 실패로 끝나게 한다. 이 줄이 없으면 만들던 것을 되돌리지 않는다.
trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
umask 077; cd "$(dirname "$(readlink -f "$0")")/.."
N=${ANVIL_PRODUCTION_NAME:-anvil-production} DBPORT=${ANVIL_PRODUCTION_DB_PORT:-55840}
NODE=${ANVIL_NODE:-/opt/node-v24.22.1-linux-$([ "$(uname -m)" = aarch64 ] && echo arm64 || echo x64)/bin/node} IMAGE=pgvector/pgvector:0.8.2-pg15
fail(){ echo "$1" >&2; exit 1; }
[[ $N =~ ^anvil-[a-z0-9-]{1,40}$ && $DBPORT =~ ^[0-9]{4,5}$ ]] || fail PRODUCTION_NAME_INVALID
case $N in anvil-dev*|anvil-qa*|anvil-v3*) fail PRODUCTION_NAME_INVALID;; esac
R=$HOME/.local/share/$N C=$N-pg V=$N-pgdata UNIT=$HOME/.config/systemd/user/$N.service PORT=3830 HOOK=
saved(){ [ ! -f "$R/site" ] || sed -n "$1p" "$R/site"; }
ORIGIN=${ANVIL_PRODUCTION_ORIGIN:-$(saved 1)}; ORIGIN=${ORIGIN:-https://127.0.0.1:3840} NET=${ANVIL_PRODUCTION_NETWORK-$(saved 2)}
# 인증서 폴더: 개인키 위치를 적은 tls.env, 서버 인증서 server.crt, 발급 기관의 공개 인증서 ca.crt.
TLS=${ANVIL_PRODUCTION_TLS:-$HOME/.local/share/$N-tls}
# 예행연습에서만 쓴다. 이미 도는 개발 앱과 포트가 겹치지 않게 한다.
if [ -n "${ANVIL_QA_PORT:-}" ]; then [ "$N" != anvil-production ] || fail PRODUCTION_PORT_FIXED; PORT=$ANVIL_QA_PORT HOOK="--import ./scripts/qa-port-hook.mjs"; fi
export ANVIL_DATABASE_TARGET=production ANVIL_DEV_ROOT=$R ANVIL_PG_CONTAINER=$C ANVIL_PG_PORT=$DBPORT ANVIL_DB_CONFIG=$R/migrator.json ANVIL_ORIGIN=$ORIGIN
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}

keep_site(){ printf '%s\n' "$ORIGIN" "$NET" >"$R/site"; }
# 어디에서 듣고 누구를 중계 서버로 믿을지 정한다.
listen(){
 local found; HOST=127.0.0.1 PROXY=
 "$NODE" -e 'const v=process.argv[1],u=new URL(v);if(u.protocol!=="https:"||u.origin!==v||process.argv[2]&&u.port)process.exit(1)' "$ORIGIN" "$NET" 2>/dev/null || fail "ORIGIN_INVALID $ORIGIN 처럼 쓸 수 없다. https://anvil.example.com 처럼 소문자로, 끝에 / 없이 적는다. 중계 서버를 쓰면 포트도 뺀다"
 case $NET in
 '') [[ $ORIGIN =~ ^https://(127\.0\.0\.1|localhost):[0-9]+$ ]] || fail 'PROXY_NETWORK_REQUIRED 도메인을 쓰려면 ANVIL_PRODUCTION_NETWORK를 정한다';;
 host) PROXY=127.0.0.1;;
 *) found=$(docker network inspect "$NET" -f '{{range .IPAM.Config}}{{.Gateway}}|{{.Subnet}}{{"\n"}}{{end}}' 2>/dev/null) || fail "PROXY_NETWORK_NOT_FOUND $NET"
  found=$(grep -E '^[0-9.]+\|[0-9.]+/[0-9]+$' <<<"$found" | head -1) || fail "PROXY_NETWORK_HAS_NO_GATEWAY $NET 게이트웨이 주소가 정해진 망이어야 한다"
  HOST=${found%|*} PROXY=${found#*|};;
 esac
}
free_kb(){ df --output=avail -k "$1" | tail -1; }
# 첫 등록 때 정한 주소와 다르면 앱이 켜지지 않는다. 서비스를 건드리기 전에 확인한다.
registered_origin(){ "$NODE" -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).origin' "$R/auth.json"; }
origin_same(){ local o; o=$(registered_origin); [ "$o" = "$ORIGIN" ] || fail "ORIGIN_MISMATCH 첫 등록 때 정한 주소는 $o 이다. ANVIL_PRODUCTION_ORIGIN을 이 값으로 준다"; }
# 앱 상태는 이 컴퓨터 안에서 본 것이다. 중계 서버가 있는 망에서도 닿는지 따로 본다. 서버 방화벽이 막는 경우가 많다.
proxy_reach(){
 [ -n "$PROXY" ] || return 0; echo "중계 서버(NPM)에 적을 곳: https $HOST $PORT"; [ "$NET" != host ] || return 0
 docker run --rm --network "$NET" --entrypoint timeout "$IMAGE" 5 bash -c "exec 3<>/dev/tcp/$HOST/$PORT" >/dev/null 2>&1 || echo "PROXY_BLOCKED 앱은 켜졌지만 $NET 망에서 닿지 않는다. 서버 방화벽에서 $PROXY 가 $HOST 의 $PORT/tcp 로 들어오는 것을 허용해야 한다" >&2
}
# DB 스키마를 마지막으로 맞춘 코드. 백업에 적어 두고, 복원할 때 그보다 옛 코드면 거절한다.
schema(){ git rev-parse HEAD >"$R/commit"; "$NODE" scripts/setup-wsl-development.ts --apply-pending-schema; }
installed(){ [ -f "$R/app.json" ] && docker container inspect "$C" >/dev/null 2>&1; }
sql(){ docker exec -i "$C" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d "${1:-anvil_v3_production}"; }
source_ready(){
 [ -x "$NODE" ] || fail NODE_NOT_FOUND
 [ -f apps/web/dist/index.html ] && [ -f apps/connector/dist/bundle.json ] || fail BUILD_REQUIRED
 [ -f "$TLS/tls.env" ] && [ -f "$TLS/server.crt" ] && [ -f "$TLS/ca.crt" ] || fail CERTIFICATE_REQUIRED
 # 서버에서 고친 코드나 이름 없는 commit은 배포하지 않는다.
 [ "$N" != anvil-production ] || { [ -z "$(git status --porcelain --untracked-files=no)" ] && git describe --tags --exact-match HEAD >/dev/null 2>&1; } || fail RELEASE_TAG_REQUIRED
}
nothing_there(){
 [ ! -e "$R" ] && [ ! -e "$UNIT" ] && ! docker container inspect "$C" >/dev/null 2>&1 && ! docker volume inspect "$V" >/dev/null 2>&1 || fail ALREADY_INSTALLED
 [ "$(free_kb "$HOME")" -gt 3145728 ] || fail DISK_SPACE_LOW
}
# 이번 실행이 만든 것만 되돌린다. nothing_there를 통과한 뒤에만 건다.
undo(){ local code=$?; trap - EXIT; trap '' HUP INT TERM; [ $code -eq 0 ] || { docker rm -f "$C" >/dev/null 2>&1 || true; docker volume rm "$V" >/dev/null 2>&1 || true; rm -rf "$R"; echo INSTALL_UNDONE >&2; }; exit $code; }
database(){
 mkdir -p "$R/artifacts" "$R/exports"
 # 관리자 비밀번호는 컨테이너를 만들 때만 쓰고 바로 무효로 한다. 관리는 컨테이너 안에서만 하고 앱은 전용 역할로 접속한다.
 POSTGRES_PASSWORD=$(openssl rand -hex 24) docker run -d --name "$C" --restart unless-stopped -e POSTGRES_PASSWORD -p "127.0.0.1:$DBPORT:5432" -v "$V:/var/lib/postgresql/data" "$IMAGE" >/dev/null
 # 첫 기동은 준비 뒤 한 번 다시 켜진다. TCP로 연속해서 답할 때까지 기다린다.
 local ok=0; for _ in $(seq 120); do if docker exec "$C" pg_isready -q -h 127.0.0.1 -U postgres; then ok=$((ok+1)); [ $ok -lt 4 ] || { echo 'ALTER ROLE postgres PASSWORD NULL' | sql postgres; return; }; else ok=0; fi; sleep 0.5; done; fail DB_NOT_READY
}
health(){ for _ in $(seq 60); do curl -fsS --cacert "$TLS/ca.crt" --connect-to "::$HOST:$PORT" "https://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 && return; sleep 0.5; done; systemctl --user disable --now -q "$N"; fail "SERVER_NOT_READY journalctl --user -u $N -n 30"; }

install(){
 source_ready; listen; nothing_there; trap undo EXIT
 database; keep_site; "$NODE" scripts/setup-wsl-development.ts --create-db; "$NODE" scripts/migrate-development.ts >/dev/null; schema
 echo "INSTALLED migrations=$(echo 'SELECT count(*) FROM anvil.schema_migrations' | sql)"
}
service(){ [ ! -f "$R/rollback" ] || fail 'UPDATE_INCOMPLETE update를 다시 실행한다'; start; }
start(){
 installed || fail NOT_INSTALLED; [ -f "$R/auth.json" ] || fail FIRST_LOGIN_REQUIRED; source_ready; origin_same; listen; keep_site
 echo 'SELECT 1' | sql >/dev/null 2>&1 || fail DB_NOT_RUNNING
 mkdir -p "$(dirname "$UNIT")"
 cat >"$UNIT" <<EOF
[Unit]
Description=Anvil server ($N, $HOST only)
StartLimitIntervalSec=0

[Service]
WorkingDirectory=$PWD
EnvironmentFile=$TLS/tls.env
Environment=ANVIL_DATABASE_TARGET=production
Environment=ANVIL_ORIGIN=$ORIGIN
Environment=ANVIL_HOST=$HOST
${PROXY:+Environment=ANVIL_PROXY=$PROXY}
Environment=ANVIL_TLS_CERT=$TLS/server.crt
Environment=ANVIL_TLS_CA=$TLS/ca.crt
Environment=ANVIL_DB_CONFIG=$R/app.json
Environment=ANVIL_AUTH_CONFIG=$R/auth.json
Environment=ANVIL_ARTIFACT_ROOT=$R/artifacts
Environment=ANVIL_EXPORT_ROOT=$R/exports
Environment=ANVIL_EXECUTION_CONFIG=$PWD/deploy/production/execution.json
${HOOK:+Environment=ANVIL_QA_PORT=$PORT}
ExecStart=$NODE $HOOK apps/server/main.ts
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
EOF
 # 로그인하지 않아도 서버가 켜질 때 함께 켜지게 한다. 예행연습에서는 이 컴퓨터 설정을 바꾸지 않는다.
 [ -n "$HOOK" ] || loginctl enable-linger
 systemctl --user daemon-reload; systemctl --user enable -q "$N"; systemctl --user restart "$N"; health
 # 여기서 업데이트는 끝났다. 뒤의 확인이 끊겨도 실패로 안내하지 않는다.
 trap - EXIT; rm -f "$R/rollback"; echo "SERVICE_READY $ORIGIN"; proxy_reach
}
first_login(){
 installed || fail NOT_INSTALLED; [ ! -f "$R/rollback" ] || fail 'UPDATE_INCOMPLETE update를 다시 실행한다'; listen; [ ! -f "$UNIT" ] || source_ready
 [ "$(echo 'SELECT count(*) FROM anvil.users' | sql)" = 0 ] || fail USER_ALREADY_REGISTERED
 echo 'DELETE FROM anvil.installation_claims WHERE consumed_at IS NULL AND NOT EXISTS(SELECT 1 FROM anvil.users)' | sql; rm -f "$R/auth.json" "$R/bootstrap.json"
 "$NODE" scripts/setup-wsl-development.ts --init-auth; keep_site; [ ! -f "$UNIT" ] || start
}
backup(){
 local to=${1:-} name w need; installed && [ -f "$R/auth.json" ] && [ -f "$R/commit" ] || fail NOT_INSTALLED; [ -d "$to" ] || fail BACKUP_FOLDER_REQUIRED; to=$(readlink -f "$to")
 # 전원이 꺼지는 등으로 남은 하루 지난 미완성 폴더를 먼저 치운다.
 find "$to" -maxdepth 1 -type d -name ".making-$N.??????" -mtime +0 -exec rm -rf {} +
 # 사본과 압축 파일이 함께 놓인다. 디스크가 차면 같은 서버의 다른 서비스도 멈춘다.
 need=$(( $(du -skc "$R/artifacts" "$R/exports" | tail -1 | cut -f1) + $(echo "SELECT pg_database_size('anvil_v3_production')/1024" | sql) ))
 [ "$(free_kb "$to")" -gt $((need*2+1048576)) ] || fail DISK_SPACE_LOW
 name=$N-backup-$(date +%Y%m%d-%H%M%S).tar.gz; w=$(mktemp -d "$to/.making-$N.XXXXXX"); trap 'trap "" HUP INT TERM; systemctl --user kill -s CONT "$N" 2>/dev/null || true; rm -rf "'"$w"'"' EXIT
 # 앱은 임시 파일과 채택이 끝난 초안을 지운다. DB와 파일이 어긋나지 않게 두 가지를 복사하는 동안만 앱을 멈춰 둔다.
 mkdir "$w/data"; systemctl --user kill -s STOP "$N" 2>/dev/null || true
 docker exec "$C" pg_dump -U postgres -Fc anvil_v3_production >"$w/data/db.dump"
 [ ! -f "$R/site" ] || cp "$R/site" "$w/data/"; cp -a "$R/artifacts" "$R/exports" "$R/auth.json" "$R/commit" "$w/data/"; systemctl --user kill -s CONT "$N" 2>/dev/null || true
 # 내보내기 중이라는 표시가 남으면 복원한 서버에서 내보내기를 할 수 없다.
 rm -f "$w/data/exports/.reservation"
 # 역할의 비밀번호는 넣지 않는다. 복원할 때 새로 만든다.
 docker exec "$C" pg_dumpall -U postgres --roles-only --no-role-passwords | grep -vE '^(CREATE|ALTER) ROLE postgres\b' >"$w/data/roles.sql"
 (cd "$w/data"; find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum >SHA256SUMS)
 tar -C "$w/data" -czf "$w/$name" .; tar -tzf "$w/$name" >/dev/null; mv "$w/$name" "$to/$name"
 # 새 백업이 끝난 뒤에만 이 이름의 14일 지난 파일을 지운다. 업데이트 때 만든 것도 함께 본다.
 mkdir -p "$HOME/backups"; find "$to" "$HOME/backups" -maxdepth 1 -type f -name "$N-backup-*.tar.gz" -mtime +13 ! -name "$name" -delete; echo "$to/$name" >"$R/last-backup"; echo "BACKUP_READY $to/$name $(stat -c %s "$to/$name")"
}
restore(){
 local file=${1:-} size; [ -f "$file" ] || fail BACKUP_FILE_REQUIRED; file=$(readlink -f "$file"); source_ready; nothing_there
 size=$(gzip -dc "$file" | wc -c) || fail BACKUP_DAMAGED; [ "$(free_kb "$HOME")" -gt $((size/1024+3145728)) ] || fail DISK_SPACE_LOW
 trap undo EXIT; mkdir -p "$R/restore"; tar -C "$R/restore" --no-same-owner -xzf "$file"; (cd "$R/restore"; sha256sum --quiet -c SHA256SUMS) || fail BACKUP_DAMAGED
 git merge-base --is-ancestor "$(cat "$R/restore/commit")" HEAD || fail BACKUP_NEWER_THAN_CODE
 database; sql postgres <"$R/restore/roles.sql"
 # 문장마다 디스크 기록을 기다리면 몇 분이 걸린다. 복원하는 동안만 기다리지 않고 끝에 한 번에 기록한다.
 docker exec -i -e PGOPTIONS='-c synchronous_commit=off' "$C" pg_restore -U postgres -C -d postgres --exit-on-error <"$R/restore/db.dump"; echo CHECKPOINT | sql postgres
 rmdir "$R/artifacts" "$R/exports"; mv "$R/restore/artifacts" "$R/restore/exports" "$R/restore/auth.json" "$R/"
 # 주소는 첫 등록 때 정한 것을 그대로 쓴다. 서버가 바뀌어 망 이름이 다르면 ANVIL_PRODUCTION_NETWORK로 새로 준다.
 ORIGIN=$(registered_origin); [ -n "$NET" ] || [ ! -f "$R/restore/site" ] || NET=$(sed -n 2p "$R/restore/site")
 case $ORIGIN in https://127.0.0.1:*|https://localhost:*) NET=;; esac; keep_site; echo "ORIGIN $ORIGIN"; rm -rf "$R/restore"
 "$NODE" scripts/setup-wsl-development.ts --issue-credentials; schema; echo RESTORED
}
update_failed(){
 [ $? -ne 0 ] || return 0
 echo "UPDATE_FAILED 앱은 꺼져 있다. 원인을 고쳐 update를 다시 실행한다" >&2
 if [ -f "$R/rollback" ]; then echo "되돌리려면 이전 tag로 바꿔 빌드하고 remove 뒤 $(cat "$R/rollback") 파일을 restore한다" >&2
 else echo "DB는 바뀌지 않았다. remove하지 않는다. 되돌리려면 이전 tag로 바꿔 빌드하고 service를 실행한다" >&2; fi
}
update(){
 installed || fail NOT_INSTALLED; source_ready; origin_same; listen; mkdir -p "$HOME/backups"
 # 실패하면 꺼 둔다. 중간까지 바뀐 DB 위에서 서버가 다시 켜질 때 앱이 저절로 켜지지 않게 한다.
 trap update_failed EXIT
 systemctl --user disable --now -q "$N"; (backup "$HOME/backups")
 # 여러 번 실패해도 처음 바꾸기 전의 백업을 가리킨다. 그 뒤의 백업은 이미 새 코드에 맞춰져 이전 tag로 되살릴 수 없다.
 [ -f "$R/rollback" ] || cp "$R/last-backup" "$R/rollback"
 schema; start
}
status(){
 # 중계 서버의 Docker 망을 다시 만들면 주소가 바뀔 수 있다.
 [ -z "$NET" ] || [ ! -f "$UNIT" ] || ( listen; grep -qx "Environment=ANVIL_HOST=$HOST" "$UNIT" && grep -qx "Environment=ANVIL_PROXY=$PROXY" "$UNIT" ) || echo "PROXY_ADDRESS_CHANGED service를 다시 실행하고 중계 서버에 새 주소를 적는다"
 docker ps -a --filter "name=^$C$" --format '{{.Names}} {{.Status}}'; systemctl --user is-active "$N" || true; [ ! -d "$R" ] || du -sh "$R" | cut -f1
}
remove(){
 [ "${1:-}" = "$N" ] || fail "NAME_REQUIRED $N"
 docker info >/dev/null 2>&1 || fail DOCKER_NOT_READY
 systemctl --user disable --now -q "$N" 2>/dev/null || true; rm -f "$UNIT"; systemctl --user daemon-reload
 docker rm -f "$C" >/dev/null 2>&1 || true; docker volume rm "$V" >/dev/null 2>&1 || true
 # 자료가 남았는데 지웠다고 알리지 않는다.
 ! docker container inspect "$C" >/dev/null 2>&1 && ! docker volume inspect "$V" >/dev/null 2>&1 || fail REMOVE_INCOMPLETE
 rm -rf "$R"; echo REMOVED
}
case ${1:-} in
install) install;; service) service;; first-login) first_login;; backup) backup "${2:-}";; restore) restore "${2:-}";; update) update;; status) status;; remove) remove "${2:-}";;
*) sed -n 6,13p "$0"; exit 2;;
esac
