/**
 * trainingPlans.ts —— 严格对齐 33 个实测精校动作库的科学分化训练计划。
 *
 * 每个动作 ID 100% 对应 D:\健身视频 中的实测动作，零失效链接、零幽灵动作。
 */

import type { ExerciseId } from '../types/exercise';

export interface PlanItem {
  id: ExerciseId;
  sets: number;
  reps: string;
  cue?: string;
}

export interface PlanDay {
  name: string;
  focus: string;
  minutes: number;
  items: PlanItem[];
}

export interface PlanOption {
  id: string;
  name: string;
  tag: string;
  audience: string;
  frequency: string;
  intensity: string;
  totalSets: number;
  days: PlanDay[];
  posture?: Array<{ issue: string; advice: string[] }>;
}

export const PLAN_OPTIONS: PlanOption[] = [
  {
    id: 'beginner-3',
    name: '新手三分化（推 / 拉 / 腿）',
    tag: '入门推荐',
    audience: '刚开始系统健身、久坐人群、优先建立标准动作模式',
    frequency: '每周 3 练（推 / 拉 / 腿），练一休一最易恢复',
    intensity: '每动作 2–3 组，RPE 6–7，留 2–3 次余力',
    totalSets: 17,
    days: [
      {
        name: '推日',
        focus: '胸 · 肩 · 三头',
        minutes: 40,
        items: [
          { id: 'machine-press', sets: 3, reps: '10–12', cue: '握把与胸同高，沉肩贴背推出' },
          { id: 'db-incline-press', sets: 3, reps: '10–12', cue: '上斜 30°，大臂低于肩线约 60°' },
          { id: 'pec-deck', sets: 2, reps: '12–15', cue: '沉肩挺胸，顶峰停 1 秒挤胸中缝' },
          { id: 'machine-shoulder-press', sets: 2, reps: '10–12', cue: '肋骨下沉不反弓，下放到耳侧' },
          { id: 'db-lateral-raise', sets: 3, reps: '12–15', cue: '肘领先抬至肩高，慢放 2 秒' },
          { id: 'bar-pushdown', sets: 2, reps: '12', cue: '大臂死夹身侧，仅前臂伸肘' },
          { id: 'face-pull', sets: 2, reps: '15', cue: '拉至太阳穴两侧并外旋，护肩必练' },
        ],
      },
      {
        name: '拉日',
        focus: '背 · 后束 · 二头',
        minutes: 40,
        items: [
          { id: 'wide-pulldown', sets: 3, reps: '10–12', cue: '先沉肩再下拉，躯干后仰不超 15°' },
          { id: 'seated-close-row', sets: 3, reps: '12', cue: '挺胸沉肩，肘尖贴腰向肚脐拉' },
          { id: 'close-pulldown', sets: 2, reps: '10', cue: '大臂贴身下拉，顶峰夹紧下背阔' },
          { id: 'reverse-pec-deck', sets: 2, reps: '15', cue: '沉肩不夹背，孤立刺激肩后束' },
          { id: 'preacher-curl', sets: 2, reps: '10–12', cue: '腋窝贴垫锁死借力，慢放不锁肘' },
          { id: 'db-curl', sets: 2, reps: '12', cue: '大臂夹紧躯干，严禁后仰甩腰' },
        ],
      },
      {
        name: '腿日',
        focus: '股四 · 臀 · 核心',
        minutes: 42,
        items: [
          { id: 'seated-leg-press', sets: 3, reps: '12', cue: '腰臀贴死靠垫，膝沿脚尖不锁死' },
          { id: 'bulgarian-split-squat', sets: 3, reps: '10/侧', cue: '90% 重心在前脚，前膝绝不内扣' },
          { id: 'leg-extension', sets: 3, reps: '12–15', cue: '顶峰静停 1 秒挤压股四，慢放' },
          { id: 'hip-abduction-machine', sets: 3, reps: '15', cue: '微前倾用臀中肌往外撑开挡板' },
          { id: 'floor-leg-raise', sets: 3, reps: '12–15', cue: '先卷骨盆腰贴地，绝不塌腰借力' },
        ],
      },
    ],
    posture: [
      { issue: '圆肩驼背', advice: ['每次推/拉训练末尾固定加面拉 2×15 + 蝴蝶机反向飞鸟 2×15', '推胸时先沉肩后缩肩胛，切忌送肩'] },
      { issue: '头前倾', advice: ['坐姿颈后臂屈伸与面拉全程收下巴，严禁仰头探颈'] },
      { issue: '膝盖内扣', advice: ['蹬腿与保加利亚蹲专注用臀肌把膝盖沿脚尖方向外推'] },
    ],
  },
  {
    id: 'intermediate-4',
    name: '塑形四分化（推 / 拉 / 腿 / 弱项补强）',
    tag: '最受欢迎',
    audience: '有 3–6 个月基础、追求清晰肌肉线条与体态均衡',
    frequency: '每周 4 练，兼顾容量与关节恢复',
    intensity: '每动作 3–4 组，RPE 7–8，主项留 1–2 次余力',
    totalSets: 22,
    days: [
      {
        name: '推日',
        focus: '胸大肌 · 三角肌前中束 · 三头',
        minutes: 55,
        items: [
          { id: 'benchpress', sets: 4, reps: '8–10', cue: '肩胛下沉锁凳，杠铃轻触下胸' },
          { id: 'bb-incline-press', sets: 3, reps: '8–10', cue: '上斜 30° 主攻上胸，杠落锁骨下方' },
          { id: 'db-incline-press', sets: 3, reps: '10–12', cue: '哑铃增大拉伸行程，顶峰夹胸' },
          { id: 'machine-shoulder-press', sets: 3, reps: '10', cue: '肘略前于体面，沉肩上推' },
          { id: 'db-lateral-raise', sets: 3, reps: '12–15', cue: '肩胛面略偏前上抬，顶峰停 1 秒' },
          { id: 'bar-pushdown', sets: 3, reps: '12', cue: '大臂夹紧，下压至微屈收紧' },
          { id: 'face-pull', sets: 3, reps: '15', cue: '平衡推日肩前压力，必练' },
        ],
      },
      {
        name: '拉日',
        focus: '背阔肌 · 上背厚度 · 二头',
        minutes: 55,
        items: [
          { id: 'bb-bent-row', sets: 4, reps: '8–10', cue: '屈髋俯身 50–60°，背部全程绷直' },
          { id: 'wide-pulldown', sets: 4, reps: '10', cue: '两段式先沉肩再拉向锁骨' },
          { id: 'seated-wide-row', sets: 3, reps: '10–12', cue: '宽距开肘夹胛，主攻中背与大圆肌' },
          { id: 'bb-reverse-row', sets: 3, reps: '10', cue: '反手贴身拉向肚脐，强化下背阔' },
          { id: 'preacher-curl', sets: 3, reps: '10–12', cue: '孤立二头短头，顶峰挤压 1 秒' },
          { id: 'db-curl', sets: 3, reps: '10–12', cue: '离心控制 2–3 秒不借腰力' },
          { id: 'reverse-pec-deck', sets: 2, reps: '15', cue: '收尾强化肩后束' },
        ],
      },
      {
        name: '腿日',
        focus: '股四 · 臀大肌 · 内外侧',
        minutes: 58,
        items: [
          { id: 'barbell-squat', sets: 4, reps: '6–10', cue: '建立腹内压，蹲至大腿平行、膝不内扣' },
          { id: 'leg-press', sets: 3, reps: '10–12', cue: '臀腰紧贴靠垫，顶端留微屈绝不锁膝' },
          { id: 'bulgarian-split-squat', sets: 3, reps: '10/侧', cue: '微前倾更偏臀，直立更偏股四' },
          { id: 'leg-extension', sets: 3, reps: '12–15', cue: '顶峰静停 1 秒，离心 3 秒' },
          { id: 'hip-abduction-machine', sets: 3, reps: '15', cue: '臀中肌外展，上身不晃' },
          { id: 'hip-adduction-machine', sets: 3, reps: '15', cue: '匀速夹紧停 1 秒，保护髋稳定' },
        ],
      },
      {
        name: '肩臂核心补强日',
        focus: '3D 肩部 · 手臂线条 · 核心防塌腰',
        minutes: 45,
        items: [
          { id: 'db-front-raise', sets: 3, reps: '12', cue: '大臂平举至肩高，躯干绝不后仰' },
          { id: 'db-lateral-raise', sets: 3, reps: '15', cue: '轻重高次雕刻中束立体感' },
          { id: 'db-bent-rear-delt-fly', sets: 3, reps: '15', cue: '俯身 45° 微含胸，纯后束发力' },
          { id: 'seated-overhead-db-triceps', sets: 3, reps: '12', cue: '大臂夹紧耳侧，拉长三头长头' },
          { id: 'ab-wheel', sets: 3, reps: '8–12', cue: '全程卷骨盆绝不塌腰' },
          { id: 'floor-leg-raise', sets: 3, reps: '15', cue: '慢放 3 秒腰紧贴垫' },
        ],
      },
    ],
    posture: [
      { issue: '圆肩高低肩', advice: ['保持推拉容量 1:1.2，每次训练后加 2 组面拉', '哑铃单侧发力先做弱侧'] },
      { issue: '肋骨外翻', advice: ['推肩与健腹轮吐气时主动下沉肋骨，收紧腹横肌'] },
    ],
  },
  {
    id: 'advanced-5',
    name: '进阶五分化（大肌群精雕）',
    tag: '进阶增肌',
    audience: '训练 1 年以上、追求力量突破与各肌群极致立体度',
    frequency: '每周 5 练（胸 / 背 / 腿 / 肩 / 手臂核心）',
    intensity: '主项 4–5 组 × 5–8 次，孤立 3–4 组 × 10–15 次，RPE 8–9',
    totalSets: 24,
    days: [
      {
        name: '胸日',
        focus: '上中下胸 + 中缝充血',
        minutes: 60,
        items: [
          { id: 'benchpress', sets: 5, reps: '5–6', cue: '力量主项，全程稳健下放 2 秒' },
          { id: 'bb-incline-press', sets: 4, reps: '8', cue: '上胸厚度主项' },
          { id: 'db-press', sets: 3, reps: '10', cue: '深拉伸全幅度推胸' },
          { id: 'db-incline-press', sets: 3, reps: '10–12', cue: '上胸二次强化' },
          { id: 'machine-press', sets: 3, reps: '12', cue: '固定轨迹安全力竭' },
          { id: 'pec-deck', sets: 3, reps: '15', cue: '收尾顶峰夹紧榨干泵感' },
        ],
      },
      {
        name: '背日',
        focus: '宽度 + 厚度 + 下背阔',
        minutes: 62,
        items: [
          { id: 'bb-bent-row', sets: 4, reps: '6–8', cue: '核心绷直，厚背主项' },
          { id: 'wide-pulldown', sets: 4, reps: '8–10', cue: '背部宽度主项，沉肩下拉' },
          { id: 't-bar-wide-row', sets: 4, reps: '10', cue: '胸抵垫零腰压，猛夹中上背' },
          { id: 'bb-reverse-row', sets: 3, reps: '10', cue: '反手贴身强化下背阔' },
          { id: 'seated-close-row', sets: 3, reps: '12', cue: '两段式拉向肚脐' },
          { id: 'straight-arm-pushdown', sets: 3, reps: '15', cue: '直臂微屈收尾拉爆背阔外缘' },
        ],
      },
      {
        name: '腿日',
        focus: '股四力量 + 臀腿饱满度',
        minutes: 65,
        items: [
          { id: 'barbell-squat', sets: 5, reps: '5', cue: '绝对主项，深蹲平行、腹内压稳' },
          { id: 'leg-press', sets: 4, reps: '10', cue: '大重量不锁膝、不离垫' },
          { id: 'bulgarian-split-squat', sets: 4, reps: '10/侧', cue: '榨干单腿稳定性与臀腿' },
          { id: 'seated-leg-press', sets: 3, reps: '12', cue: '水平推蹬补容量' },
          { id: 'leg-extension', sets: 4, reps: '15', cue: '顶峰收缩雕琢股四分离度' },
          { id: 'hip-abduction-machine', sets: 3, reps: '15', cue: '完善上臀与髋稳定' },
        ],
      },
      {
        name: '肩日',
        focus: '前后中三束全覆盖',
        minutes: 52,
        items: [
          { id: 'machine-shoulder-press', sets: 4, reps: '8', cue: '主项大重量安全冲刺' },
          { id: 'db-lateral-raise', sets: 5, reps: '12–15', cue: '中束王牌，严禁耸肩甩腰' },
          { id: 'db-front-raise', sets: 3, reps: '12', cue: '控制离心雕琢前束' },
          { id: 'reverse-pec-deck', sets: 4, reps: '15', cue: '器械锁死轨迹轰炸后束' },
          { id: 'db-bent-rear-delt-fly', sets: 3, reps: '15', cue: '自由重量补强后束立体度' },
          { id: 'face-pull', sets: 4, reps: '15', cue: '肩袖外旋必练收尾' },
        ],
      },
      {
        name: '手臂核心日',
        focus: '二头峰值 · 三头马蹄 · 刀刻核心',
        minutes: 48,
        items: [
          { id: 'preacher-curl', sets: 4, reps: '10', cue: '锁死大臂，孤立二头短头' },
          { id: 'db-curl', sets: 4, reps: '10–12', cue: '全程离心不借力' },
          { id: 'seated-overhead-db-triceps', sets: 4, reps: '10–12', cue: '大臂夹耳深度拉长三头长头' },
          { id: 'bar-pushdown', sets: 4, reps: '12–15', cue: '直杆下压雕琢三头外侧头' },
          { id: 'ab-wheel', sets: 4, reps: '10–12', cue: '抗伸展核心王牌，零塌腰' },
          { id: 'floor-leg-raise', sets: 4, reps: '15', cue: '下腹卷骨盆慢放收尾' },
        ],
      },
    ],
    posture: [
      { issue: '高负荷护肩', advice: ['推日/肩日热身必做面拉 2 组激活冈下肌与小圆肌'] },
      { issue: '高负荷护腰', advice: ['深蹲、杠铃划船严格建立瓦氏腹内压，出现圆背立刻减重'] },
    ],
  },
  {
    id: 'posture-rehab-3',
    name: '都市体态矫正 · 告别圆肩腰酸',
    tag: '体态专项',
    audience: '长期伏案办公/低头族、有轻度含胸圆肩/核心无力痛点',
    frequency: '每周 3 练（每次 35 分钟，零压力好坚持）',
    intensity: '轻中重量高控制，强调沉肩、夹背与骨盆中立',
    totalSets: 14,
    days: [
      {
        name: '开胸挺拔日',
        focus: '强化背阔中下斜方 · 改善圆肩',
        minutes: 35,
        items: [
          { id: 'face-pull', sets: 4, reps: '15', cue: '黄金矫正动作：拉至太阳穴外旋肩袖' },
          { id: 'reverse-pec-deck', sets: 3, reps: '15', cue: '强化三角肌后束把肩膀拉回中立位' },
          { id: 'seated-wide-row', sets: 3, reps: '12', cue: '主动夹紧肩胛骨对抗含胸' },
          { id: 'wide-pulldown', sets: 3, reps: '12', cue: '强化沉肩意识，释放紧绷上斜方' },
        ],
      },
      {
        name: '臀核稳态日',
        focus: '激活臀中肌 · 稳定骨盆与腰椎',
        minutes: 35,
        items: [
          { id: 'hip-abduction-machine', sets: 4, reps: '15', cue: '唤醒沉睡臀中肌，改善膝内扣' },
          { id: 'bulgarian-split-squat', sets: 3, reps: '10/侧', cue: '纠正左右下肢力量不平衡' },
          { id: 'floor-leg-raise', sets: 4, reps: '12', cue: '建立骨盆后倾控制，告别骨盆前倾腰酸' },
          { id: 'ab-wheel', sets: 3, reps: '8', cue: '短行程抗伸展，锻造天然腰带' },
        ],
      },
      {
        name: '均衡燃脂日',
        focus: '全身协同发力 · 建立标准动作记忆',
        minutes: 35,
        items: [
          { id: 'seated-leg-press', sets: 3, reps: '12', cue: '护腰下肢激活' },
          { id: 'machine-press', sets: 3, reps: '12', cue: '学会推类动作沉肩贴背' },
          { id: 'seated-close-row', sets: 3, reps: '12', cue: '推拉平衡，保持前后张力对等' },
          { id: 'db-lateral-raise', sets: 3, reps: '15', cue: '打造挺拔直角肩线条' },
        ],
      },
    ],
    posture: [
      { issue: '办公室久坐僵硬', advice: ['搭配饮食模块的高钾/抗炎餐单，每天喝足 2000ml 水促进肌筋膜恢复'] },
    ],
  },
];

export function getPlan(id: string): PlanOption | null {
  return PLAN_OPTIONS.find((p) => p.id === id) ?? null;
}
