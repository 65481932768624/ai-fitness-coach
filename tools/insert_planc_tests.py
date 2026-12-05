import io

suite = io.open('C:/Users/33802/AppData/Local/Temp/planC_suite.txt', encoding='utf-8').read()
p = 'tests/engine.test.ts'
s = io.open(p, encoding='utf-8').read()

anchor = "/* ------------------------------------------------------------------ */\n/* 输出结果"
assert anchor in s, 'anchor not found'
s = s.replace(anchor, suite + anchor, 1)

imports = (
    "import { CalibrationEngine, applyCalibration } from '../src/engine/calibrationEngine';\n"
    "import { categorize, summarize, sortByPriority, CATEGORY_META } from '../src/engine/errorTaxonomy';\n"
    "import type { CategorizedViolation } from '../src/engine/errorTaxonomy';\n"
    "import { decideCue, inferFatigue, inferPhase, CueTracker } from '../src/engine/cueSelector';\n"
)
marker = "import { LandmarkSmoother } from '../src/engine/smoother';"
assert marker in s, 'import marker not found'
s = s.replace(marker, marker + "\n" + imports, 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('T3 inserted')
