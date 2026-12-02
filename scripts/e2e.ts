import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';

/**
 * Runs the end-to-end suite (tests/e2e/*.e2e.ts) against the production build.
 * Usage: `npm run build && npm run e2e`. Set E2E_BASE_URL to test an already running server.
 */
const port = Number(process.env.E2E_PORT ?? 3210);
const external = process.env.E2E_BASE_URL;
const baseUrl = external ?? `http://127.0.0.1:${port}`;

async function waitForHealth(url: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/api/health`);
      if (response.ok) return;
    } catch { /* server not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Server at ${url} did not become healthy within ${timeoutMs / 1000}s.`);
}

let server: ChildProcess | undefined;
const stop = () => { if (server && server.exitCode === null) server.kill(); };
process.on('exit', stop);
process.on('SIGINT', () => { stop(); process.exit(130); });

if (!external) {
  if (!existsSync('.next/BUILD_ID')) {
    console.error('No production build found. Run `npm run build` before `npm run e2e`.');
    process.exit(1);
  }
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NODE_ENV: 'production' },
  });
  server.on('exit', code => { if (code && code !== 0) console.error(`next start exited with code ${code}`); });
}

let code = 1;
try {
  await waitForHealth(baseUrl, 60_000);
  const files = process.argv.slice(2);
  const runner = spawn(process.execPath, [
    '--experimental-strip-types', '--test', '--test-concurrency=1',
    ...(files.length ? files : ['tests/e2e/*.e2e.ts']),
  ], { stdio: 'inherit', env: { ...process.env, E2E_BASE_URL: baseUrl } });
  code = await new Promise<number>(resolve => runner.on('exit', exit => resolve(exit ?? 1)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  stop();
}
process.exit(code);
