import io
p='src/engine/ruleEngine.ts'
s=io.open(p,encoding='utf-8').read()
getter = '''
  /**
   * 替换规则集（用于应用自校准结果）。
   *
   * 只替换 rules 数组，其余配置（计数、评分）保持不变。
   * 同时清空方向/停留状态，因为区间变了，旧的方向判定已失效。
   */
  setRules(rules: import('../types/exercise').JointRule[]): void {
    this.config = { ...this.config, rules };
    this.resetDirection();
  }
'''
last = s.rstrip().rfind('}')
s = s[:last] + getter + s[last:]
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('setRules added')
