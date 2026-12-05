import io
p='src/engine/poseEngine.ts'
lines=io.open(p,encoding='utf-8').read().split('\n')
# 在 827 和 849 行（1-based）的 topIssues, 之后插入字段
insert = """        errorVerdict: this.lastSummary?.verdict,
        categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,"""
for ln in [849, 827]:
    idx = ln - 1
    if 'topIssues,' in lines[idx] and 'errorVerdict' not in lines[idx+1]:
        indent = '      ' if ln == 849 else '        '
        block = [indent + 'errorVerdict: this.lastSummary?.verdict,',
                 indent + 'categoryBreakdown: this.lastSummary?.byCategory as unknown as Record<string, number>,']
        lines[idx+1:idx+1] = block
io.open(p,'w',encoding='utf-8',newline='\n').write('\n'.join(lines))
print('all branches wired')
