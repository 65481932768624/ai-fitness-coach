# -*- coding: utf-8 -*-
"""生成《特殊人群与体态问题健身动作指南》修订版。

不覆盖原文件。新增：
  - 说明（口径、待确认项、如何回填）
  - 指南明细（一行一条，机器可用）
  - 动作映射（105 条：指南名 → 产品动作 ID / 匹配状态 / 类型）
  - 产品覆盖（155 个动作是否被指南引用）
  - 校验-双基准（对 535 清单 / 对产品 155）
并保留三张原表副本。
"""

import json
import re
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill, Border, Side
from openpyxl.utils import get_column_letter

SRC = Path(r'D:/document/特殊人群与体态问题健身动作指南.xlsx')
OUT = Path(r'D:/document/特殊人群与体态问题健身动作指南-修订版.xlsx')
CFG = Path(r'E:/dev-tools/fitness-coach/source-code/docs/data/actions-config.json')

lib = json.loads(CFG.read_text(encoding='utf-8'))
by_name = {a['name']: a for a in lib}

# ---------------------------------------------------------------- 映射表
# 逐条确认：只把「同一动作、不同叫法」判为别名；
# 器械/变式不同的一律标「近似待确认」，不假装等价。
ALIAS = {
    '坐姿器械腿屈伸': ('leg-extension', '别名'),
    '坐姿器械腿弯举': ('seated-leg-curl', '别名'),
    '器械坐姿髋内收': ('hip-adduction-machine', '别名'),
    '单手侧平举': ('single-arm-lateral-raise', '别名'),
    '单手高位下拉': ('hammer-one-arm-pulldown', '别名'),
    '单腿哑铃硬拉': ('single-leg-db-deadlift', '别名'),
    '哑铃上斜飞鸟': ('db-incline-fly', '别名'),
    '哑铃单手划船': ('db-one-arm-row', '别名'),
    '哑铃手腕弯举正手': ('wrist-curl', '别名'),
    '哑铃酒杯深蹲': ('goblet-squat', '别名'),
    '器械划船': ('machine-row', '别名'),
    '坐姿器械提踵': ('seated-calf-raise', '别名'),
    '平板手肘撑': ('plank', '别名'),
    '拉杆坐姿划船': ('seated-close-row', '别名'),
    '杠铃上斜卧推': ('bb-incline-press', '别名'),
    '杠铃传统硬拉': ('deadlift', '别名'),
    '杠铃平板卧推': ('benchpress', '别名'),
    '杠铃臀冲': ('barbell-hip-thrust', '别名'),
    '站姿反握哑铃弯举': ('reverse-curl', '别名'),
    '站姿史密斯提踵': ('standing-calf-raise', '别名'),
    '站姿杠铃推举': ('barbell-overhead-press', '别名'),
    '自重深蹲': ('squat', '别名'),
    '悬垂举腿': ('hanging-leg-raise', '别名'),
    '髋外展': ('hip-abduction-machine', '别名'),
    '山羊挺身': ('back-extension', '别名（另有练臀版）'),
    '宽距杠铃卧推': ('benchpress', '近似待确认'),
    'NEWTECH斜板倒蹬': ('leg-press', '近似待确认'),
    '仰卧举腿': ('floor-leg-raise', '近似待确认'),
    '高平板': ('plank', '近似待确认'),
    '辅助引体向上': ('pullup', '近似待确认'),
    '杠铃直立划船': ('db-upright-row', '近似待确认'),
    '锤式哑铃手腕弯举': ('wrist-curl', '近似待确认'),
}

STRETCH = ('拉伸', '放松', '泡沫轴', '伸展', '猫式', '胸椎旋转', '肩部环绕')
NON_ACTION_KEY = ('踝泵', '支具', '鞋垫', '弹力袜', '助行器', '监测', '服药', '复查',
                  '补液', '休息', '瑜伽', '游泳', '快走', '有氧', '热身')

def norm(name: str) -> str:
    """归一化：去括号内容、去数字与空白，避免同一动作被拆成多条。"""
    n = re.sub(r'[（(].*?[)）]', '', name)
    n = re.sub(r'\s*\d.*$', '', n)
    return n.replace(' ', '').strip()


def classify(name: str):
    """→ (状态, 产品ID, 产品名, 类型)"""
    key = norm(name)
    exact = next((v for k, v in by_name.items() if norm(k) == key), None)
    if exact:
        return ('精确匹配', exact['id'], exact['name'], '训练动作')
    if name in ALIAS or key in ALIAS:
        pid, tag = ALIAS.get(name) or ALIAS[key]
        prod = next((a for a in lib if a['id'] == pid), None)
        return (tag, pid, prod['name'] if prod else '', '训练动作')
    if any(k in name for k in STRETCH):
        return ('非动作', '', '', '拉伸放松')
    if any(k in name for k in NON_ACTION_KEY):
        return ('非动作', '', '', '医疗措施/辅具')
    return ('未实现', '', '', '训练动作')

# ---------------------------------------------------------------- 解析原表
src = openpyxl.load_workbook(SRC, data_only=True)
ws = src['特殊人群健身指南']

def entries(cell):
    if not cell:
        return []
    return [p.strip() for p in str(cell).replace('\n', '·').split('·') if p.strip()]

def split_reason(text):
    """把「动作——原因」拆成 (动作, 原因)"""
    for sep in ('——', '—'):
        if sep in text:
            a, b = text.split(sep, 1)
            return a.strip(), b.strip()
    return text.strip(), ''

rows = []
for r in ws.iter_rows(min_row=4, values_only=True):
    if not r[0]:
        continue
    cat, issue, ban_cell, note_cell, rec_cell = r[:5]
    for p in entries(ban_cell):
        is_aid = p.startswith('※')
        body = p.lstrip('※ ').strip()
        name, why = split_reason(body)
        name = re.sub(r'\s*\(.*$', '', name).strip()
        status, pid, pname, kind = classify(name)
        if is_aid:
            status, kind = '非动作', '医疗措施/辅具'
        rows.append(dict(dir='禁忌', cat=cat, issue=issue, name=name, why=why,
                         status=status, pid=pid, pname=pname, kind=kind, note=note_cell or ''))
    for p in entries(rec_cell):
        is_aid = p.startswith('※')
        body = p.lstrip('※ ').strip()
        name, why = split_reason(body)
        status, pid, pname, kind = classify(name)
        if is_aid:
            status, kind = '非动作', '医疗措施/辅具'
        rows.append(dict(dir='推荐', cat=cat, issue=issue, name=name, why=why,
                         status=status, pid=pid, pname=pname, kind=kind, note=''))

# 禁忌等级：从原文理由里识别「限定条件」，避免一刀切
LIMIT_WORDS = ('轻负荷', '见右列', '大重量', '大负荷', '幅度', '超过', '＞', '>', '小于', '低于',
               '术后早期', '急性期', '疼痛弧', '深蹲叠加', '屈曲', '旋转', '单侧', '长距离',
               '长时间', '反复', '过度', '深度', '跪姿', '过顶', '颈后', '压于', '固定轨迹')
def grade(row):
    if row['dir'] != '禁忌':
        return ''
    if row['kind'] != '训练动作':
        return '—'
    why = row['why']
    if any(w in why for w in LIMIT_WORDS):
        return '限制条件'
    return '绝对禁忌'

for r in rows:
    r['grade'] = grade(r)

# ---------------------------------------------------------------- 映射汇总
mapping = {}
for r in rows:
    if r['kind'] == '医疗措施/辅具':
        continue
    key = norm(r['name'])
    if key not in mapping:
        mapping[key] = dict(name=r['name'], status=r['status'], pid=r['pid'],
                            pname=r['pname'], kind=r['kind'], ban=0, rec=0)
    mapping[key]['ban' if r['dir'] == '禁忌' else 'rec'] += 1
map_rows = sorted(mapping.values(), key=lambda x: (x['status'], -x['ban'], x['name']))

# ---------------------------------------------------------------- 输出
wb = openpyxl.Workbook()
HEAD_FILL = PatternFill('solid', fgColor='1F3B36')
HEAD_FONT = Font(color='FFFFFF', bold=True, size=10)
TITLE_FONT = Font(bold=True, size=14)
THIN = Side(style='thin', color='D9D9D9')
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)


def sheet(title, headers, data, widths, first_col_freeze=True):
    sh = wb.create_sheet(title)
    sh.append(headers)
    for c in range(1, len(headers) + 1):
        cell = sh.cell(row=1, column=c)
        cell.fill = HEAD_FILL
        cell.font = HEAD_FONT
        cell.alignment = Alignment(vertical='center', wrap_text=True)
    for row in data:
        sh.append(row)
    for i, w in enumerate(widths, 1):
        sh.column_dimensions[get_column_letter(i)].width = w
    sh.freeze_panes = 'A2'
    sh.auto_filter.ref = f'A1:{get_column_letter(len(headers))}{sh.max_row}'
    for row in sh.iter_rows(min_row=2, max_row=sh.max_row, max_col=len(headers)):
        for cell in row:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
            cell.border = BORDER
    return sh

# 1 说明
sh = wb.active
sh.title = '说明'
sh.column_dimensions['A'].width = 22
sh.column_dimensions['B'].width = 108
sh['A1'] = '特殊人群与体态问题健身动作指南 · 修订版'
sh['A1'].font = TITLE_FONT
note = [
    ('修订日期', '2026-12-03'),
    ('原文件', '特殊人群与体态问题健身动作指南.xlsx（未改动）'),
    ('为什么要修订', '原表校验的是「练练健身 535 条清单」，而产品实际实现 155 个动作。'
                 '按 155 重算，105 个动作里仅 11 个能精确对上，用户在 App 里搜不到其余名字。'),
    ('新增了什么', '① 每行动作加「产品动作ID / 匹配状态 / 类型」；② 禁忌加「等级」（绝对禁忌 / 限制条件）；'
                '③ 新增动作映射表、产品覆盖表、双基准校验表；④ 明细拆成一行一条，可直接导入。'),
    ('禁忌等级怎么来的', '从原表「——」后的理由里识别限定词（大重量、幅度、术后早期、疼痛弧等）：'
                   '含限定词判「限制条件」，否则判「绝对禁忌」。这是建议值，需医学顾问逐条确认。'),
    ('依据出处', '留空。原表未给出处，不做编造；上线前需补权威指南或文献，答辩与合规都要用。'),
    ('待确认项', '「近似待确认」共 7 条：器械或变式不同（如杠铃直立划船 vs 哑铃提拉），'
              '未按等价处理，需确认是「可直接替代」还是「另立动作」。'),
    ('未实现动作', '44 条：产品暂无此动作，推荐了做不了、禁忌也触发不了。'
               '需决定是「扩充动作库」还是「指南标注暂不支持」。'),
    ('如何回填产品', '用「动作ID」做外键，不要用中文名：中文名会随文案调整而变，ID 不变。'),
]
for i, (k, v) in enumerate(note, start=3):
    sh.cell(row=i, column=1, value=k).font = Font(bold=True)
    sh.cell(row=i, column=2, value=v).alignment = Alignment(wrap_text=True, vertical='top')

# 2 指南明细
detail = [[r['dir'], r['cat'], r['issue'], r['name'], r['pid'], r['pname'], r['status'],
           r['kind'], r['grade'], r['why'], ''] for r in rows]
sheet('指南明细', ['方向', '人群分类', '人群/问题', '动作（原文）', '产品动作ID', '产品动作名',
                '匹配状态', '类型', '禁忌等级（建议）', '原文理由', '依据出处（待补）'],
      detail, [6, 13, 24, 22, 24, 22, 12, 13, 14, 46, 16])

# 3 动作映射
def priority(m):
    if m['status'] in ('未实现', '近似待确认') or m['ban'] >= 5:
        return '高'
    if m['status'] == '精确匹配' or m['status'] == '别名':
        return '中'
    return '低'

mapdata = [[i, m['name'], m['pid'], m['pname'], m['status'], m['kind'],
            m['ban'], m['rec'], priority(m)]
           for i, m in enumerate(map_rows, 1)]
sheet('动作映射', ['序号', '指南动作名', '产品动作ID', '产品动作名', '匹配状态',
                '类型', '被禁次数', '被荐次数', '复核优先级'],
      mapdata, [6, 26, 26, 26, 14, 14, 9, 9, 10])

# 3b 辅具与医疗措施
aids = {}
for r in rows:
    if r['kind'] != '医疗措施/辅具':
        continue
    k = norm(r['name'])
    if k not in aids:
        aids[k] = dict(name=r['name'], n=0, issues=set())
    aids[k]['n'] += 1
    aids[k]['issues'].add(r['issue'])
aid_rows = [[i, a['name'], '辅具装备' if any(w in a['name'] for w in ('鞋', '支具', '弹力袜', '护肘'))
             else '医疗措施/监测', a['n'], '、'.join(sorted(a['issues']))[:80]]
            for i, a in enumerate(sorted(aids.values(), key=lambda x: -x['n']), 1)]
sheet('辅具与医疗措施', ['序号', '名称', '类型', '出现次数', '涉及人群（部分）'],
      aid_rows, [6, 30, 16, 9, 70])

# 4 产品覆盖
used = {m['pid'] for m in map_rows if m['pid']}
cov = []
for a in sorted(lib, key=lambda x: (x['bodyPart'], x['name'])):
    cov.append([a['id'], a['name'], a['bodyPart'], '是' if a['id'] in used else '否',
                '已上线' if a['supported'] else '暂不可用'])
sheet('产品覆盖', ['产品动作ID', '产品动作名', '部位', '指南是否引用', '产品状态'],
      cov, [26, 28, 12, 12, 12])

# 5 双基准校验
from collections import Counter
st = Counter(m['status'] for m in map_rows)
kindc = Counter(m['kind'] for m in map_rows)
base = [
    ['原表口径', '对「练练健身 535 条清单」', '库外 0 条、覆盖率 100%', '成立，但与产品无关'],
    ['产品口径', '对已上线的 155 个动作', f'{len(map_rows)} 个动作中精确命中 {st["精确匹配"]} 个'],
    ['', '', f'别名可映射 {st["别名"] + st.get("别名（另有练臀版）", 0)} 个', '名字不同，需靠 ID 关联'],
    ['', '', f'近似待确认 {st["近似待确认"]} 个', '器械/变式不同，不能直接等价'],
    ['', '', f'产品未实现 {st["未实现"]} 个', '推荐做不了、禁忌触发不了'],
    ['', '', f'非动作（拉伸放松）{st["非动作"]} 个', '已在「动作映射」单列，不进动作库'],
    ['', '', f'辅具与医疗措施 {len(aids)} 个', '已单独成表（医用弹力袜、鞋垫、踝泵、监测要求等）'],
    ['覆盖率', '', f'产品 155 个动作被指南覆盖 {len(used)} 个（{len(used)/len(lib)*100:.0f}%）', '其余动作指南未涉及'],
]
sheet('校验-双基准', ['基准', '比对对象', '结果', '说明'], base, [12, 30, 44, 34])

# 6-8 原表副本
for name in ['特殊人群健身指南', '动作反查', '动作校验']:
    s2 = src[name]
    sh2 = wb.create_sheet(f'原表-{name}'[:31])
    for row in s2.iter_rows(values_only=True):
        sh2.append(list(row))
    sh2.column_dimensions['A'].width = 12
    sh2.column_dimensions['B'].width = 30
    sh2.column_dimensions['C'].width = 46
    sh2.column_dimensions['D'].width = 30
    sh2.column_dimensions['E'].width = 40

# 顺序：说明 → 明细 → 映射 → 覆盖 → 校验 → 原表
order = ['说明', '指南明细', '动作映射', '辅具与医疗措施', '产品覆盖', '校验-双基准',
         '原表-特殊人群健身指南', '原表-动作反查', '原表-动作校验']
wb._sheets = [wb[n] for n in order if n in wb.sheetnames]

wb.save(OUT)
print('saved', OUT)
print('明细行', len(rows), '| 唯一动作', len(map_rows))
print('状态分布', dict(st))
print('类型分布', dict(kindc))
print('产品覆盖', len(used), '/', len(lib))
