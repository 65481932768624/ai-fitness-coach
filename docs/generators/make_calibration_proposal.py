# -*- coding: utf-8 -*-
"""把标定结果转成「建议区间」提案，供人工审核后应用到配置。

不自动改配置：演示窗口是示范模型，不是真人用户样本；直接采用会
把区间放宽到示范的极限幅度，真人训练时反而更容易误报。
"""
import json, collections
from pathlib import Path

CAL = Path(r'E:/dev-tools/fitness-coach/reports/calibration/demo-calibration.json')
CFG = Path(r'E:/dev-tools/fitness-coach/source-code/docs/data/actions-config.json')
OUT = Path(r'E:/dev-tools/fitness-coach/reports/calibration/proposals.json')

cal = json.loads(CAL.read_text(encoding='utf-8'))
cfg = {a['id']: a for a in json.loads(CFG.read_text(encoding='utf-8'))}

def suggest(rule, st):
    lo, hi = rule['range']
    metric = rule.get('metric', 'angle')
    if not st:
        return None
    if metric == 'hDist':
        return [lo, min(hi, max(3, round(st['p90'] + 1)))], 'hDist 按 p90 收紧上限'
    if metric == 'vAngle':
        return [max(0, round(st['p10'] - 3)), round(st['p90'] + 3)], 'vAngle 按 p10/p90 重定带宽'
    if lo >= 130:
        # 顶端：用 p95 附近作上限，保留下限
        new_hi = min(180, max(lo + 5, round(st['max'] + 2)))
        return [lo, new_hi], '顶端按实测最大抬高上限'
    if hi <= 110:
        # 底端：用实测最小，但保留 8 度余量避免贴着极限
        new_lo = max(0, min(hi - 5, round(st['min'] + 8)))
        return [new_lo, hi], '底端按实测最小下移下限'
    return [lo, hi], '区间型无强证据，保持'

# 低置信度：检测率不足，或动作本身在当前机位测不准
LOW_CONF_FAMILY = {'abduction', 'adduction'}
MIN_RATE = 0.55

rows = []
skipped = []
for a in cal:
    if not a.get('actionId'):
        continue
    if a.get('detectRate', 0) < MIN_RATE or a.get('family') in LOW_CONF_FAMILY:
        skipped.append({'actionId': a['actionId'], 'actionName': a['actionName'],
                        'reason': f"检测率 {a.get('detectRate')} / 族 {a.get('family')}"})
        continue
    aid = a['actionId']
    rules = {r['id']: r for r in cfg.get(aid, {}).get('rules', [])}
    for rr in a['rules']:
        rule = rules.get(rr['ruleId'])
        if not rule:
            continue
        s = suggest(rule, rr['stats'])
        if not s:
            continue
        new, why = s
        if list(new) != list(rule['range']):
            rows.append({
                'actionId': aid, 'actionName': a['actionName'],
                'ruleId': rr['ruleId'], 'label': rr['label'],
                'configured': rule['range'], 'proposed': new,
                'verdict': rr['verdict'], 'reason': why,
                'stats': rr['stats'],
            })

OUT.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')

print('低置信度跳过动作', len(skipped))
for x in skipped[:8]:
    print('  -', x['actionName'], x['reason'])
print('建议调整规则数', len(rows), '/ 有变更')
c = collections.Counter(r['verdict'] for r in rows)
for k, v in c.most_common():
    print(' ', k, v)
print('->', OUT)
