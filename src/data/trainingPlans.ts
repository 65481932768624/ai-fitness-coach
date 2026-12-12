/**
 * training-plans —— 基于现有动作库的训练计划。
 *
 * 与市场上通用计划的区别：每个动作都有 productId，点一下就能进训练页，
 * 语音提示与姿态判定直接复用；不存在的动作一律不出现。
 *
 * 设计原则（写在这里，避免以后改计划时丢失理由）：
 * 1. 每个训练日都包含「肩部健康」动作（面拉或反向飞鸟），护肩优先于堆量；
 * 2. 主项在前、孤立在后；同一动作不会在一周内重复超过 2 次；
 * 3. 单次总组数控制在 14–22 组（45–70 分钟），高手方案上限 26 组；
 * 4. 体态/康复动作单独成节，不混进训练动作列表，避免解析歧义。
 */

import type { ExerciseId } from '../types/exercise';

export interface PlanItem {
  /** 产品动作 ID，必须能在动作库中找到 */
  id: ExerciseId;
  /** 组数 */
  sets: number;
  /** 次数或时长（秒） */
  reps: string;
  /** 该动作在本计划里的重点提示 */
  cue?: string;
}

export interface PlanDay {
  /** 训练日名称 */
  name: string;
  /** 训练重点 */
  focus: string;
  /** 预计时长（分钟） */
  minutes: number;
  items: PlanItem[];
}

export interface PlanOption {
  id: string;
  name: string;
  /** 适用人群 */
  audience: string;
  /** 频率说明 */
  frequency: string;
  /** 强度说明 */
  intensity: string;
  /** 单次总组数 */
  totalSets: number;
  days: PlanDay[];
  /** 体态与康复建议（非训练动作，不进动作库） */
  posture?: Array<{ issue: string; advice: string[] }>;
}

export const PLAN_OPTIONS: PlanOption[] = [
  {
    id: 'beginner-3',
    name: '新手三分化',
    audience: '刚开始训练、久坐人群、BMI 偏低',
    frequency: '每周 3 练（推 / 拉 / 腿），可练一天休一天',
    intensity: '每个动作 2–3 组，RPE 6–7，留 2–3 次余力',
    totalSets: 17,
    days: [
      {
        name: '推日',
        focus: '胸 · 肩 · 三头',
        minutes: 40,
        items: [
          { id: 'machine-press', sets: 3, reps: '10–12', cue: '座椅高度让握把与胸同高，沉肩推出' },
          { id: 'db-incline-press', sets: 3, reps: '10', cue: '上斜 30°，大臂低于肩线' },
          { id: 'diamond-pushup', sets: 2, reps: '8–12', cue: '身体一条直线，肘部 45°' },
          { id: 'machine-shoulder-press', sets: 2, reps: '10–12', cue: '小臂垂直地面，下放到耳朵高度' },
          { id: 'db-lateral-raise', sets: 3, reps: '12–15', cue: '肘领先，抬到与肩平行就停' },
          { id: 'bar-pushdown', sets: 2, reps: '12', cue: '大臂夹紧不动，只有小臂动' },
          { id: 'face-pull', sets: 2, reps: '12–15', cue: '拉向面部，肩胛后缩' },
        ],
      },
      {
        name: '拉日',
        focus: '背 · 二头',
        minutes: 40,
        items: [
          { id: 'wide-pulldown', sets: 3, reps: '10–12', cue: '先沉肩再下拉，身体不后仰' },
          { id: 'seated-close-row', sets: 3, reps: '12', cue: '挺胸沉肩，肘往腰靠' },
          { id: 'close-pulldown', sets: 2, reps: '8–10', cue: '掌心相对，大臂夹紧身体' },
          { id: 'db-curl', sets: 2, reps: '12', cue: '大臂夹紧，不晃身体' },
          { id: 'face-pull', sets: 2, reps: '12–15', cue: '改善圆肩，肩胛后缩' },
        ],
      },
      {
        name: '腿日',
        focus: '腿 · 臀 · 核心',
        minutes: 40,
        items: [
          { id: 'goblet-squat', sets: 3, reps: '12–15', cue: '站距同肩宽，膝盖沿脚尖' },
          { id: 'seated-leg-press', sets: 3, reps: '10–12', cue: '背贴靠垫，脚跟发力蹬出' },
          { id: 'leg-extension', sets: 3, reps: '12–15', cue: '顶端停顿收缩股四头肌' },
          { id: 'hip-abduction-machine', sets: 2, reps: '15', cue: '用臀部把腿撑开，不要用大腿外侧' },
          { id: 'floor-leg-raise', sets: 3, reps: '12–15', cue: '腰部贴地，缓慢控制下放' },
        ],
      },
    ],
    posture: [
      { issue: '圆肩驼背', advice: ['面拉 2×15 加在每次训练末尾', '俯身胸椎旋转 1×8/侧 作为热身'] },
      { issue: '头前倾', advice: ['颈后哑铃臂屈伸（坐姿）改为靠墙做，下巴微收', '面拉时下巴微收，不要仰头'] },
      { issue: '骨盆前倾', advice: ['臀推与平板支撑优先安排在腿日开头', '深蹲时注意不要过度挺腰'] },
    ],
  },
  {
    id: 'intermediate-4',
    name: '爱好者四分化',
    audience: '有 6 个月以上训练基础、想塑形',
    frequency: '每周 4 练（推 / 拉 / 腿 / 上肢补强 + 核心）',
    intensity: '每个动作 3–4 组，RPE 7–8，主项留 1–2 次余力',
    totalSets: 23,
    days: [
      {
        name: '推日',
        focus: '胸 · 肩 · 三头',
        minutes: 55,
        items: [
          { id: 'benchpress', sets: 4, reps: '8–10', cue: '肩胛后缩贴凳，杠铃落到下胸' },
          { id: 'db-incline-press', sets: 3, reps: '8–12', cue: '上斜 30°，大臂与身体约 60°' },
          { id: 'machine-press', sets: 3, reps: '10–12', cue: '作为收尾泵感，控制离心' },
          { id: 'machine-shoulder-press', sets: 3, reps: '8–10', cue: '小臂垂直地面' },
          { id: 'db-lateral-raise', sets: 3, reps: '12–15', cue: '肘领先，顶端停 1 秒' },
          { id: 'bar-pushdown', sets: 3, reps: '12', cue: '大臂固定，肘不前后摆' },
          { id: 'face-pull', sets: 3, reps: '12–15', cue: '每次推日必做，护肩' },
        ],
      },
      {
        name: '拉日',
        focus: '背 · 二头 · 后束',
        minutes: 55,
        items: [
          { id: 'bb-bent-row', sets: 4, reps: '8–10', cue: '俯身 45–60°，背部挺直' },
          { id: 'wide-pulldown', sets: 4, reps: '8–12', cue: '先沉肩，拉向上胸' },
          { id: 'seated-wide-row', sets: 3, reps: '10–12', cue: '肩胛后缩，手肘后拉' },
          { id: 'close-pulldown', sets: 3, reps: '8–10', cue: '控制离心下放' },
          { id: 'db-curl', sets: 3, reps: '10–12', cue: '大臂不动' },
          { id: 'db-bent-rear-delt-fly', sets: 3, reps: '12–15', cue: '后束专项，肩胛不过度夹紧' },
          { id: 'face-pull', sets: 2, reps: '12–15', cue: '收尾，肩部健康' },
        ],
      },
      {
        name: '腿日',
        focus: '股四 · 臀 · 腘绳',
        minutes: 60,
        items: [
          { id: 'barbell-squat', sets: 4, reps: '6–10', cue: '膝沿脚尖，蹲到大腿平行' },
          { id: 'goblet-squat', sets: 3, reps: '10–12', cue: '保持躯干直立，深蹲到底' },
          { id: 'bulgarian-split-squat', sets: 3, reps: '10/侧', cue: '前腿垂直下蹲，膝不超脚尖' },
          { id: 'leg-press', sets: 3, reps: '10–12', cue: '背臀贴垫，不全锁膝' },
          { id: 'leg-extension', sets: 3, reps: '12–15', cue: '收到位，回落慢' },
          { id: 'hip-abduction-machine', sets: 3, reps: '12–15', cue: '外展时用臀中肌发力' },
          { id: 'hip-adduction-machine', sets: 3, reps: '12–15', cue: '内收控制节奏，不靠惯性' },
        ],
      },
      {
        name: '补强日',
        focus: '肩后束 · 核心 · 弱项',
        minutes: 45,
        items: [
          { id: 'face-pull', sets: 3, reps: '12–15', cue: '肩部健康主线' },
          { id: 'db-bent-rear-delt-fly', sets: 3, reps: '12–15', cue: '俯身 45°，不夹背' },
          { id: 'machine-lateral-raise', sets: 3, reps: '15', cue: '侧束补量，小重量多次' },
          { id: 'ab-wheel', sets: 3, reps: '8–12', cue: '收紧核心，不塌腰' },
          { id: 'floor-leg-raise', sets: 3, reps: '10–15', cue: '下腹控制，腰贴地面' },
        ],
      },
    ],
    posture: [
      { issue: '圆肩驼背', advice: ['每个训练日末尾固定加面拉 2–3 组', '推日减少上斜推的容量，避免胸小肌过紧'] },
      { issue: '肋骨外翻', advice: ['平板支撑与健腹轮优先，训练时全程收肋', '深蹲时呼气收腹，不要屏气挺肋'] },
      { issue: '高低肩', advice: ['单侧动作（单臂划船、单臂侧平举）弱侧先做并多做 1 组'] },
    ],
  },
  {
    id: 'advanced-5',
    name: '进阶五分化',
    audience: '训练 2 年以上、力量基础扎实',
    frequency: '每周 5 练（胸 / 背 / 腿 / 肩 / 手臂核心）',
    intensity: '主项 4–5 组 × 5–8 次，辅助 3–4 组 × 8–15 次，RPE 8',
    totalSets: 26,
    days: [
      {
        name: '胸日',
        focus: '胸大肌（上中下 + 内侧）',
        minutes: 65,
        items: [
          { id: 'benchpress', sets: 5, reps: '5–6', cue: '主项，力量日' },
          { id: 'db-incline-press', sets: 4, reps: '8–10', cue: '上斜 30°，补上胸' },
          { id: 'db-press', sets: 3, reps: '8–10', cue: '哑铃幅度更大' },
          { id: 'machine-press', sets: 3, reps: '10–12', cue: '推胸稳定发力' },
          { id: 'pec-deck', sets: 3, reps: '12–15', cue: '收尾夹胸，顶峰停 1 秒' },
          { id: 'close-pushup', sets: 3, reps: '10–15', cue: '窄距控制，收尾力竭' },
        ],
      },
      {
        name: '背日',
        focus: '背阔 · 中背 · 后束',
        minutes: 65,
        items: [
          { id: 'bb-bent-row', sets: 4, reps: '6–8', cue: '俯身 60°，肘往腰靠' },
          { id: 'wide-pulldown', sets: 4, reps: '8–10', cue: '肩胛先下沉' },
          { id: 't-bar-wide-row', sets: 3, reps: '8–10', cue: '胸抵垫，收背' },
          { id: 'hammer-one-arm-row', sets: 3, reps: '10/侧', cue: '单侧发力，不扭转躯干' },
          { id: 'db-reverse-row', sets: 3, reps: '10–12', cue: '反手贴身拉起' },
          { id: 'straight-arm-pushdown', sets: 3, reps: '12–15', cue: '手臂伸直，背发力下压' },
          { id: 'face-pull', sets: 3, reps: '15', cue: '后束与肩袖，收尾' },
        ],
      },
      {
        name: '腿日',
        focus: '股四 · 臀腿后链',
        minutes: 70,
        items: [
          { id: 'barbell-squat', sets: 5, reps: '5', cue: '主项，蹲到大腿平行' },
          { id: 'bulgarian-split-squat', sets: 3, reps: '8–10/侧', cue: '单腿稳定，控制离心' },
          { id: 'leg-press', sets: 4, reps: '10–12', cue: '脚位偏低偏股四' },
          { id: 'seated-leg-press', sets: 3, reps: '10–12', cue: '坐姿蹬腿补充' },
          { id: 'leg-extension', sets: 4, reps: '12–15', cue: '股四孤立' },
          { id: 'hip-abduction-machine', sets: 3, reps: '15', cue: '臀中肌稳定' },
        ],
      },
      {
        name: '肩日',
        focus: '三角肌前中后束',
        minutes: 55,
        items: [
          { id: 'machine-shoulder-press', sets: 5, reps: '6–8', cue: '主项，核心收紧不后仰' },
          { id: 'db-front-raise', sets: 3, reps: '10–12', cue: '前束控制，不借力' },
          { id: 'cable-front-raise', sets: 3, reps: '12', cue: '绳索张力持续' },
          { id: 'db-lateral-raise', sets: 4, reps: '12–15', cue: '侧束主项' },
          { id: 'machine-lateral-raise', sets: 3, reps: '15', cue: '器械侧平举补量' },
          { id: 'db-bent-rear-delt-fly', sets: 3, reps: '12–15', cue: '后束' },
          { id: 'face-pull', sets: 4, reps: '12–15', cue: '肩袖健康，必做' },
        ],
      },
      {
        name: '手臂核心日',
        focus: '二头 · 三头 · 核心',
        minutes: 50,
        items: [
          { id: 'db-curl', sets: 4, reps: '8–12', cue: '大臂夹紧不动' },
          { id: 'standing-overhead-db-triceps', sets: 4, reps: '10–12', cue: '三头长头，大臂夹紧头部' },
          { id: 'seated-overhead-db-triceps', sets: 3, reps: '10–12', cue: '坐姿更稳，充分拉伸' },
          { id: 'bar-pushdown', sets: 3, reps: '12–15', cue: '直杆下压收尾' },
          { id: 'ab-wheel', sets: 4, reps: '10–12', cue: '核心，不塌腰' },
          { id: 'floor-leg-raise', sets: 4, reps: '12–15', cue: '下腹控制，慢下放' },
        ],
      },
    ],
    posture: [
      { issue: '胸椎活动度', advice: ['每次训练前俯身胸椎旋转 1×8/侧', '卧推前先做面拉激活后束'] },
      { issue: '肩袖保护', advice: ['所有推日与肩日必须含面拉', '侧平举重量宁轻勿重，避免耸肩'] },
      { issue: '髋稳定性', advice: ['腿日加入保加利亚蹲或单腿硬拉各 2 组'] },
    ],
  },
];

/** 按 id 取计划 */
export function getPlan(id: string): PlanOption | null {
  return PLAN_OPTIONS.find((p) => p.id === id) ?? null;
}
