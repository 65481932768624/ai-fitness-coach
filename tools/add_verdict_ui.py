import io
p='src/pages/ResultPage.tsx'
s=io.open(p,encoding='utf-8').read()

old = """          {summary.topIssues.length === 0 ? (
            <p className="mt-5 rounded-card bg-lime-tint px-5 py-4 text-[12.5px] text-[#5E7A25]">
              本次没有明显问题，动作很标准。
            </p>
          ) : ("""

new = """          {/*
            * 归因结论（C 方案）。
            * 不是罗列错误，而是一句话告诉用户「这次主要是哪类问题」，
            * 比看到 8 条零散错误更有指导意义。
            */}
          {summary.errorVerdict ? (
            <p
              className={`mt-5 rounded-card px-5 py-4 text-[12.5px] ${
                summary.categoryBreakdown?.safety
                  ? 'bg-[#FDECEC] text-[#A63A3A]'
                  : 'bg-paper-soft text-ink-600'
              }`}
            >
              {summary.errorVerdict}
            </p>
          ) : null}

          {summary.topIssues.length === 0 ? (
            <p className="mt-5 rounded-card bg-lime-tint px-5 py-4 text-[12.5px] text-[#5E7A25]">
              本次没有明显问题，动作很标准。
            </p>
          ) : ("""

assert old in s
s=s.replace(old,new,1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('verdict UI added')
