#!/bin/bash
# 운영 서버에 Anvil을 설치하고 백업·복원한다. 앱은 컨테이너 하나로 돌고, DB는 이미 있는 공용 DB 컨테이너(shared-db) 안의 anvil database를 쓴다.
# 공용 DB에서는 anvil database와 아래 ROLES에 적은 역할만 만들고 지운다. 다른 database, 역할, 공용 DB의 설정은 바꾸지 않는다.
# 포트를 서버 밖이나 서버 자체에 열지 않는다. 중계 서버(Nginx Proxy Manager)가 같은 Docker 망에서 컨테이너 이름으로 접속한다.
# install 때 ANVIL_PRODUCTION_ORIGIN=https://도메인 과 ANVIL_PRODUCTION_NETWORK=중계 서버의 Docker 망 이름을 준다. 정한 값은 적어 두고 다음에도 쓴다.
# https는 중계 서버가 맡는다. 중계 서버와 앱 사이는 같은 서버의 Docker 망 안에서 http로 잇는다.
#  install          : anvil database와 스키마를 빈 상태로 만든다. 이미 있으면 아무것도 바꾸지 않고 멈춘다
#  first-login      : 첫 사용자 등록 자료를 만든다. 30분 안에 쓴다. 등록 전이면 다시 만들 수 있다
#  service          : 앱 컨테이너를 만들고 켠다. 서버가 다시 켜지면 함께 켜진다
#  backup <폴더>    : 전체 백업 파일 하나를 만들고 첨부 기록을 모두 확인한다. 정상이면 14일 지난 것을 지운다. 파일은 잠기지 않는다
#  restore <파일>   : 설치되지 않은 서버에 백업을 되살린다. 덮어쓰지 않는다
#  update           : 백업한 뒤 새 이관을 적용하고 다시 켠다. 코드는 먼저 새 tag로 바꾸고 빌드해 둔다
#  status           : 상태를 본다
#  remove <이름>    : 앱 컨테이너, anvil database, 자료를 모두 지운다. 이름을 그대로 적어야 한다
set -euo pipefail
# 연결이 끊겨도 실패로 끝나게 한다. 이 줄이 없으면 만들던 것을 되돌리지 않는다.
trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM
umask 077; cd "$(dirname "$(readlink -f "$0")")/.."
N=${ANVIL_PRODUCTION_NAME:-anvil-production} D=${ANVIL_PRODUCTION_DB:-shared-db} DBPORT=${ANVIL_PRODUCTION_DB_PORT:-5432}
NODE=${ANVIL_NODE:-/opt/node-v24.22.1-linux-$([ "$(uname -m)" = aarch64 ] && echo arm64 || echo x64)/bin/node}
fail(){ echo "$1" >&2; exit 1; }
[[ $N =~ ^anvil-[a-z0-9-]{1,40}$ && $DBPORT =~ ^[0-9]{4,5}$ && $D =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]] || fail PRODUCTION_NAME_INVALID
case $N in anvil-dev*|anvil-qa*|anvil-v3*) fail PRODUCTION_NAME_INVALID;; esac
# 앱 컨테이너 이름이 중계 서버에 적는 이름이다. anvil-production이면 anvil이다.
R=$HOME/.local/share/$N APP=${N%-production} PORT=3830 DB=anvil
ROLES='anvil_v3_migrator anvil_v3_app anvil_v3_provider_claim_writer anvil_v3_fn16_export_reader_owner anvil_v3_fn15_reader_owner anvil_v3_source_content_management_owner worker_owner worker_publisher'
saved(){ [ ! -f "$R/site" ] || sed -n "$1p" "$R/site"; }
ORIGIN=${ANVIL_PRODUCTION_ORIGIN:-$(saved 1)}; NET=${ANVIL_PRODUCTION_NETWORK-$(saved 2)}
export ANVIL_DATABASE_TARGET=production ANVIL_DEV_ROOT=$R ANVIL_PG_CONTAINER=$D ANVIL_PG_PORT=$DBPORT ANVIL_DB_CONFIG=$R/migrator.json ANVIL_ORIGIN=$ORIGIN

keep_site(){ printf '%s\n' "$ORIGIN" "$NET" >"$R/site"; }
# 앱이 들어갈 망과, 중계 서버로 믿을 주소 범위를 정한다.
listen(){
 "$NODE" -e 'const v=process.argv[1],u=new URL(v);if(u.protocol!=="https:"||u.origin!==v||u.port)process.exit(1)' "$ORIGIN" 2>/dev/null || fail "ORIGIN_INVALID ANVIL_PRODUCTION_ORIGIN을 https://anvil.example.com 처럼 소문자로, 포트와 끝의 / 없이 적는다"
 [ -n "$NET" ] || fail 'PROXY_NETWORK_REQUIRED ANVIL_PRODUCTION_NETWORK에 중계 서버의 Docker 망 이름을 적는다'
 PROXY=$(docker network inspect "$NET" -f '{{range .IPAM.Config}}{{.Subnet}}{{"\n"}}{{end}}' 2>/dev/null) || fail "PROXY_NETWORK_NOT_FOUND $NET"
 PROXY=$(grep -E '^[0-9.]+/[0-9]+$' <<<"$PROXY" | head -1) || fail "PROXY_NETWORK_HAS_NO_SUBNET $NET"
 DBNET=$(docker inspect "$D" -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{"\n"}}{{end}}' 2>/dev/null | head -1) || DBNET=; [ -n "$DBNET" ] || fail "DB_CONTAINER_NOT_FOUND $D"
}
free_kb(){ df --output=avail -k "$1" | tail -1; }
# 첫 등록 때 정한 주소와 다르면 앱이 켜지지 않는다. 서비스를 건드리기 전에 확인한다.
registered_origin(){ "$NODE" -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).origin' "$R/auth.json"; }
origin_same(){ local o; o=$(registered_origin); [ "$o" = "$ORIGIN" ] || fail "ORIGIN_MISMATCH 첫 등록 때 정한 주소는 $o 이다. ANVIL_PRODUCTION_ORIGIN을 이 값으로 준다"; }
# 중계 서버와 같은 망에서 컨테이너 이름으로 닿는지 본다.
proxy_reach(){
 echo "중계 서버(NPM)에 적을 곳: http $APP $PORT"
 docker run --rm --network "$NET" "$IMG" node -e 'const s=require("node:net").connect(+process.argv[2],process.argv[1],()=>process.exit(0));s.on("error",()=>process.exit(1));setTimeout(()=>process.exit(1),5000)' "$APP" "$PORT" >/dev/null 2>&1 || echo "PROXY_BLOCKED 앱은 켜졌지만 $NET 망에서 $APP 이름으로 닿지 않는다" >&2
}
image(){ IMG=$N:$(git rev-parse --short=12 HEAD); docker build -q -t "$IMG" -f deploy/production/Dockerfile . >/dev/null || fail IMAGE_BUILD_FAILED; }
# 두 번 함께 실행하면 한쪽의 되돌리기가 다른 쪽이 만든 것을 지울 수 있다.
alone(){ mkdir -p "$HOME/.local/share"; exec 9>"$HOME/.local/share/.anvil-production.lock"; flock -n 9 || fail ALREADY_RUNNING; }
running(){ docker container inspect "$APP" >/dev/null 2>&1; }
# DB 스키마를 마지막으로 맞춘 코드. 백업에 적어 두고, 복원할 때 그보다 옛 코드면 거절한다.
schema(){ git rev-parse HEAD >"$R/commit"; "$NODE" scripts/setup-wsl-development.ts --apply-pending-schema; }
sql(){ docker exec -i "$D" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d "${1:-$DB}"; }
db_ready(){ echo 'SELECT 1' | sql postgres >/dev/null 2>&1 || fail "DB_NOT_RUNNING $D"; }
installed(){ [ -f "$R/app.json" ] || return 1; db_ready; [ "$(echo "SELECT count(*) FROM pg_database WHERE datname='$DB'" | sql postgres)" = 1 ]; }
# 공용 DB에 남은 우리 것의 개수. 0이 아니면 새로 만들지 않는다.
ours(){ echo "SELECT (SELECT count(*) FROM pg_database WHERE datname='$DB')+(SELECT count(*) FROM pg_roles WHERE rolname=ANY(string_to_array('$ROLES',' ')))" | sql postgres; }
drop_ours(){ { echo "DROP DATABASE IF EXISTS $DB WITH (FORCE);"; printf 'DROP ROLE IF EXISTS %s;\n' $ROLES; } | docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$D" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres; }
source_ready(){
 [ -x "$NODE" ] || fail NODE_NOT_FOUND
 [ -f apps/web/dist/index.html ] && [ -f apps/connector/dist/bundle.json ] || fail BUILD_REQUIRED
 # 서버에서 고친 코드나 이름 없는 commit은 배포하지 않는다.
 [ "$N" != anvil-production ] || { [ -z "$(git status --porcelain --untracked-files=no)" ] && git describe --tags --exact-match HEAD >/dev/null 2>&1; } || fail RELEASE_TAG_REQUIRED
}
nothing_there(){
 # 앱은 언제나 shared-db라는 이름으로 접속한다.
 [ "$D" = shared-db ] || docker inspect "$D" -f '{{range .NetworkSettings.Networks}}{{range .Aliases}}{{println .}}{{end}}{{end}}' | grep -qxF shared-db || fail "DB_ALIAS_REQUIRED $D"
 db_ready; [ ! -e "$R" ] && ! running && [ "$(ours)" = 0 ] || fail ALREADY_INSTALLED
 [ "$(free_kb "$HOME")" -gt 3145728 ] || fail DISK_SPACE_LOW
}
# 이번 실행이 만든 것만 되돌린다. nothing_there를 통과한 뒤에만 건다.
undo(){ local code=$?; trap - EXIT; trap '' HUP INT TERM; [ $code -eq 0 ] || { if drop_ours; then rm -rf "$R"; echo INSTALL_UNDONE >&2; else echo "UNDO_INCOMPLETE $D 를 확인하고 remove를 실행한다" >&2; fi; }; exit $code; }
# 두 망에 모두 이은 뒤에 켠다. 관리용 DB 설정(migrator.json)은 앱에 주지 않는다.
run_app(){
 # 내보내기 중에 끊기면 남는 표시를 지운다. 이때는 도는 앱이 없다.
 docker stop -t 30 "$APP" >/dev/null 2>&1 || true; docker rm -f "$APP" >/dev/null 2>&1 || true; rm -f "$R/exports/.reservation"
 docker create --name "$APP" --restart unless-stopped --init --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges --log-opt max-size=10m --log-opt max-file=3 --network "$NET" \
  -e ANVIL_DATABASE_TARGET -e ANVIL_ORIGIN -e "ANVIL_PROXY=$PROXY" -e "ANVIL_DB_CONFIG=$R/app.json" -e "ANVIL_AUTH_CONFIG=$R/auth.json" \
  -e "ANVIL_ARTIFACT_ROOT=$R/artifacts" -e "ANVIL_EXPORT_ROOT=$R/exports" -e ANVIL_EXECUTION_CONFIG=/app/deploy/production/execution.json \
  -v "$R/app.json:$R/app.json:ro" -v "$R/auth.json:$R/auth.json:ro" -v "$R/artifacts:$R/artifacts" -v "$R/exports:$R/exports" "$IMG" >/dev/null
 [ "$DBNET" = "$NET" ] || docker network connect "$DBNET" "$APP"
 docker start "$APP" >/dev/null
}
health(){
 local ip
 for _ in $(seq 60); do ip=$(docker inspect "$APP" -f "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" 2>/dev/null) || ip=
  [ -z "$ip" ] || ! curl -fsS -m 5 "http://$ip:$PORT/api/v1/health" >/dev/null 2>&1 || return 0; sleep 0.5; done
 docker stop "$APP" >/dev/null; fail "SERVER_NOT_READY docker logs --tail 30 $APP"
}

install(){
 source_ready; listen; nothing_there; image; nothing_there; trap undo EXIT
 mkdir -p "$R/artifacts" "$R/exports"; keep_site; "$NODE" scripts/setup-wsl-development.ts --create-db; "$NODE" scripts/migrate-development.ts >/dev/null; schema
 echo "INSTALLED migrations=$(echo 'SELECT count(*) FROM anvil.schema_migrations' | sql)"
}
# 코드만 바꾸고 update를 건너뛰면 새 코드가 옛 DB 위에서 돈다.
schema_same(){ [ ! -f "$R/rollback" ] || fail 'UPDATE_INCOMPLETE update를 다시 실행한다'; [ "$(cat "$R/commit")" = "$(git rev-parse HEAD)" ] || fail 'UPDATE_REQUIRED 코드가 바뀌었다. update를 실행한다'; }
service(){ installed || fail NOT_INSTALLED; schema_same; start; }
start(){
 installed || fail NOT_INSTALLED; [ -f "$R/auth.json" ] || fail FIRST_LOGIN_REQUIRED; source_ready; origin_same; listen; keep_site; image
 run_app; health
 # 여기서 업데이트는 끝났다. 뒤의 확인이 끊겨도 실패로 안내하지 않는다.
 trap - EXIT; rm -f "$R/rollback"; echo "SERVICE_READY $ORIGIN"; proxy_reach
 # 지난 코드의 이미지가 쌓이지 않게 한다.
 docker images "$N" --format '{{.Repository}}:{{.Tag}}' | grep -vxF "$IMG" | xargs -r docker rmi >/dev/null 2>&1 || true
}
first_login(){
 installed || fail NOT_INSTALLED; schema_same; listen; source_ready; image
 [ "$(echo 'SELECT count(*) FROM anvil.users' | sql)" = 0 ] || fail USER_ALREADY_REGISTERED
 ! running || docker stop "$APP" >/dev/null
 echo 'DELETE FROM anvil.installation_claims WHERE consumed_at IS NULL AND NOT EXISTS(SELECT 1 FROM anvil.users)' | sql; rm -rf "$R/auth.json" "$R/bootstrap.json"
 docker run --rm --network "$DBNET" --user "$(id -u):$(id -g)" --cap-drop ALL -v "$R:$R" -e ANVIL_DATABASE_TARGET -e ANVIL_DEV_ROOT -e ANVIL_ORIGIN "$IMG" node scripts/setup-wsl-development.ts --init-auth
 keep_site; ! running || start
}
# 끝난 첨부 기록을 모두 자세히 확인한다. 저장할 때는 바뀐 기록만 보므로 DB를 직접 고쳐 생긴 손상은 여기서 찾는다. 읽기만 한다.
# 다른 종류의 기록은 로그인한 사용자의 정보가 있어야 확인되므로 넣지 않는다. 그 기록은 저장할 때마다 모두 확인한다.
storage_check(){
 local bad
 bad=$(echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='5min';
  SELECT project_id,count(*) FROM anvil.project_storage_reservations z
   WHERE phase='SETTLED' AND part_kind='ARTIFACT' AND anvil.quota_settled_complete(z) IS NOT TRUE GROUP BY 1; COMMIT;" | sql) || { echo 'STORAGE_CHECK UNKNOWN'; return 1; }
 [ -n "$bad" ] || { echo 'STORAGE_CHECK OK'; return 0; }
 echo "STORAGE_CHECK FAILED "$bad; return 1
}
backup(){
 local to=${1:-} name w need keep; installed && [ -f "$R/auth.json" ] && [ -f "$R/commit" ] || fail NOT_INSTALLED; [ -d "$to" ] || fail BACKUP_FOLDER_REQUIRED; to=$(readlink -f "$to")
 # 전원이 꺼지는 등으로 남은 하루 지난 미완성 폴더를 먼저 치운다.
 find "$to" -maxdepth 1 -type d -name ".making-$N.??????" -mtime +0 -exec rm -rf {} +
 # 사본과 압축 파일이 함께 놓인다. 디스크가 차면 같은 서버의 다른 서비스도 멈춘다.
 need=$(( $(du -skc "$R/artifacts" "$R/exports" | tail -1 | cut -f1) + $(echo "SELECT pg_database_size('$DB')/1024" | sql) ))
 [ "$(free_kb "$to")" -gt $((need*2+1048576)) ] || fail DISK_SPACE_LOW
 name=$N-backup-$(date +%Y%m%d-%H%M%S).tar.gz; w=$(mktemp -d "$to/.making-$N.XXXXXX"); trap 'trap "" HUP INT TERM; docker unpause "$APP" >/dev/null 2>&1 || true; rm -rf "'"$w"'"' EXIT
 # 앱은 임시 파일과 채택이 끝난 초안을 지운다. DB와 파일이 어긋나지 않게 두 가지를 복사하는 동안만 앱을 멈춰 둔다.
 mkdir "$w/data"; docker pause "$APP" >/dev/null 2>&1 || true
 docker exec "$D" pg_dump -U postgres -Fc -Z0 "$DB" >"$w/data/db.dump"
 [ ! -f "$R/site" ] || cp "$R/site" "$w/data/"; cp -a "$R/artifacts" "$R/exports" "$R/auth.json" "$R/commit" "$w/data/"; docker unpause "$APP" >/dev/null 2>&1 || true
 # 내보내기 중이라는 표시가 남으면 복원한 서버에서 내보내기를 할 수 없다.
 rm -f "$w/data/exports/.reservation"
 # 공용 DB의 다른 역할은 빼고 우리 역할만 담는다. 비밀번호는 넣지 않고 복원할 때 새로 만든다.
 docker exec "$D" pg_dumpall -U postgres --roles-only --no-role-passwords | grep -E "^((CREATE|ALTER) ROLE|GRANT) (${ROLES// /|})[ ;]" >"$w/data/roles.sql"
 [ "$(grep -c '^CREATE ROLE' "$w/data/roles.sql")" = "$(wc -w <<<"$ROLES")" ] || fail BACKUP_ROLES_INCOMPLETE
 (cd "$w/data"; find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum >SHA256SUMS)
 tar -C "$w/data" -czf "$w/$name" .; tar -tzf "$w/$name" >/dev/null; mv "$w/$name" "$to/$name"
 rm -rf "$w"; echo "$to/$name" >"$R/last-backup"; echo "BACKUP_READY $to/$name $(stat -c %s "$to/$name")"
 # 업데이트는 앱을 꺼 둔 채 부른다. 오래 걸리지 않게 확인과 정리는 매일 백업에 맡긴다.
 [ "${2:-}" != update ] || return 0
 # 기록에 이상이 있으면 멀쩡한 지난 백업이 필요할 수 있다. 새 백업은 그대로 두고 지난 것을 지우지 않는다.
 storage_check || { echo '첨부 기록을 확인할 때까지 지난 백업을 지우지 않는다' >&2; return 0; }
 # 새 백업이 끝난 뒤에만 이 이름의 14일 지난 파일을 지운다. 업데이트 때 만든 것도 함께 본다.
 # 끝나지 않은 업데이트를 되돌릴 파일은 기간이 지나도 남긴다.
 keep=$(cat "$R/rollback" 2>/dev/null) || keep=
 mkdir -p "$HOME/backups"; find "$to" "$HOME/backups" -maxdepth 1 -type f -name "$N-backup-*.tar.gz" -mtime +13 ! -name "$name" ! -name "${keep##*/}" -delete
}
restore(){
 local file=${1:-} size; [ -f "$file" ] || fail BACKUP_FILE_REQUIRED; file=$(readlink -f "$file"); source_ready; nothing_there
 size=$(gzip -dc "$file" | wc -c) || fail BACKUP_DAMAGED
 # 푼 파일, 표와 색인, DB 기록이 함께 놓인다. 디스크가 차면 공용 DB를 쓰는 다른 서비스도 멈춘다.
 [ "$(free_kb "$HOME")" -gt $((size/1024*4+3145728)) ] || fail DISK_SPACE_LOW; nothing_there
 trap undo EXIT; mkdir -p "$R/restore"; tar -C "$R/restore" --no-same-owner -xzf "$file"; (cd "$R/restore"; sha256sum --quiet -c SHA256SUMS) || fail BACKUP_DAMAGED
 git merge-base --is-ancestor "$(cat "$R/restore/commit")" HEAD || fail BACKUP_NEWER_THAN_CODE
 mkdir -p "$R/artifacts" "$R/exports"; sql postgres <"$R/restore/roles.sql"
 # 문장마다 디스크 기록을 기다리면 몇 분이 걸린다. 복원하는 동안만 기다리지 않고 끝에 한 번에 기록한다.
 docker exec -i -e PGOPTIONS='-c synchronous_commit=off' "$D" pg_restore -U postgres -C -d postgres --exit-on-error <"$R/restore/db.dump"; echo CHECKPOINT | sql postgres
 rmdir "$R/artifacts" "$R/exports"; mv "$R/restore/artifacts" "$R/restore/exports" "$R/restore/auth.json" "$R/"
 # 주소는 첫 등록 때 정한 것을 그대로 쓴다. 서버가 바뀌어 망 이름이 다르면 ANVIL_PRODUCTION_NETWORK로 새로 준다.
 ORIGIN=$(registered_origin); [ -n "$NET" ] || [ ! -f "$R/restore/site" ] || NET=$(sed -n 2p "$R/restore/site")
 keep_site; echo "ORIGIN $ORIGIN"; rm -rf "$R/restore"
 "$NODE" scripts/setup-wsl-development.ts --issue-credentials; schema
 # 복원은 여기서 끝났다. 뒤의 확인에 이상이 있거나 끊겨도 되살린 자료를 지우지 않는다.
 trap - EXIT; echo RESTORED; storage_check || echo '되살린 자료는 그대로 두었다. 첨부 기록을 확인한다' >&2
}
update_failed(){
 [ $? -ne 0 ] || return 0
 trap '' HUP INT TERM; docker stop "$APP" >/dev/null 2>&1 || true
 echo "UPDATE_FAILED 앱은 꺼져 있다. 원인을 고쳐 update를 다시 실행한다" >&2
 # 되돌릴 파일이 없는데 remove를 안내하면 자료를 모두 잃는다.
 if [ -f "$R/rollback" ] && [ ! -f "$(cat "$R/rollback")" ]; then echo "remove하지 않는다. 되돌릴 백업 $(cat "$R/rollback") 파일이 서버에 없다. 보관해 둔 사본을 그 자리에 먼저 되돌려 놓는다" >&2
 elif [ -f "$R/rollback" ]; then echo "되돌리려면 이전 tag로 바꿔 빌드하고 remove 뒤 $(cat "$R/rollback") 파일을 restore한다" >&2
 else echo "DB는 바뀌지 않았다. remove하지 않는다. 되돌리려면 이전 tag로 바꿔 빌드하고 service를 실행한다" >&2; fi
}
update(){
 installed || fail NOT_INSTALLED; source_ready; origin_same; listen; image; mkdir -p "$HOME/backups"
 # 실패하면 꺼 둔다. 중간까지 바뀐 DB 위에서 서버가 다시 켜질 때 앱이 저절로 켜지지 않게 한다.
 trap update_failed EXIT
 ! running || docker stop "$APP" >/dev/null; (backup "$HOME/backups" update)
 # 여러 번 실패해도 처음 바꾸기 전의 백업을 가리킨다. 그 뒤의 백업은 이미 새 코드에 맞춰져 이전 tag로 되살릴 수 없다.
 [ -f "$R/rollback" ] || cp "$R/last-backup" "$R/rollback"
 schema; start
}
status(){
 # 중계 서버의 Docker 망을 다시 만들면 주소 범위가 바뀔 수 있다.
 ! running || ( listen; docker inspect "$APP" -f '{{range .Config.Env}}{{println .}}{{end}}' | grep -qxF "ANVIL_PROXY=$PROXY" ) || echo "PROXY_ADDRESS_CHANGED service를 다시 실행한다"
 docker ps -a --filter "name=^($APP|$D)$" --format '{{.Names}} {{.Status}}'; [ ! -d "$R" ] || du -sh "$R" | cut -f1
}
remove(){
 [ "${1:-}" = "$N" ] || fail "NAME_REQUIRED $N"
 # DB 이름은 하나뿐이다. 이 이름으로 설치한 기록이 없으면 남의 것일 수 있으므로 지우지 않는다.
 [ -d "$R" ] || fail "NOT_INSTALLED $N"; docker info >/dev/null 2>&1 || fail DOCKER_NOT_READY
 db_ready; docker rm -f "$APP" >/dev/null 2>&1 || true
 # 자료가 남았는데 지웠다고 알리지 않는다.
 ! running && drop_ours && [ "$(ours)" = 0 ] || fail REMOVE_INCOMPLETE
 docker images "$N" --format '{{.Repository}}:{{.Tag}}' | xargs -r docker rmi >/dev/null 2>&1 || true
 rm -rf "$R"; echo REMOVED
}
case ${1:-} in install|service|first-login|backup|restore|update|remove) alone;; esac
case ${1:-} in
install) install;; service) service;; first-login) first_login;; backup) backup "${2:-}";; restore) restore "${2:-}";; update) update;; status) status;; remove) remove "${2:-}";;
*) sed -n 7,14p "$0"; exit 2;;
esac
