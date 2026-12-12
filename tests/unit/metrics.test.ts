import { describe, it, expect } from 'vitest';
import { ResourceMonitor, parseCgroupV2CpuMax, parseCgroupV2UsageUsec, parseMemInfo } from '../../src/server/metrics.js';

describe('ResourceMonitor and cgroup/host metric parsers (R63)', () => {
  it('parses cgroup v2 cpu.max and cpu.stat usage_usec', () => {
    expect(parseCgroupV2CpuMax('200000 100000\n')).toBe(2);
    expect(parseCgroupV2CpuMax('50000 100000\n')).toBe(0.5);
    expect(parseCgroupV2CpuMax('max 100000\n')).toBeNull();
    expect(parseCgroupV2CpuMax('')).toBeNull();

    const stat = 'usage_usec 1234567\nuser_usec 1000000\nsystem_usec 234567\n';
    expect(parseCgroupV2UsageUsec(stat)).toBe(1234567);
    expect(parseCgroupV2UsageUsec('no_match')).toBeNull();
  });

  it('parses /proc/meminfo for memory utilization', () => {
    const meminfo = [
      'MemTotal:       16000000 kB',
      'MemFree:         2000000 kB',
      'MemAvailable:    4000000 kB',
    ].join('\n');
    expect(parseMemInfo(meminfo)).toBeCloseTo(0.75, 4);
    expect(parseMemInfo('invalid')).toBeNull();
  });

  it('computes cgroup v2 CPU and memory utilization over a 5-second window', () => {
    let nowMs = 10_000;
    let usageUsec = 1_000_000; // 1s
    let memCurrent = 256 * 1024 * 1024;
    const memMax = 512 * 1024 * 1024;

    const files = new Map<string, string>([
      ['/sys/fs/cgroup/cpu.max', '200000 100000\n'], // 2 CPUs
      ['/sys/fs/cgroup/cpu.stat', `usage_usec ${usageUsec}\n`],
      ['/sys/fs/cgroup/memory.current', `${memCurrent}\n`],
      ['/sys/fs/cgroup/memory.max', `${memMax}\n`],
    ]);

    const monitor = new ResourceMonitor({
      now: () => nowMs,
      readFile: (p) => files.get(p) ?? null,
      hostCpuCount: () => 8,
    });

    // Initial sample
    monitor.sample();
    const first = monitor.getLoad();
    expect(first.memory).toBeCloseTo(0.5, 3);
    expect(first.cpu).toBe(0);

    // Advance 5 seconds, burn 4 CPU-seconds out of 2 CPUs * 5s = 10 CPU-seconds -> 0.4
    nowMs += 5000;
    usageUsec += 4_000_000;
    memCurrent = 384 * 1024 * 1024;
    files.set('/sys/fs/cgroup/cpu.stat', `usage_usec ${usageUsec}\n`);
    files.set('/sys/fs/cgroup/memory.current', `${memCurrent}\n`);
    monitor.sample();

    const second = monitor.getLoad();
    expect(second.cpu).toBeCloseTo(0.4, 3);
    expect(second.memory).toBeCloseTo(0.75, 3);

    monitor.stop();
  });

  it('falls back to cgroup v1 when v2 files are absent', () => {
    let nowMs = 1_000;
    let usageNs = 1_000_000_000; // 1s in ns
    const files = new Map<string, string>([
      ['/sys/fs/cgroup/cpu/cpu.cfs_quota_us', '100000\n'],
      ['/sys/fs/cgroup/cpu/cpu.cfs_period_us', '100000\n'],
      ['/sys/fs/cgroup/cpu/cpuacct.usage', `${usageNs}\n`],
      ['/sys/fs/cgroup/memory/memory.usage_in_bytes', '100000000\n'],
      ['/sys/fs/cgroup/memory/memory.limit_in_bytes', '400000000\n'],
    ]);

    const monitor = new ResourceMonitor({
      now: () => nowMs,
      readFile: (p) => files.get(p) ?? null,
      hostCpuCount: () => 4,
      hostTotalMemory: () => 16_000_000_000,
    });

    monitor.sample();
    nowMs += 5000;
    usageNs += 2_500_000_000; // 2.5s out of 1 CPU * 5s = 0.5
    files.set('/sys/fs/cgroup/cpu/cpuacct.usage', `${usageNs}\n`);
    monitor.sample();

    const load = monitor.getLoad();
    expect(load.cpu).toBeCloseTo(0.5, 3);
    expect(load.memory).toBeCloseTo(0.25, 3);
    monitor.stop();
  });

  it('falls back to host metrics outside a container and supports test load overrides', () => {
    const monitor = new ResourceMonitor({
      readFile: () => null,
    });
    monitor.sample();
    const load = monitor.getLoad();
    expect(load.cpu).toBeGreaterThanOrEqual(0);
    expect(load.memory).toBeGreaterThanOrEqual(0);
    expect(load.memory).toBeLessThanOrEqual(1);

    monitor.setOverride({ cpu: 0.92, memory: 0.35 });
    expect(monitor.getLoad()).toEqual({ cpu: 0.92, memory: 0.35 });

    monitor.setOverride(null);
    expect(monitor.getLoad().cpu).toBeGreaterThanOrEqual(0);
    monitor.stop();
  });
});
