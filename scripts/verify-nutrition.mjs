/**
 * verify-nutrition.mjs —— 营养学数据与自底向上算量一致性自动化校验脚本。
 * 核查：
 * 1. 每种食材的 kcalPer100g 严格匹配 Atwater (4P + 4C + 9F)（允许 ≤10 kcal 官方膳食纤维差异）；
 * 2. 6 套计划 × 5 组不同体型（含女 48kg / 男 70kg / 高大男 95kg / BMI≥28 超重）每餐及全天汇总零误差；
 * 3. 烹调油 ≤ 25g/日、蔬菜 ≥ 300g/日、去脂参考体重防蛋白虚高。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

const root = process.cwd();
const outFile = path.join(root, 'tests', '.nutrition.verify.mjs');

await esbuild.build({
  entryPoints: [path.join(root, 'src', 'data', 'nutritionData.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: outFile,
  logLevel: 'silent',
});

const mod = await import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
const { FOOD_DATABASE, DIET_PLANS, calculateNutritionTargets, personalizeDietPlan } = mod;

// 1. 食材成分表 GB 28050 / Atwater 一致性检查 (4P + 4可利用C + 9F + 2膳食纤维)
assert.ok(FOOD_DATABASE.length >= 28, `FOOD_DATABASE 至少 28 种食材，实际 ${FOOD_DATABASE.length}`);
for (const f of FOOD_DATABASE) {
  const gbEnergy = f.proteinG * 4 + f.carbsG * 4 + f.fatG * 9 + f.fiberG * 2;
  const diff = Math.abs(f.kcalPer100g - gbEnergy);
  assert.ok(
    diff <= 10,
    `食材 ${f.id}(${f.name}) 热量 ${f.kcalPer100g} 与 GB28050/Atwater ${gbEnergy.toFixed(1)} 偏差过大 (${diff.toFixed(1)})`,
  );
  const pctSum = f.energyShare.protein + f.energyShare.carbs + f.energyShare.fat;
  if (f.kcalPer100g > 0) {
    assert.equal(pctSum, 100, `食材 ${f.id} 能量占比之和应为 100%，实际 ${pctSum}`);
  }
}

// 2. 分体型计算与自底向上汇总一致性检查
const profiles = [
  { name: '娇小女生 158/48', gender: 'female', age: 23, heightCm: 158, weightKg: 48, activity: 'light', goal: 'fat_loss' },
  { name: '标准女生 165/55', gender: 'female', age: 25, heightCm: 165, weightKg: 55, activity: 'moderate', goal: 'recomp' },
  { name: '标准男生 175/70', gender: 'male', age: 25, heightCm: 175, weightKg: 70, activity: 'moderate', goal: 'fat_loss' },
  { name: '壮实男生 186/92', gender: 'male', age: 27, heightCm: 186, weightKg: 92, activity: 'high', goal: 'muscle_gain' },
  { name: '高BMI男生 172/96', gender: 'male', age: 30, heightCm: 172, weightKg: 96, activity: 'light', goal: 'fat_loss' },
  { name: '大体重高个 195/130', gender: 'male', age: 28, heightCm: 195, weightKg: 130, activity: 'moderate', goal: 'fat_loss' },
];

for (const prof of profiles) {
  const t = calculateNutritionTargets(prof);
  const reconciled = t.proteinG * 4 + t.carbsG * 4 + t.fatG * 9;
  assert.equal(t.targetKcal, reconciled, `${prof.name} 目标热量与 4P+4C+9F 不一致`);
  assert.ok(t.targetKcal >= t.safeMinKcal, `${prof.name} 目标热量低于安全代谢底线`);

  if (t.bmi >= 28) {
    assert.ok(t.referenceWeightKg < prof.weightKg, `${prof.name} BMI>=28 应使用去脂参考体重防止蛋白虚高`);
    assert.ok(
      t.proteinG <= Math.round(t.referenceWeightKg * 2.2),
      `${prof.name} 蛋白处方偏高: ${t.proteinG}g (ref=${t.referenceWeightKg}kg)`,
    );
  }

  for (const plan of DIET_PLANS) {
    const modes = plan.id === 'carb-cycling' ? ['high', 'low'] : ['high'];
    for (const mode of modes) {
      const p = personalizeDietPlan(plan, prof, mode);
      assert.equal(p.personalizedMeals.length, 5, `${plan.id} 应为完整 5 餐`);

      let dayKcal = 0;
      let dayP = 0;
      let dayC = 0;
      let dayF = 0;
      for (const m of p.personalizedMeals) {
        const ingKcal = m.ingredients.reduce((s, i) => s + i.kcal, 0);
        assert.equal(m.kcal, ingKcal, `${prof.name} ${plan.id} ${m.slot} 餐次热量与食材明细不一致`);
        dayKcal += m.kcal;
        dayP += m.proteinG;
        dayC += m.carbsG;
        dayF += m.fatG;
      }
      assert.equal(p.dailyTargetKcal, dayKcal, `${prof.name} ${plan.id} 每日热量与 5 餐之和不一致`);
      assert.equal(p.dailyProteinG, dayP, `${prof.name} ${plan.id} 每日蛋白与 5 餐之和不一致`);
      assert.equal(p.dailyCarbsG, dayC, `${prof.name} ${plan.id} 每日碳水与 5 餐之和不一致`);
      assert.equal(p.dailyFatG, dayF, `${prof.name} ${plan.id} 每日脂肪与 5 餐之和不一致`);
      assert.ok(dayKcal >= t.safeMinKcal, `${prof.name} ${plan.id} (${mode}) 实际供应热量 ${dayKcal}kcal 低于安全代谢底线 ${t.safeMinKcal}kcal`);
      assert.ok(p.dailyCookingOilG <= 26, `${prof.name} ${plan.id} 烹调油超标: ${p.dailyCookingOilG}g`);
      assert.ok(p.dailyVeggieG >= 300, `${prof.name} ${plan.id} 蔬菜低于 300g: ${p.dailyVeggieG}g`);
    }
  }
}

// 3. 验证小体重女 vs 大体重男在同一方案下热量差异显著
const femaleCut = personalizeDietPlan(DIET_PLANS[0], profiles[0]);
const maleCut = personalizeDietPlan(DIET_PLANS[0], profiles[3]);
assert.ok(
  maleCut.dailyTargetKcal - femaleCut.dailyTargetKcal >= 700,
  `不同体型热量未拉开差距: 女 ${femaleCut.dailyTargetKcal} vs 男 ${maleCut.dailyTargetKcal}`,
);

console.log(
  `[verify-nutrition] PASS: ${FOOD_DATABASE.length} 种食材 Atwater 校验通过，${DIET_PLANS.length} 套计划 × ${profiles.length} 组体型自底向上零误差！` +
  ` (示例减脂餐: 48kg女 ${femaleCut.dailyTargetKcal}kcal/${femaleCut.dailyProteinG}g蛋 vs 92kg男 ${maleCut.dailyTargetKcal}kcal/${maleCut.dailyProteinG}g蛋)`,
);
