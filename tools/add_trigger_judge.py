import io

p = 'src/engine/poseEngine.ts'
s = io.open(p, encoding='utf-8').read()

methods = '''
  /* ------------------------------------------------------------------ */
  /* L2 层：大模型实时判定                                               */
  /* ------------------------------------------------------------------ */

  /**
   * 配置大模型判定。
   *
   * @param cfg 模型配置；传 null 关闭 AI 判定
   */
  setJudgeConfig(cfg: JudgeConfig | null): void {
    this.judgeConfig = cfg;
    if (cfg && this.config && !this.repBuffer) {
      this.repBuffer = new RepBuffer(this.config.id, this.config.name);
    }
    if (!cfg) {
      this.repBuffer = null;
      this.lastJudge = null;
    }
  }

  /** 注册大模型判定结果回调 */
  onJudge(cb: ((r: JudgeResult) => void) | null): void {
    this.judgeCallback = cb;
  }

  /** 最近一次大模型判定 */
  getLastJudge(): JudgeResult | null {
    return this.lastJudge;
  }

  /**
   * 触发一次大模型判定（动作完成时调用）。
   *
   * 异步执行，不阻塞主循环。失败静默降级。
   */
  private triggerJudge(
    repIndex: number,
    ruleViolations: RuleViolation[],
  ): void {
    // 没配置、没缓冲、或上一次还没返回 → 跳过
    if (!this.judgeConfig || !this.repBuffer || this.judgeInFlight) {
      return;
    }
    // 频率控制：一直很干净就降低调用频率，省钱
    if (!this.judgeScheduler.shouldJudge()) {
      this.repBuffer.reset();
      return;
    }
    if (!this.repBuffer.hasEnough()) {
      this.repBuffer.reset();
      return;
    }

    const flags = ruleViolations.map((v) => ({
      ruleId: v.ruleId,
      label: v.label ?? v.ruleId,
      message: v.message,
    }));
    const compressed = this.repBuffer.finish(flags);
    this.repBuffer.reset();

    if (!compressed) {
      return;
    }
    compressed.repIndex = repIndex;

    const focus = this.repBuffer.getFocus();
    const cfg = this.judgeConfig;
    this.judgeInFlight = true;

    // 异步调用，不 await —— 训练主循环不能等网络
    void judgeRep(compressed, focus, cfg)
      .then((result) => {
        this.judgeScheduler.record(result);
        if (!result) {
          return;
        }
        this.lastJudge = result;

        /*
         * 只有模型认为有问题时才播报。
         * 模型说「没问题」但规则报了 —— 相信模型（规则可能误报）。
         */
        if (result.hasIssue && result.issues.length > 0) {
          const first = result.issues[0];
          const text = first.advice || first.detail || result.summary;
          if (text) {
            this.feedback.speak(text, performance.now());
          }
        }

        if (this.judgeCallback) {
          try {
            this.judgeCallback(result);
          } catch (err) {
            console.warn('[PoseEngine] 大模型回调异常', err);
          }
        }
      })
      .catch(() => {
        // 完全静默：AI 挂了不能影响训练
      })
      .finally(() => {
        this.judgeInFlight = false;
      });
  }
'''

last = s.rstrip().rfind('}')
s = s[:last] + methods + s[last:]

# reset() 里也要重置 L2 状态
old_reset = "    this.sway.reset();"
if old_reset in s:
    s = s.replace(
        old_reset,
        old_reset
        + "\n    this.repBuffer?.reset();"
        + "\n    this.judgeScheduler.reset();"
        + "\n    this.lastJudge = null;",
        1,
    )

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('triggerJudge added')
