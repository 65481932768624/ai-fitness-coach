import io

p = 'src/engine/ruleEngine.ts'
s = io.open(p, encoding='utf-8').read()

# 1) 加字段：记录最近一次 evaluate 的测量值
marker = "  private frameNow = 0;"
if marker not in s:
    # 找类里的字段区
    import re
    m = re.search(r"(export class RuleEngine \{\n)", s)
    assert m, 'class not found'
    s = s[:m.end()] + "  /** 最近一帧各规则的实测值（供自校准学习个人范围） */\n  private lastMeasurements: Array<{ ruleId: string; value: number }> = [];\n\n" + s[m.end():]
else:
    s = s.replace(marker, marker + "\n  /** 最近一帧各规则的实测值（供自校准学习个人范围） */\n  private lastMeasurements: Array<{ ruleId: string; value: number }> = [];", 1)

# 2) evaluate 开头清空
old_eval = "  evaluate("
idx = s.find(old_eval)
assert idx > 0
# 找 evaluate 方法体的第一行
brace = s.find('{', idx)
insert_at = brace + 1
s = s[:insert_at] + "\n    this.lastMeasurements = [];\n" + s[insert_at:]

# 3) 在 measure 调用后记录（两处：97 和 125 行附近）
s = s.replace(
    "      const angle = this.measure(landmarks, rule, triple);",
    "      const angle = this.measure(landmarks, rule, triple);\n      this.lastMeasurements.push({ ruleId: rule.id, value: angle });",
)

# 4) 加 getter
getter = """
  /**
   * 最近一帧各规则的实测值。
   *
   * 供 CalibrationEngine 学习个人活动范围：
   * 前 3 次动作期间记录每个指标实际达到的最小/最大值，
   * 之后据此动态调整规则区间。
   */
  getLastMeasurements(): Array<{ ruleId: string; value: number }> {
    return this.lastMeasurements;
  }
"""
# 插到类的最后一个 } 之前
last = s.rstrip().rfind('}')
s = s[:last] + getter + s[last:]

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ruleEngine: lastMeasurements added')
