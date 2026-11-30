import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';

const SIZE_STEP = 16;
const GROWTH_LIMIT = 64;
const ROUNDS = 3;
const NOISE_FLOOR_MS = 1;

function cpuMs(run: () => unknown): number {
  const before = process.threadCpuUsage();
  runInNewContext('run()', { run }, { timeout: 30_000 });
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1_000;
}

export function assertLinearTime<Input>(
  label: string,
  run: (input: Input) => unknown,
  input: (size: number) => Input,
  size: number,
) {
  const small = input(size / SIZE_STEP);
  const large = input(size);
  run(small);
  const smallRuns: number[] = [];
  const largeRuns: number[] = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    smallRuns.push(cpuMs(() => run(small)));
    largeRuns.push(cpuMs(() => run(large)));
  }
  const smallMs = Math.min(...smallRuns);
  const largeMs = Math.min(...largeRuns);
  const growth = largeMs / Math.max(smallMs, NOISE_FLOOR_MS);
  assert.ok(
    growth < GROWTH_LIMIT,
    `${label}: ${SIZE_STEP}x the input used ${growth.toFixed(1)}x the CPU time (${smallMs.toFixed(1)}ms, ${largeMs.toFixed(1)}ms)`,
  );
}
