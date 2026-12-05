import io

p = 'src/engine/poseEngine.ts'
s = io.open(p, encoding='utf-8').read()

# ---- 1) import ----
marker = "import { ShrugMonitor } from './shrugMonitor';"
assert marker in s
s = s.replace(
    marker,
    marker
    + "\nimport { CalibrationEngine, applyCalibration } from './calibrationEngine';"
    + "\nimport { categorize, CATEGORY_META, sortByPriority } from './errorTaxonomy';"
    + "\nimport { decideCue, inferFatigue, inferPhase, CueTracker } from './cueSelector';"
    + "\nimport type { CategorizedViolation } from './errorTaxonomy';",
    1,
)

# ---- 2) 字段 ----
field_marker = "  private pendingPostureViolations: RuleViolation[] = [];"
assert field_marker in s
s = s.replace(
    field_marker,
    field_marker
    + """

  /*
   * ============ C 方案：自校准 / 分类 / 话术 ============
   *
   * calibration：前 3 次动作学习个人活动范围，之后动态调整幅度类区间。
   *              校准期内不报幅度类错误，避免新手第一下就被骂。
   * cueTracker： 追踪每个错误说过几次、连续犯几次，用于话术选择。
   * lastSummary：本组结束时的归因结论（「你这次主要是稳定性问题」）。
   */
  private calibration = new CalibrationEngine();
  private readonly cueTracker = new CueTracker();
  private lastSummary: import('./errorTaxonomy').ErrorSummary | null = null;
  /** 是否启用自校准（可由设置关闭） */
  private calibrationEnabled = true;""",
    1,
)

# ---- 3) 在 evaluate 之后做分类与话术过滤 ----
old = """    if (this.pendingPostureViolations.length > 0) {
      violations.push(...this.pendingPostureViolations);
      this.pendingPostureViolations = [];
    }

    // 累计本次 rep 的违规（去重：每规则每 rep 只记一次）"""
new = """    if (this.pendingPostureViolations.length > 0) {
      violations.push(...this.pendingPostureViolations);
      this.pendingPostureViolations = [];
    }

    /*
     * ============ C 方案：分类 + 校准抑制 + 话术过滤 ============
     *
     * 顺序很重要：
     * 1. 先分类（每条违规归入七类之一）
     * 2. 校准期内抑制幅度类（新手第一下不该被骂）
     * 3. 话术过滤（同一错误说满 3 次就闭嘴，热身期只说安全类）
     * 4. 按优先级排序（安全永远先说）
     */
    const categorized: CategorizedViolation[] = violations.map((v) => {
      const category = categorize(v.ruleId);
      return {
        ruleId: v.ruleId,
        category,
        meta: CATEGORY_META[category],
        message: v.message,
        timestampMs: v.timestampMs,
      };
    });

    // 校准期内抑制幅度类提示
    let speakable = categorized;
    if (this.calibrationEnabled && this.calibration.isCalibrating()) {
      speakable = speakable.filter((v) => v.category !== 'range' && v.category !== 'symmetry');
    }

    // 话术过滤：决定这一刻哪些错误还值得说
    const cueCtx = this.cueTracker.observe(speakable.map((v) => v.ruleId));
    const phase = inferPhase(state.repCount, this.config.targetReps ?? 0);
    const fatigue = inferFatigue(
      state.repCount,
      this.config.targetReps ?? 0,
      this.currentRepViolations.length,
      Math.max(1, state.repCount),
    );
    speakable = speakable.filter((v) => {
      const info = cueCtx.get(v.ruleId);
      const decision = decideCue({
        repIndex: state.repCount,
        totalReps: this.config.targetReps ?? 0,
        timesSaid: info?.timesSaid ?? 0,
        consecutiveCount: info?.consecutiveCount ?? 1,
        fatigue,
        phase,
        category: v.category,
      });
      if (decision.shouldSpeak) {
        this.cueTracker.markSaid(v.ruleId);
      }
      return decision.shouldSpeak;
    });

    // 按优先级排序：安全类永远排最前，决定先说什么
    const ordered = sortByPriority(speakable);
    const orderedViolations: RuleViolation[] = ordered
      .map((c) => violations.find((v) => v.ruleId === c.ruleId))
      .filter((v): v is RuleViolation => v !== undefined);

    // 累计本次 rep 的违规（去重：每规则每 rep 只记一次）"""
assert old in s
s = s.replace(old, new, 1)

# ---- 4) 用 orderedViolations 替换后续使用 ----
old2 = """    // 语音反馈
    const spoken = this.feedback.submit(violations, now);
    if (violations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
    }"""
new2 = """    // 语音反馈：只播报通过话术过滤后的（按优先级排序）
    const spoken = this.feedback.submit(orderedViolations, now);
    if (orderedViolations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
    }"""
assert old2 in s
s = s.replace(old2, new2, 1)

# ---- 5) render 和 snapshot 用原始 violations（画布要标出所有问题） ----
old3 = """    this.renderer.render(landmarks, violations, this.config);"""
new3 = """    // 画布仍然画出所有违规（用户要看到全部问题），只是语音有取舍
    this.renderer.render(landmarks, violations, this.config);"""
assert old3 in s
s = s.replace(old3, new3, 1)

# ---- 6) rep 完成时喂校准器 ----
old4 = """      this.repRecords.push(record);
      this.accumulatedViolations.push(...this.currentRepViolations);
      this.currentRepViolations = [];
      this.lastRepEndMs = now;"""
new4 = """      this.repRecords.push(record);
      this.accumulatedViolations.push(...this.currentRepViolations);
      this.currentRepViolations = [];
      this.lastRepEndMs = now;

      /*
       * 喂校准器：把这次动作里各规则的实际测量值记下来。
       * 校准器只用这些值学习个人活动范围，不参与判定。
       */
      if (this.calibrationEnabled) {
        this.calibration.countRep();
        for (const v of this.ruleEngine.getLastMeasurements()) {
          this.calibration.observe(v.ruleId, v.value);
        }
      }"""
assert old4 in s
s = s.replace(old4, new4, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('poseEngine integrated')
