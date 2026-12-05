import io

p = 'src/engine/poseEngine.ts'
s = io.open(p, encoding='utf-8').read()

# ---- 1) import ----
marker = "import { decideCue, inferFatigue, inferPhase, CueTracker } from './cueSelector';"
assert marker in s
s = s.replace(
    marker,
    marker
    + "\nimport { RepBuffer } from './repAnalyzer';"
    + "\nimport { judgeRep, JudgeScheduler } from './llmJudge';"
    + "\nimport type { JudgeConfig, JudgeResult } from './llmJudge';",
    1,
)

# ---- 2) 字段 ----
field_marker = "  private calibrationEnabled = true;"
assert field_marker in s
s = s.replace(
    field_marker,
    field_marker
    + """

  /*
   * ============ L2 层：大模型实时判定 ============
   *
   * 规则引擎逐帧跑（L1），每次动作完成时把压缩后的轨迹交给大模型（L2）。
   *
   * 为什么必须分层：摄像头 30fps = 每帧 33ms，而大模型一次调用
   * 300-2000ms，慢 10-60 倍，逐帧调用物理上不可能。
   *
   * 每次动作调一次（约 2 秒一次），延迟人感觉不到，
   * 但模型能看到完整轨迹，做语义判断。
   */
  private repBuffer: RepBuffer | null = null;
  private judgeScheduler = new JudgeScheduler();
  private judgeConfig: JudgeConfig | null = null;
  /** 最近一次大模型判定结果 */
  private lastJudge: JudgeResult | null = null;
  /** 大模型判定回调（供 UI 展示） */
  private judgeCallback: ((r: JudgeResult) => void) | null = null;
  /** 是否正在等大模型返回 */
  private judgeInFlight = false;""",
    1,
)

# ---- 3) 每帧推入 buffer（在 processRepFrame 里） ----
old_push = """    const state: RepCounterState = this.repCounter.update(landmarks, now);
    const violations = this.ruleEngine.evaluate(landmarks, state.phase, now);"""
new_push = """    const state: RepCounterState = this.repCounter.update(landmarks, now);
    const violations = this.ruleEngine.evaluate(landmarks, state.phase, now);

    /*
     * 推入轨迹缓冲：给大模型准备数据。
     * 用平滑后的关键点（模型看的是整体趋势，不需要原始噪声）。
     */
    if (this.repBuffer) {
      this.repBuffer.push(landmarks, now);
    }"""
assert old_push in s
s = s.replace(old_push, new_push, 1)

# ---- 4) 动作完成时触发大模型 ----
old_rep = """      /*
       * 节奏判定：只看关节角度永远发现不了「甩上去的」。
       * 一次动作做完才评估一次，且同类问题每轮训练只提一次，
       * 所以不会变成每一下都念的噪音。
       */
      const tempoVerdict = this.tempo?.record(durationMs);
      if (tempoVerdict) {
        this.feedback.speak(tempoVerdict.message, now);
      }
    }"""
new_rep = """      /*
       * 节奏判定：只看关节角度永远发现不了「甩上去的」。
       * 一次动作做完才评估一次，且同类问题每轮训练只提一次，
       * 所以不会变成每一下都念的噪音。
       */
      const tempoVerdict = this.tempo?.record(durationMs);
      if (tempoVerdict) {
        this.feedback.speak(tempoVerdict.message, now);
      }

      /*
       * ============ L2：大模型判定 ============
       *
       * 动作刚完成，把这次轨迹交给大模型做语义判断。
       * 异步执行，不阻塞渲染；结果通过 judgeCallback 推给 UI。
       *
       * 失败静默：没配 key / 超时 / 网络断 → 什么都不做，
       * 规则引擎的结果照常工作。
       */
      this.triggerJudge(state.repCount, record.violations);
    }"""
assert old_rep in s
s = s.replace(old_rep, new_rep, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('L2 hook wired')
