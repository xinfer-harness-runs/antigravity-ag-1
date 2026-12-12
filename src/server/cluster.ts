import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { createProxyServer } from './proxy.js';

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) });
      if (res.status === 200) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}/health`);
}

async function main(): Promise<void> {
  const proxyPort = process.env.PORT ? Number(process.env.PORT) : 8080;
  const distEntry = path.resolve(process.cwd(), 'dist/server/server/index.js');
  const srcEntry = path.resolve(process.cwd(), 'src/server/index.ts');
  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const useTsx = fs.existsSync(tsxBin) && fs.existsSync(srcEntry);

  const p1 = await getFreePort();
  const p2 = await getFreePort();
  const suffix = String(process.pid);
  const copy1Name = `copy-1-${suffix}`;
  const copy2Name = `copy-2-${suffix}`;

  const children: ChildProcess[] = [];

  const spawnCopy = (copyName: string, port: number): ChildProcess => {
    const cmd = process.execPath;
    const args = useTsx ? ['--import', 'tsx', srcEntry] : [distEntry];
    const child = spawn(cmd, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        COPY_NAME: copyName,
        INTERNAL_ADDRESS: `http://127.0.0.1:${port}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (d) => process.stdout.write(`[${copyName}] ${d.toString()}`));
    child.stderr?.on('data', (d) => process.stderr.write(`[${copyName}] ${d.toString()}`));
    children.push(child);
    return child;
  };

  const c1 = spawnCopy(copy1Name, p1);
  const c2 = spawnCopy(copy2Name, p2);

  await Promise.all([
    waitForHealth(`http://127.0.0.1:${p1}`),
    waitForHealth(`http://127.0.0.1:${p2}`),
  ]);

  console.log(`GUANDAN_CLUSTER_COPY ${copy1Name} pid=${c1.pid} port=${p1}`);
  console.log(`GUANDAN_CLUSTER_COPY ${copy2Name} pid=${c2.pid} port=${p2}`);

  const proxy = await createProxyServer({
    port: proxyPort,
    upstreams: [`http://127.0.0.1:${p1}`, `http://127.0.0.1:${p2}`],
    refreshIntervalMs: 500,
  });

  console.log(`GUANDAN_CLUSTER_READY port=${proxy.port}`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await proxy.close();
    for (const ch of children) {
      if (ch.exitCode === null) {
        try {
          ch.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    }
    await Promise.all(
      children.map(
        (ch) =>
          new Promise<void>((resolve) => {
            if (ch.exitCode !== null) {
              resolve();
              return;
            }
            const t = setTimeout(() => {
              try {
                ch.kill('SIGKILL');
              } catch {
                // ignore
              }
              resolve();
            }, 5000);
            ch.once('exit', () => {
              clearTimeout(t);
              resolve();
            });
          }),
      ),
    );
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

main().catch((err) => {
  console.error('Cluster failed to start:', err);
  process.exit(1);
});
