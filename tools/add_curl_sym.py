import io
p='src/exercises/refined-5.ts'
s=io.open(p,encoding='utf-8').read()
old = """    // 区间来自实测：躯干倾角 max=15.9°，取 15 作为上限
  },
];"""
new = """    // 区间来自实测：躯干倾角 max=15.9°，取 15 作为上限
  },
  /*
   * ============ 新增：左右手对称（symmetry 类） ============
   *
   * 弯举左右不对称极常见：惯用手举得高、弱侧举不到位。
   * 实测左右肘角最大差值 47°，视觉上很明显。
   *
   * 规则只做粗筛（右肘角超出合理范围），
   * 精细的对称性判断交给大模型 —— 对称需要看时序，
   * 规则只看单帧发现不了「左手先起来右手跟不上」。
   */
  {
    id: 'curl-symmetry',
    label: '左右手对称',
    triple: TRIPLES.RIGHT_ELBOW,
    targetRange: [15, 178],
    messageLow: '右手举得比左手高很多，弱侧先做，强侧只做到一样',
    messageHigh: '右手没举起来，检查是不是弱侧跟不上',
    severity: 'warn',
    weight: 10,
    activePhases: ['moving', 'bottom'],
  },
];"""
assert old in s
s=s.replace(old,new,1)
io.open(p,'w',encoding='utf-8',newline='\n').write(s)
print('curl-symmetry added')
