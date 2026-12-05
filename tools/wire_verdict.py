import io
p='src/engine/poseEngine.ts'
s=io.open(p,encoding='utf-8').read()

# 在 buildSummary 的每个 return 里塞入 errorVerdict
# 找到 buildSummary 里的第一个 return 对象（无 config 的兜底）
old1 = """        avgScore: 0,
        topIssues,
      };"""
new1 = """        avgScore: 0,
        topIssues,
        errorVerdict: this.lastSummary?.verdict,
        categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,
      };"""
if old1 in s:
    s = s.replace(old1, new1, 1)

io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('verdict wired (partial)')
