import io
p='src/engine/poseEngine.ts'
s=io.open(p,encoding='utf-8').read()
# 补 summarize import
s=s.replace("import { categorize, CATEGORY_META, sortByPriority } from './errorTaxonomy';",
            "import { categorize, CATEGORY_META, sortByPriority, summarize } from './errorTaxonomy';",1)
# 修 null
s=s.replace("    const adjusted = applyCalibration(profile ? this.config.rules : [], profile);",
            "    if (!this.config) {\n      return;\n    }\n    const adjusted = applyCalibration(this.config.rules, profile);",1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('imports fixed')
