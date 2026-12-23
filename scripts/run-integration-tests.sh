#!/bin/bash
# 통합시험을 일회용 PostgreSQL에서 파일마다 새 DB로 실행한다. 개발 DB에는 연결하지 않는다.
# 사용: run-integration-tests.sh up | run <결과폴더> <시험파일...> | down   (TMO=파일별 제한 초)
export PATH=/opt/node-v24.22.1-linux-x64/bin:$PATH; umask 077; cd "$(dirname "$0")/.." || exit 1; C=$HOME/.cache/anvil-itest; K=3
up(){ local i=$1 N=anvil-itest-$1 T=$C/$1; mkdir -p $T
 docker run -d --name $N -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=$(openssl rand -hex 16) -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data pgvector/pgvector:0.8.2-pg15 >/dev/null
 for j in $(seq 80); do docker exec $N pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 0.5; done
 export ANVIL_DEV_ROOT=$T/root ANVIL_PG_CONTAINER=$N ANVIL_PG_PORT=$(docker port $N 5432 | sed 's/.*://') ANVIL_DB_CONFIG=$T/root/migrator.json
 node scripts/setup-wsl-development.ts --create-db >/dev/null && node scripts/migrate-development.ts >/dev/null && node scripts/setup-wsl-development.ts --apply-pending-schema
 docker exec $N psql -q -U postgres -c 'ALTER DATABASE anvil_v3_development RENAME TO anvil_tpl'; }
fresh(){ docker exec -i anvil-itest-$1 psql -q -v ON_ERROR_STOP=1 -U postgres >/dev/null <<S
DROP DATABASE IF EXISTS anvil_v3_development WITH (FORCE);
CREATE DATABASE anvil_v3_development TEMPLATE anvil_tpl;
REVOKE ALL ON DATABASE anvil_v3_development FROM PUBLIC;
ALTER DATABASE anvil_v3_development SET anvil.disposable='1';
ALTER DATABASE anvil_v3_development SET jit=off;
GRANT CONNECT ON DATABASE anvil_v3_development TO anvil_v3_migrator,anvil_v3_app;
S
}
case $1 in
up) for i in $(seq $K); do up $i & done; wait;;
down) for i in $(seq $K); do docker rm -f anvil-itest-$i; rm -f $C/$i/root/app.json $C/$i/root/migrator.json; rmdir $C/$i/root $C/$i; done; rmdir $C;;
run) O=$2; shift 2; mkdir -p $O; printf '%s\n' "$@" > $O/.q
 w(){ export ANVIL_DB_CONFIG=$C/$1/root/app.json ANVIL_MIGRATOR_CONFIG=$C/$1/root/migrator.json ANVIL_DEV_JOURNEY=KEEPS_ROWS
  while f=$(flock $O/.q sh -c "sed -n 1p $O/.q; sed -i 1d $O/.q"); [ -n "$f" ]; do fresh $1; n=$(echo ${f#tests/} | tr / _); s=$(date +%s%3N)
   timeout ${TMO:-60} node --experimental-test-module-mocks --experimental-vm-modules --test --test-reporter=tap $f > $O/$n.tap 2>&1; c=$?
   echo "$f exit=$c $(( $(date +%s%3N)-s ))ms $(grep -E '^# (pass|fail|skipped|cancelled) [1-9]' $O/$n.tap | tr -d '#' | tr '\n' ' ')"; done; }
 for i in $(seq $K); do w $i & done; wait; rm -f $O/.q;;
esac
