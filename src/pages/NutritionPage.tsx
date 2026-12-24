/**
 * NutritionPage —— 《态界 · FormEdge》v2.1 个性化动态科学饮食与食材营养百科中心。
 *
 * 重点升级：
 * 1. 【按身高 / 体重 / 性别 / 年龄 / 活动量动态定制食谱份量】
 *    顶部内置轻量身材档案速调条，实时基于 Mifflin-St Jeor + 去脂体重 + 性别安全代谢底线，
 *    自动换算全部 6 套饮食计划的每日热量、宏量克数与每一道菜的食材克重/数量（厨房友好取整），绝不千人一面！
 * 2. 【冰晶瓷白 Aero-Frosted 视觉重构】
 *    Apple 风格浅色分段胶囊 + 天青薄荷液态宏量滑条 + 32 种食材营养占比/维矿/功效展开卡 + 每日饮水打卡。
 */

import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Coffee,
  Droplets,
  Flame,
  Info,
  Search,
  Sliders,
  Zap,
} from 'lucide-react';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { BodyMetricsEditor } from '../components/BodyMetricsEditor';
import { Layout } from '../components/Layout';
import { SlidingTabs } from '../components/SlidingTabs';
import { useToast } from '../components/ToastProvider';
import {
  ACTIVITY_OPTIONS,
  calculateNutritionTargets,
  DIET_PLANS,
  FOOD_CATEGORIES,
  FOOD_DATABASE,
  NUTRITION_GOALS,
  personalizeDietPlan,
  type FoodCategory,
  type UserBodyProfile,
} from '../data/nutritionData';
import { wellnessStore } from '../store/wellnessStore';
import { spawnTapRipple, triggerHaptic } from '../utils/haptics';
import { useBackClose } from '../utils/backStack';

type TabKey = 'plans' | 'foods' | 'calc';

const BADGE_STYLE: Record<'lime' | 'cyan' | 'coral' | 'amber', string> = {
  lime: 'bg-mint/[.12] text-mint border-mint/25',
  cyan: 'bg-azure/[.12] text-azure border-azure/25',
  coral: 'bg-coral/[.12] text-coral border-coral/25',
  amber: 'bg-amber-500/[.12] text-amber-600 border-amber-500/25',
};

export function NutritionPage(): JSX.Element {
  const { showToast } = useToast();
  const [tab, setTab] = useState<TabKey>('plans');
  const [profile, setProfile] = useState<UserBodyProfile>(() => wellnessStore.getBodyProfile());
  const [activePlanId, setActivePlanId] = useState<string>(() => wellnessStore.getActiveDietId());
  const [cycleDay, setCycleDay] = useState<'high' | 'low'>('high');
  const [todayLog, setTodayLog] = useState(() => wellnessStore.getTodayNutrition());
  const [showQuickEditor, setShowQuickEditor] = useState<boolean>(false);

  useBackClose(showQuickEditor, () => setShowQuickEditor(false));

  // 食物营养百科筛选
  const [foodCat, setFoodCat] = useState<FoodCategory>('all');
  const [foodQuery, setFoodQuery] = useState('');
  const [expandedFoodId, setExpandedFoodId] = useState<string | null>('chicken-breast');

  const targets = useMemo(() => calculateNutritionTargets(profile), [profile]);

  // 全部 6 套饮食计划均按当前用户的性别/身高/体重/活动量分通道自底向上动态精算！
  const personalizedPlans = useMemo(
    () => DIET_PLANS.map((plan) => personalizeDietPlan(plan, profile, cycleDay)),
    [profile, cycleDay],
  );

  const activePlan = useMemo(
    () => personalizedPlans.find((p) => p.id === activePlanId) ?? personalizedPlans[0],
    [personalizedPlans, activePlanId],
  );

  const filteredFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    return FOOD_DATABASE.filter((f) => {
      if (foodCat !== 'all' && f.category !== foodCat) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        f.tag.toLowerCase().includes(q) ||
        f.benefits.some((b) => b.toLowerCase().includes(q)) ||
        f.micronutrients.some((m) => m.name.toLowerCase().includes(q))
      );
    });
  }, [foodCat, foodQuery]);

  const updateProfile = (patch: Partial<UserBodyProfile>, toastMsg?: string) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch };
      wellnessStore.saveBodyProfile(next);
      return next;
    });
    if (toastMsg) {
      showToast(toastMsg, 'mint');
    }
  };

  const handleSelectPlan = (id: string, name: string) => {
    triggerHaptic('light');
    setActivePlanId(id);
    wellnessStore.setActiveDietId(id);
    showToast(`已切换：${name}`, 'dark');
  };

  const handleToggleMeal = (slot: string, kcal: number) => {
    const already = todayLog.checkedMeals.includes(slot);
    triggerHaptic(already ? 'light' : 'success');
    const next = wellnessStore.toggleMealCheck(slot);
    setTodayLog(next);
    showToast(
      already ? `已取消 ${slot} 打卡` : `${slot} 已打卡 (+${kcal} kcal)`,
      already ? 'dark' : 'mint',
    );
  };

  const handleAddWater = (delta: number) => {
    triggerHaptic(delta > 0 ? 'success' : 'light');
    const next = wellnessStore.addWater(delta);
    setTodayLog(next);
    showToast(
      delta > 0 ? `已补水 +${delta}ml · 今日 ${next.waterMl}ml` : `已调整饮水 ${next.waterMl}ml`,
      'azure',
    );
  };

  const waterPct = Math.min(100, Math.round((todayLog.waterMl / Math.max(1, targets.waterMl)) * 100));
  const checkedKcal = activePlan.personalizedMeals
    .filter((m) => todayLog.checkedMeals.includes(m.slot))
    .reduce((sum, m) => sum + m.kcal, 0);

  return (
    <Layout>
      <div className="space-y-4">
        {/* ==================== 顶部：个性化身体档案 + 实时热量配比 ==================== */}
        <section className="card-paper relative overflow-hidden bg-hero-scene p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full bg-deep px-2.5 py-0.5 text-[10px] font-semibold text-[#5CF2C4]">
                <Zap size={10} />
                《中国食物成分表》第6版 · ISSN 2017
              </span>
              <h1 className="mt-1.5 text-[20px] font-bold tracking-tight text-ink-900 sm:text-[24px]">
                循证科学饮食与营养引擎
              </h1>
            </div>
            <div className="text-right">
              <div className="text-[10.5px] text-ink-400">你的每日目标热量</div>
              <div className="num bg-aqua-bar bg-clip-text text-[26px] font-bold leading-tight text-transparent">
                <AnimatedNumber value={targets.targetKcal} />
                <span className="ml-0.5 text-[12px] font-semibold text-ink-400">kcal</span>
              </div>
            </div>
          </div>

          {/* 身体参数快速状态条（自由键入 + 滑条 + 加减键，实时重算全部 6 套家常食谱克重！） */}
          <div className="mt-3 rounded-2xl border border-slate-900/[.06] bg-white/95 p-3 shadow-soft">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[12px] font-semibold text-ink-800">
                <span className="rounded-lg bg-azure/[.12] px-2 py-0.5 text-azure">
                  {profile.gender === 'male' ? '男' : '女'}
                </span>
                <span className="num rounded-lg bg-paper-soft px-2 py-0.5">
                  {profile.heightCm} cm
                </span>
                <span className="num rounded-lg bg-paper-soft px-2 py-0.5">
                  {profile.weightKg} kg
                </span>
                <span className="num rounded-lg bg-mint/[.12] px-2 py-0.5 text-mint">
                  BMI {targets.bmi} · {targets.bmiLabel}
                </span>
              </div>
              <button
                type="button"
                aria-expanded={showQuickEditor}
                aria-controls="quick-body-editor"
                onClick={(e) => {
                  spawnTapRipple(e, 'light');
                  triggerHaptic('light');
                  setShowQuickEditor((v) => !v);
                }}
                className="relative inline-flex items-center gap-1 overflow-hidden rounded-full bg-deep px-3 py-1.5 text-[11.5px] font-semibold text-white transition active:scale-95"
              >
                <Sliders size={11} />
                {showQuickEditor ? '收起参数' : '修改身高体重'}
              </button>
            </div>

            <div
              id="quick-body-editor"
              className="accordion-grid"
              data-open={showQuickEditor ? 'true' : 'false'}
              aria-hidden={!showQuickEditor}
              {...(!showQuickEditor ? ({ inert: '' } as Record<string, string>) : {})}
            >
              <div className="accordion-inner">
                <div className="mt-3 border-t border-slate-900/[.06] pt-3">
                  <BodyMetricsEditor
                    profile={profile}
                    onChange={(patch, hint) => updateProfile(patch, hint)}
                    compact
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 三大宏量摘要胶囊（带丝滑滚动数字） */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-white/90 px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(15,28,46,0.05)]">
              <div className="flex items-center justify-between text-[11px] text-ink-400">
                <span>蛋白质</span>
                <span className="num font-semibold text-azure">{targets.proteinPct}%</span>
              </div>
              <div className="mt-0.5 text-[17px] font-bold text-ink-900">
                <AnimatedNumber value={targets.proteinG} suffix="g" />
              </div>
            </div>
            <div className="rounded-2xl bg-white/90 px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(15,28,46,0.05)]">
              <div className="flex items-center justify-between text-[11px] text-ink-400">
                <span>碳水</span>
                <span className="num font-semibold text-mint">{targets.carbsPct}%</span>
              </div>
              <div className="mt-0.5 text-[17px] font-bold text-ink-900">
                <AnimatedNumber value={targets.carbsG} suffix="g" />
              </div>
            </div>
            <div className="rounded-2xl bg-white/90 px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(15,28,46,0.05)]">
              <div className="flex items-center justify-between text-[11px] text-ink-400">
                <span>健康脂肪</span>
                <span className="num font-semibold text-coral">{targets.fatPct}%</span>
              </div>
              <div className="mt-0.5 text-[17px] font-bold text-ink-900">
                <AnimatedNumber value={targets.fatG} suffix="g" />
              </div>
            </div>
          </div>
        </section>

        {/* ==================== Apple 风格弹簧滑动三段切换胶囊 ==================== */}
        <SlidingTabs
          value={tab}
          onChange={setTab}
          options={[
            { key: 'plans', label: '家常饮食计划' },
            { key: 'foods', label: '家常食物百科' },
            { key: 'calc', label: '身材与饮水' },
          ]}
        />

        {/* ==================== TAB 1：按身高体重性别动态换算的 6 套科学饮食计划 ==================== */}
        {tab === 'plans' && (
          <div className="space-y-4">
            {/* 横滑 6 套方案选择卡（每张卡实时显示你的专属热量！） */}
            <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:px-0 lg:grid-cols-3">
              {personalizedPlans.map((plan) => {
                const selected = plan.id === activePlan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={(e) => {
                      spawnTapRipple(e, 'aqua');
                      handleSelectPlan(plan.id, plan.name);
                    }}
                    className={`card-interactive w-[266px] shrink-0 p-4 text-left sm:w-auto ${
                      selected
                        ? 'border-mint-bright/65 bg-white shadow-mintring'
                        : 'border-slate-900/[.06] bg-white/90 shadow-soft hover:border-azure/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${BADGE_STYLE[plan.badgeColor]}`}
                      >
                        {plan.goalTag}
                      </span>
                      <span className="num text-[11px] font-bold text-mint">
                        {selected ? '执行中' : `${plan.scaleFactor.toFixed(2)}× 份量`}
                      </span>
                    </div>
                    <h3 className="mt-2.5 text-[15px] font-bold text-ink-900">{plan.name}</h3>
                    <p className="num mt-1 text-[12.5px] font-semibold text-azure">
                      {plan.personalizedDailyKcal}
                    </p>
                    {/* 液态三大营养占比进度条（按当前体型实算克重真实比例） */}
                    <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-[#E8EFF6]">
                      <div style={{ width: `${plan.actualMacroSplit.protein}%` }} className="bg-azure" />
                      <div style={{ width: `${plan.actualMacroSplit.carbs}%` }} className="bg-mint-bright" />
                      <div style={{ width: `${plan.actualMacroSplit.fat}%` }} className="bg-coral" />
                    </div>
                    <div className="num mt-1.5 flex justify-between text-[10.5px] text-ink-500">
                      <span>蛋 {plan.dailyProteinG}g ({plan.actualMacroSplit.protein}%)</span>
                      <span>碳 {plan.dailyCarbsG}g ({plan.actualMacroSplit.carbs}%)</span>
                      <span>脂 {plan.dailyFatG}g ({plan.actualMacroSplit.fat}%)</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* 当前选中方案的个性化详情与五餐动态克重清单 */}
            <div className="card-paper p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[18px] font-bold text-ink-900">{activePlan.name}</h2>
                  <p className="mt-1 text-[12.5px] text-ink-500">{activePlan.subtitle}</p>
                </div>
                <div className="rounded-2xl border border-mint/30 bg-mint/[.08] px-3.5 py-2 text-right">
                  <div className="text-[10.5px] text-ink-500">今日已打卡</div>
                  <div className="num text-[14.5px] font-bold text-mint">
                    {checkedKcal} / {activePlan.dailyTargetKcal} kcal · {todayLog.checkedMeals.length}/{activePlan.personalizedMeals.length} 餐
                  </div>
                </div>
              </div>

              {/* 专属动态份量解读提示条 */}
              <div className="mt-3.5 flex items-start gap-2 rounded-2xl border border-azure/25 bg-azure/[.07] p-3 text-[12px] leading-relaxed text-ink-800">
                <Zap size={15} className="mt-0.5 shrink-0 text-azure" />
                <span>{activePlan.personalizationSummary}</span>
              </div>

              {/* 碳水循环专属：高碳训练日 / 低碳休息日完整 5 餐一键切换 */}
              {activePlan.cycleDays && (
                <div className="mt-3.5 flex items-center gap-2 rounded-2xl border border-coral/20 bg-coral/[.05] p-2">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setCycleDay('high');
                    }}
                    className={`flex-1 rounded-xl px-3 py-2 text-[12px] font-bold transition ${
                      cycleDay === 'high'
                        ? 'bg-aero-cta text-[#0A1B2E] shadow-soft'
                        : 'text-ink-600 hover:bg-white/70'
                    }`}
                  >
                    高碳训练日（腿/背）· {activePlan.cycleDays.high.totalKcal} kcal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setCycleDay('low');
                    }}
                    className={`flex-1 rounded-xl px-3 py-2 text-[12px] font-bold transition ${
                      cycleDay === 'low'
                        ? 'bg-deep text-[#5CF2C4] shadow-soft'
                        : 'text-ink-600 hover:bg-white/70'
                    }`}
                  >
                    低碳休息日 · {activePlan.cycleDays.low.totalKcal} kcal
                  </button>
                </div>
              )}

              {/* 《中国居民膳食指南(2022)》与 ISSN 2017 当日实算质检看板 */}
              <div className="mt-3.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-900/[.06] bg-paper-soft px-3 py-2">
                  <div className="text-[10.5px] text-ink-400">蛋白密度 (ISSN)</div>
                  <div className="num mt-0.5 text-[13.5px] font-bold text-azure">
                    {activePlan.actualProteinPerKg} g/kg
                  </div>
                </div>
                <div className="rounded-xl border border-slate-900/[.06] bg-paper-soft px-3 py-2">
                  <div className="text-[10.5px] text-ink-400">当日蔬菜 (≥300g)</div>
                  <div className="num mt-0.5 text-[13.5px] font-bold text-mint">
                    {activePlan.dailyVeggieG} g
                  </div>
                </div>
                <div className="rounded-xl border border-slate-900/[.06] bg-paper-soft px-3 py-2">
                  <div className="text-[10.5px] text-ink-400">烹调油 (≤25g)</div>
                  <div className="num mt-0.5 text-[13.5px] font-bold text-ink-800">
                    {activePlan.dailyCookingOilG} g
                  </div>
                </div>
                <div className="rounded-xl border border-slate-900/[.06] bg-paper-soft px-3 py-2">
                  <div className="text-[10.5px] text-ink-400">膳食纤维</div>
                  <div className="num mt-0.5 text-[13.5px] font-bold text-ink-800">
                    {activePlan.dailyFiberG} g
                  </div>
                </div>
              </div>

              {/* 适用人群与核心优势 */}
              <div className="mt-3.5 rounded-2xl bg-paper-soft p-3.5">
                <div className="text-[12px] font-semibold text-ink-800">
                  适用人群：{activePlan.audience}
                </div>
                <ul className="mt-2 space-y-1.5">
                  {activePlan.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2 text-[12px] text-ink-600">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* 五餐动态克重打卡列表 */}
              <div className="mt-4 space-y-3">
                {activePlan.personalizedMeals.map((meal) => {
                  const checked = todayLog.checkedMeals.includes(meal.slot);
                  return (
                    <div
                      key={meal.slot}
                      className={`rounded-2xl border p-3.5 transition-all ${
                        checked
                          ? 'border-mint/45 bg-mint/[.06]'
                          : 'border-slate-900/[.07] bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-deep px-2 py-0.5 text-[11px] font-bold text-[#5CF2C4]">
                              {meal.slot}
                            </span>
                            <span className="num text-[11.5px] text-ink-400">{meal.time}</span>
                          </div>
                          <h4 className="mt-1.5 text-[14.5px] font-bold text-ink-900">
                            {meal.title}
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            spawnTapRipple(e, 'mint');
                            handleToggleMeal(meal.slot, meal.kcal);
                          }}
                          className={`relative inline-flex shrink-0 items-center gap-1 overflow-hidden rounded-full px-3.5 py-1.5 text-[11.5px] font-semibold transition-all duration-200 active:scale-90 ${
                            checked
                              ? 'animate-check-pop bg-aero-cta text-[#0A1B2E] shadow-soft'
                              : 'border border-slate-900/[.09] bg-paper-soft text-ink-600 hover:bg-[#E4ECF5]'
                          }`}
                        >
                          <Check size={12} strokeWidth={2.8} />
                          {checked ? '已打卡' : '打卡'}
                        </button>
                      </div>

                      {/* 精准换算后的食材克重与单品热量明细（逐项可核对） */}
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {meal.ingredients.map((item) => (
                          <span
                            key={`${item.foodId}-${item.label}`}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-900/[.06] bg-paper-soft px-2.5 py-1 text-[12px] font-medium text-ink-800"
                          >
                            <span>{item.displayText}</span>
                            <span className="num text-[10.5px] font-semibold text-ink-400">
                              {item.kcal}kcal
                            </span>
                          </span>
                        ))}
                      </div>

                      {/* 该餐动态宏量数据 */}
                      <div className="num mt-3 flex flex-wrap items-center gap-2 text-[11.5px]">
                        <span className="inline-flex items-center gap-1 font-bold text-ink-900">
                          <Flame size={12} className="text-coral" />
                          {meal.kcal} kcal
                        </span>
                        <span className="rounded-md bg-azure/10 px-2 py-0.5 font-semibold text-azure">
                          蛋白 {meal.proteinG}g
                        </span>
                        <span className="rounded-md bg-mint/10 px-2 py-0.5 font-semibold text-mint">
                          碳水 {meal.carbsG}g
                        </span>
                        <span className="rounded-md bg-coral/10 px-2 py-0.5 font-semibold text-coral">
                          脂肪 {meal.fatG}g
                        </span>
                      </div>

                      <p className="mt-2 text-[11.5px] leading-relaxed text-ink-500">
                        💡 {meal.tip}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-2xl border border-slate-900/[.06] bg-paper-soft p-3.5 text-[12px] leading-relaxed text-ink-600">
                <Info size={15} className="mt-0.5 shrink-0 text-azure" />
                <span>{activePlan.scienceNote}</span>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 2：32 种高频健身食物营养占比与功效百科 ==================== */}
        {tab === 'foods' && (
          <div className="space-y-3.5">
            {/* 搜索框 + 分类胶囊 */}
            <div className="space-y-2.5">
              <div className="relative">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-400"
                />
                <input
                  type="text"
                  value={foodQuery}
                  onChange={(e) => setFoodQuery(e.target.value)}
                  placeholder="搜家常食材或功效（如 鸡腿、猪里脊、鲈鱼、玉米、补铁、控糖）"
                  className="w-full rounded-2xl border border-slate-900/[.07] bg-white py-2.5 pl-10 pr-4 text-[13.5px] text-ink-900 shadow-soft placeholder:text-ink-400 focus:border-azure/50 focus:outline-none"
                />
              </div>

              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-0.5">
                {FOOD_CATEGORIES.map((c) => {
                  const active = foodCat === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setFoodCat(c.id)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition active:scale-95 ${
                        active
                          ? 'bg-aero-cta text-[#0A1B2E] shadow-soft'
                          : 'border border-slate-900/[.07] bg-white text-ink-600 hover:text-ink-900'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between px-1 text-[11.5px] text-ink-400">
              <span>点击任意食材展开营养占比与核心功效</span>
              <span className="num font-semibold text-ink-700">共 {filteredFoods.length} 种精选</span>
            </div>

            {/* 食物营养卡片列表 */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredFoods.map((food) => {
                const open = expandedFoodId === food.id;
                return (
                  <article
                    key={food.id}
                    className={`cv-auto rounded-card border bg-white p-4 shadow-soft transition-all ${
                      open ? 'border-mint-bright/55 shadow-mintring' : 'border-slate-900/[.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setExpandedFoodId(open ? null : food.id);
                      }}
                      className="w-full text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="text-[15px] font-bold text-ink-900">{food.name}</h3>
                            <span className="rounded-full bg-mint/[.12] px-2 py-0.5 text-[10.5px] font-semibold text-mint">
                              {food.tag}
                            </span>
                          </div>
                          <div className="num mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-ink-500">
                            <span className="inline-flex items-center gap-1 font-bold text-ink-900">
                              <Flame size={12} className="text-coral" />
                              {food.kcalPer100g} kcal/100g
                            </span>
                            <span>·</span>
                            <span>{food.stateNote}</span>
                            <span>·</span>
                            <span>{food.gi}</span>
                            {food.fiberG > 0 && (
                              <>
                                <span>·</span>
                                <span>膳食纤维 {food.fiberG}g</span>
                              </>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-400">
                            <span>家常换算：{food.householdUnit}</span>
                            <span>·</span>
                            <span>来源：{food.source}</span>
                          </div>
                        </div>
                        <span
                          className={`mt-0.5 text-ink-400 transition-transform duration-300 ${
                            open ? 'rotate-180 text-azure' : 'rotate-0'
                          }`}
                        >
                          <ChevronDown size={17} />
                        </span>
                      </div>

                      {/* 三大宏量元素供能占比进度条 */}
                      <div className="mt-3">
                        <div className="flex h-2.5 overflow-hidden rounded-full bg-[#E8EFF6]">
                          <div style={{ width: `${food.energyShare.protein}%` }} className="bg-azure" />
                          <div style={{ width: `${food.energyShare.carbs}%` }} className="bg-mint-bright" />
                          <div style={{ width: `${food.energyShare.fat}%` }} className="bg-coral" />
                        </div>
                        <div className="num mt-1.5 flex items-center justify-between text-[11px] font-semibold">
                          <span className="text-azure">
                            蛋白 {food.proteinG}g ({food.energyShare.protein}%)
                          </span>
                          <span className="text-mint">
                            碳水 {food.carbsG}g ({food.energyShare.carbs}%)
                          </span>
                          <span className="text-coral">
                            脂肪 {food.fatG}g ({food.energyShare.fat}%)
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="accordion-grid" data-open={open ? 'true' : 'false'}>
                      <div className="accordion-inner">
                        <div className="mt-3.5 space-y-3 border-t border-slate-900/[.06] pt-3.5">
                          <div>
                            <div className="text-[11.5px] font-bold text-ink-800">关键营养元素亮点</div>
                            <div className="mt-1.5 space-y-1.5">
                              {food.micronutrients.map((m) => (
                                <div
                                  key={m.name}
                                  className="flex items-center justify-between gap-2 rounded-xl bg-paper-soft px-3 py-1.5 text-[11.5px]"
                                >
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-semibold text-azure">{m.name}</span>
                                    <span className="rounded-md bg-azure/[.12] px-1.5 py-0.5 text-[10px] font-semibold text-azure">
                                      {m.level}
                                    </span>
                                  </div>
                                  <span className="text-right text-ink-600">{m.effect}</span>
                                </div>
                              ))}
                            </div>
                          </div>

                          <div>
                            <div className="text-[11.5px] font-bold text-ink-800">核心健身功效</div>
                            <ul className="mt-1.5 space-y-1">
                              {food.benefits.map((b) => (
                                <li key={b} className="flex items-start gap-1.5 text-[12px] text-ink-600">
                                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
                                  <span>{b}</span>
                                </li>
                              ))}
                            </ul>
                          </div>

                          <div className="grid grid-cols-1 gap-2 rounded-2xl bg-paper-soft p-3 text-[11.5px] sm:grid-cols-2">
                            <div>
                              <span className="font-semibold text-azure">最佳时机：</span>
                              <span className="text-ink-700">{food.bestTiming}</span>
                            </div>
                            <div>
                              <span className="font-semibold text-mint">家常做法：</span>
                              <span className="text-ink-700">{food.cookingTip}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* ==================== TAB 3：精准热量仪表盘、身体档案与饮水打卡 ==================== */}
        {tab === 'calc' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* 左卡：圆环仪表盘 + 饮水追踪 */}
            <section className="card-paper p-5">
              <h2 className="text-[15.5px] font-bold text-ink-900">每日营养配比仪表盘</h2>
              <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row">
                <div
                  className="relative flex h-36 w-36 shrink-0 items-center justify-center rounded-full shadow-soft"
                  style={{
                    background: `conic-gradient(#4B8BF5 0% ${targets.proteinPct}%, #3EE8BC ${targets.proteinPct}% ${targets.proteinPct + targets.carbsPct}%, #F45D48 ${targets.proteinPct + targets.carbsPct}% 100%)`,
                  }}
                >
                  <div className="flex h-24 w-24 flex-col items-center justify-center rounded-full bg-white text-center shadow-inner">
                    <span className="num text-[22px] font-bold text-ink-900">{targets.targetKcal}</span>
                    <span className="text-[10px] font-medium text-ink-400">目标 kcal</span>
                  </div>
                </div>

                <div className="w-full space-y-2 text-[12.5px]">
                  <div className="flex justify-between">
                    <span className="text-ink-500">基础代谢 BMR (Mifflin-St Jeor)</span>
                    <span className="num font-bold text-ink-900">{targets.bmr} kcal</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">日常总消耗 TDEE</span>
                    <span className="num font-bold text-ink-900">{targets.tdee} kcal</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">安全代谢底线</span>
                    <span className="num font-bold text-coral">{targets.safeMinKcal} kcal</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">估算去脂体重 / 参考体重</span>
                    <span className="num font-bold text-mint">
                      {targets.leanMassEstKg} / {targets.referenceWeightKg} kg
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">建议膳食纤维</span>
                    <span className="num font-bold text-ink-800">{targets.fiberG} g/日</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-500">建议每日饮水 (膳食指南+出汗)</span>
                    <span className="num font-bold text-azure">{targets.waterMl} ml</span>
                  </div>
                </div>
              </div>

              {/* 液态饮水进度条 */}
              <div className="mt-5 rounded-2xl bg-paper-soft p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[13px] font-bold text-ink-900">
                    <Droplets size={15} className="text-azure" />
                    今日饮水进度
                  </div>
                  <span className="num text-[12.5px] font-bold text-azure">
                    {todayLog.waterMl} / {targets.waterMl} ml ({waterPct}%)
                  </span>
                </div>
                <div className="mt-2.5 h-3 overflow-hidden rounded-full bg-[#DCE6F2] p-0.5">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(5, waterPct)}%`,
                      backgroundImage: 'linear-gradient(90deg, #4B8BF5 0%, #38BDF8 50%, #3EE8BC 100%)',
                    }}
                  />
                </div>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleAddWater(250)}
                    className="flex-1 rounded-xl border border-azure/25 bg-white py-2 text-[12px] font-semibold text-azure shadow-soft transition active:scale-95"
                  >
                    + 250 ml
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddWater(500)}
                    className="flex-1 rounded-xl border border-mint/30 bg-white py-2 text-[12px] font-semibold text-mint shadow-soft transition active:scale-95"
                  >
                    + 500 ml
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddWater(-250)}
                    className="rounded-xl border border-slate-900/[.08] bg-white px-3 py-2 text-[12px] text-ink-500 transition active:scale-95"
                  >
                    -250
                  </button>
                </div>
              </div>
            </section>

            {/* 右卡：完整身体档案表单 */}
            <section className="card-paper p-5">
              <div className="flex items-center gap-2">
                <Coffee size={16} className="text-mint" />
                <h2 className="text-[15.5px] font-bold text-ink-900">定制你的身体档案</h2>
              </div>
              <p className="mt-1 text-[11.5px] text-ink-400">
                修改任意参数后，第一页全部 6 套饮食计划的每餐食材克重都会实时重新计算。
              </p>

              <div className="mt-4 space-y-4">
                <BodyMetricsEditor
                  profile={profile}
                  onChange={(patch, hint) => updateProfile(patch, hint)}
                />

                <div>
                  <div className="mb-1.5 text-[11.5px] font-semibold text-ink-500">核心健身目标</div>
                  <div className="grid grid-cols-2 gap-2">
                    {NUTRITION_GOALS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={(e) => {
                          spawnTapRipple(e, 'aqua');
                          triggerHaptic('light');
                          updateProfile({ goal: g.id }, `已切换目标：${g.label}`);
                        }}
                        className={`relative overflow-hidden rounded-2xl border p-2.5 text-left transition active:scale-[0.97] ${
                          profile.goal === g.id
                            ? 'border-mint-bright/60 bg-mint/[.08] shadow-soft'
                            : 'border-slate-900/[.06] bg-paper-soft'
                        }`}
                      >
                        <div className="text-[12.5px] font-bold text-ink-900">{g.label}</div>
                        <div className="mt-0.5 text-[10.5px] text-ink-400">{g.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 text-[11.5px] font-semibold text-ink-500">每周训练活跃度</div>
                  <div className="grid grid-cols-2 gap-2">
                    {ACTIVITY_OPTIONS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={(e) => {
                          spawnTapRipple(e, 'aqua');
                          triggerHaptic('light');
                          updateProfile({ activity: a.id }, `已切换活跃度：${a.label}`);
                        }}
                        className={`relative overflow-hidden rounded-2xl border p-2.5 text-left transition active:scale-[0.97] ${
                          profile.activity === a.id
                            ? 'border-azure/45 bg-azure/[.08] shadow-soft'
                            : 'border-slate-900/[.06] bg-paper-soft'
                        }`}
                      >
                        <div className="text-[12.5px] font-bold text-ink-900">{a.label}</div>
                        <div className="mt-0.5 text-[10.5px] text-ink-400">{a.hint}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </Layout>
  );
}

export default NutritionPage;
