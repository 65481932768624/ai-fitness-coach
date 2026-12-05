import io
p='src/engine/repAnalyzer.ts'
s=io.open(p,encoding='utf-8').read()

old = """    // 2. 用主关节角度找关键节点
    const primaryValues = series.map((s) => s.angles[this.spec.primary] ?? 0);
    const minIdx = primaryValues.indexOf(Math.min(...primaryValues));
    const maxIdx = primaryValues.indexOf(Math.max(...primaryValues));

    // 3. 采 5 个相位：起始、25%、极值点、75%、结束
    const n = series.length;
    const pickIdxs = [
      0,
      Math.round(n * 0.25),
      minIdx,
      Math.round(n * 0.75),
      n - 1,
    ];
    const labels = ['起始', '下放中', '极值点', '回程中', '结束'];"""

new = """    /*
     * 2. 找极值点。
     *
     * 注意：主关节角度在不同动作里含义相反 ——
     *   深蹲：膝角越小 = 蹲得越深（找最小值）
     *   弯举：肘角越小 = 举得越高（找最小值）
     *   侧平举：外展角越大 = 抬得越高（找最大值）
     *
     * 用「相对起始值的偏离最大」来找极值，两种方向都对。
     */
    const primaryValues = series.map((s) => s.angles[this.spec.primary] ?? 0);
    const startVal = primaryValues[0];
    let extremeIdx = 0;
    let maxDeviation = 0;
    for (let i = 0; i < primaryValues.length; i += 1) {
      const dev = Math.abs(primaryValues[i] - startVal);
      if (dev > maxDeviation) {
        maxDeviation = dev;
        extremeIdx = i;
      }
    }
    const minIdx = extremeIdx;
    const maxIdx = extremeIdx;

    // 3. 采 5 个相位：起始、极值点前后、结束
    //    用极值点做锚，比固定百分比更能反映真实动作结构
    const n = series.length;
    const pickIdxs = [
      0,
      Math.max(1, Math.round(extremeIdx * 0.5)),
      extremeIdx,
      Math.min(n - 2, Math.round(extremeIdx + (n - 1 - extremeIdx) * 0.5)),
      n - 1,
    ];
    const labels = ['起始', '去程中', '极值点', '回程中', '结束'];"""
assert old in s
s=s.replace(old,new,1)

# 活动范围用真实跨度
s=s.replace("""    const rangeOfMotion = Math.max(...primaryValues) - Math.min(...primaryValues);""",
"""    const rangeOfMotion =
      Math.max(...primaryValues) - Math.min(...primaryValues);""",1)

# 时间取整
s=s.replace("      tMs: series[Math.max(0, Math.min(n - 1, idx))].t,",
            "      tMs: Math.round(series[Math.max(0, Math.min(n - 1, idx))].t),",1)
s=s.replace("    const durationMs = series[n - 1].t - series[0].t;",
            "    const durationMs = Math.round(series[n - 1].t - series[0].t);",1)

io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('repAnalyzer fixed')
