#!/bin/bash
# 개발 DB·개발 앱과 분리된 격리 QA 환경. 계정과 자료는 남아서 다음 확인에 다시 쓴다.
# 사용: qa-environment.sh setup | start | stop | status | remove
#  setup  : 전용 DB 컨테이너, 스키마, 역할별 계정을 만든다 (한 번만). 인증서와 tls.env는 사용자가 먼저 만든다
#  start  : 이 소스의 앱을 https://localhost:3831 로 켠다. 화면은 미리 npm run build 해 둔다
#  remove : 이 환경의 컨테이너, 볼륨, 설정을 모두 지운다
set -euo pipefail
export PATH=/opt/node-v24.22.1-linux-x64/bin:$PATH ANVIL_QA_PORT=3831; umask 077; cd "$(dirname "$0")/.."
N=anvil-qa-pg V=anvil-qa-pgdata DBPORT=55831 R=$HOME/.local/share/anvil-qa HOOK="--import ./scripts/qa-port-hook.mjs"
export ANVIL_DEV_ROOT=$R ANVIL_PG_CONTAINER=$N ANVIL_PG_PORT=$DBPORT ANVIL_DB_CONFIG=$R/migrator.json
db(){ docker start $N >/dev/null; for j in $(seq 80); do docker exec $N pg_isready -q -h 127.0.0.1 -U postgres && return; sleep 0.5; done; echo QA_DB_NOT_READY; return 1; }
running(){ [ -f $R/app.pid ] && grep -qz qa-port-hook /proc/$(cat $R/app.pid)/cmdline 2>/dev/null; }
start(){ if running; then echo QA_APP_ALREADY_RUNNING; return; fi; db
 set -a; . $R/tls.env; set +a
 ANVIL_DB_CONFIG=$R/app.json ANVIL_AUTH_CONFIG=$R/auth.json ANVIL_TLS_CERT=$R/ca.crt ANVIL_ARTIFACT_ROOT=$R/artifacts ANVIL_EXPORT_ROOT=$R/exports ANVIL_EXECUTION_CONFIG=$R/execution.json setsid nohup node $HOOK apps/server/main.ts >$R/app.log 2>&1 </dev/null &
 echo $! >$R/app.pid
 for j in $(seq 90); do curl -s --cacert $R/ca.crt -o /dev/null https://localhost:$ANVIL_QA_PORT/ && { echo "QA_APP_READY https://localhost:$ANVIL_QA_PORT"; return; }; sleep 0.5; done; tail -5 $R/app.log; return 1; }
stop(){ if running; then kill $(cat $R/app.pid); fi; rm -f $R/app.pid; docker stop $N >/dev/null; echo QA_STOPPED; }
case ${1:-} in
setup) [ -f $R/tls.env ] || { echo QA_CERTIFICATE_REQUIRED; exit 1; }; [ ! -e $R/app.json ] || { echo QA_ENVIRONMENT_ALREADY_EXISTS; exit 1; }
 mkdir -p $R/artifacts $R/exports; cp $HOME/.local/share/anvil-dev/execution.json $R/
 docker run -d --name $N -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=$(openssl rand -hex 24) -p 127.0.0.1:$DBPORT:5432 -v $V:/var/lib/postgresql/data pgvector/pgvector:0.8.2-pg15 >/dev/null; db; sleep 2
 node scripts/setup-wsl-development.ts --create-db; node scripts/migrate-development.ts >/dev/null; node scripts/setup-wsl-development.ts --apply-pending-schema; node $HOOK scripts/setup-wsl-development.ts --init-auth
 start; node scripts/qa-accounts.ts;;
start) start;; stop) stop;;
status) if running; then echo app on; else echo app off; fi; docker ps -a --filter name=^$N$ --format '{{.Names}} {{.Status}}';;
remove) stop || true; docker rm $N; docker volume rm $V; rm -rf $R;;
*) sed -n 3,6p "$0"; exit 2;;
esac
