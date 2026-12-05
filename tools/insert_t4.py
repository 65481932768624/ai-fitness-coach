import io
suite=io.open('C:/Users/33802/AppData/Local/Temp/t4_suite.txt',encoding='utf-8').read()
p='tests/engine.test.ts'
s=io.open(p,encoding='utf-8').read()
anchor="/* ------------------------------------------------------------------ */\n/* 输出结果"
assert anchor in s
s=s.replace(anchor, suite+anchor, 1)
imports=("import { RepBuffer, serializeRep } from '../src/engine/repAnalyzer';\n"
         "import type { CompressedRep } from '../src/engine/repAnalyzer';\n"
         "import { parseJudgeResult, JudgeScheduler } from '../src/engine/llmJudge';\n")
marker="import { LandmarkSmoother } from '../src/engine/smoother';"
assert marker in s
s=s.replace(marker, marker+"\n"+imports, 1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('T4 inserted')
