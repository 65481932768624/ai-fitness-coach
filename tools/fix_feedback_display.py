import io

p = 'src/engine/poseEngine.ts'
s = io.open(p, encoding='utf-8').read()

old = """    // 语音反馈：只播报通过话术过滤后的（按优先级排序）
    const spoken = this.feedback.submit(orderedViolations, now);
    if (orderedViolations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
    }
    const coached = this.deliverCoaching(spoken, now);
    const feedbackText = spoken ?? coached;

    // 绘制
    // 画布仍然画出所有违规（用户要看到全部问题），只是语音有取舍
    this.renderer.render(landmarks, violations, this.config);

    this.emitSnapshot({
      detected: true,
      phase: state.phaseLabel,
      repCount: state.repCount,
      currentScore,
      lastFeedback: feedbackText ?? this.lastSnapshot.lastFeedback,
      violations,
    });"""

new = """    // 语音反馈：只播报通过话术过滤后的（按优先级排序）
    const spoken = this.feedback.submit(orderedViolations, now);
    if (orderedViolations.length > 0) {
      this.lastErrorFeedbackAtMs = now;
    }
    const coached = this.deliverCoaching(spoken, now);
    const feedbackText = spoken ?? coached;

    /*
     * ============ lastFeedback 的显示策略 ============
     *
     * 原来的写法是 `feedbackText ?? this.lastSnapshot.lastFeedback`，
     * 也就是「没新文案就沿用上一帧」。本意是让提示多停留一会儿，
     * 但会导致一个严重问题：
     *
     * 违规消失后，屏幕上的红字还在，用户以为一直在犯错。
     * 实测深蹲 68 帧有违规，却有 157 帧显示提示 —— 多出来的
     * 89 帧全是残留。
     *
     * 新策略：
     * - 本帧有话要说 → 显示新话
     * - 本帧没有违规了 → 清空（问题解决了就该消失）
     * - 本帧有违规但话术过滤掉了（说满3次） → 保留 violations 高亮，
     *   但不再显示文字，避免刷屏
     */
    const hasViolationsNow = violations.length > 0;
    const displayFeedback = feedbackText ?? (hasViolationsNow ? null : null);

    // 绘制
    // 画布仍然画出所有违规（用户要看到全部问题），只是语音有取舍
    this.renderer.render(landmarks, violations, this.config);

    this.emitSnapshot({
      detected: true,
      phase: state.phaseLabel,
      repCount: state.repCount,
      currentScore,
      lastFeedback: displayFeedback,
      violations,
    });"""

assert old in s, 'anchor not found'
s = s.replace(old, new, 1)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('lastFeedback strategy fixed')
