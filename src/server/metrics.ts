import fs from 'node:fs';
import os from 'node:os';

export interface ResourceLoad {
  cpu: number;
  memory: number;
}

export interface ResourceMonitorOptions {
  sampleIntervalMs?: number;
  windowMs?: number;
  now?: () => number;
  readFile?: (filePath: string) => string | null;
  hostCpuCount?: () => number;
  hostTotalMemory?: () => number;
  hostFreeMemory?: () => number;
  initialOverride?: ResourceLoad | null;
}

interface CpuSample {
  atMs: number;
  usageUsec: number;
}

interface HostCpuTotals {
  atMs: number;
  idle: number;
  total: number;
}

function defaultReadFile(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

export function parseCgroupV2CpuMax(content: string | null): number | null {
  if (!content) return null;
  const parts = content.trim().split(/\s+/);
  if (parts.length < 2) return null;
  if (parts[0] === 'max') return null;
  const quota = Number(parts[0]);
  const period = Number(parts[1]);
  if (!Number.isFinite(quota) || !Number.isFinite(period) || quota <= 0 || period <= 0) {
    return null;
  }
  return quota / period;
}

export function parseCgroupV2UsageUsec(content: string | null): number | null {
  if (!content) return null;
  const match = content.match(/^usage_usec\s+(\d+)/m);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) ? val : null;
}

export function parseMemInfo(content: string | null): number | null {
  if (!content) return null;
  const totalMatch = content.match(/^MemTotal:\s+(\d+)\s+kB/m);
  if (!totalMatch) return null;
  const total = Number(totalMatch[1]);
  if (!Number.isFinite(total) || total <= 0) return null;

  const availMatch = content.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  if (availMatch) {
    const avail = Number(availMatch[1]);
    if (Number.isFinite(avail) && avail >= 0) {
      return Math.max(0, Math.min(1, (total - avail) / total));
    }
  }
  const freeMatch = content.match(/^MemFree:\s+(\d+)\s+kB/m);
  if (freeMatch) {
    const free = Number(freeMatch[1]);
    if (Number.isFinite(free) && free >= 0) {
      return Math.max(0, Math.min(1, (total - free) / total));
    }
  }
  return null;
}

function roundLoad(v: number): number {
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.round(v * 1000) / 1000;
}

export class ResourceMonitor {
  private readonly now: () => number;
  private readonly readFile: (filePath: string) => string | null;
  private readonly hostCpuCount: () => number;
  private readonly hostTotalMemory: () => number;
  private readonly hostFreeMemory: () => number;
  private readonly windowMs: number;
  private readonly cgroupSamples: CpuSample[] = [];
  private readonly hostSamples: HostCpuTotals[] = [];
  private timer: NodeJS.Timeout | null = null;
  private cpu = 0;
  private memory = 0;
  private override: ResourceLoad | null = null;

  constructor(options: ResourceMonitorOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.readFile = options.readFile ?? defaultReadFile;
    this.hostCpuCount = options.hostCpuCount ?? (() => Math.max(1, os.cpus().length));
    this.hostTotalMemory = options.hostTotalMemory ?? (() => os.totalmem());
    this.hostFreeMemory = options.hostFreeMemory ?? (() => os.freemem());
    this.windowMs = options.windowMs ?? 5000;

    if (options.initialOverride) {
      this.override = { ...options.initialOverride };
    } else if (process.env.GUANDAN_TEST_CPU || process.env.GUANDAN_TEST_MEMORY) {
      this.override = {
        cpu: Number(process.env.GUANDAN_TEST_CPU ?? 0),
        memory: Number(process.env.GUANDAN_TEST_MEMORY ?? 0),
      };
    }

    this.sample();
    const intervalMs = options.sampleIntervalMs ?? 1000;
    if (intervalMs > 0) {
      this.timer = setInterval(() => this.sample(), intervalMs);
      this.timer.unref();
    }
  }

  setOverride(load: ResourceLoad | null): void {
    this.override = load ? { ...load } : null;
  }

  getLoad(): ResourceLoad {
    if (this.override) {
      return {
        cpu: roundLoad(this.override.cpu),
        memory: roundLoad(this.override.memory),
      };
    }
    return {
      cpu: roundLoad(this.cpu),
      memory: roundLoad(this.memory),
    };
  }

  sample(): void {
    const atMs = this.now();
    this.memory = this.readMemoryFraction();

    const cgroupCpu = this.readCgroupCpuUsageUsec();
    if (cgroupCpu !== null) {
      const cpuLimit = this.readCgroupCpuLimit() ?? this.hostCpuCount();
      this.cgroupSamples.push({ atMs, usageUsec: cgroupCpu });
      const cutoff = atMs - this.windowMs;
      while (this.cgroupSamples.length > 2 && this.cgroupSamples[1].atMs <= cutoff) {
        this.cgroupSamples.shift();
      }
      if (this.cgroupSamples.length >= 2) {
        const oldest = this.cgroupSamples[0];
        const dtUsec = (atMs - oldest.atMs) * 1000;
        const dUsage = cgroupCpu - oldest.usageUsec;
        if (dtUsec > 0 && dUsage >= 0 && cpuLimit > 0) {
          this.cpu = Math.max(0, dUsage / (dtUsec * cpuLimit));
        }
      }
      return;
    }

    // Outside a container: sample host CPU via os.cpus()
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
    }
    this.hostSamples.push({ atMs, idle, total });
    const cutoff = atMs - this.windowMs;
    while (this.hostSamples.length > 2 && this.hostSamples[1].atMs <= cutoff) {
      this.hostSamples.shift();
    }
    if (this.hostSamples.length >= 2) {
      const oldest = this.hostSamples[0];
      const dTotal = total - oldest.total;
      const dIdle = idle - oldest.idle;
      if (dTotal > 0) {
        this.cpu = Math.max(0, Math.min(1, (dTotal - dIdle) / dTotal));
      }
    }
  }

  private readCgroupCpuUsageUsec(): number | null {
    // cgroup v2
    const v2 = parseCgroupV2UsageUsec(this.readFile('/sys/fs/cgroup/cpu.stat'));
    if (v2 !== null) return v2;

    // cgroup v1 (nanoseconds)
    const v1Raw =
      this.readFile('/sys/fs/cgroup/cpu/cpuacct.usage') ??
      this.readFile('/sys/fs/cgroup/cpuacct/cpuacct.usage');
    if (v1Raw) {
      const ns = Number(v1Raw.trim());
      if (Number.isFinite(ns) && ns >= 0) {
        return ns / 1000;
      }
    }
    return null;
  }

  private readCgroupCpuLimit(): number | null {
    // cgroup v2
    const v2 = parseCgroupV2CpuMax(this.readFile('/sys/fs/cgroup/cpu.max'));
    if (v2 !== null) return v2;

    // cgroup v1
    const quotaRaw = this.readFile('/sys/fs/cgroup/cpu/cpu.cfs_quota_us');
    const periodRaw = this.readFile('/sys/fs/cgroup/cpu/cpu.cfs_period_us');
    if (quotaRaw && periodRaw) {
      const quota = Number(quotaRaw.trim());
      const period = Number(periodRaw.trim());
      if (Number.isFinite(quota) && Number.isFinite(period) && quota > 0 && period > 0) {
        return quota / period;
      }
    }
    return null;
  }

  private readMemoryFraction(): number {
    const hostTotal = this.hostTotalMemory();

    // cgroup v2
    const v2CurRaw = this.readFile('/sys/fs/cgroup/memory.current');
    const v2MaxRaw = this.readFile('/sys/fs/cgroup/memory.max');
    if (v2CurRaw && v2MaxRaw) {
      const cur = Number(v2CurRaw.trim());
      const maxStr = v2MaxRaw.trim();
      const max = maxStr === 'max' ? hostTotal : Number(maxStr);
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) {
        return Math.max(0, Math.min(1, cur / Math.min(max, hostTotal || max)));
      }
    }

    // cgroup v1
    const v1CurRaw = this.readFile('/sys/fs/cgroup/memory/memory.usage_in_bytes');
    const v1MaxRaw = this.readFile('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    if (v1CurRaw && v1MaxRaw) {
      const cur = Number(v1CurRaw.trim());
      const max = Number(v1MaxRaw.trim());
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0) {
        const effectiveMax = hostTotal > 0 && max > hostTotal ? hostTotal : max;
        return Math.max(0, Math.min(1, cur / effectiveMax));
      }
    }

    // Linux /proc/meminfo
    const procMem = parseMemInfo(this.readFile('/proc/meminfo'));
    if (procMem !== null) return procMem;

    // Fallback to os.totalmem/freemem
    if (hostTotal > 0) {
      const free = this.hostFreeMemory();
      return Math.max(0, Math.min(1, (hostTotal - free) / hostTotal));
    }
    return 0;
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
