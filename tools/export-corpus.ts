/**
 * export-corpus.ts —— 把动作库导出成语言模型可用的语料。
 *
 * 两套输出：
 *
 * 1. `sft.jsonl` —— 监督微调格式（路 B）
 *    每行 {instruction, input, output}，用于 LoRA / 全参微调。
 *    覆盖 6 类任务：要领播报、错误纠正、动作讲解、要点提炼、
 *    准备提示、动作对比。
 *
 * 2. `rag.jsonl` —— 检索格式（路 C）
 *    每行 {id, text, metadata}，每段是一个自包含的知识块，
 *    用于向量检索后拼进 prompt。
 *
 * 3. `fewshot.md` —— few-shot 示例（路 C 的轻量版）
 *    人工挑选的高质量示例，直接贴进系统提示词。
 *
 * 用法：
 *   npx tsx tools/export-corpus.ts
 *   npx tsx tools/export-corpus.ts --out ../../reports/corpus
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXERCISE_LIST } from '../src/exercises/index';
import contraindications from '../src/data/contraindications.json';
import type { ExerciseConfig } from '../src/types/exercise';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** 一条监督微调样本 */
interface SftSample {
  instruction: string;
  input: string;
  output: string;
  /** 任务类型，便于分桶统计与按类型采样 */
  task: string;
  /** 来源动作 id */
  source: string;
}

/** 一条检索知识块 */
interface RagChunk {
  id: string;
  text: string;
  metadata: {
    exerciseId: string;
    exerciseName: string;
    bodyPart: string;
    difficulty: number;
    kind: string;
  };
}

/** 去掉句末标点，避免拼接时出现「。；」堆积 */
function stripEnd(s: string): string {
  return s.replace(/[。；;，,、\s]+$/g, '');
}

/** 把数组拼成自然的中文列举 */
function joinList(items: string[]): string {
  const clean = items.map(stripEnd).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  return `${clean.slice(0, -1).join('；')}；${clean[clean.length - 1]}`;
}

/** 生成某个动作的全部微调样本 */
function buildSamples(ex: ExerciseConfig): SftSample[] {
  const g = ex.guidance;
  const out: SftSample[] = [];
  const name = ex.name;

  // 1. 要领播报：最常见的实时场景
  if (g.coachingCues.length > 0) {
    out.push({
      instruction: '用户在做一个健身动作，需要实时语音提示动作要领。请给出一句简短的口令。',
      input: `动作：${name}（${ex.nameEn}）`,
      output: g.coachingCues[0],
      task: 'cue-single',
      source: ex.id,
    });
    out.push({
      instruction: '请列出这个动作的全部动作要领，每条一句话，按重要性排序。',
      input: `动作：${name}`,
      output: g.coachingCues.map((c, i) => `${i + 1}. ${c}`).join('\n'),
      task: 'cue-list',
      source: ex.id,
    });
  }

  // 2. 错误纠正：用户做错时的提示
  if (g.mistakes.length > 0) {
    out.push({
      instruction: '用户在做这个动作时出现了常见错误，请指出错误并给出纠正口令。',
      input: `动作：${name}\n错误表现：${g.mistakes[0]}`,
      output: `${stripEnd(g.mistakes[0])}。${g.coachingCues[0] ?? '放慢速度，控制动作全程'}`,
      task: 'correction',
      source: ex.id,
    });
    out.push({
      instruction: '请列出这个动作最常见的错误，每条一句话。',
      input: `动作：${name}`,
      output: g.mistakes.map((m, i) => `${i + 1}. ${m}`).join('\n'),
      task: 'mistake-list',
      source: ex.id,
    });
  }

  // 3. 动作讲解：完整的教学
  const steps = g.steps ?? [];
  if (steps.length > 0) {
    const stepText = steps
      .map((s: any) => (typeof s === 'string' ? s : `${s.title}：${stripEnd(s.detail)}`))
      .join('\n');
    out.push({
      instruction: '请讲解这个动作的标准做法，分步骤说明。',
      input: `动作：${name}\n器械：${g.equipment}`,
      output: stepText,
      task: 'explain',
      source: ex.id,
    });
  }

  // 4. 要点提炼
  if ((g.keyPoints ?? []).length > 0) {
    out.push({
      instruction: '请提炼这个动作最关键的技术要点。',
      input: `动作：${name}`,
      output: (g.keyPoints ?? []).map((k, i) => `${i + 1}. ${k}`).join('\n'),
      task: 'keypoints',
      source: ex.id,
    });
  }

  // 5. 准备提示
  if ((g.setupCues ?? []).length > 0) {
    out.push({
      instruction: '用户准备开始这个动作，请给出开始前的准备提示。',
      input: `动作：${name}\n器械：${g.equipment}`,
      output: (g.setupCues ?? []).join('\n'),
      task: 'setup',
      source: ex.id,
    });
  }

  // 6. 动作概述
  out.push({
    instruction: '请用一句话介绍这个动作练什么。',
    input: `动作：${name}`,
    output: `${name}主要练${g.muscles}。${ex.description ?? ''}`.trim(),
    task: 'overview',
    source: ex.id,
  });

  return out;
}

/** 生成某个动作的全部检索块 */
function buildChunks(ex: ExerciseConfig): RagChunk[] {
  const g = ex.guidance;
  const meta = {
    exerciseId: ex.id,
    exerciseName: ex.name,
    bodyPart: ex.bodyPart,
    difficulty: ex.difficulty,
  };
  const chunks: RagChunk[] = [];
  const add = (kind: string, text: string): void => {
    if (!text || !text.trim()) return;
    chunks.push({ id: `${ex.id}::${kind}`, text, metadata: { ...meta, kind } });
  };

  add('overview', `${ex.name}（${ex.nameEn}），练${g.muscles}，器械：${g.equipment}。${ex.description ?? ''}`);
  add('cues', `【${ex.name} 动作要领】${joinList(g.coachingCues)}`);
  add('mistakes', `【${ex.name} 常见错误】${joinList(g.mistakes)}`);
  add('keypoints', `【${ex.name} 技术要点】${joinList(g.keyPoints ?? [])}`);
  add('setup', `【${ex.name} 准备动作】${joinList(g.setupCues ?? [])}`);

  const steps = (g.steps ?? []) as any[];
  if (steps.length > 0) {
    const text = steps
      .map((s) => (typeof s === 'string' ? s : `${s.title}：${stripEnd(s.detail)}`))
      .join('；');
    add('steps', `【${ex.name} 分步做法】${text}`);
  }

  // 规则：把可量化的判定条件也变成知识，让模型知道系统会抓什么
  for (const r of ex.rules) {
    add(
      'rule',
      `【${ex.name} 判定规则】${r.label}：${r.messageLow}／${r.messageHigh}`,
    );
  }

  return chunks;
}

/** 挑选 few-shot 示例：每个任务类型取最典型的一条 */
function buildFewshot(samples: SftSample[]): string {
  const byTask = new Map<string, SftSample[]>();
  for (const s of samples) {
    const arr = byTask.get(s.task) ?? [];
    arr.push(s);
    byTask.set(s.task, arr);
  }
  const lines: string[] = ['# Few-shot 示例（可直接贴入系统提示词）', ''];
  const order = ['cue-single', 'correction', 'setup', 'explain', 'keypoints', 'overview'];
  for (const task of order) {
    const arr = byTask.get(task);
    if (!arr || arr.length === 0) continue;
    // 取中间的一条，避免总是同一个动作
    const pick = arr[Math.floor(arr.length / 2)];
    lines.push(`## ${task}`, '');
    lines.push(`**指令**：${pick.instruction}`);
    lines.push(`**输入**：${pick.input.replace(/\n/g, ' / ')}`);
    lines.push(`**输出**：`);
    lines.push('```');
    lines.push(pick.output);
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n');
}

/* ------------------------------------------------------------------ */
/* 禁忌症语料                                                          */
/* ------------------------------------------------------------------ */
/*
 * 为什么必须进语料：
 *
 * 之前的语料只教「怎么做对」，完全没教「什么情况不能做」。
 * 用户问「我腰突能做硬拉吗」是高频且高风险的问题，
 * 语料里没有就会让模型瞎编——这是最危险的一类错误。
 *
 * 数据源：特殊人群与体态问题健身动作指南（63 个问题、114 条禁忌）
 * 分两级：绝对禁忌（不能做）、限制条件（可做但要改）
 */

/** 禁忌症数据的最小结构 */
interface ContraIssue {
  issue: string;
  category: string;
  banActions: {
    issue: string;
    actionId: string;
    actionName: string;
    grade: string;
    reasons: string[];
  }[];
  recActions: { actionId: string; actionName: string }[];
  missingActions: string[];
}

const CONTRA = (contraindications as unknown as { issues: ContraIssue[] }).issues;

/** 生成禁忌症的微调样本 */
function buildContraSamples(): SftSample[] {
  const out: SftSample[] = [];

  for (const issue of CONTRA) {
    const banned = issue.banActions.filter((b) => b.grade === '绝对禁忌');
    const limited = issue.banActions.filter((b) => b.grade === '限制条件');

    // 1. 直接问「我 X 能做 Y 吗」
    for (const b of issue.banActions) {
      const verdict =
        b.grade === '绝对禁忌'
          ? `不建议做。${b.reasons.join('；')}`
          : `可以做，但要调整。${b.reasons.join('；')}`;
      out.push({
        instruction: '用户询问自己能否做某个动作，请根据禁忌知识判断并说明原因。',
        input: `身体状况：${issue.issue}\n想做的动作：${b.actionName}`,
        output: verdict,
        task: 'contraindication-check',
        source: `contra:${issue.issue}`,
      });
    }

    // 2. 问「我 X 应该避开哪些动作」
    if (banned.length > 0) {
      out.push({
        instruction: '用户询问自己的身体状况应该避开哪些动作。',
        input: `身体状况：${issue.issue}`,
        output:
          `建议避开：${banned.map((b) => b.actionName).join('、')}。` +
          `原因：${banned[0].reasons.join('；')}。`,
        task: 'contraindication-avoid',
        source: `contra:${issue.issue}`,
      });
    }

    // 3. 问「我 X 能练什么」
    if (issue.recActions.length > 0) {
      out.push({
        instruction: '用户询问在自己身体状况下推荐练什么动作。',
        input: `身体状况：${issue.issue}`,
        output: `推荐：${issue.recActions.map((r) => r.actionName).join('、')}。这些动作对${issue.issue}相对安全。`,
        task: 'contraindication-recommend',
        source: `contra:${issue.issue}`,
      });
    }

    // 4. 限制条件单独说明
    if (limited.length > 0) {
      out.push({
        instruction: '用户询问某动作有风险时如何调整。',
        input: `身体状况：${issue.issue}\n动作：${limited[0].actionName}`,
        output: `可以做但要改：${limited[0].reasons.join('；')}。注意控制幅度和重量，出现不适立即停止。`,
        task: 'contraindication-adjust',
        source: `contra:${issue.issue}`,
      });
    }
  }

  return out;
}

/** 生成禁忌症的检索块 */
function buildContraChunks(): RagChunk[] {
  const chunks: RagChunk[] = [];
  const meta = {
    exerciseId: 'contraindication',
    exerciseName: '禁忌症',
    bodyPart: 'all',
    difficulty: 0,
  };

  for (const issue of CONTRA) {
    const banned = issue.banActions.filter((b) => b.grade === '绝对禁忌');
    const limited = issue.banActions.filter((b) => b.grade === '限制条件');

    const parts: string[] = [`【${issue.issue}（${issue.category}）禁忌】`];
    if (banned.length > 0) {
      parts.push(
        '绝对禁忌：' +
          banned.map((b) => `${b.actionName}（${b.reasons.join('，')}）`).join('；'),
      );
    }
    if (limited.length > 0) {
      parts.push(
        '限制条件：' +
          limited.map((b) => `${b.actionName}（${b.reasons.join('，')}）`).join('；'),
      );
    }
    if (issue.recActions.length > 0) {
      parts.push('推荐动作：' + issue.recActions.map((r) => r.actionName).join('、'));
    }

    chunks.push({
      id: `contra::${issue.issue}`,
      text: parts.join(' '),
      metadata: { ...meta, kind: 'contraindication' },
    });
  }

  return chunks;
}

function main(): void {
  const argOut = process.argv.indexOf('--out');
  const outDir =
    argOut >= 0 && process.argv[argOut + 1]
      ? resolve(process.cwd(), process.argv[argOut + 1])
      : resolve(__dirname, '../../../reports/corpus');

  mkdirSync(outDir, { recursive: true });

  const samples: SftSample[] = [];
  const chunks: RagChunk[] = [];
  for (const ex of EXERCISE_LIST) {
    samples.push(...buildSamples(ex));
    chunks.push(...buildChunks(ex));
  }
  // 禁忌症语料：教模型「什么情况不能做」
  samples.push(...buildContraSamples());
  chunks.push(...buildContraChunks());

  // sft.jsonl
  const sftPath = resolve(outDir, 'sft.jsonl');
  writeFileSync(
    sftPath,
    samples.map((s) => JSON.stringify(s)).join('\n') + '\n',
    'utf-8',
  );

  // rag.jsonl
  const ragPath = resolve(outDir, 'rag.jsonl');
  writeFileSync(
    ragPath,
    chunks.map((c) => JSON.stringify(c)).join('\n') + '\n',
    'utf-8',
  );

  // fewshot.md
  const fewPath = resolve(outDir, 'fewshot.md');
  writeFileSync(fewPath, buildFewshot(samples), 'utf-8');

  // 统计
  const byTask = new Map<string, number>();
  for (const s of samples) {
    byTask.set(s.task, (byTask.get(s.task) ?? 0) + 1);
  }
  const sftChars = samples.reduce((a, s) => a + s.output.length, 0);
  const ragChars = chunks.reduce((a, c) => a + c.text.length, 0);

  console.log('导出完成 →', outDir);
  console.log('');
  console.log('sft.jsonl  样本数:', samples.length, '| 输出字符:', sftChars);
  console.log('rag.jsonl  知识块:', chunks.length, '| 字符:', ragChars);
  console.log('fewshot.md 已生成');
  console.log('');
  console.log('按任务分布：');
  for (const [task, n] of [...byTask.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${task.padEnd(14)} ${n}`);
  }
}

main();
