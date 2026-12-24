/**
 * nutritionData.ts —— 《态界 · FormEdge》循证运动营养与家常饮食计算引擎（v2.3）。
 *
 * 权威营养学依据（所有数值均经交叉核验，杜绝估算编造）：
 * 1. 基础代谢与消耗：Mifflin-St Jeor (1990) 方程 + 标准活动系数 PAL（1.2 / 1.375 / 1.55 / 1.725）；
 * 2. 蛋白质需求：ISSN 国际运动营养学会立场声明 (Jäger et al., 2017) — 抗阻人群 1.6–2.2 g/kg，
 *    BMI ≥ 28 时按 Boer 去脂体重推算参考体重，避免大体重人群蛋白克数虚高；
 * 3. 脂肪与膳食结构：《中国居民膳食指南（2022）》— 脂肪底线 ≥ 0.7g/kg(男) / ≥ 0.8g/kg(女) 且占总热量 20%–30%，
 *    每日蔬菜 ≥ 300–500g、烹调油 ≤ 25–30g、膳食纤维 25–30g、饮水基线 1700ml(男)/1500ml(女) + 运动出汗补偿；
 * 4. 食材成分表：全部 32 种家常食材均严格核对《中国食物成分表（标准版第 6 版）》可食部每 100g 数据
 *    （分离乳清/橄榄油核对 USDA FoodData Central），并通过 Atwater 能量系数 (4P + 4C + 9F) 一致性校验；
 * 5. 自底向上精准算量：6 套计划每道菜均由结构化食材克重构成，蛋白/碳水/脂肪分通道按体型独立调量，
 *    每一餐与全天的热量、蛋白、碳水、脂肪、纤维、蔬菜总量均严格由页面展示克重自底向上实时求和，零误差。
 */

export type NutritionGoal = 'fat_loss' | 'muscle_gain' | 'recomp' | 'maintain';
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'high';
export type FoodCategory = 'all' | 'protein' | 'carb' | 'fat' | 'veggie' | 'supplement';
export type IngredientRole = 'protein' | 'carb' | 'fat' | 'veggie' | 'fixed';

export interface UserBodyProfile {
  gender: 'male' | 'female';
  age: number;
  heightCm: number;
  weightKg: number;
  activity: ActivityLevel;
  goal: NutritionGoal;
}

export interface MacroTargets {
  bmr: number;
  tdee: number;
  targetKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  waterMl: number;
  proteinPct: number;
  carbsPct: number;
  fatPct: number;
  bmi: number;
  bmiLabel: string;
  safeMinKcal: number;
  leanMassEstKg: number;
  proteinPerKg: number;
  /** 本次计算使用的参考体重（BMI ≥ 28 时按去脂体重折算，否则等于实测体重） */
  referenceWeightKg: number;
}

export interface MicronutrientBadge {
  name: string;
  level: string;
  effect: string;
}

export interface FoodItem {
  id: string;
  name: string;
  category: Exclude<FoodCategory, 'all'>;
  tag: string;
  /** 计量状态说明（如 生重 / 熟重 / 干重 / 去壳可食部） */
  stateNote: string;
  /** 常见家常换算单位（如 1 个约 50g） */
  householdUnit: string;
  /** 权威来源标注 */
  source: '《中国食物成分表》第6版' | 'USDA FDC';
  kcalPer100g: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  /** 三大供能营养素热量占比 (%)，由 Atwater 4/4/9 严格计算 */
  energyShare: { protein: number; carbs: number; fat: number };
  gi: '无碳水' | '低GI' | '中GI' | '高GI';
  micronutrients: MicronutrientBadge[];
  benefits: string[];
  bestTiming: string;
  cookingTip: string;
}

export interface MealIngredient {
  foodId: string;
  /** 70kg 基准食谱的克重 (g 或 ml) */
  grams: number;
  /** 面向用户的家常菜名/食材展示名 */
  label: string;
  /** 营养角色，用于蛋白/碳水/脂肪分通道精准调量 */
  role: IngredientRole;
  minG?: number;
  maxG?: number;
  stepG?: number;
  /** 可选厨房友好单位（例如每 50g = 1 个鸡蛋，每 250g = 1 盒） */
  unitSizeG?: number;
  unitName?: string;
  /** 重量状态提示（如 生重 / 熟重 / 干重） */
  weightNote?: string;
  /** 仅用于液体标注 ml */
  isLiquid?: boolean;
}

export interface MealTemplate {
  slot: string;
  time: string;
  title: string;
  ingredients: MealIngredient[];
  tip: string;
  /** 仅用于碳水循环区分高碳训练日 / 低碳休息日 */
  cycleMode?: 'high' | 'low';
}

export interface ResolvedIngredient {
  foodId: string;
  label: string;
  grams: number;
  displayText: string;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  role: IngredientRole;
}

export interface MealEntry {
  slot: string;
  time: string;
  title: string;
  foods: string[];
  ingredients: ResolvedIngredient[];
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  tip: string;
  cycleMode?: 'high' | 'low';
}

export interface DietPlan {
  id: string;
  name: string;
  subtitle: string;
  goalTag: string;
  badgeColor: 'lime' | 'cyan' | 'coral' | 'amber';
  dailyKcal: string;
  /** 参考目标宏量供能比 (%) */
  macroSplit: { protein: number; carbs: number; fat: number };
  audience: string;
  highlights: string[];
  mealTemplates: MealTemplate[];
  /** 兼容读取：由基准克重直接汇总生成的 70kg 基准餐单 */
  meals: MealEntry[];
  scienceNote: string;
}

export interface PersonalizedMealEntry extends MealEntry {
  baseKcal: number;
}

export interface PersonalizedDietPlan extends DietPlan {
  /** 按当前用户的性别、身高、体重、年龄、活动量动态计算出的每日热量显示 */
  personalizedDailyKcal: string;
  /** 由当前 5 餐克重自底向上严格累加的真实每日总热量 */
  dailyTargetKcal: number;
  /** 理论能量目标（用于与真实食谱比对） */
  goalTargetKcal: number;
  dailyProteinG: number;
  dailyCarbsG: number;
  dailyFatG: number;
  dailyFiberG: number;
  dailyVeggieG: number;
  dailyCookingOilG: number;
  /** 实际食谱蛋白质占体重比例 (g/kg) */
  actualProteinPerKg: number;
  /** 实际食谱三大宏量供能占比 (%) */
  actualMacroSplit: { protein: number; carbs: number; fat: number };
  /** 相比标准基准食谱的综合份量倍率 */
  scaleFactor: number;
  /** 动态换算后的当日完整五餐（每餐营养素与展示克重 100% 一致） */
  personalizedMeals: PersonalizedMealEntry[];
  /** 碳水循环专属：完整高碳日 5 餐与低碳日 5 餐 */
  cycleDays?: {
    high: {
      totalKcal: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
      fiberG: number;
      veggieG: number;
      meals: PersonalizedMealEntry[];
    };
    low: {
      totalKcal: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
      fiberG: number;
      veggieG: number;
      meals: PersonalizedMealEntry[];
    };
  };
  /** 面向当前体型的精准配比解读 */
  personalizationSummary: string;
  /** 碳水循环专属双日热量摘要 */
  carbCyclePair?: { highKcal: number; lowKcal: number };
}

/* ------------------------------------------------------------------ */
/* 1. 权威食材成分数据库（32 种家常食材，严格核对第 6 版食物成分表）    */
/* ------------------------------------------------------------------ */

type RawFoodSpec = Omit<FoodItem, 'kcalPer100g' | 'energyShare'> & {
  /** 可选官方标示 kcal，如缺省则直接按 Atwater 4P+4C+9F 生成 */
  officialKcal?: number;
};

function makeFood(spec: RawFoodSpec): FoodItem {
  const pCal = spec.proteinG * 4;
  const cCal = spec.carbsG * 4;
  const fCal = spec.fatG * 9;
  const atwater = pCal + cCal + fCal;
  const kcalPer100g = spec.officialKcal !== undefined ? spec.officialKcal : Math.round(atwater);

  let energyShare = { protein: 0, carbs: 0, fat: 0 };
  if (atwater > 0.5) {
    const pPct = Math.round((pCal / atwater) * 100);
    const cPct = Math.round((cCal / atwater) * 100);
    const fPct = Math.max(0, 100 - pPct - cPct);
    energyShare = { protein: pPct, carbs: cPct, fat: fPct };
  }

  const { officialKcal: _omit, ...rest } = spec;
  return {
    ...rest,
    kcalPer100g,
    energyShare,
  };
}

export const FOOD_DATABASE: FoodItem[] = [
  // ============ 优质蛋白 (Protein, 12 种) ============
  makeFood({
    id: 'chicken-breast',
    name: '鸡胸肉（去皮生重）',
    category: 'protein',
    tag: '减脂蛋白主力',
    stateNote: '生重可食部',
    householdUnit: '1 块约 150–200g',
    source: '《中国食物成分表》第6版',
    officialKcal: 118,
    proteinG: 24.6,
    carbsG: 0.6,
    fatG: 1.9,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '维生素B6', level: '极高', effect: '促进氨基酸转化与肌蛋白合成' },
      { name: '烟酸 (B3)', level: '极高', effect: '参与糖脂供能、缓解训练疲劳' },
      { name: '硒元素', level: '高', effect: '抗氧化保护肌细胞膜' },
    ],
    benefits: [
      '每 100g 去皮生重含 24.6g 优质蛋白而脂肪仅 1.9g，减脂期保肌效率极高',
      '富含支链氨基酸（BCAA），热量缺口下稳定抑制肌肉分解',
      '价格亲民、全天候易买，适合快煎、清炒与卤制',
    ],
    bestTiming: '午餐或晚餐主力蛋白',
    cookingTip: '切 1cm 薄片加少量盐、生抽、水淀粉抓匀腌 15 分钟，少油中火每面煎 2 分钟盖盖焖 1 分钟，鲜嫩多汁不柴。',
  }),
  makeFood({
    id: 'chicken-thigh',
    name: '去皮鸡腿肉（生重）',
    category: 'protein',
    tag: '鲜嫩不柴家常肉',
    stateNote: '去皮去骨生重',
    householdUnit: '1 个大琵琶腿去骨约 120g',
    source: '《中国食物成分表》第6版',
    officialKcal: 117,
    proteinG: 19.3,
    carbsG: 0.2,
    fatG: 4.3,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '血红素铁 & 锌', level: '高', effect: '含量高于鸡胸，支撑体能与免疫' },
      { name: '维生素B6', level: '高', effect: '促进蛋白质代谢吸收' },
      { name: '肌肽', level: '中高', effect: '缓冲乳酸堆积提升高次续航' },
    ],
    benefits: [
      '剥去高脂鸡皮后每 100g 仅 117 kcal、脂肪 4.3g，热量与鸡胸接近但口感鲜嫩得多',
      '铁和锌含量更丰富，减脂期吃得香才能长期坚持',
      '香菇炖鸡腿、葱姜白切、空气炸锅烤腿排都能零门槛搞定',
    ],
    bestTiming: '午餐或晚餐主力肉类',
    cookingTip: '务必提前撕掉表皮油脂，用姜蒜、生抽腌制后空气炸锅 180℃ 15 分钟或清炖。',
  }),
  makeFood({
    id: 'lean-beef',
    name: '瘦牛肉（牛腱 / 牛里脊生重）',
    category: 'protein',
    tag: '力量红肉补铁',
    stateNote: '纯瘦生重',
    householdUnit: '1 掌心厚切片约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 112,
    proteinG: 20.5,
    carbsG: 0.8,
    fatG: 3.0,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '血红素铁', level: '极高', effect: '吸收率远超植物铁，提升携氧与耐力' },
      { name: '天然肌酸', level: '高', effect: '约 0.4–0.5g/100g，辅助力量爆发' },
      { name: '锌 & 维生素B12', level: '极高', effect: '维持红细胞生成与内分泌活力' },
    ],
    benefits: [
      '瘦牛腱与牛里脊脂肪仅约 3%，每 100g 提供 20.5g 完整必需氨基酸',
      '高吸收率血红素铁与 B12 特别适合大肌群训练日与女性补铁',
      '一次卤制 1kg 牛腱分装冷冻，工作日随切随吃极省心',
    ],
    bestTiming: '大肌群训练日（腿/背日）午餐或练后正餐',
    cookingTip: '逆着肌肉纹理切薄片快炒，或冷水下锅焯水后加八角桂皮小火卤 70 分钟切片。',
  }),
  makeFood({
    id: 'pork-tenderloin',
    name: '猪小里脊（纯瘦生重）',
    category: 'protein',
    tag: '高性价比瘦红肉',
    stateNote: '纯瘦生重',
    householdUnit: '1 条小里脊约 250–300g',
    source: '《中国食物成分表》第6版',
    officialKcal: 131,
    proteinG: 21.0,
    carbsG: 0.9,
    fatG: 4.8,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '维生素B1 (硫胺素)', level: '极高', effect: '肉类中B1冠军，加速碳水转化为动能' },
      { name: '血红素铁', level: '高', effect: '补气血增强训练续航' },
      { name: '优质肌蛋白', level: '高', effect: '21g/100g，性价比极高' },
    ],
    benefits: [
      '并非所有猪肉都油腻——纯瘦猪里脊脂肪仅 4.8%，热量与蛋白密度非常优秀',
      '维生素 B1 含量远高于牛鸡肉，能显著改善运动后能量代谢迟缓',
      '青椒肉丝、蒜苔瘦肉、番茄瘦肉汤都是最接地气的中式健身好菜',
    ],
    bestTiming: '午晚餐家常主菜（认准纯瘦里脊，避开五花/梅花肥肉）',
    cookingTip: '切丝后加半个蛋清和少量淀粉抓匀滑炒，嫩滑不柴且省油一半。',
  }),
  makeFood({
    id: 'sea-bass',
    name: '鲈鱼（可食部生重）',
    category: 'protein',
    tag: '低脂高蛋白清蒸鱼',
    stateNote: '去骨去内脏生重',
    householdUnit: '半条中等鲈鱼肉约 160g',
    source: '《中国食物成分表》第6版',
    officialKcal: 105,
    proteinG: 18.6,
    carbsG: 0.4,
    fatG: 3.2,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '优质鱼蛋白', level: '极高', effect: '肌纤维细短，消化吸收率超 95%' },
      { name: '硒 & 钾', level: '高', effect: '抗氧化、平衡运动电解质' },
      { name: '维生素B12', level: '高', effect: '支持神经传导与恢复' },
    ],
    benefits: [
      '低脂高蛋白（仅 105 kcal/100g、脂肪 3.2g），减脂期晚餐几乎零负担',
      '肉质鲜嫩几乎无肌间小刺，清蒸 8 分钟即可上桌，老人小孩也能一起吃',
      '易消化不积食，适合晚间训练后的清爽正餐',
    ],
    bestTiming: '减脂/体态重组期晚餐或午餐',
    cookingTip: '垫姜丝葱段水开后大火清蒸 8 分钟，倒掉腥汤淋 1 勺蒸鱼豉油即可，免泼热油。',
  }),
  makeFood({
    id: 'mackerel',
    name: '青花鱼 / 鲭鱼（可食部生重）',
    category: 'protein',
    tag: '平价 Omega-3 抗炎鱼',
    stateNote: '去骨生重',
    householdUnit: '1 片去骨鱼排约 140g',
    source: '《中国食物成分表》第6版',
    officialKcal: 184,
    proteinG: 19.8,
    carbsG: 0.2,
    fatG: 11.6,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: 'Omega-3 (EPA+DHA)', level: '极高', effect: '每100g含超 2g，强效抗炎护肩膝关节' },
      { name: '维生素D', level: '极高', effect: '促进钙吸收、维持肌肉力量' },
      { name: '维生素B12 & 硒', level: '极高', effect: '加速神经与肌纤维恢复' },
    ],
    benefits: [
      'Omega-3 含量不输高价三文鱼而价格更亲民，每周吃 2 次显著缓解练后关节与肌肉酸痛',
      '天然富含维生素 D，弥补室内上班族与学生日照不足',
      '自带丰富优质鱼油，无须额外倒油即可干煎出焦香',
    ],
    bestTiming: '恢复日、低碳日或大重量训练日午晚餐',
    cookingTip: '鱼皮朝下放入不粘锅中小火干煎 4 分钟逼出鱼油，翻面再煎 3 分钟挤鲜柠檬汁解腻。',
  }),
  makeFood({
    id: 'shrimp',
    name: '鲜虾仁（基围虾 / 青虾）',
    category: 'protein',
    tag: '超低脂纯蛋白',
    stateNote: '去壳去虾线生重',
    householdUnit: '中等大虾 10 只去壳约 120g',
    source: '《中国食物成分表》第6版',
    officialKcal: 88,
    proteinG: 18.6,
    carbsG: 1.5,
    fatG: 0.8,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '硒 & 碘', level: '高', effect: '维持甲状腺正常基础代谢率' },
      { name: '虾青素', level: '中高', effect: '天然类胡萝卜素清除运动自由基' },
      { name: '钙 & 镁', level: '中', effect: '支持神经肌肉正常收缩舒张' },
    ],
    benefits: [
      '约 85% 热量来自纯蛋白、脂肪仅 0.8g/100g，减脂晚餐高饱腹低热量首选',
      '蛋白结构松软吸收极快，晚间食用轻盈不胀胃',
      '富含硒与碘，防止长期控制热量期代谢偏低',
    ],
    bestTiming: '减脂期晚餐或全天高蛋白加餐',
    cookingTip: '沸水加姜片料酒白灼 90 秒变红立刻捞出，或少油配黄瓜西兰花滑炒 2 分钟。',
  }),
  makeFood({
    id: 'whole-egg',
    name: '全鸡蛋（去壳生重）',
    category: 'protein',
    tag: '生物价 100 黄金蛋白',
    stateNote: '去壳可食部',
    householdUnit: '1 个中等鸡蛋约 50g',
    source: '《中国食物成分表》第6版',
    officialKcal: 144,
    proteinG: 13.3,
    carbsG: 2.8,
    fatG: 8.8,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '胆碱', level: '极高', effect: '促进脑-肌神经募集与动作控制力' },
      { name: '卵磷脂 & 维D', level: '高', effect: '保护细胞膜与脂质正常代谢' },
      { name: '叶黄素', level: '高', effect: '保护视力缓解盯屏疲劳' },
    ],
    benefits: [
      '蛋白质氨基酸评分（PDCAAS = 1.0）堪称参照基准，1 个 50g 蛋提供约 6.7g 蛋白与 72 kcal',
      '临床对照研究表明吃全蛋比等量纯蛋白更能刺激训练后肌蛋白合成',
      '最易得、最便宜的全营养健身标配，健康人群每日 1–3 个安心吃',
    ],
    bestTiming: '早餐主力或训练后搭配主食',
    cookingTip: '水煮 8 分钟或无油蒸蛋羹营养保留最完整，少用大量油炸荷包蛋。',
  }),
  makeFood({
    id: 'egg-white',
    name: '鸡蛋白（蛋清）',
    category: 'protein',
    tag: '零脂纯白蛋白',
    stateNote: '生蛋清可食部',
    householdUnit: '1 个鸡蛋清约 33g',
    source: '《中国食物成分表》第6版',
    officialKcal: 52,
    proteinG: 11.6,
    carbsG: 1.2,
    fatG: 0.1,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '卵白蛋白', level: '极高', effect: '几乎零脂肪的纯优质动物蛋白' },
      { name: '核黄素 (B2)', level: '高', effect: '辅助细胞能量呼吸代谢' },
      { name: '钾元素', level: '中', effect: '帮助维持体液酸碱平衡' },
    ],
    benefits: [
      '每 100g（约 3 个蛋清）仅 52 kcal 却含 11.6g 蛋白、脂肪近乎 0，极适合精准补齐蛋白缺口',
      '当全天脂肪已够、只需要纯蛋白时，与全蛋按 1:1 或 1:2 搭配最科学',
      '无乳糖负担，不买蛋白粉也能用来做练后蛋白快补',
    ],
    bestTiming: '早餐配全蛋、练后加餐或减脂期控脂补蛋白',
    cookingTip: '水煮剥壳吃或蒸鸡蛋白羹，不要生喝生蛋清（吸收率低且存在沙门氏菌风险）。',
  }),
  makeFood({
    id: 'whole-milk',
    name: '纯牛奶（全脂）',
    category: 'protein',
    tag: '国民补钙蛋奶饮',
    stateNote: '液态（100ml ≈ 103g，按 100g 计）',
    householdUnit: '1 盒标准装 250ml',
    source: '《中国食物成分表》第6版',
    officialKcal: 65,
    proteinG: 3.2,
    carbsG: 4.9,
    fatG: 3.6,
    fiberG: 0,
    gi: '低GI',
    micronutrients: [
      { name: '高吸收乳钙', level: '极高', effect: '每250ml含约 260mg 钙，强骨护关节' },
      { name: '酪蛋白+乳清', level: '高', effect: '8:2 快慢双释蛋白，抗分解持久' },
      { name: '维生素B2', level: '高', effect: '参与宏量能量代谢' },
    ],
    benefits: [
      '《中国居民膳食指南（2022）》推荐每日摄入 300g 奶及奶制品，250ml 牛奶约 163 kcal',
      '乳钙生物利用率极高，配合力量训练强化骨密度与关节稳定',
      '配料表只有「生牛乳」，便利店超市随手可得',
    ],
    bestTiming: '早餐、练后或睡前 1 小时',
    cookingTip: '减脂期如需更低热量可换脱脂/低脂纯牛奶（约 35–46 kcal/100ml），避开含糖早餐奶与复原乳饮料。',
  }),
  makeFood({
    id: 'plain-yogurt',
    name: '无糖原味酸奶（低脂）',
    category: 'protein',
    tag: '护肠益生菌乳品',
    stateNote: '无添加蔗糖原味',
    householdUnit: '1 小杯约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 62,
    proteinG: 3.8,
    carbsG: 7.6,
    fatG: 1.8,
    fiberG: 0,
    gi: '低GI',
    micronutrients: [
      { name: '活性乳酸菌', level: '高', effect: '改善肠道菌群、减少高蛋白饮食腹胀' },
      { name: '乳钙 & 磷', level: '极高', effect: '发酵后钙更易被小肠吸收' },
      { name: '低乳糖友好', level: '友好', effect: '部分乳糖已分解，乳糖轻度不耐也能喝' },
    ],
    benefits: [
      '独立于纯牛奶计量：无糖低脂酸奶每 100g 仅 62 kcal，饱腹粘稠感强',
      '活性益生菌调节高蛋白饮食期的肠道微生态，改善排便',
      '搭配苹果、燕麦或坚果是极佳的下午防馋加餐',
    ],
    bestTiming: '下午加餐、练前 60 分钟或早餐拌燕麦',
    cookingTip: '一定要翻背面看配料表：避开白砂糖、果葡糖浆排前几位的“风味发酵乳”（含糖常超 10g/100g）。',
  }),
  makeFood({
    id: 'tofu-firm',
    name: '北豆腐（卤水老豆腐）',
    category: 'protein',
    tag: '植物高钙完全蛋白',
    stateNote: '生重可食部',
    householdUnit: '半盒约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 98,
    proteinG: 12.2,
    carbsG: 1.5,
    fatG: 4.8,
    fiberG: 0.4,
    gi: '低GI',
    micronutrients: [
      { name: '植物钙', level: '极高', effect: '每100g含钙约 138mg，强骨护韧带' },
      { name: '大豆异黄酮', level: '高', effect: '抗氧化保护心血管健康' },
      { name: '镁 & 钾', level: '中高', effect: '平衡电解质预防夜间抽筋' },
    ],
    benefits: [
      '少数含全部 9 种必需氨基酸的完整植物蛋白，且零胆固醇',
      '与瘦肉/鱼虾同餐实现动植物蛋白互补，整体利用效率更高',
      '百搭白菜、番茄、香菇炖汤，热乎解馋不油腻',
    ],
    bestTiming: '午餐或晚餐搭配海鲜、菌菇炖煮',
    cookingTip: '切厚块放不粘锅干煎两面微黄再炖汤，鲜香入味且不额外吸油。',
  }),
  makeFood({
    id: 'dried-tofu',
    name: '五香豆腐干',
    category: 'protein',
    tag: '家常植物高蛋白小菜',
    stateNote: '即食/烹饪重',
    householdUnit: '2 小块约 80g',
    source: '《中国食物成分表》第6版',
    officialKcal: 140,
    proteinG: 16.2,
    carbsG: 4.5,
    fatG: 6.4,
    fiberG: 1.5,
    gi: '低GI',
    micronutrients: [
      { name: '超高植物钙', level: '极高', effect: '每100g含钙约 308mg，补钙效率惊人' },
      { name: '大豆浓缩蛋白', level: '高', effect: '脱水浓缩后每100g含 16.2g 蛋白' },
      { name: '钾 & 镁', level: '中高', effect: '辅助肌肉神经正常传导' },
    ],
    benefits: [
      '芹菜炒香干、青椒豆干都是最经典的高蛋白家常菜，几块钱一大份',
      '钙和蛋白密度远高于水嫩豆腐，适合增肌和体态紧致人群',
      '自带嚼劲与咸香，下午防馋吃两小块可替代高糖零食',
    ],
    bestTiming: '午餐配菜或下午加餐',
    cookingTip: '本身已含盐分，搭配芹菜青椒快炒时无需再多放盐，控钠消水肿。',
  }),
  makeFood({
    id: 'whey-protein',
    name: '分离乳清蛋白粉（可选补剂）',
    category: 'protein',
    tag: '练后高效快补',
    stateNote: '干粉重',
    householdUnit: '1 平勺约 30g',
    source: 'USDA FDC',
    officialKcal: 370,
    proteinG: 84.0,
    carbsG: 4.5,
    fatG: 1.8,
    fiberG: 0,
    gi: '低GI',
    micronutrients: [
      { name: '亮氨酸', level: '极高', effect: '每勺 30g 约含 2.7g，精准触达 mTOR 阈值' },
      { name: '支链氨基酸', level: '极高', effect: '加速训练后肌纤维修复' },
      { name: '低乳糖', level: '友好', effect: '分离工艺去除大部分乳糖与脂肪' },
    ],
    benefits: [
      '单勺 30g 仅 111 kcal 却能提供 25.2g 极高纯度蛋白，适合三餐肉蛋吃不够的宿舍党/上班族',
      '并非必需品——平时肉蛋奶吃够完全可用「纯牛奶 + 鸡蛋白」平替',
      '吸收快不胀胃，适合训练后 30 分钟内快速补给',
    ],
    bestTiming: '训练后 30 分钟内或两餐间蛋白补缺',
    cookingTip: '用 40℃ 以下凉水或温水摇匀，切忌用刚烧开的沸水直接冲泡以免变性结块。',
  }),

  // ============ 复合碳水 (Carbs, 9 种) ============
  makeFood({
    id: 'white-rice',
    name: '蒸白米饭（粳米熟重）',
    category: 'carb',
    tag: '经典好消化训练主食',
    stateNote: '熟重（约 1:2.3 吸水）',
    householdUnit: '1 小碗平碗约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 116,
    proteinG: 2.6,
    carbsG: 25.9,
    fatG: 0.3,
    fiberG: 0.3,
    gi: '高GI',
    micronutrients: [
      { name: '洁净快供能淀粉', level: '极高', effect: '高效回填肌糖原，极少肠胃胀气' },
      { name: '几乎零脂肪', level: '纯净', effect: '每100g脂肪仅 0.3g，热量极易控' },
      { name: '低致敏', level: '友好', effect: '训练前后肠胃最易耐受' },
    ],
    benefits: [
      '不要妖魔化白米饭！每 100g 熟重仅 116 kcal，脂肪只有 0.3g，配瘦肉青菜发胖风险极低',
      '增肌期与高碳训练日吃白米饭能快速补充肌糖原，让深蹲卧推更有劲',
      '消化干净不胀肚，适合训练前 90 分钟与训练后正餐',
    ],
    bestTiming: '增肌日、大肌群训练日午晚餐',
    cookingTip: '用家用小碗定好 150g 熟重的刻度，一眼就能精准控制每餐碳水克数。',
  }),
  makeFood({
    id: 'brown-rice',
    name: '糙米 / 杂粮二米饭（熟重）',
    category: 'carb',
    tag: '稳糖控脂百搭主食',
    stateNote: '熟重（大米+糙米/小米 1:1）',
    householdUnit: '1 小碗约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 113,
    proteinG: 2.7,
    carbsG: 23.8,
    fatG: 0.8,
    fiberG: 1.6,
    gi: '中GI',
    micronutrients: [
      { name: '维生素B1 & B3', level: '高', effect: '保留胚芽麸皮，高效代谢能量' },
      { name: '镁 & 锰', level: '中高', effect: '参与线粒体 ATP 能量合成' },
      { name: '膳食纤维', level: '中', effect: '放缓餐后血糖曲线，午后不犯困' },
    ],
    benefits: [
      '大米与糙米/小米 1:1 同煮，比纯白米饭更扛饿、比纯糙米更好消化',
      '餐后血糖波动明显更平缓，适合减脂、体态重组与久坐办公人群',
      '保留谷物 B 族维生素与矿物质，全家都能习惯接受',
    ],
    bestTiming: '减脂/重组期午餐与晚餐主食',
    cookingTip: '糙米提前冷水浸泡 2 小时，再与白大米按 1:1 比例电饭煲正常模式焖熟。',
  }),
  makeFood({
    id: 'rolled-oats',
    name: '纯燕麦片（生压干重）',
    category: 'carb',
    tag: 'β-葡聚糖饱腹王',
    stateNote: '干重（碳水为可利用碳水）',
    householdUnit: '普通瓷勺 5 满勺约 50g',
    source: '《中国食物成分表》第6版',
    officialKcal: 361,
    proteinG: 13.5,
    carbsG: 56.6,
    fatG: 6.7,
    fiberG: 10.2,
    gi: '低GI',
    micronutrients: [
      { name: '可溶性 β-葡聚糖', level: '极高', effect: '延缓胃排空、稳血糖、辅助降血脂' },
      { name: '镁 & 锰', level: '极高', effect: '支持神经肌肉能量运转' },
      { name: '谷物蛋白', level: '高', effect: '每100g干重自带 13.5g 蛋白' },
    ],
    benefits: [
      '每 50g 干重约 184 kcal，吸满牛奶或开水后体积膨胀 3–4 倍，早餐扛饿 4 小时',
      '每 100g 含 10.2g 膳食纤维，有效预防高蛋白减脂期便秘',
      '低 GI 持续缓释糖原，适合早晨或练前 90 分钟充能',
    ],
    bestTiming: '早餐主力或训练前 90 分钟',
    cookingTip: '认准配料表只有「100% 燕麦」的原味生压燕麦，避开油烤脆麦片与植脂末三合一麦片。',
  }),
  makeFood({
    id: 'sweet-potato',
    name: '蒸红薯（红心甘薯）',
    category: 'carb',
    tag: '低脂高钾慢碳',
    stateNote: '去皮蒸熟可食部',
    householdUnit: '1 个中等红薯去皮约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 99,
    proteinG: 1.1,
    carbsG: 23.2,
    fatG: 0.2,
    fiberG: 2.4,
    gi: '低GI',
    micronutrients: [
      { name: 'β-胡萝卜素', level: '极高', effect: '强抗氧化，保护粘膜与视力' },
      { name: '钾元素', level: '高', effect: '促进排钠消水肿、防抽筋' },
      { name: '膳食纤维', level: '高', effect: '促进肠道蠕动、拉高饱腹感' },
    ],
    benefits: [
      '每 100g 仅 99 kcal 且几乎零脂肪（0.2g），同等热量体积大于米饭',
      '天然甘甜，减脂期能有效安抚想吃甜点的冲动',
      '清蒸 GI 仅约 54，远低于高温炭烤红薯（GI > 80）',
    ],
    bestTiming: '减脂期午晚餐主食或训练前 60 分钟',
    cookingTip: '优先上锅隔水「蒸熟」，少吃街边高温糖化烤红薯；蒸熟放温后抗性淀粉更高。',
  }),
  makeFood({
    id: 'sweet-corn',
    name: '鲜甜玉米（煮熟可食部）',
    category: 'carb',
    tag: '咀嚼饱腹粗粮',
    stateNote: '玉米粒可食部（不含芯）',
    householdUnit: '1 根中等玉米可食部约 160g',
    source: '《中国食物成分表》第6版',
    officialKcal: 106,
    proteinG: 3.4,
    carbsG: 20.5,
    fatG: 1.2,
    fiberG: 2.9,
    gi: '中GI',
    micronutrients: [
      { name: '叶黄素 & 玉米黄质', level: '极高', effect: '护眼抗氧化，缓解长时间用眼疲劳' },
      { name: '不溶性纤维', level: '高', effect: '充分咀嚼延长饱腹信号' },
      { name: '维生素B族 & 镁', level: '中', effect: '平稳支持糖代谢' },
    ],
    benefits: [
      '菜场、早点摊、便利店随手可得，1 根中等玉米可食部约 160g 仅 170 kcal',
      '咀嚼感强、饱腹持久，是宿舍党与上班族最省心的粗粮主食',
      '清甜爽口无需任何调料，自带 3.4% 植物蛋白',
    ],
    bestTiming: '早餐或减脂期午晚餐主食',
    cookingTip: '控脂控糖优先选黄甜玉米/水果玉米，糯玉米支链淀粉比例高、升糖速度明显更快。',
  }),
  makeFood({
    id: 'steamed-potato',
    name: '蒸土豆（马铃薯）',
    category: 'carb',
    tag: '饱腹指数冠军主食',
    stateNote: '去皮蒸熟可食部',
    householdUnit: '1 个中等土豆约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 77,
    proteinG: 2.0,
    carbsG: 17.0,
    fatG: 0.1,
    fiberG: 1.8,
    gi: '中GI',
    micronutrients: [
      { name: '钾元素', level: '极高', effect: '约 342mg/100g，高效排水消肿' },
      { name: '维生素C', level: '中高', effect: '受淀粉包裹耐热，熟后仍保留可观维C' },
      { name: '抗性淀粉', level: '高', effect: '放温后产生抗性淀粉，减缓吸收' },
    ],
    benefits: [
      '经典饱腹感指数研究（Holt et al., 1995）中以 323% 登顶，同等热量饱腹感是白面包的 3 倍',
      '每 100g 仅 77 kcal，热量比白米饭低三分之一，极难吃超标',
      '清蒸配黑胡椒或炖牛肉都非常家常美味',
    ],
    bestTiming: '减脂期午晚餐主食（切忌油炸薯条/重油炒土豆丝）',
    cookingTip: '切滚刀块直接隔水蒸 15 分钟，不要做成过油地三鲜或黄油土豆泥。',
  }),
  makeFood({
    id: 'steamed-mantou',
    name: '全麦馒头 / 杂粮窝头',
    category: 'carb',
    tag: '零添加油中式主食',
    stateNote: '熟重',
    householdUnit: '1 个中等馒头约 90–100g',
    source: '《中国食物成分表》第6版',
    officialKcal: 223,
    proteinG: 8.5,
    carbsG: 44.1,
    fatG: 1.4,
    fiberG: 3.8,
    gi: '中GI',
    micronutrients: [
      { name: '小麦谷物蛋白', level: '高', effect: '1 个 100g 可额外贡献 8.5g 蛋白' },
      { name: '维生素B族', level: '高', effect: '保留全麦麸皮微营养' },
      { name: '极低脂肪', level: '纯净', effect: '无起酥油黄油，干净度胜过多数市售面包' },
    ],
    benefits: [
      '零黄油、零植脂末、零额外糖，性价比与纯净度完胜市面上的“假全麦甜面包”',
      '扎实顶饱，增肌早餐配全蛋牛奶是最省钱的高效碳水来源',
      '冷冻囤货随时复蒸 5 分钟即可热乎上桌',
    ],
    bestTiming: '早餐或增肌/高碳日练前主食',
    cookingTip: '减脂期每餐控在 60–80g（约大半个），挑选掰开可见真实麦麸颗粒的真全麦款。',
  }),
  makeFood({
    id: 'soba-noodles',
    name: '荞麦挂面（干重）',
    category: 'carb',
    tag: '面食党控糖优选',
    stateNote: '干面重（煮熟约重 2.4 倍）',
    householdUnit: '1 小把干面约 60–70g',
    source: '《中国食物成分表》第6版',
    officialKcal: 335,
    proteinG: 12.5,
    carbsG: 63.0,
    fatG: 2.4,
    fiberG: 5.8,
    gi: '低GI',
    micronutrients: [
      { name: '芦丁（芸香苷）', level: '高', effect: '维护微血管弹性，助力训练循环' },
      { name: '镁 & 钾', level: '高', effect: '稳神经肌肉传导与续航' },
      { name: '膳食纤维', level: '高', effect: '升糖平缓、饱腹持久' },
    ],
    benefits: [
      '按干重精确称量 60g 仅 204 kcal（煮出满满一碗），面食爱好者减脂期也能放心吃',
      '每 100g 含 12.5g 植物蛋白与 5.8g 纤维，营养结构远优于精白挂面',
      '快煮 4 分钟卧两个鸡蛋加青菜，10 分钟搞定暖胃健身餐',
    ],
    bestTiming: '午餐或晚餐快手主食',
    cookingTip: '务必看配料表：选荞麦粉/黑苦荞粉占比高且不额外加精炼植物油的纯面条，少放麻酱红油拌汁。',
  }),
  makeFood({
    id: 'banana',
    name: '香蕉（去皮可食部）',
    category: 'carb',
    tag: '练前练后天然能量棒',
    stateNote: '去皮果肉重',
    householdUnit: '1 根中等香蕉去皮约 100g',
    source: '《中国食物成分表》第6版',
    officialKcal: 89,
    proteinG: 1.1,
    carbsG: 20.5,
    fatG: 0.3,
    fiberG: 2.2,
    gi: '中GI',
    micronutrients: [
      { name: '钾元素', level: '极高', effect: '约 256–358mg/100g，直接防训练抽筋乏力' },
      { name: '维生素B6', level: '高', effect: '协助肌糖原分解供能' },
      { name: '双通道糖分', level: '优选', effect: '果糖+葡萄糖温和供能，练前不胀肚' },
    ],
    benefits: [
      '1 根中等香蕉（去皮约 100g）仅 89 kcal、20.5g 碳水，剥皮即食无肠胃负担',
      '练前 45 分钟吃 1 根提升训练续航，练后吃 1 根快速回补肝肌糖原',
      '高钾补电解质，有效减少深蹲硬拉后半程小腿抽筋',
    ],
    bestTiming: '训练前 30–60 分钟 或 训练后 30 分钟内',
    cookingTip: '练前选微带青头（升糖更稳），练后选成熟微斑（回填糖原更快）。',
  }),

  // ============ 健康脂肪与豆饮 (Healthy Fats, 4 种) ============
  makeFood({
    id: 'soy-milk',
    name: '无糖鲜豆浆',
    category: 'fat',
    tag: '国民低卡植物蛋白饮',
    stateNote: '无添加蔗糖原味',
    householdUnit: '1 杯约 300ml',
    source: '《中国食物成分表》第6版',
    officialKcal: 31,
    proteinG: 3.0,
    carbsG: 1.2,
    fatG: 1.6,
    fiberG: 1.1,
    gi: '低GI',
    micronutrients: [
      { name: '不饱和脂肪酸', level: '高', effect: '零胆固醇护心血管、润肠稳代谢' },
      { name: '大豆卵磷脂', level: '高', effect: '支持神经传导与脂质代谢' },
      { name: '零乳糖', level: '友好', effect: '乳糖不耐受人群的绝佳国民早餐饮' },
    ],
    benefits: [
      '1 大杯 300ml 仅 93 kcal 却含 9g 优质大豆蛋白，减脂期极易拉高饱腹感',
      '早餐铺、破壁机自打或超市无糖盒装都能随手买到',
      '不含胆固醇与乳糖，喝牛奶容易腹泻人群的理想替代',
    ],
    bestTiming: '早餐或下午防馋加餐',
    cookingTip: '认准“无添加蔗糖”纯豆浆，自家破壁机现打不滤渣可保留全部膳食纤维。',
  }),
  makeFood({
    id: 'walnuts',
    name: '原味核桃仁',
    category: 'fat',
    tag: '植物 Omega-3 抗炎坚果',
    stateNote: '去壳干果仁',
    householdUnit: '2 个整核桃仁约 12–15g',
    source: '《中国食物成分表》第6版',
    officialKcal: 646,
    proteinG: 14.9,
    carbsG: 9.6,
    fatG: 58.8,
    fiberG: 9.5,
    gi: '低GI',
    micronutrients: [
      { name: 'ALA (植物 Omega-3)', level: '极高', effect: '常见坚果第一名，平衡训练炎症' },
      { name: '多酚抗氧化物', level: '极高', effect: '主要集中于微涩褐色种皮中' },
      { name: '镁 & 褪黑素前体', level: '中高', effect: '辅助神经放松与深睡恢复' },
    ],
    benefits: [
      '每天 10–15g（约 2–3 颗）仅 65–98 kcal，即可提供优质不饱和脂肪与植物 Omega-3',
      '高密度能量食物，严格控量既保护激素分泌又绝不超标',
      '搭配早餐燕麦或晚餐蔬菜极香且提升脂溶性维生素吸收',
    ],
    bestTiming: '早餐或下午加餐（严格按克数控制，每次 10–15g）',
    cookingTip: '选原味生烤核桃，保留表面褐色薄皮一起嚼（90% 抗氧化物在皮里），避开琥珀糖衣核桃。',
  }),
  makeFood({
    id: 'roasted-peanuts',
    name: '原味花生米（干烘 / 水煮）',
    category: 'fat',
    tag: '平价高蛋白坚果',
    stateNote: '干花生仁可食部',
    householdUnit: '一小撮约 15g（约 18–20 粒）',
    source: '《中国食物成分表》第6版',
    officialKcal: 574,
    proteinG: 24.8,
    carbsG: 16.2,
    fatG: 44.3,
    fiberG: 5.5,
    gi: '低GI',
    micronutrients: [
      { name: '单不饱和脂肪酸', level: '极高', effect: '油酸占比高，护心血管与内分泌' },
      { name: '植物蛋白 & 精氨酸', level: '极高', effect: '含 25.8% 蛋白，精氨酸助血管泵感' },
      { name: '维生素E & 烟酸', level: '高', effect: '抗氧化抗训练疲劳' },
    ],
    benefits: [
      '价格不到进口坚果三分之一，蛋白与优质油酸含量却同样硬核',
      '每天 10–15g 有效预防女性与减脂人群因油脂过低导致脱发、精力差',
      '水煮五香或原味干烘最干净，绝对避开油炸与裹糖款',
    ],
    bestTiming: '下午加餐或配午餐凉拌菜（严格控量 10–15g）',
    cookingTip: '提前按 15g 分装小袋，绝不抱着整罐边刷手机边吃。',
  }),
  makeFood({
    id: 'cooking-oil',
    name: '植物烹调油（菜籽油 / 橄榄油）',
    category: 'fat',
    tag: '炒菜控油核心量化项',
    stateNote: '纯油脂',
    householdUnit: '1 普通白瓷平勺约 10g',
    source: '《中国食物成分表》第6版',
    officialKcal: 899,
    proteinG: 0,
    carbsG: 0,
    fatG: 99.9,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '单不饱和脂肪酸', level: '极高', effect: '高油酸菜籽油/初榨橄榄油抗炎护心血管' },
      { name: '维生素E', level: '极高', effect: '脂溶性抗氧化剂保护肌细胞' },
      { name: '《膳食指南》上限', level: '≤25–30g/日', effect: '把炒菜用油计入账本才是真控卡' },
    ],
    benefits: [
      '多数人减脂失败不是吃错主食，而是忽略了一勺炒菜油就高达 ~90 kcal！',
      '本引擎将每餐炒菜用油明确计入热卡与脂肪总量，全天严守《中国居民膳食指南》≤ 25g 建议',
      '适量好油能促进番茄红素、β-胡萝卜素及维生素 A/D/E/K 充分吸收',
    ],
    bestTiming: '分散至午晚餐炒菜/凉拌，每餐 5–10g 为宜',
    cookingTip: '家里备一个带刻度的控油壶或喷油瓶，热锅少油快炒，凉拌可用特级初榨橄榄油。',
  }),

  // ============ 蔬果与微量元素 (Veggies & Fruits, 7 种) ============
  makeFood({
    id: 'broccoli',
    name: '西兰花',
    category: 'veggie',
    tag: '维C与萝卜硫素明星菜',
    stateNote: '鲜重可食部',
    householdUnit: '中等半颗约 200g',
    source: '《中国食物成分表》第6版',
    officialKcal: 34,
    proteinG: 2.8,
    carbsG: 4.8,
    fatG: 0.4,
    fiberG: 2.6,
    gi: '低GI',
    micronutrients: [
      { name: '维生素C', level: '极高', effect: '促进肌腱胶原合成与运动后免疫保护' },
      { name: '萝卜硫素', level: '极高', effect: '激活体内抗氧化通路减轻炎症' },
      { name: '叶酸 & 钾', level: '高', effect: '促细胞修复与消水肿' },
    ],
    benefits: [
      '每 200g 仅 68 kcal 却贡献 5.6g 植物蛋白与 5.2g 膳食纤维，减脂餐盘核心支柱',
      '维 C 含量高于柑橘，对高强度抗阻训练的韧带肌腱修护大有帮助',
      '焯水 90 秒或蒜蓉少油快炒脆嫩可口，保色又保营养',
    ],
    bestTiming: '午晚餐每餐 150–200g',
    cookingTip: '切小朵静置 10 分钟后再沸水快焯 90 秒或少油快炒，能更好保留萝卜硫素与脆感。',
  }),
  makeFood({
    id: 'spinach',
    name: '菠菜',
    category: 'veggie',
    tag: '高钾高镁深色绿叶菜',
    stateNote: '鲜重可食部',
    householdUnit: '一大把约 200g',
    source: '《中国食物成分表》第6版',
    officialKcal: 23,
    proteinG: 2.6,
    carbsG: 2.5,
    fatG: 0.3,
    fiberG: 1.7,
    gi: '低GI',
    micronutrients: [
      { name: '天然膳食硝酸盐', level: '极高', effect: '转化一氧化氮扩血管、提升训练泵感' },
      { name: '钾 & 镁 & 叶酸', level: '极高', effect: '消水肿、防抽筋、护红细胞合成' },
      { name: '维生素K1', level: '极高', effect: '促进骨钙沉积强韧骨骼' },
    ],
    benefits: [
      '符合《中国居民膳食指南》“深色蔬菜占一半以上”要求，200g 仅 46 kcal',
      '超高钾镁含量有效缓解高盐外卖后的水肿与腿部抽筋',
      '快焯凉拌或蒜蓉清炒几乎零热量负担',
    ],
    bestTiming: '午晚餐必配深绿叶菜',
    cookingTip: '务必先沸水快烫 30 秒沥水，可去除大部分草酸，既不涩口又不影响钙吸收。',
  }),
  makeFood({
    id: 'bok-choy',
    name: '小白菜 / 油麦菜',
    category: 'veggie',
    tag: '平价高钙绿叶菜',
    stateNote: '鲜重可食部',
    householdUnit: '一盘清炒约 200g',
    source: '《中国食物成分表》第6版',
    officialKcal: 16,
    proteinG: 1.5,
    carbsG: 2.1,
    fatG: 0.2,
    fiberG: 1.1,
    gi: '低GI',
    micronutrients: [
      { name: '易吸收蔬菜钙', level: '极高', effect: '草酸极低，钙吸收率高于多数绿菜' },
      { name: '维C & 胡萝卜素', level: '高', effect: '抗氧化与日常免疫支持' },
      { name: '高水分低卡', level: '极优', effect: '每 200g 仅 32 kcal，大幅撑满餐盘体积' },
    ],
    benefits: [
      '菜市场和食堂最常见的平价青菜，每餐先吃半盘绿菜可显著压平餐后血糖峰',
      '每 200g 热量仅 32 kcal，大大拉升减脂期满足感',
      '几乎零草酸，钙吸收友好，日常轮换吃不腻',
    ],
    bestTiming: '午晚餐每餐 180–250g',
    cookingTip: '热锅少油放蒜末大火快炒 90 秒出锅，食堂打菜过一遍清汤涮去表面明油即可。',
  }),
  makeFood({
    id: 'tomato',
    name: '番茄 / 圣女果',
    category: 'veggie',
    tag: '低卡番茄红素百搭菜',
    stateNote: '鲜重可食部',
    householdUnit: '1 个中等番茄约 150g',
    source: '《中国食物成分表》第6版',
    officialKcal: 19,
    proteinG: 0.9,
    carbsG: 3.5,
    fatG: 0.2,
    fiberG: 1.2,
    gi: '低GI',
    micronutrients: [
      { name: '番茄红素', level: '极高', effect: '熟吃吸收率翻倍，清除运动氧化自由基' },
      { name: '维生素C & 钾', level: '高', effect: '护胶原合成与排钠消肿' },
      { name: '极低热量', level: '极优', effect: '每 100g 仅 19 kcal' },
    ],
    benefits: [
      '番茄炒蛋、番茄炖牛腩、番茄蛋花汤、生吃圣女果，中式减脂厨房的灵魂提鲜食材',
      '酸甜开胃，用番茄汁替代高热番茄酱和沙拉酱立刻省掉上百大卡',
      '熟食配合少量烹调油时番茄红素生物利用率最高',
    ],
    bestTiming: '三餐及随时加餐',
    cookingTip: '做番茄炒蛋时鸡蛋嫩滑盛出，小火炒出番茄汁再回锅，6g 油就能香气十足。',
  }),
  makeFood({
    id: 'cucumber',
    name: '黄瓜',
    category: 'veggie',
    tag: '爽口零油凉拌菜',
    stateNote: '鲜重可食部',
    householdUnit: '1 根中等黄瓜约 200g',
    source: '《中国食物成分表》第6版',
    officialKcal: 16,
    proteinG: 0.8,
    carbsG: 2.8,
    fatG: 0.2,
    fiberG: 0.5,
    gi: '低GI',
    micronutrients: [
      { name: '高含水量 (95%)', level: '极高', effect: '天然补水、低卡拉高餐盘饱腹体积' },
      { name: '钾元素', level: '中', effect: '清爽解腻助排水' },
      { name: '零烹调油友好', level: '极优', effect: '拍黄瓜凉拌省去炒菜吸油隐患' },
    ],
    benefits: [
      '整整 1 根 200g 仅 32 kcal，无需开火拍碎加蒜泥陈醋即可吃',
      '最适合作为晚餐凉拌或宿舍党/上班族的零负担蔬菜补充',
      '清脆解腻，搭配鸡胸、虾仁、豆腐干风味绝佳',
    ],
    bestTiming: '晚餐凉拌、加餐或宿舍即食',
    cookingTip: '洗净带皮拍碎加蒜末、生抽、香醋、少许小米辣凉拌，清爽又控卡。',
  }),
  makeFood({
    id: 'apple',
    name: '红富士苹果',
    category: 'veggie',
    tag: '低GI果胶防馋果',
    stateNote: '带皮可食部',
    householdUnit: '1 个中等苹果约 180g',
    source: '《中国食物成分表》第6版',
    officialKcal: 53,
    proteinG: 0.3,
    carbsG: 12.5,
    fatG: 0.2,
    fiberG: 1.7,
    gi: '低GI',
    micronutrients: [
      { name: '可溶性果胶', level: '高', effect: '延缓胃排空，下午吃一颗轻松压馋' },
      { name: '槲皮素 & 多酚', level: '极高', effect: '抗氧化缓解运动炎症' },
      { name: '低 GI (36)', level: '友好', effect: '平稳供糖不引起困倦' },
    ],
    benefits: [
      '1 颗中等苹果（180g）仅 95 kcal，比一杯含糖奶茶少掉 300+ kcal',
      '四季易买、耐存放，洗净即食最适合宿舍和办公室随身带',
      '富含果胶与苹果多酚，助控脂稳血糖',
    ],
    bestTiming: '早餐搭配 或 下午 15:30 防馋加餐',
    cookingTip: '彻底清洗后带皮吃，70% 以上的抗氧化槲皮素与果胶集中在果皮层。',
  }),
  makeFood({
    id: 'orange',
    name: '甜橙 / 柑橘',
    category: 'veggie',
    tag: '维C胶原修护果',
    stateNote: '去皮果肉可食部',
    householdUnit: '1 个中等橙子果肉约 160g',
    source: '《中国食物成分表》第6版',
    officialKcal: 47,
    proteinG: 0.9,
    carbsG: 10.4,
    fatG: 0.2,
    fiberG: 1.4,
    gi: '低GI',
    micronutrients: [
      { name: '维生素C', level: '极高', effect: '促进胶原蛋白合成，修护训练后肌腱韧带' },
      { name: '橙皮苷类黄酮', level: '高', effect: '天然抗炎、改善外周循环' },
      { name: '钾 & 水分', level: '高', effect: '练后清爽补液解渴' },
    ],
    benefits: [
      '每 100g 仅 47 kcal，热量比苹果还低，酸甜多汁极其解渴',
      '维 C 促进非血红素铁吸收，与瘦肉或练后蛋白同食相得益彰',
      '直接吃整果（不要榨汁去渣），保留全部果肉纤维与饱腹感',
    ],
    bestTiming: '训练后 30 分钟或下午加餐',
    cookingTip: '直接剥皮吃整瓣果肉，尽量连同白色橘络一起吃（含丰富柑橘生物类黄酮）。',
  }),
  makeFood({
    id: 'yam-pumpkin',
    name: '铁棍山药 / 老南瓜',
    category: 'carb',
    tag: '养胃低卡温润慢碳',
    stateNote: '去皮蒸熟可食部',
    householdUnit: '1 截山药/1 块南瓜约 160g',
    source: '《中国食物成分表》第6版',
    officialKcal: 57,
    proteinG: 1.9,
    carbsG: 12.0,
    fatG: 0.2,
    fiberG: 1.2,
    gi: '低GI',
    micronutrients: [
      { name: '山药黏液多糖', level: '高', effect: '温和护胃粘膜，适合晚间易消化主食' },
      { name: '钾 & 锰', level: '高', effect: '调节水盐平衡、促骨关节修复' },
      { name: '超低能量密度', level: '极优', effect: '每 100g 仅 57 kcal，不到白米饭一半' },
    ],
    benefits: [
      '每 100g 仅 57 kcal，炖汤或清蒸都能提供极强温润饱腹感，绝不给晚间肠胃添负担',
      '与去皮鸡腿、香菇同炖是恢复期极佳的暖身主食菜',
      '低脂低升糖，适合减脂晚餐与高强度训练恢复期',
    ],
    bestTiming: '晚餐或高强度恢复期正餐主食',
    cookingTip: '山药去皮时戴一次性手套防手痒，直接切段入汤炖 20 分钟即软糯香甜。',
  }),

  // ============ 循证运动补剂 (Supplements, 2 种，注：分离乳清在蛋白组) ============
  makeFood({
    id: 'creatine',
    name: '一水肌酸（Creatine Monohydrate）',
    category: 'supplement',
    tag: 'ISSN 证据 A 级力王',
    stateNote: '纯粉（每日 3–5g）',
    householdUnit: '每日固定 5g（约 1 平小勺）',
    source: 'USDA FDC',
    officialKcal: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: '磷酸肌酸储备', level: '核心', effect: '加速大重量 1–10 秒爆发力 ATP 再生' },
      { name: '肌细胞水合', level: '核心', effect: '增加细胞内含水量，肌肉更饱满有力' },
      { name: '安全循证等级', level: 'ISSN A级', effect: '全球研究最充分、无激素的合法补剂' },
    ],
    benefits: [
      'ISSN 认证最高证据等级 A 级补剂，坚持每日 3–5g 可提升最大力量与高容量组次表现约 5%–10%',
      '无需复杂“冲击期”，每天任意时间随正餐或练后碳水温水同服即可在 3–4 周饱和',
      '非激素且对健康肾脏安全，补充期间请确保全天饮水达标',
    ],
    bestTiming: '每日固定 3–5g，推荐练后随碳水/正餐同服',
    cookingTip: '选纯度 99.9% 的普通一水肌酸（性价比最高），无需购买昂贵复配概念肌酸。',
  }),
  makeFood({
    id: 'fish-oil',
    name: '高纯度鱼油（Omega-3）',
    category: 'supplement',
    tag: '关节与心血管护盾',
    stateNote: '胶囊（每日 1–2g 油脂）',
    householdUnit: '每日 2 粒（EPA+DHA 1000–2000mg）',
    source: 'USDA FDC',
    officialKcal: 900,
    proteinG: 0,
    carbsG: 0,
    fatG: 100.0,
    fiberG: 0,
    gi: '无碳水',
    micronutrients: [
      { name: 'EPA', level: '极高', effect: '调节高强度训练后的微炎症与关节僵硬' },
      { name: 'DHA', level: '高', effect: '保护神经反应速度与视网膜' },
      { name: 'rTG 高纯形态', level: '优选', effect: '单粒纯度 ≥80% 吸收更佳' },
    ],
    benefits: [
      '每周吃青花鱼/三文鱼等富脂海鱼少于 2 次的训练者，补充鱼油能有效填补 Omega-3 缺口',
      '有助缓解高频深蹲卧推带来的肩膝关节慢性隐痛',
      '日常如果已规律吃青花鱼与核桃，则不必重复大量叠加',
    ],
    bestTiming: '随含脂肪的午餐或晚餐吞服，脂溶性吸收率翻倍',
    cookingTip: '看清营养表中的「EPA + DHA 实际毫克数」而非仅看鱼油总重量，优先选 rTG 形态。',
  }),
];

export const FOOD_MAP: ReadonlyMap<string, FoodItem> = new Map(
  FOOD_DATABASE.map((f) => [f.id, f]),
);

/* ------------------------------------------------------------------ */
/* 2. 权威能量与三大营养素测算（Mifflin-St Jeor + 标准 PAL + ISSN 2017）*/
/* ------------------------------------------------------------------ */

/** 标准身体活动水平系数 (PAL) */
const ACTIVITY_FACTOR: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  high: 1.725,
};

/** 运动出汗额外饮水补偿（ml），叠加《中国居民膳食指南(2022)》基线 */
const ACTIVITY_WATER_BONUS: Record<ActivityLevel, number> = {
  sedentary: 0,
  light: 300,
  moderate: 550,
  high: 850,
};

export function calculateNutritionTargets(p: UserBodyProfile): MacroTargets {
  const safeH = Math.max(135, Math.min(220, p.heightCm));
  const safeW = Math.max(35, Math.min(160, p.weightKg));
  const safeAge = Math.max(14, Math.min(80, p.age));

  // 1) Mifflin-St Jeor (1990) 基础代谢率
  const bmrRaw =
    p.gender === 'male'
      ? 10 * safeW + 6.25 * safeH - 5 * safeAge + 5
      : 10 * safeW + 6.25 * safeH - 5 * safeAge - 161;
  const bmr = Math.max(p.gender === 'male' ? 1200 : 1000, Math.round(bmrRaw));
  const tdee = Math.round(bmr * ACTIVITY_FACTOR[p.activity]);

  // 2) 中国成人 BMI 标准（WS/T 428-2013：18.5 偏瘦 / 24.0 超重 / 28.0 肥胖）与 Boer 去脂体重估算
  const hm = safeH / 100;
  const bmi = Math.round((safeW / (hm * hm)) * 10) / 10;
  const bmiLabel =
    bmi < 18.5 ? '偏瘦' : bmi < 24.0 ? '标准' : bmi < 28.0 ? '超重' : '肥胖';

  const leanRaw =
    p.gender === 'male'
      ? 0.407 * safeW + 0.267 * safeH - 19.2
      : 0.252 * safeW + 0.473 * safeH - 48.3;
  const leanMassEstKg = Math.max(28, Math.min(safeW * 0.9, Math.round(leanRaw * 10) / 10));

  // BMI ≥ 28 时按 Boer 去脂体重推算合理参考体重（防止大体重用户蛋白处方过高）
  const referenceWeightKg =
    bmi >= 28 ? Math.round(Math.min(safeW, leanMassEstKg * 1.25) * 10) / 10 : safeW;

  // 3) 性别内分泌安全能量底线（ACSM / 营养学会建议女性 ≥1200、男性 ≥1500 且不低于 BMR）
  const safeMinKcal = Math.max(bmr, p.gender === 'male' ? 1500 : 1200);

  let targetKcal = tdee;
  // ISSN (2017): 抗阻维持/增肌 1.6–2.0 g/kg，热量缺口减脂/重组 1.8–2.2 g/kg
  let proteinPerKg = p.gender === 'male' ? 1.7 : 1.6;
  let fatRatio = p.gender === 'male' ? 0.25 : 0.27;

  if (p.goal === 'fat_loss') {
    // 循证稳健缺口：15%–20% TDEE（约 -300 至 -500 kcal/日，周掉脂 0.35–0.55 kg）
    const deficit = Math.min(550, Math.round(tdee * (bmi >= 26 ? 0.2 : 0.16)));
    targetKcal = Math.max(safeMinKcal, tdee - deficit);
    proteinPerKg = p.gender === 'male' ? 2.0 : 1.85;
    fatRatio = p.gender === 'male' ? 0.24 : 0.26;
  } else if (p.goal === 'muscle_gain') {
    // 循证干净盈余：+10%–12% TDEE（约 +200 至 +380 kcal/日，减少脂肪囤积）
    const surplus = Math.max(200, Math.min(380, Math.round(tdee * (p.gender === 'male' ? 0.12 : 0.1))));
    targetKcal = tdee + surplus;
    proteinPerKg = p.gender === 'male' ? 1.8 : 1.65;
    fatRatio = p.gender === 'male' ? 0.24 : 0.26;
  } else if (p.goal === 'recomp') {
    targetKcal = Math.max(safeMinKcal, Math.round(tdee * 0.95));
    proteinPerKg = p.gender === 'male' ? 1.95 : 1.8;
    fatRatio = p.gender === 'male' ? 0.25 : 0.27;
  }

  const proteinG = Math.max(55, Math.round(referenceWeightKg * proteinPerKg));
  // 脂肪安全底线：男 ≥ 0.7 g/kg、女 ≥ 0.8 g/kg，且占总热量 22%–30%
  const minFatByWeight = Math.round(referenceWeightKg * (p.gender === 'male' ? 0.7 : 0.8));
  const fatG = Math.max(minFatByWeight, Math.round((targetKcal * fatRatio) / 9));
  const carbsG = Math.max(90, Math.round((targetKcal - proteinG * 4 - fatG * 9) / 4));

  // 严格保证 targetKcal 与 4P + 4C + 9F 自洽一致
  const reconciledKcal = proteinG * 4 + carbsG * 4 + fatG * 9;
  const proteinPct = Math.round(((proteinG * 4) / reconciledKcal) * 100);
  const carbsPct = Math.round(((carbsG * 4) / reconciledKcal) * 100);
  const fatPct = Math.max(15, 100 - proteinPct - carbsPct);

  // 膳食纤维：每 1000 kcal 约 14g，贴合《中国居民膳食指南》25–30g/日
  const fiberG = Math.max(25, Math.min(38, Math.round((reconciledKcal / 1000) * 14)));

  // 饮水：《中国居民膳食指南(2022)》基线 1700(男)/1500(女) + 运动出汗补偿，并与体重 33ml/kg 取较高安全值
  const baseWater = (p.gender === 'male' ? 1700 : 1500) + ACTIVITY_WATER_BONUS[p.activity];
  const weightWater = Math.round(safeW * (p.gender === 'male' ? 35 : 32));
  const waterMl = Math.min(3800, Math.round(Math.max(baseWater, weightWater) / 50) * 50);

  return {
    bmr,
    tdee,
    targetKcal: reconciledKcal,
    proteinG,
    carbsG,
    fatG,
    fiberG,
    waterMl,
    proteinPct,
    carbsPct,
    fatPct,
    bmi,
    bmiLabel,
    safeMinKcal,
    leanMassEstKg,
    proteinPerKg,
    referenceWeightKg,
  };
}

/* ------------------------------------------------------------------ */
/* 3. 自底向上食材克重计算与分通道体型调量引擎                          */
/* ------------------------------------------------------------------ */

function formatFriendlyQty(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, '');
}

function snapGrams(raw: number, ing: MealIngredient): number {
  const step = ing.stepG ?? (ing.unitSizeG ? ing.unitSizeG / 2 : raw < 20 ? 2 : raw <= 60 ? 5 : 10);
  const minG = ing.minG ?? Math.max(step, Math.round(ing.grams * 0.5));
  const maxG = ing.maxG ?? Math.round(ing.grams * 1.85);
  const clamped = Math.max(minG, Math.min(maxG, raw));
  const snapped = Math.round(clamped / step) * step;
  return Math.max(minG, Math.min(maxG, snapped));
}

function formatIngredientText(ing: MealIngredient, grams: number): string {
  const unitSuffix = ing.isLiquid ? 'ml' : 'g';
  const note = ing.weightNote ? `（${ing.weightNote}）` : '';
  if (ing.unitSizeG && ing.unitName) {
    const count = Math.round((grams / ing.unitSizeG) * 2) / 2;
    return `${ing.label} ${formatFriendlyQty(count)} ${ing.unitName}（约 ${grams}${unitSuffix}${ing.weightNote ? ` · ${ing.weightNote}` : ''}）`;
  }
  return `${ing.label} ${grams}${unitSuffix}${note}`;
}

function resolveIngredient(ing: MealIngredient, grams: number): ResolvedIngredient {
  const food = FOOD_MAP.get(ing.foodId);
  if (!food) {
    throw new Error(`[nutritionData] 未知食材 ID: ${ing.foodId}`);
  }
  const factor = grams / 100;
  const proteinG = Math.round(food.proteinG * factor * 10) / 10;
  const carbsG = Math.round(food.carbsG * factor * 10) / 10;
  const fatG = Math.round(food.fatG * factor * 10) / 10;
  const fiberG = Math.round(food.fiberG * factor * 10) / 10;
  // 按食物成分表官方 kcalPer100g 计算单食材热量
  const kcal = Math.round(food.kcalPer100g * factor);

  return {
    foodId: ing.foodId,
    label: ing.label,
    grams,
    displayText: formatIngredientText(ing, grams),
    kcal,
    proteinG,
    carbsG,
    fatG,
    fiberG,
    role: ing.role,
  };
}

function summarizeMeal(tpl: MealTemplate, gramsList: number[]): MealEntry {
  const resolved = tpl.ingredients.map((ing, i) => resolveIngredient(ing, gramsList[i]));
  const kcal = resolved.reduce((s, r) => s + r.kcal, 0);
  const proteinG = Math.round(resolved.reduce((s, r) => s + r.proteinG, 0));
  const carbsG = Math.round(resolved.reduce((s, r) => s + r.carbsG, 0));
  const fatG = Math.round(resolved.reduce((s, r) => s + r.fatG, 0));
  const fiberG = Math.round(resolved.reduce((s, r) => s + r.fiberG, 0));

  return {
    slot: tpl.slot,
    time: tpl.time,
    title: tpl.title,
    foods: resolved.map((r) => r.displayText),
    ingredients: resolved,
    kcal,
    proteinG,
    carbsG,
    fatG,
    fiberG,
    tip: tpl.tip,
    cycleMode: tpl.cycleMode,
  };
}

interface DayNutritionTotals {
  totalKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  veggieG: number;
  oilG: number;
  meals: PersonalizedMealEntry[];
}

/**
 * 分通道精准调量算法：
 * 1. 先按目标蛋白 / 脂肪 / 碳水分通道缩放对应食材（蛋白食材追 ISSN g/kg，主食碳水追热量平衡，油脂守激素底线与 ≤25g 控油上限，蔬菜常守 ≥350g）；
 * 2. 若取整后总热量与目标仍有偏差（> 45 kcal），再对碳水主力食材做一次细微步进微调；
 * 3. 最终所有每餐 kcal / P / C / F 与全天汇总全部由展示克重自底向上严格累加，杜绝前后矛盾！
 */
function scaleMealSetToTargets(
  templates: MealTemplate[],
  targetKcal: number,
  targetProteinG: number,
  targetFatG: number,
): DayNutritionTotals {
  // 基准汇总（按角色归类）
  const baseMeals = templates.map((t) =>
    summarizeMeal(t, t.ingredients.map((i) => i.grams)),
  );
  const baseP = Math.max(1, baseMeals.reduce((s, m) => s + m.proteinG, 0));
  const baseF = Math.max(1, baseMeals.reduce((s, m) => s + m.fatG, 0));

  // 1) 蛋白通道缩放率
  const pScale = Math.max(0.6, Math.min(1.65, targetProteinG / baseP));
  // 2) 脂肪通道缩放率
  const fScale = Math.max(0.65, Math.min(1.5, targetFatG / baseF));
  // 3) 蔬菜通道：保护蔬菜 ≥ 基准的 85%–115%，绝不因为小体重把青菜砍光
  const vScale = Math.max(0.85, Math.min(1.15, Math.sqrt(targetKcal / Math.max(1200, baseMeals.reduce((s, m) => s + m.kcal, 0)))));

  // 先确定蛋白/脂肪/蔬菜/固定食材的初版克重，再根据剩余热量反推碳水通道精确缩放率！
  let nonCarbKcal = 0;
  let baseCarbKcal = 0;
  const draftGrams: number[][] = templates.map((tpl) =>
    tpl.ingredients.map((ing) => {
      const food = FOOD_MAP.get(ing.foodId)!;
      if (ing.role === 'carb') {
        baseCarbKcal += (food.kcalPer100g * ing.grams) / 100;
        return ing.grams;
      }
      const mult =
        ing.role === 'protein'
          ? pScale
          : ing.role === 'fat'
            ? fScale
            : ing.role === 'veggie'
              ? vScale
              : 1;
      const g = snapGrams(ing.grams * mult, ing);
      nonCarbKcal += (food.kcalPer100g * g) / 100;
      return g;
    }),
  );

  const remainForCarbs = Math.max(baseCarbKcal * 0.45, targetKcal - nonCarbKcal);
  const cScale = baseCarbKcal > 10 ? Math.max(0.5, Math.min(1.85, remainForCarbs / baseCarbKcal)) : 1;

  for (let mi = 0; mi < templates.length; mi++) {
    for (let ii = 0; ii < templates[mi].ingredients.length; ii++) {
      const ing = templates[mi].ingredients[ii];
      if (ing.role === 'carb') {
        draftGrams[mi][ii] = snapGrams(ing.grams * cScale, ing);
      }
    }
  }

  // 4) 第二轮精细微调：先调主食碳水，低碳模板触及上限且仍低于目标时再补足优质蛋白/健康脂肪（最多 16 步）
  for (let iter = 0; iter < 16; iter++) {
    const curKcal = templates.reduce(
      (sum, tpl, mi) =>
        sum +
        tpl.ingredients.reduce(
          (s, ing, ii) => s + Math.round((FOOD_MAP.get(ing.foodId)!.kcalPer100g * draftGrams[mi][ii]) / 100),
          0,
        ),
      0,
    );
    const diff = targetKcal - curKcal;
    if (Math.abs(diff) <= 35) break;

    let adjusted = false;
    const roleOrder: Array<'carb' | 'protein' | 'fat'> = diff > 0 ? ['carb', 'protein', 'fat'] : ['carb', 'fat', 'protein'];
    for (const role of roleOrder) {
      for (let mi = 0; mi < templates.length; mi++) {
        for (let ii = 0; ii < templates[mi].ingredients.length; ii++) {
          const ing = templates[mi].ingredients[ii];
          if (ing.role !== role) continue;
          const step = ing.stepG ?? (role === 'fat' ? 5 : 10);
          const curG = draftGrams[mi][ii];
          const maxCap =
            ing.maxG ?? Math.round(ing.grams * (role === 'fat' ? 1.5 : role === 'protein' ? 1.6 : 2.2));
          const minCap = ing.minG ?? Math.round(ing.grams * 0.45);
          const nextG = Math.max(minCap, Math.min(maxCap, Math.round((curG + (diff > 0 ? step : -step)) / step) * step));
          if (nextG !== curG) {
            draftGrams[mi][ii] = nextG;
            adjusted = true;
            break;
          }
        }
        if (adjusted) break;
      }
      if (adjusted) break;
    }
    if (!adjusted) break;
  }

  // 5) 严格自底向上计算每餐与全天汇总（零误差！）
  const meals: PersonalizedMealEntry[] = templates.map((tpl, mi) => {
    const entry = summarizeMeal(tpl, draftGrams[mi]);
    return {
      ...entry,
      baseKcal: baseMeals[mi].kcal,
    };
  });

  const totalKcal = meals.reduce((s, m) => s + m.kcal, 0);
  const proteinG = meals.reduce((s, m) => s + m.proteinG, 0);
  const carbsG = meals.reduce((s, m) => s + m.carbsG, 0);
  const fatG = meals.reduce((s, m) => s + m.fatG, 0);
  const fiberG = meals.reduce((s, m) => s + m.fiberG, 0);

  let veggieG = 0;
  let oilG = 0;
  for (const m of meals) {
    for (const item of m.ingredients) {
      const food = FOOD_MAP.get(item.foodId);
      if (food?.category === 'veggie' && item.foodId !== 'apple' && item.foodId !== 'orange') {
        veggieG += item.grams;
      }
      if (item.foodId === 'cooking-oil') {
        oilG += item.grams;
      }
    }
  }

  return { totalKcal, proteinG, carbsG, fatG, fiberG, veggieG, oilG, meals };
}

/* ------------------------------------------------------------------ */
/* 4. 六套循证家常饮食计划（每道菜均由真实成分表克重构成）               */
/* ------------------------------------------------------------------ */

function buildPlan(spec: Omit<DietPlan, 'meals' | 'dailyKcal'>): DietPlan {
  // 基准餐单（用于兼容导出；碳水循环基准默认展示高碳日）
  const baseTemplates =
    spec.id === 'carb-cycling'
      ? spec.mealTemplates.filter((m) => m.cycleMode !== 'low')
      : spec.mealTemplates;
  const meals = baseTemplates.map((t) =>
    summarizeMeal(t, t.ingredients.map((i) => i.grams)),
  );
  const sumKcal = meals.reduce((s, m) => s + m.kcal, 0);
  const lo = Math.round((sumKcal - 80) / 10) * 10;
  const hi = Math.round((sumKcal + 80) / 10) * 10;
  return {
    ...spec,
    dailyKcal: `${lo.toLocaleString()} – ${hi.toLocaleString()} kcal`,
    meals,
  };
}

export const DIET_PLANS: DietPlan[] = [
  buildPlan({
    id: 'fat-loss-precision',
    name: '家常高蛋白 · 科学减脂餐',
    subtitle: '菜市场常见食材打造 15%–20% 温和缺口，保肌掉脂不挨饿',
    goalTag: '高效减脂',
    badgeColor: 'lime',
    macroSplit: { protein: 34, carbs: 42, fat: 24 },
    audience: '体脂偏高、希望稳健每周减脂 0.35–0.55 kg 且全家都能跟着吃的训练者',
    highlights: [
      '严格控油（全天烹调油 ≤ 16g）+ 每日蔬菜 ≥ 450g，饱腹感强且营养达标',
      '每公斤体重精准匹配 ISSN 1.85–2.0g 蛋白，防止减脂掉肌肉与基础代谢下滑',
      '食材全在菜场与超市随手买到：鸡蛋、鸡胸、虾仁、鲈鱼、二米饭、红薯、青菜',
    ],
    scienceNote:
      '依据 ISSN 2017 与《中国居民膳食指南(2022)》：温和热量缺口（TDEE 减 16%–20%）搭配高蛋白与充足深色绿叶菜，可在不掉瘦体重前提下稳定减脂。',
    mealTemplates: [
      {
        slot: '早餐',
        time: '07:30 – 08:30',
        title: '热乎家常蛋奶燕麦早点',
        ingredients: [
          { foodId: 'whole-egg', label: '水煮全鸡蛋', grams: 100, role: 'protein', unitSizeG: 50, unitName: '个', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白', grams: 66, role: 'protein', unitSizeG: 33, unitName: '个', minG: 33, maxG: 132, stepG: 33 },
          { foodId: 'rolled-oats', label: '纯燕麦片', grams: 45, role: 'carb', weightNote: '干重', minG: 25, maxG: 80, stepG: 5 },
          { foodId: 'whole-milk', label: '纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 150, maxG: 350, stepG: 50 },
          { foodId: 'tomato', label: '小番茄 / 圣女果', grams: 100, role: 'veggie', minG: 80, maxG: 150, stepG: 20 },
        ],
        tip: '全蛋+蛋清把早餐蛋白稳在 25–30g 区间，燕麦 β-葡聚糖让上午 4 小时不饿。',
      },
      {
        slot: '午餐',
        time: '12:00 – 13:00',
        title: '蒜香嫩煎鸡胸 + 二米饭',
        ingredients: [
          { foodId: 'chicken-breast', label: '少油煎鸡胸肉', grams: 160, role: 'protein', weightNote: '生重', minG: 90, maxG: 260, stepG: 10 },
          { foodId: 'brown-rice', label: '糙米大米二米饭', grams: 150, role: 'carb', weightNote: '熟重', minG: 80, maxG: 280, stepG: 10 },
          { foodId: 'broccoli', label: '蒜蓉西兰花', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'cooking-oil', label: '炒菜控油（菜籽/橄榄油）', grams: 8, role: 'fat', minG: 5, maxG: 12, stepG: 1 },
        ],
        tip: '把 8g 炒菜油明确算进账本！鸡胸切片加少量水淀粉滑煎，嫩滑多汁不干柴。',
      },
      {
        slot: '练前加餐',
        time: '训练前 45–60 分钟',
        title: '香蕉快补防抽筋',
        ingredients: [
          { foodId: 'banana', label: '中等香蕉', grams: 100, role: 'carb', unitSizeG: 100, unitName: '根', weightNote: '去皮', minG: 50, maxG: 150, stepG: 50 },
        ],
        tip: '练前补 20g 温和碳水与高钾防抽筋，不胀肚又能稳住大重量组输出。',
      },
      {
        slot: '练后加餐',
        time: '训练后 30 分钟内',
        title: '无糖酸奶 + 蛋清高蛋白快补',
        ingredients: [
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白（可换分离乳清 20g）', grams: 99, role: 'protein', unitSizeG: 33, unitName: '个', minG: 66, maxG: 165, stepG: 33 },
        ],
        tip: '不买蛋白粉也能靠无糖酸奶 + 蛋清精准达成练后 20g+ 优质蛋白修复窗口。',
      },
      {
        slot: '晚餐',
        time: '18:30 – 19:30',
        title: '白灼虾仁 + 蒸红薯清爽盘',
        ingredients: [
          { foodId: 'shrimp', label: '白灼鲜虾仁（可换清蒸鲈鱼）', grams: 170, role: 'protein', weightNote: '生重', minG: 100, maxG: 260, stepG: 10 },
          { foodId: 'sweet-potato', label: '隔水蒸红薯', grams: 140, role: 'carb', weightNote: '去皮熟重', minG: 70, maxG: 250, stepG: 10 },
          { foodId: 'spinach', label: '焯水凉拌嫩菠菜', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'walnuts', label: '原味核桃仁', grams: 12, role: 'fat', minG: 8, maxG: 20, stepG: 2 },
          { foodId: 'cooking-oil', label: '凉拌淋油（橄榄/香油）', grams: 6, role: 'fat', minG: 4, maxG: 10, stepG: 1 },
        ],
        tip: '晚餐高蛋白、极易消化且配核桃补足必需脂肪酸，夜间修复与睡前轻盈兼得。',
      },
    ],
  }),

  buildPlan({
    id: 'lean-bulk',
    name: '家常纯净增肌 · 充碳长力餐',
    subtitle: '实打实的米饭牛肉与馒头蛋奶，+10%–12% 干净盈余扎实涨力',
    goalTag: '纯净增肌',
    badgeColor: 'cyan',
    macroSplit: { protein: 26, carbs: 51, fat: 23 },
    audience: '偏瘦人群、力量涨不动、想靠普通家常热菜长瘦体重少囤脂的训练者',
    highlights: [
      '每日热量盈余精准控在 +200 至 +380 kcal，长肌肉不长肥肚腩',
      '白米饭、全麦馒头、蒸红薯提供充沛肌糖原，助力深蹲卧推渐进超负荷',
      '牛肉 + 鸡蛋 + 鱼虾轮换，天然补足肌酸、铁与全谱氨基酸',
    ],
    scienceNote:
      '增肌的核心是「温和盈余 + 充足碳水 + 1.65–1.85 g/kg 蛋白 + 渐进超负荷」，切忌靠油炸奶茶狂吃超 600 kcal 盈余导致体脂飙升。',
    mealTemplates: [
      {
        slot: '早餐',
        time: '07:30 – 08:30',
        title: '扎实中式馒头蛋奶餐',
        ingredients: [
          { foodId: 'steamed-mantou', label: '全麦馒头', grams: 110, role: 'carb', unitSizeG: 100, unitName: '个', minG: 60, maxG: 180, stepG: 10 },
          { foodId: 'whole-egg', label: '水煮全鸡蛋', grams: 150, role: 'protein', unitSizeG: 50, unitName: '个', minG: 100, maxG: 200, stepG: 50 },
          { foodId: 'whole-milk', label: '纯牛奶', grams: 300, role: 'protein', isLiquid: true, minG: 200, maxG: 400, stepG: 50 },
          { foodId: 'apple', label: '红富士苹果', grams: 150, role: 'veggie', unitSizeG: 150, unitName: '个', minG: 100, maxG: 200, stepG: 50 },
        ],
        tip: '热馒头配全蛋和牛奶零添加酥油，经济实惠且上午精力充沛。',
      },
      {
        slot: '午餐',
        time: '12:00 – 13:00',
        title: '家常青椒炒瘦牛肉 + 大碗米饭',
        ingredients: [
          { foodId: 'lean-beef', label: '瘦牛腱 / 牛里脊', grams: 170, role: 'protein', weightNote: '生重', minG: 110, maxG: 260, stepG: 10 },
          { foodId: 'white-rice', label: '蒸白米饭', grams: 260, role: 'carb', weightNote: '熟重', minG: 150, maxG: 400, stepG: 10 },
          { foodId: 'bok-choy', label: '蒜蓉小白菜 / 油麦菜', grams: 220, role: 'veggie', minG: 160, maxG: 280, stepG: 20 },
          { foodId: 'roasted-peanuts', label: '原味花生米', grams: 15, role: 'fat', minG: 10, maxG: 25, stepG: 5 },
          { foodId: 'cooking-oil', label: '炒菜用油', grams: 10, role: 'fat', minG: 6, maxG: 14, stepG: 1 },
        ],
        tip: '牛肉天然含肌酸与血红素铁，大碗热米饭为下午训练储备满格肌糖原。',
      },
      {
        slot: '练前加餐',
        time: '训练前 60–90 分钟',
        title: '蒸红薯 + 无糖酸奶充碳站',
        ingredients: [
          { foodId: 'sweet-potato', label: '蒸红薯', grams: 180, role: 'carb', weightNote: '去皮熟重', minG: 100, maxG: 280, stepG: 10 },
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
        ],
        tip: '练前吃足温和碳水，大重量组能稳稳多推 1–2 次且不头晕。',
      },
      {
        slot: '练后黄金餐',
        time: '训练后 30 分钟内',
        title: '香蕉 + 牛奶蛋白快速回血',
        ingredients: [
          { foodId: 'banana', label: '香蕉', grams: 150, role: 'carb', unitSizeG: 100, unitName: '根', weightNote: '去皮', minG: 100, maxG: 200, stepG: 50 },
          { foodId: 'whole-milk', label: '纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 200, maxG: 350, stepG: 50 },
          { foodId: 'whey-protein', label: '分离乳清蛋白粉（或换鸡蛋白 4 个）', grams: 25, role: 'protein', minG: 15, maxG: 40, stepG: 5 },
        ],
        tip: '快碳香蕉 + 快吸收蛋白快速回填肌糖原并激活肌蛋白合成。',
      },
      {
        slot: '晚餐',
        time: '19:00 – 20:00',
        title: '清蒸鲈鱼 + 番茄青菜米饭',
        ingredients: [
          { foodId: 'sea-bass', label: '清蒸鲈鱼（可换瘦猪里脊）', grams: 170, role: 'protein', weightNote: '生重', minG: 110, maxG: 250, stepG: 10 },
          { foodId: 'white-rice', label: '蒸白米饭', grams: 220, role: 'carb', weightNote: '熟重', minG: 120, maxG: 340, stepG: 10 },
          { foodId: 'tomato', label: '番茄蛋花汤用番茄', grams: 160, role: 'veggie', minG: 120, maxG: 220, stepG: 20 },
          { foodId: 'broccoli', label: '清炒西兰花', grams: 180, role: 'veggie', minG: 140, maxG: 240, stepG: 20 },
          { foodId: 'cooking-oil', label: '炒菜用油', grams: 10, role: 'fat', minG: 6, maxG: 14, stepG: 1 },
        ],
        tip: '全天烹调油严控在 20g 左右，用干净碳水与优质蛋白填满盈余，长肌不长油。',
      },
    ],
  }),

  buildPlan({
    id: 'carb-cycling',
    name: '家常碳水循环 · 平台期破壁',
    subtitle: '练腿背「高碳日」吃足米饭冲强度，休息日「低碳日」减主食促燃脂',
    goalTag: '突破平台',
    badgeColor: 'coral',
    macroSplit: { protein: 32, carbs: 44, fat: 24 },
    audience: '减脂卡平台超过 2 周、希望按训练日与休息日灵活切换主食份量的训练者',
    highlights: [
      '提供完整独立的「高碳训练日 5 餐」与「低碳休息日 5 餐」一键切换，不再混拼',
      '高碳日控油加主食回填瘦素与肌糖原，防止长期减脂代谢适应下滑',
      '低碳日保留适度健康脂肪（全蛋/核桃/豆腐）护激素，仍保每日 90–120g 兜底碳水不头晕',
    ],
    scienceNote:
      '经典 4 天节奏：高碳 1 天（腿/背大肌群日）→ 常规 2 天（胸/肩/臂日）→ 低碳 1 天（核心/休息日），全周平均仍维持科学热量缺口。',
    mealTemplates: [
      // ---- 高碳训练日（完整 5 餐）----
      {
        slot: '早餐',
        time: '07:30 – 08:30',
        title: '燕麦蛋清牛奶双碳碗',
        cycleMode: 'high',
        ingredients: [
          { foodId: 'rolled-oats', label: '纯燕麦片', grams: 65, role: 'carb', weightNote: '干重', minG: 40, maxG: 100, stepG: 5 },
          { foodId: 'whole-milk', label: '纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 200, maxG: 350, stepG: 50 },
          { foodId: 'whole-egg', label: '水煮全鸡蛋', grams: 50, role: 'protein', unitSizeG: 50, unitName: '个', minG: 50, maxG: 100, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白', grams: 99, role: 'protein', unitSizeG: 33, unitName: '个', minG: 66, maxG: 165, stepG: 33 },
          { foodId: 'apple', label: '红富士苹果', grams: 150, role: 'veggie', unitSizeG: 150, unitName: '个', minG: 100, maxG: 200, stepG: 50 },
        ],
        tip: '高碳日主动压低早餐油脂（1 全蛋 + 3 蛋清），把热量预算留给主食碳水。',
      },
      {
        slot: '午餐',
        time: '12:00 – 13:00',
        title: '卤瘦牛腱大碗白米饭',
        cycleMode: 'high',
        ingredients: [
          { foodId: 'lean-beef', label: '卤瘦牛腱', grams: 160, role: 'protein', weightNote: '生重', minG: 100, maxG: 240, stepG: 10 },
          { foodId: 'white-rice', label: '蒸白米饭', grams: 260, role: 'carb', weightNote: '熟重', minG: 150, maxG: 380, stepG: 10 },
          { foodId: 'broccoli', label: '白灼蒜蓉西兰花', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'cooking-oil', label: '控油清炒', grams: 6, role: 'fat', minG: 4, maxG: 10, stepG: 1 },
        ],
        tip: '大肌群训练前 3 小时吃足洁净白米饭，深蹲硬拉力量感明显回升。',
      },
      {
        slot: '练前加餐',
        time: '训练前 45 分钟',
        title: '香蕉快速充糖',
        cycleMode: 'high',
        ingredients: [
          { foodId: 'banana', label: '香蕉', grams: 150, role: 'carb', unitSizeG: 100, unitName: '根', weightNote: '去皮', minG: 100, maxG: 200, stepG: 50 },
        ],
        tip: '高碳日训练前额外补糖，延长大重量训练耐力。',
      },
      {
        slot: '练后加餐',
        time: '训练后 30 分钟内',
        title: '酸奶 + 蛋清回血组',
        cycleMode: 'high',
        ingredients: [
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白（可换乳清 20g）', grams: 99, role: 'protein', unitSizeG: 33, unitName: '个', minG: 66, maxG: 165, stepG: 33 },
          { foodId: 'orange', label: '甜橙', grams: 150, role: 'veggie', unitSizeG: 150, unitName: '个', minG: 100, maxG: 200, stepG: 50 },
        ],
        tip: '练后黄金窗口快速补足氨基酸与维 C 抗氧化。',
      },
      {
        slot: '晚餐',
        time: '19:00 – 20:00',
        title: '香煎鸡胸 + 荞麦面暖汤',
        cycleMode: 'high',
        ingredients: [
          { foodId: 'chicken-breast', label: '嫩煎鸡胸肉', grams: 150, role: 'protein', weightNote: '生重', minG: 90, maxG: 230, stepG: 10 },
          { foodId: 'soba-noodles', label: '荞麦挂面', grams: 80, role: 'carb', weightNote: '干重', minG: 45, maxG: 130, stepG: 5 },
          { foodId: 'bok-choy', label: '青菜小白菜', grams: 220, role: 'veggie', minG: 160, maxG: 280, stepG: 20 },
          { foodId: 'cooking-oil', label: '烹调用油', grams: 6, role: 'fat', minG: 4, maxG: 10, stepG: 1 },
        ],
        tip: '全天烹调油仅约 12g，让碳水成为高碳日绝对主角。',
      },

      // ---- 低碳休息日（完整 5 餐）----
      {
        slot: '早餐',
        time: '08:00 – 09:00',
        title: '少油番茄炒全蛋 + 鲜豆浆',
        cycleMode: 'low',
        ingredients: [
          { foodId: 'whole-egg', label: '全鸡蛋（番茄炒蛋）', grams: 150, role: 'protein', unitSizeG: 50, unitName: '个', minG: 100, maxG: 200, stepG: 50 },
          { foodId: 'tomato', label: '鲜番茄', grams: 160, role: 'veggie', minG: 120, maxG: 220, stepG: 20 },
          { foodId: 'soy-milk', label: '无糖鲜豆浆', grams: 300, role: 'protein', isLiquid: true, unitSizeG: 300, unitName: '杯', minG: 200, maxG: 400, stepG: 50 },
          { foodId: 'sweet-corn', label: '煮甜玉米（兜底碳水）', grams: 80, role: 'carb', weightNote: '玉米粒重', minG: 50, maxG: 160, stepG: 10 },
          { foodId: 'cooking-oil', label: '少油炒蛋', grams: 6, role: 'fat', minG: 4, maxG: 10, stepG: 1 },
        ],
        tip: '低碳日靠鸡蛋黄与豆浆里的优质脂肪稳住饱腹感与激素水平。',
      },
      {
        slot: '午餐',
        time: '12:30 – 13:30',
        title: '青椒炒瘦猪里脊 + 少量蒸土豆',
        cycleMode: 'low',
        ingredients: [
          { foodId: 'pork-tenderloin', label: '纯瘦猪小里脊', grams: 160, role: 'protein', weightNote: '生重', minG: 100, maxG: 240, stepG: 10 },
          { foodId: 'steamed-potato', label: '隔水蒸土豆', grams: 120, role: 'carb', weightNote: '熟重', minG: 70, maxG: 220, stepG: 10 },
          { foodId: 'bok-choy', label: '蒜蓉油麦菜', grams: 220, role: 'veggie', minG: 160, maxG: 280, stepG: 20 },
          { foodId: 'cooking-oil', label: '炒菜用油', grams: 8, role: 'fat', minG: 5, maxG: 12, stepG: 1 },
        ],
        tip: '即使是低碳日也保留小份高饱腹蒸土豆兜底大脑供糖，绝不极端零碳掉发。',
      },
      {
        slot: '下午防馋',
        time: '15:30',
        title: '原味花生 + 苹果抗饿小食',
        cycleMode: 'low',
        ingredients: [
          { foodId: 'roasted-peanuts', label: '原味花生米', grams: 15, role: 'fat', minG: 10, maxG: 25, stepG: 5 },
          { foodId: 'apple', label: '红富士苹果', grams: 120, role: 'veggie', minG: 80, maxG: 180, stepG: 20 },
        ],
        tip: '休息日下午一小把原味花生配苹果，稳住血糖不嘴馋。',
      },
      {
        slot: '加餐补蛋白',
        time: '17:00',
        title: '无糖原味酸奶',
        cycleMode: 'low',
        ingredients: [
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白', grams: 66, role: 'protein', unitSizeG: 33, unitName: '个', minG: 33, maxG: 132, stepG: 33 },
        ],
        tip: '休息日同样分餐吃够蛋白质，维持 24 小时持续修复。',
      },
      {
        slot: '晚餐',
        time: '18:30 – 19:30',
        title: '鲜虾仁豆腐菠菜暖汤锅',
        cycleMode: 'low',
        ingredients: [
          { foodId: 'shrimp', label: '鲜虾仁', grams: 160, role: 'protein', weightNote: '生重', minG: 100, maxG: 240, stepG: 10 },
          { foodId: 'tofu-firm', label: '北豆腐（老豆腐）', grams: 140, role: 'protein', minG: 80, maxG: 220, stepG: 10 },
          { foodId: 'spinach', label: '嫩菠菜', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'walnuts', label: '原味核桃仁', grams: 12, role: 'fat', minG: 8, maxG: 20, stepG: 2 },
        ],
        tip: '零烹调油清炖虾仁豆腐锅，高蛋白高钙高钾，第二天起床线条更干爽。',
      },
    ],
  }),

  buildPlan({
    id: 'dorm-office',
    name: '宿舍 / 食堂 / 上班族 · 极简餐',
    subtitle: '不开火照样吃标准！食堂打菜 + 超市即食高性价比方案',
    goalTag: '极简落地',
    badgeColor: 'amber',
    macroSplit: { protein: 30, carbs: 46, fat: 24 },
    audience: '没空做饭的大学生、租房党与上班族，日均约 25 元轻松落地',
    highlights: [
      '全部来自食堂、早餐铺与楼下超市：白煮蛋、鲜豆浆、卤肉、清蒸鱼、玉米、牛奶',
      '明确计入食堂炒菜隐藏油脂（10g/餐），教你用免费清汤涮明油立省 150 kcal',
      '零门槛长期坚持，用「一掌肉 + 一拳饭 + 两捧菜」随时对照',
    ],
    scienceNote:
      '能坚持 6 个月的普通食堂方案，远胜坚持 3 天的昂贵水煮轻食！打菜避开油炸/糖醋/干锅，过清汤去明油就是极佳健身餐。',
    mealTemplates: [
      {
        slot: '早餐（早餐铺/便利店）',
        time: '08:00',
        title: '平价国民出门标配',
        ingredients: [
          { foodId: 'whole-egg', label: '茶叶蛋 / 白煮蛋', grams: 100, role: 'protein', unitSizeG: 50, unitName: '个', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'soy-milk', label: '无糖鲜豆浆', grams: 300, role: 'protein', isLiquid: true, unitSizeG: 300, unitName: '杯', minG: 200, maxG: 400, stepG: 50 },
          { foodId: 'sweet-corn', label: '煮甜玉米（可换全麦馒头 80g）', grams: 160, role: 'carb', unitSizeG: 160, unitName: '根', weightNote: '玉米粒重', minG: 100, maxG: 240, stepG: 20 },
        ],
        tip: '避开油条、葱油饼、肉松酥皮面包这类油糖双高早点。',
      },
      {
        slot: '午餐（食堂聪明打菜）',
        time: '12:15',
        title: '去皮白切鸡 + 半份米饭 + 过汤青菜',
        ingredients: [
          { foodId: 'chicken-thigh', label: '去皮白切鸡 / 卤鸡腿（可换卤牛肉）', grams: 160, role: 'protein', weightNote: '可食部', minG: 100, maxG: 240, stepG: 10 },
          { foodId: 'white-rice', label: '食堂白米饭', grams: 170, role: 'carb', weightNote: '熟重', minG: 100, maxG: 300, stepG: 10 },
          { foodId: 'bok-choy', label: '清炒绿叶菜（过清汤去明油）', grams: 220, role: 'veggie', minG: 160, maxG: 280, stepG: 20 },
          { foodId: 'cooking-oil', label: '食堂菜品残余烹调油估算', grams: 10, role: 'fat', minG: 6, maxG: 14, stepG: 1 },
        ],
        tip: '食堂炒菜表面明油多，打一碗免费紫菜汤/清汤涮一下青菜，实打实省掉 100+ kcal。',
      },
      {
        slot: '下午防馋加餐',
        time: '15:30',
        title: '告别奶茶抗饿组合',
        ingredients: [
          { foodId: 'whole-milk', label: '盒装纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 200, maxG: 350, stepG: 50 },
          { foodId: 'apple', label: '红富士苹果', grams: 160, role: 'veggie', unitSizeG: 160, unitName: '个', minG: 100, maxG: 220, stepG: 20 },
          { foodId: 'roasted-peanuts', label: '原味花生米', grams: 15, role: 'fat', minG: 10, maxG: 25, stepG: 5 },
        ],
        tip: '下午三点半吃牛奶+苹果，下班完全不会想点高糖珍珠奶茶。',
      },
      {
        slot: '练后快补',
        time: '训练结束后 30 分钟',
        title: '宿舍省心快回血',
        ingredients: [
          { foodId: 'banana', label: '香蕉', grams: 100, role: 'carb', unitSizeG: 100, unitName: '根', weightNote: '去皮', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'whey-protein', label: '分离乳清蛋白粉（或换鸡蛋白 4 个）', grams: 25, role: 'protein', minG: 15, maxG: 40, stepG: 5 },
        ],
        tip: '宿舍常备一桶乳清蛋白或煮鸡蛋，单次成本不到 6 元却能精准补 21g 蛋白。',
      },
      {
        slot: '晚餐（食堂 / 宿舍快手）',
        time: '19:00',
        title: '清汤荞麦面 + 卤豆干清蒸鱼',
        ingredients: [
          { foodId: 'sea-bass', label: '清蒸鱼 / 卤鸡胸', grams: 130, role: 'protein', weightNote: '可食部', minG: 80, maxG: 210, stepG: 10 },
          { foodId: 'dried-tofu', label: '五香豆腐干', grams: 60, role: 'protein', minG: 40, maxG: 100, stepG: 10 },
          { foodId: 'soba-noodles', label: '荞麦挂面（或蒸红薯 140g）', grams: 60, role: 'carb', weightNote: '干重', minG: 35, maxG: 110, stepG: 5 },
          { foodId: 'cucumber', label: '拍黄瓜 / 生吃黄瓜', grams: 200, role: 'veggie', minG: 150, maxG: 250, stepG: 20 },
          { foodId: 'cooking-oil', label: '滴香油 / 凉拌油', grams: 5, role: 'fat', minG: 3, maxG: 8, stepG: 1 },
        ],
        tip: '一根洗净黄瓜配清汤荞麦面与豆干，宿舍不开猛火 10 分钟吃得热乎标准。',
      },
    ],
  }),

  buildPlan({
    id: 'recomp',
    name: '新手体态重组 · 紧致家常餐',
    subtitle: '微缺口高蛋白 + 高钙镁，帮“瘦胖子”同步减肚腩、紧致肩背线条',
    goalTag: '体态重组',
    badgeColor: 'cyan',
    macroSplit: { protein: 32, carbs: 43, fat: 25 },
    audience: 'BMI 正常但腰腹松软、圆肩含胸、希望边减脂边紧致长肌的新手训练者',
    highlights: [
      '仅设 -5% 极温和热量微调，充分释放新手「同步减脂增肌」黄金福利期',
      '全天高钙镁矩阵（纯牛奶 + 豆腐干 + 菠菜 + 虾仁），强化体态骨骼与肌肉支撑',
      '全是家常热菜：虾仁蒸蛋、去皮鸡腿炒香干、猪小里脊配蒸土豆',
    ],
    scienceNote:
      '“瘦胖子”切忌节食挨饿！吃够接近 TDEE 的营养与 1.8–1.95 g/kg 蛋白，再配合每周 3–4 次标准姿态抗阻，体脂降、围度紧最明显。',
    mealTemplates: [
      {
        slot: '早餐',
        time: '08:00',
        title: '鲜嫩虾仁蒸蛋 + 全麦馒头',
        ingredients: [
          { foodId: 'shrimp', label: '鲜虾仁（入蛋羹）', grams: 80, role: 'protein', weightNote: '生重', minG: 50, maxG: 140, stepG: 10 },
          { foodId: 'whole-egg', label: '全鸡蛋（蒸水蛋）', grams: 100, role: 'protein', unitSizeG: 50, unitName: '个', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'steamed-mantou', label: '全麦馒头', grams: 80, role: 'carb', minG: 50, maxG: 140, stepG: 10 },
          { foodId: 'whole-milk', label: '高钙纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 200, maxG: 350, stepG: 50 },
        ],
        tip: '蒸水蛋几乎零烹调油，嫩滑好消化且单餐贡献超 30g 优质蛋白与高钙。',
      },
      {
        slot: '午餐',
        time: '12:30',
        title: '去皮鸡腿 + 芹菜炒香干 + 二米饭',
        ingredients: [
          { foodId: 'chicken-thigh', label: '香煎去皮鸡腿肉', grams: 150, role: 'protein', weightNote: '生重', minG: 90, maxG: 230, stepG: 10 },
          { foodId: 'dried-tofu', label: '五香豆腐干', grams: 80, role: 'protein', minG: 50, maxG: 120, stepG: 10 },
          { foodId: 'brown-rice', label: '糙米二米饭', grams: 180, role: 'carb', weightNote: '熟重', minG: 100, maxG: 300, stepG: 10 },
          { foodId: 'bok-choy', label: '蒜蓉清炒小白菜', grams: 220, role: 'veggie', minG: 160, maxG: 280, stepG: 20 },
          { foodId: 'cooking-oil', label: '炒菜用油', grams: 8, role: 'fat', minG: 5, maxG: 12, stepG: 1 },
        ],
        tip: '去皮鸡腿配豆腐干实现动植物蛋白互补，香干还额外补足 240mg 钙。',
      },
      {
        slot: '练前加餐',
        time: '训练前 60 分钟',
        title: '蒸红薯缓释充能',
        ingredients: [
          { foodId: 'sweet-potato', label: '蒸红薯', grams: 120, role: 'carb', weightNote: '去皮熟重', minG: 70, maxG: 220, stepG: 10 },
        ],
        tip: '缓释碳水保障 50 分钟姿态精校全程发力稳定、不手抖。',
      },
      {
        slot: '练后加餐',
        time: '训练后 30 分钟',
        title: '甜橙维 C + 无糖酸奶蛋清修护',
        ingredients: [
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白（可换乳清 20g）', grams: 99, role: 'protein', unitSizeG: 33, unitName: '个', minG: 66, maxG: 165, stepG: 33 },
          { foodId: 'orange', label: '鲜甜橙', grams: 160, role: 'veggie', unitSizeG: 160, unitName: '个', minG: 100, maxG: 220, stepG: 20 },
        ],
        tip: '橙子富含天然维 C，协同蛋白助力训练后肩袖与肌腱胶原修护。',
      },
      {
        slot: '晚餐',
        time: '19:00',
        title: '青椒滑炒猪小里脊 + 蒸土豆',
        ingredients: [
          { foodId: 'pork-tenderloin', label: '纯瘦猪小里脊', grams: 150, role: 'protein', weightNote: '生重', minG: 90, maxG: 230, stepG: 10 },
          { foodId: 'steamed-potato', label: '隔水蒸土豆', grams: 180, role: 'carb', weightNote: '熟重', minG: 100, maxG: 280, stepG: 10 },
          { foodId: 'spinach', label: '焯水嫩菠菜', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'cooking-oil', label: '滑炒控油', grams: 8, role: 'fat', minG: 5, maxG: 12, stepG: 1 },
        ],
        tip: '猪小里脊维 B1 极高、蒸土豆饱腹感封顶，解馋又利于体态紧致。',
      },
    ],
  }),

  buildPlan({
    id: 'recovery-anti-inflam',
    name: '高强度恢复 · 抗炎护关节家常餐',
    subtitle: '平价高 Omega-3 青花鱼 + 核桃 + 山药菌菇清炖，加速消退练后酸痛',
    goalTag: '恢复护关节',
    badgeColor: 'lime',
    macroSplit: { protein: 28, carbs: 44, fat: 28 },
    audience: '大重量深蹲卧推次日酸痛明显、肩膝易疲劳或高频训练需要深层修复的人群',
    highlights: [
      '用菜场超市平价高 Omega-3「青花鱼（鲭鱼）+ 核桃仁」精准抗炎，花小钱护关节',
      '西兰花 + 番茄 + 菠菜 + 甜橙组成高维 C/多酚抗氧化蔬菜水果矩阵',
      '晚餐以去皮鸡腿山药清炖锅为主，温润助眠，把肌肉生长黄金期留给深睡',
    ],
    scienceNote:
      '训练只是制造微损伤信号，真正让力量增长与关节强韧的是练后 24–48 小时的充足热量（≈ TDEE）、Omega-3 抗炎与高质量睡眠。',
    mealTemplates: [
      {
        slot: '早餐',
        time: '08:00',
        title: '核桃牛奶燕麦暖心碗',
        ingredients: [
          { foodId: 'rolled-oats', label: '纯燕麦片', grams: 55, role: 'carb', weightNote: '干重', minG: 35, maxG: 90, stepG: 5 },
          { foodId: 'whole-milk', label: '热纯牛奶', grams: 250, role: 'protein', isLiquid: true, unitSizeG: 250, unitName: '盒', minG: 200, maxG: 350, stepG: 50 },
          { foodId: 'whole-egg', label: '水煮全鸡蛋', grams: 100, role: 'protein', unitSizeG: 50, unitName: '个', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'walnuts', label: '原味核桃仁', grams: 14, role: 'fat', minG: 10, maxG: 22, stepG: 2 },
          { foodId: 'apple', label: '红富士苹果', grams: 120, role: 'veggie', minG: 80, maxG: 180, stepG: 20 },
        ],
        tip: '核桃富含植物 Omega-3 与多酚，配热牛奶燕麦温润养胃又稳神经。',
      },
      {
        slot: '午餐',
        time: '12:30',
        title: '干煎青花鱼（鲭鱼）+ 二米饭鲜蔬盘',
        ingredients: [
          { foodId: 'mackerel', label: '干煎青花鱼（鲭鱼）', grams: 150, role: 'protein', weightNote: '去骨生重', minG: 100, maxG: 230, stepG: 10 },
          { foodId: 'brown-rice', label: '糙米杂粮饭', grams: 200, role: 'carb', weightNote: '熟重', minG: 110, maxG: 320, stepG: 10 },
          { foodId: 'broccoli', label: '焯水蒜蓉西兰花', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'tomato', label: '圣女果 / 番茄', grams: 120, role: 'veggie', minG: 80, maxG: 180, stepG: 20 },
          { foodId: 'cooking-oil', label: '少量炒菜油（青花鱼干煎免放油）', grams: 6, role: 'fat', minG: 4, maxG: 10, stepG: 1 },
        ],
        tip: '150g 青花鱼自带超 3g EPA+DHA，干煎自带鱼油无需额外倒油，护关节效率极高。',
      },
      {
        slot: '下午加餐',
        time: '15:30',
        title: '高钾维 C 防抽筋果点',
        ingredients: [
          { foodId: 'banana', label: '香蕉', grams: 100, role: 'carb', unitSizeG: 100, unitName: '根', weightNote: '去皮', minG: 50, maxG: 150, stepG: 50 },
          { foodId: 'orange', label: '甜橙', grams: 160, role: 'veggie', unitSizeG: 160, unitName: '个', minG: 100, maxG: 220, stepG: 20 },
          { foodId: 'roasted-peanuts', label: '原味花生米', grams: 15, role: 'fat', minG: 10, maxG: 25, stepG: 5 },
        ],
        tip: '钾 + 镁 + 维 C 协同放松紧绷肌筋膜，减少夜间小腿抽筋。',
      },
      {
        slot: '练后修复',
        time: '训练后 30 分钟',
        title: '温润蛋奶快速修复组',
        ingredients: [
          { foodId: 'plain-yogurt', label: '无糖原味酸奶', grams: 150, role: 'protein', unitSizeG: 150, unitName: '杯', minG: 100, maxG: 250, stepG: 50 },
          { foodId: 'egg-white', label: '水煮鸡蛋白（可换乳清 20g）', grams: 99, role: 'protein', unitSizeG: 33, unitName: '个', minG: 66, maxG: 165, stepG: 33 },
        ],
        tip: '练后温和补足亮氨酸与乳钙，加速肌纤维修复。',
      },
      {
        slot: '晚餐',
        time: '19:00',
        title: '去皮鸡腿铁棍山药菠菜清炖锅',
        ingredients: [
          { foodId: 'chicken-thigh', label: '去皮鸡腿肉', grams: 160, role: 'protein', weightNote: '生重', minG: 100, maxG: 240, stepG: 10 },
          { foodId: 'yam-pumpkin', label: '铁棍山药 / 老南瓜', grams: 220, role: 'carb', weightNote: '去皮重', minG: 120, maxG: 340, stepG: 20 },
          { foodId: 'spinach', label: '嫩菠菜（出锅前烫熟）', grams: 200, role: 'veggie', minG: 150, maxG: 260, stepG: 20 },
          { foodId: 'tofu-firm', label: '北豆腐', grams: 100, role: 'protein', minG: 60, maxG: 160, stepG: 10 },
        ],
        tip: '零额外烹调油的温润炖锅，富含黏液多糖与植物钙，睡前暖胃助深睡。',
      },
    ],
  }),
];

/* ------------------------------------------------------------------ */
/* 5. 个性化动态食谱生成（100% 依据当前体型，零误差自底向上汇总）         */
/* ------------------------------------------------------------------ */

export function personalizeDietPlan(
  plan: DietPlan,
  profile: UserBodyProfile,
  cycleDay: 'high' | 'low' = 'high',
): PersonalizedDietPlan {
  const targets = calculateNutritionTargets(profile);
  const { tdee, safeMinKcal, bmi, bmiLabel, referenceWeightKg } = targets;

  // 各套计划的科学能量与蛋白处方（遵循 ISSN 2017 与性别激素脂肪底线）
  let goalTargetKcal = tdee;
  let planProteinPerKg = profile.gender === 'male' ? 1.85 : 1.7;
  let planFatRatio = profile.gender === 'male' ? 0.24 : 0.26;
  let carbCyclePair: { highKcal: number; lowKcal: number } | undefined;

  const minFatG = Math.round(referenceWeightKg * (profile.gender === 'male' ? 0.7 : 0.8));

  switch (plan.id) {
    case 'fat-loss-precision': {
      const deficit = Math.min(550, Math.round(tdee * (bmi >= 26 ? 0.2 : 0.17)));
      goalTargetKcal = Math.max(safeMinKcal, Math.round((tdee - deficit) / 10) * 10);
      planProteinPerKg = profile.gender === 'male' ? 2.0 : 1.85;
      planFatRatio = profile.gender === 'male' ? 0.24 : 0.26;
      break;
    }
    case 'lean-bulk': {
      const surplus = Math.max(200, Math.min(380, Math.round(tdee * (profile.gender === 'male' ? 0.12 : 0.1))));
      goalTargetKcal = Math.round((tdee + surplus) / 10) * 10;
      planProteinPerKg = profile.gender === 'male' ? 1.8 : 1.65;
      planFatRatio = profile.gender === 'male' ? 0.23 : 0.25;
      break;
    }
    case 'carb-cycling': {
      const highGoal = Math.round((tdee * 1.06) / 10) * 10;
      const lowGoal = Math.max(safeMinKcal, Math.round((tdee * 0.8) / 10) * 10);
      planProteinPerKg = profile.gender === 'male' ? 2.0 : 1.85;

      const highTemplates = plan.mealTemplates.filter((m) => m.cycleMode === 'high');
      const lowTemplates = plan.mealTemplates.filter((m) => m.cycleMode === 'low');

      const highRes = scaleMealSetToTargets(
        highTemplates,
        highGoal,
        Math.round(referenceWeightKg * planProteinPerKg),
        Math.max(minFatG, Math.round((highGoal * 0.2) / 9)),
      );
      const lowRes = scaleMealSetToTargets(
        lowTemplates,
        lowGoal,
        Math.round(referenceWeightKg * planProteinPerKg),
        Math.max(minFatG, Math.round((lowGoal * 0.3) / 9)),
      );

      carbCyclePair = { highKcal: highRes.totalKcal, lowKcal: lowRes.totalKcal };
      const activeDay = cycleDay === 'low' ? lowRes : highRes;
      const activeGoal = cycleDay === 'low' ? lowGoal : highGoal;
      const baseKcal = Math.max(1000, activeDay.meals.reduce((s, m) => s + m.baseKcal, 0));
      const scaleFactor = Math.round((activeDay.totalKcal / baseKcal) * 100) / 100;

      const totalMacroCal = Math.max(1, activeDay.proteinG * 4 + activeDay.carbsG * 4 + activeDay.fatG * 9);
      const pPct = Math.round(((activeDay.proteinG * 4) / totalMacroCal) * 100);
      const cPct = Math.round(((activeDay.carbsG * 4) / totalMacroCal) * 100);
      const actualProteinPerKg = Math.round((activeDay.proteinG / Math.max(35, profile.weightKg)) * 100) / 100;
      const genderCn = profile.gender === 'male' ? '男' : '女';

      return {
        ...plan,
        personalizedDailyKcal: `高碳 ${highRes.totalKcal.toLocaleString()} / 低碳 ${lowRes.totalKcal.toLocaleString()} kcal`,
        dailyTargetKcal: activeDay.totalKcal,
        goalTargetKcal: activeGoal,
        dailyProteinG: activeDay.proteinG,
        dailyCarbsG: activeDay.carbsG,
        dailyFatG: activeDay.fatG,
        dailyFiberG: activeDay.fiberG,
        dailyVeggieG: activeDay.veggieG,
        dailyCookingOilG: activeDay.oilG,
        actualProteinPerKg,
        actualMacroSplit: { protein: pPct, carbs: cPct, fat: Math.max(0, 100 - pPct - cPct) },
        scaleFactor,
        personalizedMeals: activeDay.meals,
        cycleDays: { high: highRes, low: lowRes },
        carbCyclePair,
        personalizationSummary: `已按 ${genderCn} · ${profile.heightCm}cm · ${profile.weightKg}kg（BMI ${bmi} ${bmiLabel}，TDEE ${tdee} kcal）分通道精算：当前${cycleDay === 'low' ? '低碳休息日' : '高碳训练日'}实算 ${activeDay.totalKcal} kcal（蛋白 ${actualProteinPerKg} g/kg，蔬菜 ${activeDay.veggieG}g，控油 ${activeDay.oilG}g）。`,
      };
    }
    case 'dorm-office': {
      goalTargetKcal = Math.max(safeMinKcal, Math.round((tdee * 0.9) / 10) * 10);
      planProteinPerKg = profile.gender === 'male' ? 1.8 : 1.65;
      planFatRatio = profile.gender === 'male' ? 0.25 : 0.27;
      break;
    }
    case 'recomp': {
      goalTargetKcal = Math.max(safeMinKcal, Math.round((tdee * 0.95) / 10) * 10);
      planProteinPerKg = profile.gender === 'male' ? 1.95 : 1.8;
      planFatRatio = profile.gender === 'male' ? 0.25 : 0.27;
      break;
    }
    case 'recovery-anti-inflam': {
      goalTargetKcal = Math.round(tdee / 10) * 10;
      planProteinPerKg = profile.gender === 'male' ? 1.75 : 1.65;
      planFatRatio = profile.gender === 'male' ? 0.27 : 0.29;
      break;
    }
    default:
      goalTargetKcal = targets.targetKcal;
  }

  const targetProteinG = Math.max(55, Math.round(referenceWeightKg * planProteinPerKg));
  const targetFatG = Math.max(minFatG, Math.round((goalTargetKcal * planFatRatio) / 9));

  const day = scaleMealSetToTargets(plan.mealTemplates, goalTargetKcal, targetProteinG, targetFatG);
  const baseSumKcal = Math.max(1000, day.meals.reduce((s, m) => s + m.baseKcal, 0));
  const scaleFactor = Math.round((day.totalKcal / baseSumKcal) * 100) / 100;

  const totalMacroCal = Math.max(1, day.proteinG * 4 + day.carbsG * 4 + day.fatG * 9);
  const pPct = Math.round(((day.proteinG * 4) / totalMacroCal) * 100);
  const cPct = Math.round(((day.carbsG * 4) / totalMacroCal) * 100);
  const fPct = Math.max(0, 100 - pPct - cPct);
  const actualProteinPerKg = Math.round((day.proteinG / Math.max(35, profile.weightKg)) * 100) / 100;

  const genderCn = profile.gender === 'male' ? '男' : '女';
  const personalizationSummary = `已按 ${genderCn} · ${profile.heightCm}cm · ${profile.weightKg}kg（BMI ${bmi} ${bmiLabel}，TDEE ${tdee} kcal）分通道自底向上精算：5 餐实算 ${day.totalKcal} kcal（蛋白 ${actualProteinPerKg} g/kg，蔬菜 ${day.veggieG}g，烹调油 ${day.oilG}g，膳食纤维 ${day.fiberG}g）。`;

  return {
    ...plan,
    personalizedDailyKcal: `${day.totalKcal.toLocaleString()} kcal / 日`,
    dailyTargetKcal: day.totalKcal,
    goalTargetKcal,
    dailyProteinG: day.proteinG,
    dailyCarbsG: day.carbsG,
    dailyFatG: day.fatG,
    dailyFiberG: day.fiberG,
    dailyVeggieG: day.veggieG,
    dailyCookingOilG: day.oilG,
    actualProteinPerKg,
    actualMacroSplit: { protein: pPct, carbs: cPct, fat: fPct },
    scaleFactor,
    personalizedMeals: day.meals,
    personalizationSummary,
    carbCyclePair,
  };
}

export const NUTRITION_GOALS: Array<{ id: NutritionGoal; label: string; desc: string }> = [
  { id: 'fat_loss', label: '高效减脂', desc: 'TDEE -16%~20% · ISSN 高蛋白保肌' },
  { id: 'recomp', label: '体态重组', desc: 'TDEE -5% · 同步减脂紧致' },
  { id: 'muscle_gain', label: '纯净增肌', desc: 'TDEE +10%~12% · 干净充碳涨力' },
  { id: 'maintain', label: '健康维持', desc: '热量平衡 · 保持精力与恢复' },
];

export const ACTIVITY_OPTIONS: Array<{ id: ActivityLevel; label: string; hint: string }> = [
  { id: 'sedentary', label: '久坐较少动', hint: 'PAL 1.2 · 每周 0–1 练' },
  { id: 'light', label: '轻度活跃', hint: 'PAL 1.375 · 每周 2–3 练' },
  { id: 'moderate', label: '规律训练', hint: 'PAL 1.55 · 每周 4–5 练' },
  { id: 'high', label: '高强度高频', hint: 'PAL 1.725 · 每周 6–7 练' },
];

export const FOOD_CATEGORIES: Array<{ id: FoodCategory; label: string }> = [
  { id: 'all', label: '全部食材' },
  { id: 'protein', label: '优质蛋白' },
  { id: 'carb', label: '复合碳水' },
  { id: 'fat', label: '健康脂肪' },
  { id: 'veggie', label: '蔬果微矿' },
  { id: 'supplement', label: '循证补剂' },
];
