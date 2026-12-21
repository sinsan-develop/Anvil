import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { Client, Pool } from 'pg';
import { validateDevelopmentDbConfig } from '../apps/server/storage/development-config.ts';
import { generateAuthBundle, persistNewAuthFiles } from '../apps/server/modules/access/setup.ts';

/**
 * WSL 개발 환경을 기존 공용 PostgreSQL 컨테이너 위에 준비한다.
 * 다른 데이터베이스·역할은 읽기만 하며, 같은 이름이 이미 있으면 아무것도 바꾸지 않고 멈춘다.
 */
const database = 'anvil_v3_development';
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

function createDatabase() {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(container) || !Number.isInteger(port) || port < 1 || port > 65535) throw Error('SETUP_TARGET_REQUIRED');
  if (existsSync(join(root, 'app.json')) || existsSync(join(root, 'migrator.json'))) throw Error('SETUP_CONFIG_ALREADY_EXISTS');
  const present = psql('postgres', `SELECT count(*) FROM pg_database WHERE datname='${database}' UNION ALL SELECT count(*) FROM pg_roles WHERE rolname IN ('${roles.join("','")}')`);
  if (present !== '0\n0') throw Error('SETUP_DB_ALREADY_EXISTS');
  const [migrator, app] = [randomBytes(32).toString('hex'), randomBytes(32).toString('hex')];
  const base = { host: '127.0.0.1', port, database, application_name: 'anvil-v3-development', connectionTimeoutMillis: 5000 };
  const files = { 'migrator.json': { ...base, user: roles[0], password: migrator }, 'app.json': { ...base, user: roles[1], password: app } };
  validateDevelopmentDbConfig(files['migrator.json'], 'migrator');
  validateDevelopmentDbConfig(files['app.json'], 'app');
  for (const [name, value] of Object.entries(files)) writeFileSync(join(root, name), JSON.stringify(value), { flag: 'wx', mode: 0o600 });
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

/** 정본 순서표에서 정식(.sql) 구간만 적용한다. 미승격(.sql.pending) 항목이 나오면 그 앞에서 멈춘다. */
async function applyFormalSchema() {
  const order = readFileSync('docs/04_test_reports/AV3/IX01/ACTUAL_JOURNEY_SQL_ALLOWLIST_20261104.tsv', 'utf8').split('\n').slice(3, -1).map(line => line.split('\t'));
  const db = new Client(validateDevelopmentDbConfig(JSON.parse(readFileSync(join(root, 'migrator.json'), 'utf8')), 'migrator'));
  await db.connect();
  const applied: string[] = [];
  let id = '';
  try {
    const known = new Map((await db.query('SELECT id,checksum FROM anvil.schema_migrations')).rows.map(row => [row.id as string, row.checksum as string]));
    for (const [path, name, checksum] of order) {
      id = name!;
      if (path!.endsWith('.pending')) break;
      const sql = readFileSync(path!);
      if (createHash('sha256').update(sql).digest('hex') !== checksum) throw Error('SETUP_SQL_CHANGED');
      if (known.has(id)) { if (known.get(id) !== checksum) throw Error('SETUP_LEDGER_MISMATCH'); continue; }
      if (/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/im.test(sql.toString('utf8'))) throw Error('SETUP_SQL_OWNS_TRANSACTION');
      await db.query('BEGIN');
      await db.query("SELECT pg_advisory_xact_lock(hashtext('anvil-v3-migrations'))");
      await db.query(sql.toString('utf8'));
      await db.query('INSERT INTO anvil.schema_migrations(id,checksum) VALUES($1,$2)', [id, checksum]);
      await db.query('COMMIT');
      applied.push(id);
    }
    console.log(JSON.stringify({ status: 'WSL_DEVELOPMENT_FORMAL_SCHEMA_APPLIED', applied: applied.length, stoppedBefore: id }));
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    console.error(JSON.stringify({ failedAt: id, applied: applied.length, pgCode: (error as { code?: unknown }).code ?? null }));
    throw error;
  } finally { await db.end(); }
}

async function initializeAuth() {
  const pool = new Pool(validateDevelopmentDbConfig(JSON.parse(readFileSync(join(root, 'app.json'), 'utf8')), 'app'));
  try {
    const db = await pool.connect();
    let release: (() => Promise<void>) | undefined, commitAttempted = false;
    try {
      await db.query('BEGIN');
      await db.query('LOCK TABLE anvil.users,anvil.installation_claims IN SHARE ROW EXCLUSIVE MODE');
      const current = (await db.query('SELECT (SELECT count(*)::int FROM anvil.users) AS users,(SELECT count(*)::int FROM anvil.installation_claims) AS claims')).rows[0];
      if (current.users !== 0 || current.claims !== 0) throw Error('SETUP_AUTH_ALREADY_PRESENT');
      const bundle = generateAuthBundle(new Date());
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
  else if (mode === '--apply-formal-schema') await applyFormalSchema();
  else if (mode === '--init-auth') await initializeAuth();
  else throw Error('SETUP_MODE_REQUIRED');
} catch (error) {
  const message = (error as Error).message;
  console.error(/^(SETUP|DB|AUTH)_[A-Z_]+$/.test(message) ? message : 'SETUP_FAILED_NO_SECRET_OUTPUT');
  process.exitCode = 1;
}
