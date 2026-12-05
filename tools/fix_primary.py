import io
p='src/engine/repAnalyzer.ts'
s=io.open(p,encoding='utf-8').read()

# primary 改成用「左X」这种实际键名
s=s.replace("""const ANALYSIS_SPECS: Record<string, ExerciseAnalysisSpec> = {
  'barbell-squat': {
    primary: '膝角',""",
"""const ANALYSIS_SPECS: Record<string, ExerciseAnalysisSpec> = {
  'barbell-squat': {
    primary: '左膝角',""",1)
s=s.replace("""  'db-lateral-raise': {
    primary: '左臂外展',""",
"""  'db-lateral-raise': {
    primary: '左臂外展',""",1)

# 加保险：primary 取不到时，自动用第一个角度
old = """    const primaryValues = series.map((s) => s.angles[this.spec.primary] ?? 0);"""
new = """    /*
     * 取主关节角度序列。
     * 保险：如果 spec.primary 键名对不上（写错了或动作配置变了），
     * 退回用第一个角度，避免整段统计变成 0。
     */
    const primaryKey = series[0]?.angles[this.spec.primary] !== undefined
      ? this.spec.primary
      : this.spec.angles[0]?.name;
    const primaryValues = series.map((s) =>
      primaryKey ? (s.angles[primaryKey] ?? 0) : 0,
    );"""
assert old in s
s=s.replace(old,new,1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('primary key fixed')
