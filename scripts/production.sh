#!/bin/bash
# 운영 서버에 Anvil을 설치하고 백업·복원한다. 전용 DB 컨테이너와 전용 폴더만 쓰고 다른 서비스는 건드리지 않는다.
# 서버는 그 컴퓨터 안(127.0.0.1)에서만 듣는다. 밖에서는 SSH 통로로 접속한다. 인증서는 사람이 먼저 만든다.
#  install          : 빈 상태로 DB와 스키마를 만든다. 이미 있으면 아무것도 바꾸지 않고 멈춘다
#  first-login      : 첫 사용자 등록 자료를 만든다. 30분 안에 쓴다. 등록 전이면 다시 만들 수 있다
#  service          : 사용자 서비스로 등록하고 켠다. 관리자 권한은 쓰지 않는다
#  backup <폴더>    : 전체 백업 파일 하나를 만들고 14일 지난 것을 지운다. 파일은 잠기지 않는다
#  restore <파일>   : 설치되지 않은 서버에 백업을 되살린다. 덮어쓰지 않는다
#  update           : 백업한 뒤 새 이관을 적용하고 다시 켠다. 코드는 먼저 새 tag로 바꾸고 빌드해 둔다
#  status           : 상태를 본다
#  remove <이름>    : 서비스, DB, 자료를 모두 지운다. 이름을 그대로 적어야 한다
set -euo pipefail
umask 077; cd "$(dirname "$(readlink -f "$0")")/.."
N=${ANVIL_PRODUCTION_NAME:-anvil-production} DBPORT=${ANVIL_PRODUCTION_DB_PORT:-55840} ORIGIN=${ANVIL_PRODUCTION_ORIGIN:-https://127.0.0.1:3840}
NODE=${ANVIL_NODE:-/opt/node-v24.22.1-linux-x64/bin/node} IMAGE=pgvector/pgvector:0.8.2-pg15
fail(){ echo "$1" >&2; exit 1; }
[[ $N =~ ^anvil-[a-z0-9-]{1,40}$ && $DBPORT =~ ^[0-9]{4,5}$ ]] || fail PRODUCTION_NAME_INVALID
case $N in anvil-dev*|anvil-qa*) fail PRODUCTION_NAME_INVALID;; esac
R=$HOME/.local/share/$N C=$N-pg V=$N-pgdata UNIT=$HOME/.config/systemd/user/$N.service PORT=3830 HOOK=
# 인증서 폴더: 개인키 위치를 적은 tls.env, 서버 인증서 server.crt, 발급 기관의 공개 인증서 ca.crt.
TLS=${ANVIL_PRODUCTION_TLS:-$HOME/.local/share/$N-tls}
# 예행연습에서만 쓴다. 이미 도는 개발 앱과 포트가 겹치지 않게 한다.
if [ -n "${ANVIL_QA_PORT:-}" ]; then [ "$N" != anvil-production ] || fail PRODUCTION_PORT_FIXED; PORT=$ANVIL_QA_PORT HOOK="--import ./scripts/qa-port-hook.mjs"; fi
export ANVIL_DATABASE_TARGET=production ANVIL_DEV_ROOT=$R ANVIL_PG_CONTAINER=$C ANVIL_PG_PORT=$DBPORT ANVIL_DB_CONFIG=$R/migrator.json ANVIL_ORIGIN=$ORIGIN
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}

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
 [ "$(df --output=avail -k "$HOME" | tail -1)" -gt 3145728 ] || fail DISK_SPACE_LOW
}
# 이번 실행이 만든 것만 되돌린다. nothing_there를 통과한 뒤에만 건다.
undo(){ local code=$?; trap - EXIT; [ $code -eq 0 ] || { docker rm -f "$C" >/dev/null 2>&1 || true; docker volume rm "$V" >/dev/null 2>&1 || true; rm -rf "$R"; echo INSTALL_UNDONE >&2; }; exit $code; }
database(){
 mkdir -p "$R/artifacts" "$R/exports"
 # 관리자 비밀번호는 어디에도 남기지 않는다. 관리는 컨테이너 안에서만 하고 앱은 전용 역할로 접속한다.
 POSTGRES_PASSWORD=$(openssl rand -hex 24) docker run -d --name "$C" --restart unless-stopped -e POSTGRES_PASSWORD -p "127.0.0.1:$DBPORT:5432" -v "$V:/var/lib/postgresql/data" "$IMAGE" >/dev/null
 # 첫 기동은 준비 뒤 한 번 다시 켜진다. TCP로 연속해서 답할 때까지 기다린다.
 local ok=0; for _ in $(seq 120); do if docker exec "$C" pg_isready -q -h 127.0.0.1 -U postgres; then ok=$((ok+1)); [ $ok -lt 4 ] || return 0; else ok=0; fi; sleep 0.5; done; fail DB_NOT_READY
}
health(){ for _ in $(seq 60); do curl -fsS --cacert "$TLS/ca.crt" "https://127.0.0.1:$PORT/api/v1/health" >/dev/null 2>&1 && return; sleep 0.5; done; systemctl --user stop "$N"; fail "SERVER_NOT_READY journalctl --user -u $N -n 30"; }

install(){
 source_ready; nothing_there; trap undo EXIT
 database; "$NODE" scripts/setup-wsl-development.ts --create-db; "$NODE" scripts/migrate-development.ts >/dev/null; "$NODE" scripts/setup-wsl-development.ts --apply-pending-schema
 echo "INSTALLED migrations=$(echo 'SELECT count(*) FROM anvil.schema_migrations' | sql)"
}
service(){
 installed || fail NOT_INSTALLED; [ -f "$R/auth.json" ] || fail FIRST_LOGIN_REQUIRED; source_ready
 mkdir -p "$(dirname "$UNIT")"
 cat >"$UNIT" <<EOF
[Unit]
Description=Anvil server ($N, loopback only)
StartLimitIntervalSec=0

[Service]
WorkingDirectory=$PWD
EnvironmentFile=$TLS/tls.env
Environment=ANVIL_DATABASE_TARGET=production
Environment=ANVIL_ORIGIN=$ORIGIN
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
 systemctl --user daemon-reload; systemctl --user enable -q "$N"; systemctl --user restart "$N"; health; echo "SERVICE_READY $ORIGIN"
}
first_login(){
 installed || fail NOT_INSTALLED
 [ "$(echo 'SELECT count(*) FROM anvil.users' | sql)" = 0 ] || fail USER_ALREADY_REGISTERED
 echo 'DELETE FROM anvil.installation_claims WHERE consumed_at IS NULL AND NOT EXISTS(SELECT 1 FROM anvil.users)' | sql; rm -f "$R/auth.json" "$R/bootstrap.json"
 "$NODE" scripts/setup-wsl-development.ts --init-auth; [ ! -f "$UNIT" ] || { systemctl --user restart "$N"; health; }
}
backup(){
 local to=${1:-} name w; installed && [ -f "$R/auth.json" ] || fail NOT_INSTALLED; [ -d "$to" ] || fail BACKUP_FOLDER_REQUIRED; to=$(readlink -f "$to")
 name=$N-backup-$(date +%Y%m%d-%H%M%S).tar.gz; w=$(mktemp -d "$to/.making.XXXXXX"); trap 'rm -rf "'"$w"'"' EXIT
 mkdir "$w/data"; docker exec "$C" pg_dump -U postgres -Fc anvil_v3_production >"$w/data/db.dump"
 # 역할의 비밀번호는 넣지 않는다. 복원할 때 새로 만든다.
 docker exec "$C" pg_dumpall -U postgres --roles-only --no-role-passwords | grep -vE '^(CREATE|ALTER) ROLE postgres\b' >"$w/data/roles.sql"
 # 파일은 추가만 되므로 DB 다음에 복사하면 DB가 가리키는 파일이 모두 들어간다.
 cp -a "$R/artifacts" "$R/exports" "$R/auth.json" "$w/data/"; git rev-parse HEAD >"$w/data/commit"
 (cd "$w/data"; find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum >SHA256SUMS)
 tar -C "$w/data" -czf "$w/$name" .; tar -tzf "$w/$name" >/dev/null; mv "$w/$name" "$to/$name"
 # 새 백업이 끝난 뒤에만 이 이름의 14일 지난 파일을 지운다.
 find "$to" -maxdepth 1 -type f -name "$N-backup-*.tar.gz" -mtime +14 ! -name "$name" -delete; echo "BACKUP_READY $to/$name $(stat -c %s "$to/$name")"
}
restore(){
 local file=${1:-}; [ -f "$file" ] || fail BACKUP_FILE_REQUIRED; file=$(readlink -f "$file"); source_ready; nothing_there; trap undo EXIT
 mkdir -p "$R/restore"; tar -C "$R/restore" --no-same-owner -xzf "$file"; (cd "$R/restore"; sha256sum --quiet -c SHA256SUMS) || fail BACKUP_DAMAGED
 git merge-base --is-ancestor "$(cat "$R/restore/commit")" HEAD || fail BACKUP_NEWER_THAN_CODE
 database; sql postgres <"$R/restore/roles.sql"
 # 문장마다 디스크 기록을 기다리면 몇 분이 걸린다. 복원하는 동안만 기다리지 않고 끝에 한 번에 기록한다.
 docker exec -i -e PGOPTIONS='-c synchronous_commit=off' "$C" pg_restore -U postgres -C -d postgres --exit-on-error <"$R/restore/db.dump"; echo CHECKPOINT | sql postgres
 cp -a "$R/restore/artifacts" "$R/restore/exports" "$R/restore/auth.json" "$R/"; rm -rf "$R/restore"
 "$NODE" scripts/setup-wsl-development.ts --issue-credentials; "$NODE" scripts/setup-wsl-development.ts --apply-pending-schema; echo RESTORED
}
update(){ installed || fail NOT_INSTALLED; source_ready; mkdir -p "$HOME/backups"; (backup "$HOME/backups"); systemctl --user stop "$N"; "$NODE" scripts/setup-wsl-development.ts --apply-pending-schema; service; }
status(){ docker ps -a --filter "name=^$C$" --format '{{.Names}} {{.Status}}'; systemctl --user is-active "$N" || true; [ ! -d "$R" ] || du -sh "$R" | cut -f1; }
remove(){
 [ "${1:-}" = "$N" ] || fail "NAME_REQUIRED $N"
 systemctl --user disable --now -q "$N" 2>/dev/null || true; rm -f "$UNIT"; systemctl --user daemon-reload
 docker rm -f "$C" >/dev/null 2>&1 || true; docker volume rm "$V" >/dev/null 2>&1 || true; rm -rf "$R"; echo REMOVED
}
case ${1:-} in
install) install;; service) service;; first-login) first_login;; backup) backup "${2:-}";; restore) restore "${2:-}";; update) update;; status) status;; remove) remove "${2:-}";;
*) sed -n 4,11p "$0"; exit 2;;
esac
