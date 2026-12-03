# -*- coding: utf-8 -*-
"""指南 → 前端 JSON（src/data/contraindications.ts 的数据源）。

原则：
- 只用「有产品 actionId」的条目做「可做/需避开」判定，未实现的动作单独标注；
- 同一动作被多个人群判禁忌时合并，保留每条理由；
- 禁忌等级：绝对禁忌 / 限制条件 / 需监护。
"""
import json, re
from pathlib import Path
import openpyxl

GUIDE = Path(r'D:/document/特殊人群与体态问题健身动作指南-修订版.xlsx')
CFG = Path(r'E:/dev-tools/fitness-coach/source-code/docs/data/actions-config.json')
OUT = Path(r'E:/dev-tools/fitness-coach/source-code/src/data/contraindications.json')

lib = {a['id']: a for a in json.loads(CFG.read_text(encoding='utf-8'))}
wb = openpyxl.load_workbook(GUIDE, data_only=True)
ws = wb['指南明细']

def norm(s):
    return re.sub(r'\s+', '', str(s or '')).strip()

issues = {}   # 人群/问题 -> 元信息
bans = {}     # (issue, actionId) -> record
recs = {}     # issue -> [actionId]
missing = {}  # issue -> [原文名]（产品没有）

for r in ws.iter_rows(min_row=2, values_only=True):
    direction, cat, issue, name, pid, pname, status, kind, grade, why, _ = r[:11]
    if not issue:
        continue
    cat = (cat or '').strip()
    lim = (limit or '') if False else ''
    issues.setdefault(issue, {'issue': issue, 'category': cat, 'bans': 0, 'recs': 0})
    if direction == '禁忌':
        issues[issue]['bans'] += 1
        if pid and pid in lib:
            key = (issue, pid)
            if key not in bans:
                bans[key] = {'issue': issue, 'actionId': pid, 'actionName': lib[pid]['name'],
                             'grade': grade or '绝对禁忌', 'reasons': []}
            if why:
                bans[key]['reasons'].append(norm(why))
        elif kind == '训练动作':
            missing.setdefault(issue, []).append(name)
    elif direction == '推荐':
        issues[issue]['recs'] += 1
        if pid and pid in lib:
            recs.setdefault(issue, [])
            if pid not in recs[issue]:
                recs[issue].append(pid)
        elif kind == '训练动作':
            missing.setdefault(issue, []).append(name)

# 推荐的「替代做法」：从限制条件类禁忌里提取（同一动作有多个等级时以限制为准）
out = {}
for issue, meta in issues.items():
    bl = [b for (i, _), b in bans.items() if i == issue]
    # 动作同时被判绝对禁忌与限制条件时，取更轻的「限制条件」，并在理由里保留双方
    merged = {}
    for b in bl:
        cur = merged.get(b['actionId'])
        if not cur:
            merged[b['actionId']] = b
        else:
            if b['grade'] == '限制条件':
                cur['grade'] = '限制条件'
            cur['reasons'] = list(dict.fromkeys(cur['reasons'] + b['reasons']))
    out[issue] = {
        'issue': issue,
        'category': meta['category'],
        'banActions': sorted(merged.values(), key=lambda x: (x['grade'] != '绝对禁忌', x['actionName'])),
        'recActions': [{'actionId': a, 'actionName': lib[a]['name']} for a in recs.get(issue, [])],
        'missingActions': sorted(set(missing.get(issue, []))),
    }

payload = {
    'generatedFrom': '特殊人群与体态问题健身动作指南-修订版.xlsx',
    'totalIssues': len(out),
    'categories': sorted({v['category'] for v in out.values() if v['category']}),
    'issues': list(out.values()),
    'allActionIds': sorted(lib.keys()),
}
OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding='utf-8')
print('issues', len(out), '| 有禁忌动作的', sum(1 for v in out.values() if v['banActions']))
print('类别', payload['categories'])
print('总禁忌条', sum(len(v['banActions']) for v in out.values()),
      '| 总推荐条', sum(len(v['recActions']) for v in out.values()))
print('缺动作条目', sum(len(v['missingActions']) for v in out.values()))
