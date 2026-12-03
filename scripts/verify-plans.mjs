/**
 * 校验训练计划：每个动作 ID 必须存在且可用，声明组数须与单日实际一致。
 * 用法：node scripts/verify-plans.mjs（无效引用时以非零码退出，可作 CI 门禁）
 */
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';

const tmp = await mkdtemp(path.join(os.tmpdir(), 'plan-'));
const planOut = path.join(tmp, 'p.mjs');
const libOut = path.join(tmp, 'l.mjs');

for (const [entry, out] of [['src/data/trainingPlans.ts', planOut], ['src/exercises/index.ts', libOut]]) {
  await build({
    entryPoints: [path.resolve(entry)],
    bundle: true, outfile: out, format: 'esm', platform: 'node', target: 'node18', logLevel: 'error',
  });
}

const { PLAN_OPTIONS } = await import(pathToFileURL(planOut).href);
const { EXERCISE_REGISTRY } = await import(pathToFileURL(libOut).href);

let bad = 0;
let total = 0;

for (const plan of PLAN_OPTIONS) {
  let maxDay = 0;
  for (const day of plan.days) {
    let daySets = 0;
    for (const it of day.items) {
      total += 1;
      daySets += it.sets;
      const cfg = EXERCISE_REGISTRY[it.id];
      if (!cfg) {
        console.log(`✗ 不存在: ${plan.id} / ${day.name} / ${it.id}`);
        bad += 1;
      } else if (!cfg.supported) {
        console.log(`✗ 不可用: ${plan.id} / ${day.name} / ${it.id} (${cfg.name})`);
        bad += 1;
      }
    }
    if (daySets > 30) console.log(`⚠ 单日组数偏高: ${plan.id}/${day.name} = ${daySets}`);
    maxDay = Math.max(maxDay, daySets);
  }
  const ok = maxDay === plan.totalSets;
  if (!ok) bad += 1;
  console.log(`${plan.id.padEnd(16)} 声明 ${plan.totalSets} 组/日 | 实际最大 ${maxDay} ${ok ? '✓' : '✗ 不一致'}`);
}

console.log(`\n动作引用 ${total} 处 | 问题 ${bad} 处`);
await rm(tmp, { recursive: true, force: true });

if (bad > 0) process.exitCode = 1;
