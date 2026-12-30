import { readFile } from 'node:fs/promises';
import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { checkExecutionParts } from './execution-parts.ts';
import { setupCa } from './modules/connections/connector-setup.ts';
import { readDbTarget, validateDbConfig } from './storage/development-config.ts';
import { Pool } from 'pg';
import { AccessRepository } from './modules/access/repository.ts';
import { proxyTerminatesHttps } from './modules/access/channel.ts';
import { validateAuthConfig } from './modules/access/config.ts';
import type { AccessRoutesOptions } from './modules/access/routes.ts';
import { createControlHandoffPgSource } from './modules/control-handoff/control-handoff-pg.ts';
import { createControlHandoffEvidenceSource } from './modules/control-handoff/control-handoff-evidence-source.ts';

/** The invoking entry owns admission. Constructing this runtime does not read files or start the app. */
export function createDevelopmentAppRuntime(env: NodeJS.ProcessEnv = process.env) {
  let pool: Pool | undefined;
  let app: ReturnType<typeof buildApp> | undefined;
  let poolOwnedByApp = false;
  let starting: Promise<void> | undefined;
  let closing: Promise<void> | undefined;

  async function boot() {
    const config = readConfig(env);
    const parts = await checkExecutionParts(env);
    const [key, cert] = config.tlsKey && config.tlsCert ? await Promise.all([readFile(config.tlsKey), readFile(config.tlsCert)]) : [];
    const dbConfig = validateDbConfig(JSON.parse(await readFile(config.dbConfig, 'utf8')), 'app', readDbTarget(env));
    await readFile(new URL('../web/dist/index.html', import.meta.url));
    let access: AccessRoutesOptions | undefined;
    if (env.ANVIL_AUTH_CONFIG) {
      const auth = validateAuthConfig(JSON.parse(await readFile(env.ANVIL_AUTH_CONFIG, 'utf8')), config.origin);
      // COMMIT 검사 함수가 짧은 질의를 많이 실행한다. JIT 컴파일이 함수마다 약 1초씩 붙어 저장이 20초까지 걸린다.
      pool = new Pool({ ...dbConfig, options: '-c jit=off' });
      watchDatabase(pool);
      access = { repository: new AccessRepository(pool, auth), origin: auth.origin, artifactRoot: env.ANVIL_ARTIFACT_ROOT, exportRoot: env.ANVIL_EXPORT_ROOT };
    }
    if (parts !== 'OFF' && !access) throw Error('EXECUTION_PARTS_NEED_LOGIN');
    // 꺼져 있으면 실행 부품 코드를 불러오지도 않는다.
    const writer = parts === 'OFF' ? undefined : { enabled: true as const, connector: new (await import('./modules/executions/writer-authority-source.ts')).WriterConnectorService(access!.repository, parts.runtime),
      setup: { origin: config.origin, ca: config.tlsCert && await setupCa(config.tlsCert, config.tlsCa, config.proxy !== null), runtime: parts.runtime, bundle: new URL('../connector/dist/bundle.json', import.meta.url) } };
    app = buildApp({ ...(key && { https: { key, cert } }), ...(config.proxy && { trustProxy: config.proxy }) }, new URL('../web/dist/', import.meta.url), access, undefined, access && { enabled: true, origin: access.origin, source: createControlHandoffPgSource({ pool: pool!, access: access.repository, enabled: true, protectedEvidence: createControlHandoffEvidenceSource({ ledger: true }) }) }, writer);
    if (!key) proxyTerminatesHttps(app);
    app.addHook('onClose', async () => { await pool?.end(); });
    poolOwnedByApp = true;
    await app.listen({ host: config.host, port: config.port });
  }

  async function closeOwned() {
    await starting?.catch(() => {});
    try {
      await app?.close();
    } finally {
      if (!poolOwnedByApp) await pool?.end();
    }
  }

  return Object.freeze({
    start() {
      if (!starting && closing) return Promise.reject(Error('DEVELOPMENT_RUNTIME_ALREADY_CLOSED'));
      starting ??= boot();
      return starting;
    },
    close() {
      // A rejected close stays with the original runtime. Never retry or create a replacement.
      closing ??= closeOwned();
      return closing;
    },
  });
}

export function watchDatabase(pool: Pool) {
  // 작업에 쓰는 중인 연결의 오류는 pool이 받지 않는다. 받는 곳이 없으면 DB가 끊길 때 서버 전체가 꺼진다.
  pool.on('connect', client => client.on('error', () => console.error('ANVIL_DATABASE_CONNECTION_UNAVAILABLE')));
  pool.on('error', () => {});
}

export async function runDevelopmentServer(env: NodeJS.ProcessEnv = process.env) {
  const runtime = createDevelopmentAppRuntime(env);
  try {
    await runtime.start();
  } catch {
    await runtime.close().catch(() => {});
    console.error('ANVIL_START_FAILED: 보호 참조·인증서·포트·build를 확인하세요');
    process.exitCode = 1;
    return;
  }
  console.log(`ANVIL_DEVELOPMENT_${env.ANVIL_TLS_KEY ? 'HTTPS' : 'HTTP'}_READY port=3830 scope=process-only`);
  const signals = ['SIGINT', 'SIGTERM'] as const;
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await runtime.close();
    } catch {
      console.error('ANVIL_SHUTDOWN_UNCONFIRMED');
      process.exitCode = 1;
    } finally {
      for (const signal of signals) process.removeListener(signal, stop);
    }
  };
  for (const signal of signals) process.once(signal, stop);
}

if (import.meta.main) await runDevelopmentServer();
