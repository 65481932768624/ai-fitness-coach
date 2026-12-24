/**
 * HomePage —— 《态界 · FormEdge》v2.1 冰晶瓷白运动仪表盘首页。
 *
 * 融合参考图的 Aero-Frosted Light Aesthetic 与自研运动科学增强：
 * 1. 顶部问候 + 标志性三环同心圆进度表（动作精校均分 / 饮食打卡 / 饮水达成），一眼掌控全天状态；
 * 2. 平滑贝塞尔姿态表现趋势曲线卡 + 深海墨蓝峰值浮窗气泡（参考 Performance Insights）；
 * 3. 液态天青薄荷饮水进度条，首页一键 +250ml / +500ml 零跳转记录；
 * 4. 薄荷-天青发光人体肌群恢复热力图（点击任意肌群直跳对应动作库），零割裂融入瓷白画布；
 * 5. 无缝纯白 3D 解剖动作精选横滑卡 + 标志性天青薄荷液态渐变「开始 AI 训练」主按钮。
 */

import { useMemo, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Coffee,
  Droplets,
  Play,
  Plus,
  ShieldAlert,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { ExerciseAnatomicalIllustration } from '../components/ExerciseAnatomicalIllustration';
import { Layout } from '../components/Layout';
import { useToast } from '../components/ToastProvider';
import { calculateNutritionTargets } from '../data/nutritionData';
import { EXERCISE_LIST } from '../exercises';
import { trainingStore } from '../store/trainingStore';
import { wellnessStore, type MuscleRecoveryItem } from '../store/wellnessStore';
import { getExerciseMedia } from '../utils/exerciseMedia';
import { spawnTapRipple, triggerHaptic } from '../utils/haptics';

const FEATURED_IDS = [
  'db-curl',
  'db-lateral-raise',
  'benchpress',
  'barbell-squat',
  'wide-pulldown',
  'preacher-curl',
];

function getGreeting(): { text: string; dateStr: string } {
  const now = new Date();
  const h = now.getHours();
  const text = h < 6 ? '夜深了，注意修复' : h < 12 ? '早安，开启精准训练' : h < 18 ? '午安，保持训练节奏' : '晚上好，精准矫正开练';
  const weeks = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dateStr = `${now.getMonth() + 1}月${now.getDate()}日 · ${weeks[now.getDay()]}`;
  return { text, dateStr };
}

/** 标志性三环同心圆进度组件（Mint / Sky / Azure） */
function ConcentricRings({
  outerPct,
  midPct,
  innerPct,
  centerPct,
}: {
  outerPct: number;
  midPct: number;
  innerPct: number;
  centerPct: number;
}): JSX.Element {
  const ring = (r: number, pct: number, gradId: string) => {
    const c = 2 * Math.PI * r;
    const clamped = Math.max(4, Math.min(100, pct));
    const offset = c * (1 - clamped / 100);
    return (
      <>
        <circle cx="96" cy="96" r={r} fill="none" stroke="#E7EEF6" strokeWidth="13" />
        <circle
          cx="96"
          cy="96"
          r={r}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth="13"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform="rotate(-90 96 96)"
          className="transition-all duration-500"
        />
      </>
    );
  };

  return (
    <div className="relative mx-auto flex h-[192px] w-[192px] items-center justify-center">
      <svg viewBox="0 0 192 192" className="h-full w-full drop-shadow-[0_6px_16px_rgba(56,189,248,0.16)]">
        <defs>
          <linearGradient id="ringMint" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#3EE8BC" />
            <stop offset="100%" stopColor="#14C99E" />
          </linearGradient>
          <linearGradient id="ringSky" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#58D0FF" />
            <stop offset="100%" stopColor="#26A9F0" />
          </linearGradient>
          <linearGradient id="ringAzure" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6AA5FF" />
            <stop offset="100%" stopColor="#4B8BF5" />
          </linearGradient>
        </defs>
        {ring(80, outerPct, 'ringMint')}
        {ring(62, midPct, 'ringSky')}
        {ring(44, innerPct, 'ringAzure')}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-[32px] font-bold leading-none tracking-tight text-ink-900">
          <AnimatedNumber value={centerPct} suffix="%" />
        </span>
        <span className="mt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-400">
          今日完成度
        </span>
      </div>
    </div>
  );
}

/** 平滑贝塞尔姿态表现趋势卡（支持点选任意一天，深海墨蓝气泡平滑弹簧滑移） */
function PerformanceCurveCard({
  avgScore,
  totalReps,
  sessionsCount,
}: {
  avgScore: number;
  totalReps: number;
  sessionsCount: number;
}): JSX.Element {
  const [selectedIdx, setSelectedIdx] = useState<number>(4);
  const peak = avgScore > 0 ? Math.min(99, avgScore + 2) : 92;
  const pts = avgScore > 0
    ? [Math.max(66, avgScore - 14), Math.max(70, avgScore - 9), Math.max(72, avgScore - 11), Math.max(76, avgScore - 4), peak, Math.max(74, avgScore - 5), avgScore]
    : [76, 82, 79, 86, 92, 88, 90];
  const days = ['周一', '周二', '周三', '周四', '周五', '周六', '今日'];

  const W = 312;
  const H = 96;
  const padX = 14;
  const minV = 58;
  const maxV = 102;
  const coords = pts.map((v, i) => ({
    x: padX + (i * (W - padX * 2)) / (pts.length - 1),
    y: H - 14 - ((v - minV) / (maxV - minV)) * (H - 26),
    v,
  }));

  let dPath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const cx = (p0.x + p1.x) / 2;
    dPath += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  const areaPath = `${dPath} L ${coords[coords.length - 1].x} ${H} L ${coords[0].x} ${H} Z`;
  const activePt = coords[selectedIdx] ?? coords[4];
  const pillX = Math.max(4, Math.min(W - 68, activePt.x - 32));
  const pillY = Math.max(2, activePt.y - 32);

  return (
    <section className="card-paper p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <TrendingUp size={15} className="text-azure" strokeWidth={2.4} />
            <h2 className="text-[14.5px] font-bold text-ink-900">姿态标准度趋势</h2>
          </div>
          <p className="mt-0.5 text-[11.5px] text-ink-400">
            {sessionsCount > 0
              ? `已累计 ${totalReps} 次规范动作 · 点击节点查看每日均分`
              : '点击曲线上任意节点可交互预览每日标准度'}
          </p>
        </div>
        <span className="rounded-full bg-mint/[.12] px-2.5 py-1 text-[11px] font-semibold text-mint">
          {days[selectedIdx]} · {activePt.v}分
        </span>
      </div>

      <div className="relative mt-3">
        <svg viewBox={`0 0 ${W} ${H + 22}`} className="w-full overflow-visible select-none">
          <defs>
            <linearGradient id="curveStroke" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#3EE8BC" />
              <stop offset="55%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#4B8BF5" />
            </linearGradient>
            <linearGradient id="curveFill" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#3EE8BC" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {[22, 50, 78].map((gy) => (
            <line key={gy} x1={padX} y1={gy} x2={W - padX} y2={gy} stroke="#E8EFF7" strokeWidth="1" />
          ))}
          <path d={areaPath} fill="url(#curveFill)" />
          <path d={dPath} fill="none" stroke="url(#curveStroke)" strokeWidth="3.2" strokeLinecap="round" />

          {/* 动态滑移虚线与聚焦空心点 */}
          <line
            x1={activePt.x}
            y1={activePt.y + 6}
            x2={activePt.x}
            y2={H - 4}
            stroke="#94A3B8"
            strokeWidth="1.2"
            strokeDasharray="3 3"
            style={{ transition: 'all 280ms cubic-bezier(0.34, 1.38, 0.64, 1)' }}
          />
          <circle
            cx={activePt.x}
            cy={activePt.y}
            r="11"
            fill="#38BDF8"
            opacity="0.16"
            style={{ transition: 'all 280ms cubic-bezier(0.34, 1.38, 0.64, 1)' }}
          />
          <circle
            cx={activePt.x}
            cy={activePt.y}
            r="6.2"
            fill="#FFFFFF"
            stroke="#38BDF8"
            strokeWidth="3"
            style={{ transition: 'all 280ms cubic-bezier(0.34, 1.38, 0.64, 1)' }}
          />

          {/* 深海墨蓝交互浮窗气泡 */}
          <g
            style={{
              transform: `translate(${pillX}px, ${pillY}px)`,
              transition: 'transform 280ms cubic-bezier(0.34, 1.38, 0.64, 1)',
            }}
          >
            <rect width="64" height="22" rx="11" fill="#122134" />
            <text x="32" y="14.5" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" fontWeight="700">
              {activePt.v} 分
            </text>
          </g>

          {/* 透明扩大热区：手指点选任意一天即切换 */}
          {coords.map((pt, i) => (
            <g
              key={days[i]}
              className="cursor-pointer"
              onClick={() => {
                triggerHaptic('light');
                setSelectedIdx(i);
              }}
            >
              <circle cx={pt.x} cy={pt.y} r="15" fill="transparent" />
              {i !== selectedIdx && (
                <circle cx={pt.x} cy={pt.y} r="3" fill="#FFFFFF" stroke="#62B8FF" strokeWidth="1.8" />
              )}
              <text
                x={pt.x}
                y={H + 15}
                textAnchor="middle"
                fill={i === selectedIdx ? '#0F1C2E' : '#8195AD'}
                fontSize="10"
                fontWeight={i === selectedIdx ? '700' : '400'}
              >
                {days[i]}
              </text>
            </g>
          ))}
        </svg>
      </div>
    </section>
  );
}

/** 薄荷-天青发光人体肌群恢复图（支持点选先高亮查看状态，再一键进入对应肌群训练！） */
function MuscleRecoveryAnatomy({
  items,
  onSelectPart,
}: {
  items: MuscleRecoveryItem[];
  onSelectPart: (part: MuscleRecoveryItem['part']) => void;
}): JSX.Element {
  const [focusedPart, setFocusedPart] = useState<MuscleRecoveryItem['part']>(items[0]?.part ?? 'chest');
  const byPart = Object.fromEntries(items.map((x) => [x.part, x])) as Record<
    MuscleRecoveryItem['part'],
    MuscleRecoveryItem
  >;
  const activeItem = byPart[focusedPart] ?? items[0];

  const fillOf = (part: MuscleRecoveryItem['part']) => {
    const it = byPart[part];
    if (!it || it.status === 'fresh') return 'url(#mFresh)';
    if (it.status === 'recovering') return 'url(#mRec)';
    return 'url(#mFatigued)';
  };

  const selectZone = (part: MuscleRecoveryItem['part']) => {
    triggerHaptic('light');
    setFocusedPart(part);
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[126px_1fr] items-center gap-3 sm:grid-cols-[150px_1fr]">
        <div className="flex flex-col items-center rounded-2xl bg-[#F5F9FC] py-3">
          <svg viewBox="0 0 120 190" className="h-[156px] w-[108px]">
            <defs>
              <linearGradient id="mFresh" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#46EFC3" />
                <stop offset="100%" stopColor="#38BDF8" />
              </linearGradient>
              <linearGradient id="mRec" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#60A5FA" />
                <stop offset="100%" stopColor="#3B82F6" />
              </linearGradient>
              <linearGradient id="mFatigued" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#FB7185" />
                <stop offset="100%" stopColor="#F45D48" />
              </linearGradient>
            </defs>
            <circle cx="60" cy="20" r="12" fill="#E4ECF4" stroke="#B6C6D8" strokeWidth="1.5" />
            <path
              d="M44 36 C36 38 28 45 25 56 L17 94 C16 99 22 102 25 97 L34 65 L37 104 L35 172 C35 178 44 178 46 172 L56 122 L64 122 L74 172 C76 178 85 178 85 172 L83 104 L86 65 L95 97 C98 102 104 99 103 94 L95 56 C92 45 84 38 76 36 Z"
              fill="#EDF3F9"
              stroke="#B6C6D8"
              strokeWidth="1.4"
            />
            <ellipse
              cx="33" cy="48" rx="8" ry="7" fill={fillOf('shoulders')}
              stroke={focusedPart === 'shoulders' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer transition-opacity" onClick={() => selectZone('shoulders')}
            />
            <ellipse
              cx="87" cy="48" rx="8" ry="7" fill={fillOf('shoulders')}
              stroke={focusedPart === 'shoulders' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer transition-opacity" onClick={() => selectZone('shoulders')}
            />
            <path
              d="M41 44 Q50 40 58 46 L58 63 Q48 66 40 60 Z" fill={fillOf('chest')}
              stroke={focusedPart === 'chest' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('chest')}
            />
            <path
              d="M79 44 Q70 40 62 46 L62 63 Q72 66 80 60 Z" fill={fillOf('chest')}
              stroke={focusedPart === 'chest' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('chest')}
            />
            <rect
              x="23" y="57" width="9" height="24" rx="4.5" transform="rotate(10 27 68)" fill={fillOf('arms')}
              stroke={focusedPart === 'arms' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('arms')}
            />
            <rect
              x="88" y="57" width="9" height="24" rx="4.5" transform="rotate(-10 92 68)" fill={fillOf('arms')}
              stroke={focusedPart === 'arms' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('arms')}
            />
            <rect
              x="46" y="68" width="28" height="32" rx="7" fill={fillOf('core')} opacity="0.9"
              stroke={focusedPart === 'core' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('core')}
            />
            <path
              d="M39 108 L55 108 L52 152 L39 152 Z" fill={fillOf('legs')} opacity="0.92"
              stroke={focusedPart === 'legs' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('legs')}
            />
            <path
              d="M65 108 L81 108 L81 152 L68 152 Z" fill={fillOf('legs')} opacity="0.92"
              stroke={focusedPart === 'legs' ? '#0F1C2E' : 'transparent'} strokeWidth="2"
              className="cursor-pointer" onClick={() => selectZone('legs')}
            />
          </svg>
          <div className="mt-1 flex items-center gap-2 text-[9.5px] text-ink-400">
            <span className="inline-flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-mint-bright" />可练</span>
            <span className="inline-flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full bg-coral" />修复</span>
          </div>
        </div>

        <div className="space-y-1.5">
          {items.slice(0, 6).map((item) => {
            const active = item.part === focusedPart;
            const barGrad =
              item.status === 'fresh'
                ? 'linear-gradient(90deg, #4B8BF5 0%, #3EE8BC 100%)'
                : item.status === 'recovering'
                  ? 'linear-gradient(90deg, #60A5FA 0%, #38BDF8 100%)'
                  : 'linear-gradient(90deg, #FB7185 0%, #F45D48 100%)';
            return (
              <button
                key={item.part}
                type="button"
                onClick={() => selectZone(item.part)}
                className={`group flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition-all duration-200 active:scale-[0.98] ${
                  active
                    ? 'border-mint-bright/55 bg-mint/[.08] shadow-[0_4px_12px_-6px_rgba(16,201,151,0.35)]'
                    : 'border-transparent hover:bg-paper-soft'
                }`}
              >
                <span className="w-8 shrink-0 text-[12px] font-semibold text-ink-800">{item.label}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#E9EFF6]">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.max(10, item.recoveryPct)}%`, backgroundImage: barGrad }}
                  />
                </div>
                <span
                  className={`num w-9 shrink-0 text-right text-[11.5px] font-bold ${
                    item.status === 'fresh'
                      ? 'text-mint'
                      : item.status === 'recovering'
                        ? 'text-azure'
                        : 'text-coral'
                  }`}
                >
                  {item.recoveryPct}%
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 交互浮现的当前肌群状态确认条（先反馈再跳转，彻底告别点完就硬跳） */}
      {activeItem && (
        <div
          key={activeItem.part}
          className="animate-card-in flex items-center justify-between gap-2 rounded-2xl border border-slate-900/[.06] bg-paper-soft px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-900">
              <span>{activeItem.label}</span>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10.5px] font-semibold text-mint">
                恢复度 {activeItem.recoveryPct}%
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-ink-500">
              {activeItem.status === 'fresh'
                ? '状态满格，今日非常适合安排核心抗阻训练'
                : activeItem.status === 'recovering'
                  ? '恢复良好，可进行中等容量动作精校'
                  : '建议以轻重量拉伸或切换其他满格肌群'}
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              spawnTapRipple(e, 'light');
              triggerHaptic('medium');
              onSelectPart(activeItem.part);
            }}
            className="btn-aero shrink-0 px-3.5 py-2 text-[12px]"
          >
            去练{activeItem.label}
            <ChevronRight size={13} />
          </button>
        </div>
      )}
    </div>
  );
}

export function HomePage(): JSX.Element {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const latest = trainingStore.getLatestSession();
  const history = trainingStore.getSessions();

  const bodyProfile = useMemo(() => wellnessStore.getBodyProfile(), []);
  const nutritionTargets = useMemo(() => calculateNutritionTargets(bodyProfile), [bodyProfile]);
  const [todayNutrition, setTodayNutrition] = useState(() => wellnessStore.getTodayNutrition());
  const [waterBurst, setWaterBurst] = useState<{ id: number; text: string } | null>(null);
  const recoveryList = useMemo(() => wellnessStore.getMuscleRecovery(), []);
  const greeting = useMemo(() => getGreeting(), []);

  const freshestPart = useMemo(() => {
    const sorted = [...recoveryList].sort((a, b) => b.recoveryPct - a.recoveryPct);
    return sorted[0];
  }, [recoveryList]);

  const featuredExercises = useMemo(() => {
    const list = FEATURED_IDS.map((id) => EXERCISE_LIST.find((e) => e.id === id)).filter(
      (x): x is NonNullable<typeof x> => Boolean(x),
    );
    return list.length > 0 ? list : EXERCISE_LIST.slice(0, 6);
  }, []);

  const totalRepsAll = useMemo(
    () => history.reduce((sum, s) => sum + (s.totalReps || 0), 0),
    [history],
  );
  const avgScoreAll = useMemo(() => {
    if (history.length === 0) return 0;
    return Math.round(history.reduce((s, h) => s + h.avgScore, 0) / history.length);
  }, [history]);

  const waterPct = Math.min(
    100,
    Math.round((todayNutrition.waterMl / Math.max(1, nutritionTargets.waterMl)) * 100),
  );
  const mealPct = Math.min(100, Math.round((todayNutrition.checkedMeals.length / 5) * 100));
  const formPct = avgScoreAll > 0 ? avgScoreAll : 78;
  const overallPct = Math.round(formPct * 0.45 + mealPct * 0.3 + waterPct * 0.25);

  const handleAddWater = (delta: number, e?: React.MouseEvent<HTMLElement>) => {
    if (e) spawnTapRipple(e, 'aqua');
    triggerHaptic('success');
    const next = wellnessStore.addWater(delta);
    setTodayNutrition(next);
    setWaterBurst({ id: Date.now(), text: `+${delta}ml` });
    showToast(`已补水 +${delta}ml · 今日 ${(next.waterMl / 1000).toFixed(2)}L`, 'azure');
  };

  const handleJumpPart = (part: MuscleRecoveryItem['part']) => {
    const target = part === 'arms' ? 'biceps' : part;
    navigate(`/exercises?part=${target}`);
  };

  return (
    <Layout>
      <div className="space-y-4">
        {/* ==================== 1. 顶部问候 + 核心三环仪表盘（Aero Light Hero） ==================== */}
        <section className="card-paper relative overflow-hidden bg-hero-scene p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-ink-400">
                {greeting.dateStr}
              </p>
              <h1 className="mt-1 text-[21px] font-bold tracking-tight text-ink-900 sm:text-[26px]">
                {greeting.text}
              </h1>
            </div>
            <span className="shrink-0 rounded-full bg-deep px-3 py-1 text-[10.5px] font-semibold text-white">
              33 实测精校
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 items-center gap-5 md:grid-cols-[210px_1fr]">
            {/* 标志性三环同心圆进度 */}
            <ConcentricRings
              outerPct={formPct}
              midPct={Math.max(12, mealPct)}
              innerPct={Math.max(12, waterPct)}
              centerPct={overallPct}
            />

            {/* 三环图例 + 液态渐变主行动按钮 */}
            <div className="space-y-3.5">
              <div className="space-y-2 rounded-2xl bg-white/85 p-3.5 shadow-[inset_0_0_0_1px_rgba(15,28,46,0.05)]">
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 font-medium text-ink-700">
                    <span className="h-2.5 w-2.5 rounded-full bg-mint-bright" />
                    姿态精校均分
                  </span>
                  <span className="num font-bold text-ink-900">
                    {avgScoreAll > 0 ? `${avgScoreAll} / 100 分` : '待首练解锁'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 font-medium text-ink-700">
                    <span className="h-2.5 w-2.5 rounded-full bg-azure-sky" />
                    个性化饮食打卡
                  </span>
                  <span className="num font-bold text-ink-900">
                    {todayNutrition.checkedMeals.length} / 5 餐 · {nutritionTargets.targetKcal} kcal
                  </span>
                </div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <span className="flex items-center gap-2 font-medium text-ink-700">
                    <span className="h-2.5 w-2.5 rounded-full bg-azure" />
                    今日补水进度
                  </span>
                  <span className="num font-bold text-ink-900">
                    {(todayNutrition.waterMl / 1000).toFixed(2)}L / {(nutritionTargets.waterMl / 1000).toFixed(1)}L
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={(e) => {
                    spawnTapRipple(e, 'light');
                    triggerHaptic('medium');
                    navigate('/exercises');
                  }}
                  className="btn-aero flex-1 py-3 text-[14.5px]"
                >
                  <Play size={15} className="fill-[#0B1B2E]" />
                  开始 AI 训练
                </button>
                {latest ? (
                  <button
                    type="button"
                    onClick={() => navigate('/result')}
                    className="btn-glass shrink-0 px-4 py-3 text-[13px]"
                  >
                    上次 {latest.avgScore}分
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate('/nutrition')}
                    className="btn-glass shrink-0 px-4 py-3 text-[13px]"
                  >
                    <Coffee size={14} className="text-azure" />
                    定制食谱
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== 2. 姿态趋势曲线 + 今日液态饮水卡 ==================== */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PerformanceCurveCard
            avgScore={avgScoreAll}
            totalReps={totalRepsAll}
            sessionsCount={history.length}
          />

          {/* 液态玻璃饮水与饮食快捷卡（参考图左下 Water Bar + 一键打卡升级） */}
          <section className="card-paper flex flex-col justify-between p-4 sm:p-5">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-azure/[.12] text-azure">
                    <Droplets size={16} strokeWidth={2.3} />
                  </span>
                  <div>
                    <h2 className="text-[14.5px] font-bold text-ink-900">今日饮水与热量</h2>
                    <p className="text-[11px] text-ink-400">
                      按 {bodyProfile.gender === 'male' ? '男' : '女'} · {bodyProfile.heightCm}cm · {bodyProfile.weightKg}kg 动态测算
                    </p>
                  </div>
                </div>
                <span className="num text-[14px] font-bold text-ink-900">
                  {(todayNutrition.waterMl / 1000).toFixed(2)}L
                  <span className="text-[11.5px] font-normal text-ink-400">
                    {' '}/ {(nutritionTargets.waterMl / 1000).toFixed(1)}L
                  </span>
                </span>
              </div>

              {/* 液态天青薄荷进度胶囊 */}
              <div className="mt-4 h-3.5 w-full overflow-hidden rounded-full bg-[#E8EFF6] p-0.5">
                <div
                  className="h-full rounded-full shadow-[0_2px_10px_rgba(56,189,248,0.45)] transition-all duration-300"
                  style={{
                    width: `${Math.max(8, waterPct)}%`,
                    backgroundImage: 'linear-gradient(90deg, #4B8BF5 0%, #38BDF8 50%, #3EE8BC 100%)',
                  }}
                />
              </div>

              <div className="relative mt-3 flex items-center gap-2">
                {waterBurst && (
                  <span
                    key={waterBurst.id}
                    className="animate-float-up pointer-events-none absolute -top-6 left-12 z-20 rounded-full bg-azure px-2 py-0.5 text-[11px] font-bold text-white shadow-soft"
                  >
                    {waterBurst.text}
                  </span>
                )}
                <button
                  type="button"
                  onClick={(e) => handleAddWater(250, e)}
                  className="relative flex-1 overflow-hidden rounded-xl border border-azure/20 bg-azure/[.07] py-2 text-[12px] font-semibold text-azure transition active:scale-95 hover:bg-azure/[.12]"
                >
                  <Plus size={12} className="mr-0.5 inline" /> 250 ml
                </button>
                <button
                  type="button"
                  onClick={(e) => handleAddWater(500, e)}
                  className="relative flex-1 overflow-hidden rounded-xl border border-mint/25 bg-mint/[.08] py-2 text-[12px] font-semibold text-mint transition active:scale-95 hover:bg-mint/15"
                >
                  <Plus size={12} className="mr-0.5 inline" /> 500 ml
                </button>
                <Link
                  to="/nutrition"
                  className="inline-flex items-center gap-1 rounded-xl bg-paper-soft px-3.5 py-2 text-[12px] font-semibold text-ink-800 transition hover:bg-[#E3ECF5]"
                >
                  看今日食谱
                  <ChevronRight size={13} />
                </Link>
              </div>
            </div>

            {/* 三大宏量摘要 */}
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-900/[.06] pt-3.5">
              <div className="rounded-xl bg-paper-soft px-2.5 py-2 text-center">
                <div className="text-[10.5px] text-ink-400">蛋白质</div>
                <div className="num mt-0.5 text-[14px] font-bold text-azure">{nutritionTargets.proteinG}g</div>
              </div>
              <div className="rounded-xl bg-paper-soft px-2.5 py-2 text-center">
                <div className="text-[10.5px] text-ink-400">碳水</div>
                <div className="num mt-0.5 text-[14px] font-bold text-mint">{nutritionTargets.carbsG}g</div>
              </div>
              <div className="rounded-xl bg-paper-soft px-2.5 py-2 text-center">
                <div className="text-[10.5px] text-ink-400">健康脂肪</div>
                <div className="num mt-0.5 text-[14px] font-bold text-coral">{nutritionTargets.fatG}g</div>
              </div>
            </div>
          </section>
        </div>

        {/* ==================== 3. 发光人体肌群恢复热力图 ==================== */}
        <section className="card-paper p-4 sm:p-5">
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-mint/[.12] text-mint">
                <Activity size={15} strokeWidth={2.4} />
              </span>
              <h2 className="text-[15px] font-bold text-ink-900">肌群恢复热力图</h2>
            </div>
            <button
              type="button"
              onClick={() => handleJumpPart(freshestPart.part)}
              className="inline-flex items-center gap-1 rounded-full bg-mint/[.12] px-3 py-1 text-[11.5px] font-semibold text-mint transition active:scale-95"
            >
              今日宜练：{freshestPart.label}
              <ChevronRight size={13} />
            </button>
          </div>

          <MuscleRecoveryAnatomy items={recoveryList} onSelectPart={handleJumpPart} />
        </section>

        {/* ==================== 4. 精选 3D 解剖实训动作（无缝纯白舞台） ==================== */}
        <section>
          <div className="mb-3 flex items-center justify-between px-0.5">
            <div>
              <h2 className="text-[15.5px] font-bold text-ink-900">3D 解剖精校动作</h2>
              <p className="text-[11.5px] text-ink-400">先看 3D 发力演示，再一键进入实时骨架纠错</p>
            </div>
            <Link
              to="/exercises"
              className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold text-azure hover:underline"
            >
              全部 {EXERCISE_LIST.length} 个
              <ChevronRight size={14} />
            </Link>
          </div>

          <div className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:px-0 lg:grid-cols-6">
            {featuredExercises.map((ex) => {
              const media = getExerciseMedia(ex.id);
              const is3D = Boolean(media?.has3DDemo);
              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={(e) => {
                    spawnTapRipple(e, 'aqua');
                    triggerHaptic('light');
                    navigate(`/exercise/${ex.id}`);
                  }}
                  className={`card-interactive group relative w-[154px] shrink-0 overflow-hidden p-2.5 text-left sm:w-auto ${
                    is3D ? 'border-mint-bright/45 shadow-mintring' : ''
                  }`}
                >
                  <div className="relative aspect-[4/3.6] overflow-hidden rounded-2xl bg-[#F8FAFC]">
                    <ExerciseAnatomicalIllustration exercise={ex} />
                    {is3D && (
                      <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-full bg-deep px-2 py-0.5 text-[9.5px] font-bold text-[#5CF2C4]">
                        <Zap size={9} />
                        3D 演示
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 px-1">
                    <div className="truncate text-[13.5px] font-bold text-ink-900 group-hover:text-azure">
                      {ex.name}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-ink-400">
                      <span className="truncate">{ex.guidance?.muscles.split(/[、，,]/)[0] ?? '核心肌群'}</span>
                      <span className="num shrink-0 font-semibold text-mint">{ex.rules.length}维纠错</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ==================== 5. 底部快捷入口：禁忌筛查 + AI 教练 ==================== */}
        <div className="grid grid-cols-2 gap-3">
          <Link
            to="/contraindications"
            className="card-interactive flex items-center gap-3 p-3.5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-coral/10 text-coral">
              <ShieldAlert size={18} />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-ink-900">63 类伤痛禁忌</div>
              <div className="truncate text-[11px] text-ink-400">腰突/圆肩/膝痛安全筛查</div>
            </div>
          </Link>
          <Link
            to="/plans"
            className="card-interactive flex items-center gap-3 p-3.5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-azure/10 text-azure">
              <Activity size={18} />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-ink-900">分化训练计划</div>
              <div className="truncate text-[11px] text-ink-400">3/4/5 分化与体态康复</div>
            </div>
          </Link>
        </div>
      </div>
    </Layout>
  );
}

export default HomePage;
