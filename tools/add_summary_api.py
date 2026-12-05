import io

p = 'src/engine/poseEngine.ts'
s = io.open(p, encoding='utf-8').read()

# 1) 在 buildSummary 里生成归因结论（使用 lastSummary）
old = "    const topIssues = this.buildTopIssues();\n\n    if (!config) {"
new = """    const topIssues = this.buildTopIssues();

    /*
     * 生成归因结论：告诉用户「这次主要是哪类问题」，
     * 而不是罗列 8 条零散的错误。
     */
    this.lastSummary = summarize(
      this.accumulatedViolations.map((v) => {
        const category = categorize(v.ruleId);
        return {
          ruleId: v.ruleId,
          category,
          meta: CATEGORY_META[category],
          message: v.message,
          timestampMs: v.timestampMs,
        };
      }),
    );

    if (!config) {"""
assert old in s
s = s.replace(old, new, 1)

# 2) 提供公开方法让 UI 读取归因结论
getter = """
  /**
   * 本组的归因结论（「这次主要是稳定性问题」）。
   *
   * 由 buildSummary 在结束时生成，UI 可在结果页展示，
   * 比罗列一堆错误更有指导意义。
   */
  getErrorSummary(): import('./errorTaxonomy').ErrorSummary | null {
    return this.lastSummary;
  }

  /**
   * 导出当前校准档案（供持久化保存）。
   * 没有足够数据时返回 null。
   */
  exportCalibrationProfile(): import('./calibrationEngine').CalibrationProfile | null {
    if (!this.config || !this.calibration.canFinalize()) {
      return null;
    }
    return this.calibration.finish(this.config.id, this.config.side === 'right' ? 'right' : 'left');
  }

  /**
   * 导入已保存的校准档案，把规则区间调整到这个人的活动范围。
   * 在 init 之后调用。
   */
  importCalibrationProfile(profile: import('./calibrationEngine').CalibrationProfile | null): void {
    if (!profile || !this.ruleEngine) {
      return;
    }
    const adjusted = applyCalibration(profile ? this.config.rules : [], profile);
    this.ruleEngine.setRules(adjusted);
  }
"""
last = s.rstrip().rfind('}')
s = s[:last] + getter + s[last:]

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('summary + calibration API added')
