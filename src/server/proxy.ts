import dns from 'node:dns';
import http from 'node:http';
import type net from 'node:net';
import { pathToFileURL } from 'node:url';

export interface ProxyOptions {
  port?: number;
  upstreams?: string[];
  upstreamService?: string;
  upstreamPort?: number;
  refreshIntervalMs?: number;
}

export interface ProxyInstance {
  port: number;
  server: http.Server;
  refreshNow: () => Promise<void>;
  close: () => Promise<void>;
}

interface UpstreamState {
  url: string;
  hostname: string;
  port: number;
  copyName: string | null;
  healthy: boolean;
}

export async function createProxyServer(options: ProxyOptions = {}): Promise<ProxyInstance> {
  const staticUpstreams = (
    options.upstreams ??
    (process.env.UPSTREAMS ? process.env.UPSTREAMS.split(',').map((s) => s.trim()).filter(Boolean) : [])
  ).map((u) => (u.startsWith('http://') || u.startsWith('https://') ? u : `http://${u}`));

  const upstreamService = options.upstreamService ?? process.env.UPSTREAM_SERVICE ?? '';
  const upstreamPort = options.upstreamPort ?? (process.env.UPSTREAM_PORT ? Number(process.env.UPSTREAM_PORT) : 3000);
  const refreshIntervalMs = options.refreshIntervalMs ?? 1500;

  const upstreams = new Map<string, UpstreamState>();
  const copyToUrl = new Map<string, string>();
  let rrIndex = 0;

  const parseUpstreamUrl = (rawUrl: string): { url: string; hostname: string; port: number } => {
    const parsed = new URL(rawUrl);
    return {
      url: `${parsed.protocol}//${parsed.hostname}:${parsed.port || '80'}`,
      hostname: parsed.hostname,
      port: Number(parsed.port || '80'),
    };
  };

  for (const raw of staticUpstreams) {
    const parsed = parseUpstreamUrl(raw);
    upstreams.set(parsed.url, { ...parsed, copyName: null, healthy: false });
  }

  let closed = false;
  let refreshing = false;

  const probeUpstream = async (u: UpstreamState): Promise<void> => {
    try {
      const res = await fetch(`${u.url}/health`, { signal: AbortSignal.timeout(1200) });
      if (res.status === 200) {
        const body = (await res.json().catch(() => null)) as { ok?: boolean; copy?: string } | null;
        if (body && body.ok) {
          u.healthy = true;
          if (typeof body.copy === 'string' && body.copy) {
            u.copyName = body.copy;
          }
          return;
        }
      }
      u.healthy = false;
    } catch {
      u.healthy = false;
    }
  };

  const refreshNow = async (): Promise<void> => {
    if (closed || refreshing) return;
    refreshing = true;
    try {
      const discovered = new Set<string>(staticUpstreams.map((raw) => parseUpstreamUrl(raw).url));

      if (upstreamService) {
        try {
          const addrs = await dns.promises.lookup(upstreamService, { all: true, family: 4 });
          for (const a of addrs) {
            const url = `http://${a.address}:${upstreamPort}`;
            discovered.add(url);
            if (!upstreams.has(url)) {
              upstreams.set(url, { url, hostname: a.address, port: upstreamPort, copyName: null, healthy: false });
            }
          }
        } catch {
          // DNS lookup may transiently fail during container startup
        }
      }

      // Remove vanished dynamic upstreams
      for (const url of [...upstreams.keys()]) {
        if (!discovered.has(url)) {
          upstreams.delete(url);
        }
      }

      await Promise.all([...upstreams.values()].map((u) => probeUpstream(u)));

      copyToUrl.clear();
      for (const u of upstreams.values()) {
        if (u.healthy && u.copyName) {
          copyToUrl.set(u.copyName, u.url);
        }
      }
    } finally {
      refreshing = false;
    }
  };

  const getHealthyUpstreams = (): UpstreamState[] => {
    const out: UpstreamState[] = [];
    for (const u of upstreams.values()) {
      if (u.healthy) out.push(u);
    }
    return out;
  };

  const pickUpstream = (preferredCopy?: string | null, excludeUrl?: string): UpstreamState | null => {
    if (preferredCopy) {
      const mapped = copyToUrl.get(preferredCopy);
      if (mapped && mapped !== excludeUrl) {
        const u = upstreams.get(mapped);
        if (u && u.healthy) return u;
      }
    }
    const healthy = getHealthyUpstreams().filter((u) => u.url !== excludeUrl);
    if (healthy.length === 0) return null;
    const chosen = healthy[rrIndex % healthy.length];
    rrIndex = (rrIndex + 1) % 1_000_000_000;
    return chosen;
  };

  const proxyHttp = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    target: UpstreamState,
    bodyChunks: Buffer[],
    allowRetry: boolean,
  ): void => {
    const proxyReq = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: req.url ?? '/',
        method: req.method,
        headers: {
          ...req.headers,
          host: `${target.hostname}:${target.port}`,
        },
      },
      (proxyRes) => {
        if (proxyRes.statusCode === 503 && allowRetry && req.url === '/health') {
          target.healthy = false;
          proxyRes.resume();
          const alt = pickUpstream(null, target.url);
          if (alt) {
            proxyHttp(req, res, alt, bodyChunks, false);
            return;
          }
        }
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );

    proxyReq.on('error', () => {
      target.healthy = false;
      if (allowRetry) {
        const alt = pickUpstream(null, target.url);
        if (alt) {
          proxyHttp(req, res, alt, bodyChunks, false);
          return;
        }
      }
      if (!res.headersSent) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Upstream unavailable' }));
      }
    });

    for (const chunk of bodyChunks) {
      proxyReq.write(chunk);
    }
    proxyReq.end();
  };

  const server = http.createServer((req, res) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const preferredCopy = parsedUrl.searchParams.get('copy');
    const target = pickUpstream(preferredCopy);
    if (!target) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'No healthy upstream servers' }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      proxyHttp(req, res, target, chunks, true);
    });
  });

  // Support 1,000+ concurrent WebSocket connections with no idle timeout (R74)
  http.globalAgent.maxSockets = Infinity;

  const proxyUpgrade = (
    req: http.IncomingMessage,
    clientSocket: net.Socket,
    head: Buffer,
    target: UpstreamState,
    allowRetry: boolean,
  ): void => {
    const upstreamReq = http.request({
      hostname: target.hostname,
      port: target.port,
      path: req.url ?? '/',
      method: req.method,
      headers: {
        ...req.headers,
        host: `${target.hostname}:${target.port}`,
      },
      agent: false,
    });

    upstreamReq.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
      clientSocket.setTimeout(0);
      upstreamSocket.setTimeout(0);
      clientSocket.setNoDelay(true);
      upstreamSocket.setNoDelay(true);

      let responseHead = `HTTP/1.1 ${upstreamRes.statusCode ?? 101} ${upstreamRes.statusMessage ?? 'Switching Protocols'}\r\n`;
      for (let i = 0; i < upstreamRes.rawHeaders.length; i += 2) {
        responseHead += `${upstreamRes.rawHeaders[i]}: ${upstreamRes.rawHeaders[i + 1]}\r\n`;
      }
      responseHead += '\r\n';
      clientSocket.write(responseHead);

      if (upstreamHead && upstreamHead.length > 0) {
        clientSocket.write(upstreamHead);
      }
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }

      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);

      const cleanup = () => {
        try {
          upstreamSocket.destroy();
        } catch {
          // ignore
        }
        try {
          clientSocket.destroy();
        } catch {
          // ignore
        }
      };
      upstreamSocket.on('error', cleanup);
      clientSocket.on('error', cleanup);
      upstreamSocket.on('close', cleanup);
      clientSocket.on('close', cleanup);
    });

    upstreamReq.on('response', (upstreamRes) => {
      upstreamRes.resume();
      if (allowRetry && upstreamRes.statusCode === 503) {
        target.healthy = false;
        const alt = pickUpstream(null, target.url);
        if (alt) {
          proxyUpgrade(req, clientSocket, head, alt, false);
          return;
        }
      }
      try {
        clientSocket.write(
          `HTTP/1.1 ${upstreamRes.statusCode ?? 503} ${upstreamRes.statusMessage ?? 'Service Unavailable'}\r\nConnection: close\r\n\r\n`,
        );
        clientSocket.destroy();
      } catch {
        // ignore
      }
    });

    upstreamReq.on('error', () => {
      target.healthy = false;
      if (allowRetry) {
        const alt = pickUpstream(null, target.url);
        if (alt) {
          proxyUpgrade(req, clientSocket, head, alt, false);
          return;
        }
      }
      try {
        clientSocket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
        clientSocket.destroy();
      } catch {
        // ignore
      }
    });

    upstreamReq.end();
  };

  server.on('upgrade', (req, socket, head) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const preferredCopy = parsedUrl.searchParams.get('copy');
    const target = pickUpstream(preferredCopy);
    if (!target) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    proxyUpgrade(req, socket as net.Socket, head, target, true);
  });

  await refreshNow();
  const timer = setInterval(() => {
    void refreshNow();
  }, refreshIntervalMs);
  timer.unref();

  const requestedPort = options.port ?? (process.env.PORT ? Number(process.env.PORT) : 8080);
  await new Promise<void>((resolve) => {
    server.listen(requestedPort, '0.0.0.0', () => resolve());
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;

  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  };

  return { port: actualPort, server, refreshNow, close };
}

// Standalone entry point for Docker `proxy` service
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  createProxyServer()
    .then((proxy) => {
      console.log(`Guandan proxy listening on port ${proxy.port}`);
      const shutdown = () => {
        void proxy.close().then(() => process.exit(0));
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start proxy:', err);
      process.exit(1);
    });
}
