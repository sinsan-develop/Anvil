import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { Client, Pool } from 'pg';
import { dbTargets, productionDbHost, readDbTarget, validateDbConfig } from '../apps/server/storage/development-config.ts';
import { generateAuthBundle, persistNewAuthFiles } from '../apps/server/modules/access/setup.ts';

/**
 * WSL 개발 환경을 기존 공용 PostgreSQL 컨테이너 위에 준비한다. ANVIL_DATABASE_TARGET=production이면 같은 순서로 운영 DB를 만든다.
 * 다른 데이터베이스·역할은 읽기만 하며, 같은 이름이 이미 있으면 아무것도 바꾸지 않고 멈춘다.
 */
const target = readDbTarget(process.env);
const { database, application_name } = dbTargets[target];
const roles = ['anvil_v3_migrator', 'anvil_v3_app'] as const;
const mode = process.argv[2];
const root = process.env.ANVIL_DEV_ROOT ?? '';
const container = process.env.ANVIL_PG_CONTAINER ?? '';
const port = Number(process.env.ANVIL_PG_PORT);

function psql(db: string, sql: string): string {
  try {
    return execFileSync('docker', ['exec', '-i', container, 'sh', '-c',
      'exec psql -X -q -At -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "$1"', 'sh', db],
    { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  } catch { throw Error('SETUP_DB_STEP_FAILED'); }
}

function requireNewCredentials() {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(container) || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('SETUP_TARGET_REQUIRED');
  if (existsSync(join(root, 'app.json')) || existsSync(join(root, 'migrator.json'))) throw Error('SETUP_CONFIG_ALREADY_EXISTS');
}

function writeCredentials() {
  const [migrator, app] = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
  const base = { host: '127.0.0.1', port, database, application_name, connectionTimeoutMillis: 5000 };
  const files = { 'migrator.json': { ...base, user: roles[0], password: migrator }, 'app.json': { ...base, ...(target === 'production' && { host: productionDbHost, port: 5432 }), user: roles[1], password: app } };
  validateDbConfig(files['migrator.json'], 'migrator', target);
  validateDbConfig(files['app.json'], 'app', target);
  for (const [name, value] of Object.entries(files)) writeFileSync(join(root, name), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  return { migrator, app };
}

/** 복원한 운영 DB에 새 비밀번호를 준다. 백업에는 DB 비밀번호가 들어 있지 않다. */
function issueCredentials() {
  if (target !== 'production') throw Error('SETUP_MODE_REQUIRED');
  requireNewCredentials();
  if (psql('postgres', `SELECT count(*) FROM pg_roles WHERE rolname IN ('${roles.join("','")}')`) !== '2') throw Error('SETUP_ROLE_MISSING');
  const { migrator, app } = writeCredentials();
  psql('postgres', `SET log_statement='none'; SET log_min_error_statement='panic';
ALTER ROLE ${roles[0]} PASSWORD '${migrator}'; ALTER ROLE ${roles[1]} PASSWORD '${app}';`);
  console.log(JSON.stringify({ status: 'PRODUCTION_CREDENTIALS_ISSUED', secretsPrinted: 0 }));
}

function createDatabase() {
  requireNewCredentials();
  const present = psql('postgres', `SELECT count(*) FROM pg_database WHERE datname='${database}' UNION ALL SELECT count(*) FROM pg_roles WHERE rolname IN ('${roles.join("','")}')`);
  if (present !== '0\n0') throw Error('SETUP_DB_ALREADY_EXISTS');
  const { migrator, app } = writeCredentials();
  psql('postgres', `SET log_statement='none'; SET log_min_error_statement='panic';
CREATE ROLE ${roles[0]} LOGIN PASSWORD '${migrator}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE ${roles[1]} LOGIN PASSWORD '${app}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE ${database} TEMPLATE template0 ENCODING 'UTF8';
REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
GRANT CONNECT ON DATABASE ${database} TO ${roles.join(',')};`);
  psql(database, `BEGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE SCHEMA anvil AUTHORIZATION ${roles[0]};
CREATE SCHEMA anvil_qa AUTHORIZATION ${roles[0]};
GRANT USAGE ON SCHEMA anvil,anvil_qa TO ${roles[1]};
ALTER DEFAULT PRIVILEGES FOR ROLE ${roles[0]} IN SCHEMA anvil,anvil_qa GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO ${roles[1]};
COMMIT;`);
  console.log(JSON.stringify({ status: 'WSL_DEVELOPMENT_DB_CREATED', container, database, roles, secretsPrinted: 0 }));
}

/** 순서표 이후에 확인된 결함 보완. 순서표는 고정 기준선이라 바꾸지 않고 여기서 이어 적용한다. */
const followUps = ['0115_understanding_complete_alias_fix', '0116_storage_complete_alias_fix', '0117_policy_and_source_link_alias_fix'];

const finalFixes = ['0118_alias_conflict_resolution', '0119_shared_trigger_field_fix', '0120_common_setup_charge_changed_rows', '0121_approval_target_lazy_native', '0122_registered_definition_checks', '0123_final_check_once_per_row', '0124_app_role_guard_functions', '0125_approval_check_privileges', '0126_owner_control_takeover', '0127_authorization_error_visibility', '0128_native_boundary_baseline_ref', '0129_writer_authority_access', '0130_writer_connection_lasting', '0131_control_takeover_without_writer', '0132_writer_capacity_fast_check', '0133_agent_missions', '0134_agent_mission_control', '0135_agent_mission_evidence', '0136_agent_runs', '0137_source_files','0138_mission_takeover', '0139_user_handoff', '0140_project_backup', '0141_control_takeover_during_mission', '0142_source_link_after_takeover', '0143_storage_check_changed_records', '0144_agent_mission_changes', '0145_agent_mission_check', '0146_assignment_plan_files'];

/** 순서표의 정식(.sql) 구간을 적용한다. 미승격(.sql.pending)은 includePending일 때만 이어서 적용한다. */
async function applySchema(includePending: boolean) {
  const order = readFileSync('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv', 'utf8').split('\n').slice(3, -1).map(line => line.split('\t'));
  // 순서표에 없는 0075~0114는 번호순으로 이어 적용하고, 이 구간이 되돌리는 결함은 마지막에 다시 고친다.
  const later = readdirSync('db/migrations').filter(file => /^(007[5-9]|00[89]\d|010\d|011[0-4])_[a-z0-9_]+\.sql\.pending$/.test(file)).sort().map(file => file.slice(0, -'.sql.pending'.length));
  if (includePending && later.length !== 40) throw Error('SETUP_SQL_CHANGED');
  if (includePending) for (const name of [...followUps, ...later, ...finalFixes]) {
    const path = `db/migrations/${name}.sql.pending`;
    order.push([path, name, createHash('sha256').update(readFileSync(path)).digest('hex')]);
  }
  const db = new Client(validateDbConfig(JSON.parse(readFileSync(join(root, 'migrator.json'), 'utf8')), 'migrator', target));
  await db.connect();
  const applied: string[] = [];
  let id = '';
  try {
    const known = new Map((await db.query('SELECT id,checksum FROM anvil.schema_migrations')).rows.map(row => [row.id as string, row.checksum as string]));
    for (const [path, name, checksum] of order) {
      id = name!;
      if (path!.endsWith('.pending') && !includePending) break;
      const sql = readFileSync(path!);
      if (createHash('sha256').update(sql).digest('hex') !== checksum) throw Error('SETUP_SQL_CHANGED');
      if (known.has(id)) { if (known.get(id) !== checksum) throw Error('SETUP_LEDGER_MISMATCH'); continue; }
      const text = sql.toString('utf8');
      const ledger = () => db.query('INSERT INTO anvil.schema_migrations(id,checksum) VALUES($1,$2)', [id, checksum]);
      if (/^\s*COMMIT\s*;/im.test(text)) {
        // 파일이 자체 트랜잭션을 가진다. 원문을 그대로 실행하고 확정된 뒤 원장에 남긴다.
        await db.query(text);
        await ledger();
      } else {
        await db.query('BEGIN');
        await db.query("SELECT pg_advisory_xact_lock(hashtext('anvil-v3-migrations'))");
        await db.query(text);
        await ledger();
        await db.query('COMMIT');
      }
      applied.push(id);
    }
    console.log(JSON.stringify({ status: 'WSL_DEVELOPMENT_SCHEMA_APPLIED', includePending, applied: applied.length, last: id }));
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    console.error(JSON.stringify({ failedAt: id, applied: applied.length, pgCode: (error as { code?: unknown }).code ?? null }));
    throw error;
  } finally { await db.end(); }
}

/** 미승격 SQL은 전용 소유 역할을 만든다. 역할 생성 권한은 적용하는 동안만 주고 성패와 무관하게 회수·확인한다. */
async function applyPendingSchema() {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(container)) throw Error('SETUP_TARGET_REQUIRED');
  const owners = ['anvil_v3_provider_claim_writer', 'anvil_v3_fn16_export_reader_owner', 'anvil_v3_fn15_reader_owner'];
  const laterOwners = ['worker_owner', 'worker_publisher', 'anvil_v3_source_content_management_owner'];
  const writer = owners[0]!;
  const existing = (names: string[]) => Number(psql('postgres', `SELECT count(*) FROM pg_roles WHERE rolname IN ('${names.join("','")}')`));
  const present = existing(owners);
  // 모든 소유 역할이 있으면 0114까지 적용된 DB다. 역할을 만들지 않는 뒤의 결함 보완만 권한 부여 없이 잇는다. 앞선 실행이 강제로 끊겨 남은 권한은 이때도 거둔다.
  const complete = present === owners.length && existing(laterOwners) === laterOwners.length;
  // 처음 적용(0개)과 0074까지 적용된 DB에서 이어 적용(3개)만 허용한다.
  if (!complete && (![0, owners.length].includes(present) || existing(laterOwners) !== 0)) throw Error('SETUP_OWNER_ROLE_ALREADY_EXISTS');
  try {
    if (!complete) psql('postgres', `BEGIN;
${present === 0 ? `CREATE ROLE ${writer} NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT ${writer} TO ${roles[0]} WITH ADMIN OPTION;` : ''}
ALTER ROLE ${roles[0]} CREATEROLE;
COMMIT;`);
    await applySchema(true);
  } finally {
    psql('postgres', `ALTER ROLE ${roles[0]} NOCREATEROLE;
DO $$ DECLARE r text; BEGIN
 FOR r IN SELECT g.rolname FROM pg_auth_members m JOIN pg_roles g ON g.oid=m.roleid JOIN pg_roles u ON u.oid=m.member WHERE u.rolname='${roles[0]}' LOOP
  EXECUTE format('REVOKE %I FROM ${roles[0]}',r);
 END LOOP; END $$;`);
    const left = psql('postgres', `SELECT rolcreaterole::text||':'||(SELECT count(*) FROM pg_auth_members WHERE member=pg_roles.oid) FROM pg_roles WHERE rolname='${roles[0]}'`);
    console.log(JSON.stringify({ migratorPrivilegeRevoked: left === 'false:0' }));
    if (left !== 'false:0') throw Error('SETUP_PRIVILEGE_NOT_REVOKED');
  }
}

async function initializeAuth() {
  if (target === 'production' && !process.env.ANVIL_ORIGIN) throw Error('SETUP_ORIGIN_REQUIRED');
  const pool = new Pool(validateDbConfig(JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')), 'app', target));
  try {
    const db = await pool.connect();
    let release: (() => Promise<void>) | undefined, commitAttempted = false;
    try {
      await db.query('BEGIN');
      await db.query('LOCK TABLE anvil.users,anvil.installation_claims IN SHARE ROW EXCLUSIVE MODE');
      const current = (await db.query('SELECT (SELECT count(*)::int FROM anvil.users) AS users,(SELECT count(*)::int FROM anvil.installation_claims) AS claims')).rows[0];
      if (current.users !== 0 || current.claims !== 0) throw Error('SETUP_AUTH_ALREADY_PRESENT');
      const bundle = generateAuthBundle(new Date(), process.env.ANVIL_ORIGIN);
      release = await persistNewAuthFiles(root, bundle);
      await db.query('INSERT INTO anvil.installation_claims(installation_id,bootstrap_digest,expires_at) VALUES($1,$2,$3)', [bundle.auth.installationId, bundle.bootstrapDigest, bundle.bootstrap.expiresAt]);
      commitAttempted = true;
      await db.query('COMMIT');
      console.log(JSON.stringify({ status: 'WSL_DEVELOPMENT_AUTH_INITIALIZED', expiresAt: bundle.bootstrap.expiresAt, usersCreated: 0, secretsPrinted: 0 }));
    } catch (error) {
      const rolledBack = await db.query('ROLLBACK').then(() => true, () => false);
      // COMMIT 결과가 불명확하면 파일을 지우지 않는다.
      if (!commitAttempted && rolledBack) await release?.();
      throw error;
    } finally { db.release(); }
  } finally { await pool.end(); }
}

try {
  if (process.platform !== 'linux' || !isAbsolute(root)) throw Error('SETUP_ROOT_REQUIRED');
  if (!existsSync(root)) mkdirSync(root, { mode: 0o700 });
  const info = lstatSync(root);
  if (!info.isDirectory() || realpathSync(root) !== root || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) throw Error('SETUP_ROOT_NOT_PROTECTED');
  if (mode === '--create-db') createDatabase();
  else if (mode === '--apply-formal-schema') await applySchema(false);
  else if (mode === '--apply-pending-schema') await applyPendingSchema();
  else if (mode === '--init-auth') await initializeAuth();
  else if (mode === '--issue-credentials') issueCredentials();
  else throw Error('SETUP_MODE_REQUIRED');
} catch (error) {
  const message = (error as Error).message;
  console.error(/^(SETUP|DB|AUTH)_[A-Z_]+$/.test(message) ? message : 'SETUP_FAILED_NO_SECRET_OUTPUT');
  process.exitCode = 1;
}
