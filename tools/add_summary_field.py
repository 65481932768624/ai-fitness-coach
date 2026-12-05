import io
p='src/types/training.ts'
s=io.open(p,encoding='utf-8').read()
old = """  /** 主要问题 Top3 */
  topIssues: Array<{ ruleId: string; label: string; count: number }>;
}"""
new = """  /** 主要问题 Top3 */
  topIssues: Array<{ ruleId: string; label: string; count: number }>;
  /**
   * 归因结论（C 方案）。
   *
   * 不是罗列错误，而是告诉用户「这次主要是哪类问题」。
   * 例：「主要是幅度问题（8 次）」「有 3 次安全风险，先降重量」。
   */
  errorVerdict?: string;
  /** 各错误分类的计数，用于结果页画分类条形图 */
  categoryBreakdown?: Record<string, number>;
}"""
assert old in s
s=s.replace(old,new,1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('SessionSummary extended')
