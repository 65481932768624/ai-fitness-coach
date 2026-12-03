/**
 * 导出动作配置为 JSON，供 Python 标定脚本使用。
 *
 * 用 esbuild 把 TS 源码打成临时模块再 import，避免在 Python 里重复维护一份配置。
 *
 * 用法：node scripts/export-config.mjs > docs/data/actions-config.json
 */

import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';

const root = process.cwd();
const tmp = await mkdtemp(path.join(os.tmpdir(), 'fc-config-'));
const outfile = path.join(tmp, 'config.mjs');

await build({
  entryPoints: [path.resolve(root, 'src/exercises/index.ts')],
  bundle: true,
  outfile,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  logLevel: 'warning',
});

const mod = await import(pathToFileURL(outfile).href);
const list = mod.EXERCISE_LIST;

const payload = list.map((e) => ({
  id: e.id,
  name: e.name,
  nameEn: e.nameEn,
  bodyPart: e.bodyPart,
  family: e.family ?? null,
  mode: e.mode,
  side: e.side ?? 'auto',
  supported: e.supported,
  sourceNumber: e.guidance?.source?.number ?? 0,
  sourceVideo: e.guidance?.source?.video ?? '',
  equipment: e.guidance?.equipment ?? '',
  rules: e.rules.map((r) => {
    if (!r.triple) {
      console.error('[export] 规则缺少 triple:', e.id, r.id);
      return null;
    }
    return {
    id: r.id,
    label: r.label,
    triple: 'c' in r.triple
      ? [r.triple.a, r.triple.b, r.triple.c]
      : [r.triple.a, r.triple.b],
    range: r.targetRange,
    metric: r.metric ?? 'angle',
    severity: r.severity,
    phases: r.activePhases ?? [],
  };
  }).filter(Boolean),
  repCounter: e.repCounter
    ? {
        completePhase: e.repCounter.completePhase,
        requiredIntermediatePhase: e.repCounter.requiredIntermediatePhase,
        phases: e.repCounter.phases.map((p) => ({
          phase: p.phase,
          range: p.condition.range,
          triple: 'c' in p.condition.triple
            ? [p.condition.triple.a, p.condition.triple.b, p.condition.triple.c]
            : [p.condition.triple.a, p.condition.triple.b],
        })),
      }
    : null,
}));

process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
await rm(tmp, { recursive: true, force: true });
