/**
 * cameraGuide —— 33 个动作的生物力学级拍摄机位标准与实时朝向匹配工具。
 *
 * 设计原则：
 * 1. 按主运动解剖平面（冠状面→正面 / 矢状面→正侧面 / 复合面→斜45°侧面 / 背向器械→斜后45°）精确指定机位；
 * 2. 结合真实健身房器械结构，避免把手机摆在配重架、拉索立柱或胸垫遮挡的死角；
 * 3. 与 PoseEngine / FramingGuideOverlay / ExerciseDemoPage 共享同一套文案与朝向匹配口径，彻底消除错标与含糊提示。
 */

import type { CameraAngle, CameraGuide } from '../types/exercise';
import type { CameraViewAngle } from '../engine/pose3d';

export interface CameraGuideMeta {
  /** 简短机位名（如「正面」「正侧面」「斜45°侧面」「斜后45°」） */
  shortLabel: string;
  /** 演示页展示名 */
  displayLabel: string;
  /** 一句话落地摆放指引（距离、高度、朝向） */
  placement: string;
  /** 当前实测机位是否匹配推荐机位 */
  matchesView: (current: CameraViewAngle) => boolean;
  /** 机位不匹配时的精准调整指令 */
  adjustHint: (current: CameraViewAngle) => string;
}

export function getCameraGuideMeta(primary: CameraAngle = 'side-45'): CameraGuideMeta {
  switch (primary) {
    case 'front':
      return {
        shortLabel: '正面',
        displayLabel: '正前方（身体正对镜头）',
        placement: '手机放在身体正前方 1.5–2 米、与胸同高，双肩平行镜头',
        matchesView: (v) => v === 'front',
        adjustHint: (v) =>
          v === 'side' ? '当前为侧面，请转身正对镜头' : '当前略偏斜，请转正双肩面对镜头',
      };
    case 'back':
      return {
        shortLabel: '正背面',
        displayLabel: '正后方（背对镜头）',
        placement: '手机放在身体正后方 1.5–2 米、与肩同高，完整拍到背部与双臂',
        matchesView: (v) => v === 'front',
        adjustHint: () => '请让背部正对镜头，完整露出双肩与手臂',
      };
    case 'side-left':
    case 'side-right':
      return {
        shortLabel: '正侧面',
        displayLabel: '正侧面（身体侧对镜头 90°）',
        placement: '手机放在身体正侧方 1.8–2.2 米、与腰肘同高，侧身朝向镜头',
        matchesView: (v) => v === 'side',
        adjustHint: (v) =>
          v === 'front'
            ? '当前为正面，请侧身 90° 让身体侧面朝向镜头'
            : '请再侧身一点，保持身体正侧面朝向镜头',
      };
    case 'side-45-back':
      return {
        shortLabel: '斜后45°',
        displayLabel: '斜后方 45°（避开胸垫与配重架）',
        placement: '手机放在身体斜后方 45° 约 1.8 米、与肩同高，露出背部与双臂',
        matchesView: (v) => v === 'oblique' || v === 'side',
        adjustHint: () => '请将手机摆到身体斜后方 45°，避开前方器械遮挡',
      };
    case 'side-45':
    default:
      return {
        shortLabel: '斜45°侧面',
        displayLabel: '斜前方 45°（兼顾侧面深度与双侧对称）',
        placement: '手机放在身体斜前方 45° 约 1.8–2.2 米、与胸髋同高，微侧身入镜',
        matchesView: (v) => v === 'oblique',
        adjustHint: (v) =>
          v === 'front'
            ? '当前为正面，请侧身约 45° 或把手机移到斜前方'
            : '当前偏正侧，请往镜头方向回转约 45°',
      };
  }
}

/** 33 个实测精校动作的一对一拍摄机位标准表（单一事实源） */
export const CAMERA_GUIDE_BY_EXERCISE: Readonly<Record<string, CameraGuide>> = {
  // ===== 胸部（5） =====
  'machine-press': {
    primary: 'side-45',
    primarySees: ['肘角下放深度与顶端微屈', '大臂外展夹角（防肩峰撞击）', '肩胛贴垫与双臂推起对称'],
    alternatives: [{ angle: 'side-left', sees: ['肘部行程与手腕垂直轨迹最清晰'] }],
    blindSpots: ['正前方难以看清肘部下放深度', '正侧面看不到左右手臂是否推偏'],
  },
  'pec-deck': {
    primary: 'front',
    primarySees: ['左右臂合拢幅度与对称性', '肘部与胸齐平高度', '沉肩防耸肩与躯干左右晃动'],
    alternatives: [{ angle: 'side-45', sees: ['背部是否贴紧靠垫防前扑'] }],
    blindSpots: ['正侧面双臂前后重叠，无法判断夹胸合拢幅度与对称性'],
  },
  'db-press': {
    primary: 'side-45',
    primarySees: ['肘角下放至下胸深度', '大臂约 60° 防外撇护肩', '哑铃垂直上推轨迹与左右同步'],
    alternatives: [{ angle: 'side-left', sees: ['小臂垂直地面与下放深度最准'] }],
    blindSpots: ['正上方/正前方无法判断下放是否到位'],
  },
  benchpress: {
    primary: 'side-45',
    primarySees: ['肘角下放触胸深度与顶端微屈', '杠铃微弧轨迹', '大臂约 60° 夹角与双侧平衡'],
    alternatives: [{ angle: 'side-left', sees: ['肘角与杠铃轨迹最清晰，避开卧推架立柱'] }],
    blindSpots: ['正前方被杠铃杆和架柱遮挡，下放深度判不准'],
  },
  'bb-incline-press': {
    primary: 'side-45',
    primarySees: ['上斜推举下放至锁骨下方深度', '大臂防外撇', '顶端留微屈与双侧对称'],
    alternatives: [{ angle: 'side-left', sees: ['上斜角度下小臂垂直度最清晰'] }],
    blindSpots: ['正前方看不出上斜下放深度与肘角'],
  },
  'db-incline-press': {
    primary: 'side-45',
    primarySees: ['上斜哑铃下放深度与上推轨迹', '大臂夹角护肩', '双侧推起同步性'],
    alternatives: [{ angle: 'side-left', sees: ['肘角伸展与手腕中立位最清晰'] }],
    blindSpots: ['正前方难以准确测量肘部下放深度'],
  },

  // ===== 背部（8） =====
  'wide-pulldown': {
    primary: 'side-45',
    primarySees: ['肘角下拉深度与顶端拉长', '躯干防大幅后仰甩拉', '沉肩时机与双臂对称'],
    alternatives: [
      { angle: 'front', sees: ['握距与双侧下拉对称性（需避开拉索立柱）'] },
      { angle: 'side-left', sees: ['躯干后仰角度最清晰'] },
    ],
    blindSpots: ['正前方易被龙门架拉索挡住脸胸，且看不清后仰幅度'],
  },
  'close-pulldown': {
    primary: 'side-45',
    primarySees: ['窄距下拉至上胸深度', '躯干稳定不后仰甩腰', '双侧拉距同步'],
    alternatives: [{ angle: 'side-left', sees: ['肘部贴身下压轨迹与躯干倾角最准'] }],
    blindSpots: ['正前方被下拉杆与钢索遮挡，看不清躯干后仰'],
  },
  'seated-close-row': {
    primary: 'side-left',
    primarySees: ['肘部贴身向后拉行程', '躯干直立严禁前后大幅摆动', '肩胛后缩不耸肩'],
    alternatives: [{ angle: 'side-45', sees: ['同时观察左右拉距对称性'] }],
    blindSpots: ['正前方被拉索和配重架挡住，且完全看不出前后甩腰与肘部后拉幅度'],
  },
  'seated-wide-row': {
    primary: 'side-45',
    primarySees: ['宽距后拉肘部外展角度与行程', '躯干直立不后仰借力', '双臂同步对称'],
    alternatives: [{ angle: 'side-left', sees: ['躯干前后稳定性最准'] }],
    blindSpots: ['正前方被拉索立柱遮挡，后仰借力难以识别'],
  },
  't-bar-wide-row': {
    primary: 'side-left',
    primarySees: ['胸口紧贴靠垫不离垫借力', '肘部拉至躯干后侧深度', '全程背部平直不耸肩'],
    alternatives: [{ angle: 'side-45', sees: ['兼顾双侧握把同步拉起'] }],
    blindSpots: ['正前方被胸垫与支撑架完全遮挡'],
  },
  'bb-bent-row': {
    primary: 'side-left',
    primarySees: ['俯身约 45° 脊柱平直（严防弓背）', '杠铃贴腿拉至下腹行程', '防起身借力甩腰'],
    alternatives: [{ angle: 'side-45', sees: ['同时查看双侧拉起平衡'] }],
    blindSpots: ['正前方完全看不出俯身角度与是否弓背'],
  },
  'bb-reverse-row': {
    primary: 'side-left',
    primarySees: ['俯身背部平直度', '反手肘贴身拉至髋前行程', '躯干稳定不上下起伏'],
    alternatives: [{ angle: 'side-45', sees: ['兼顾双侧对称性'] }],
    blindSpots: ['正前方无法判定脊柱中立与俯身角'],
  },
  'straight-arm-pushdown': {
    primary: 'side-left',
    primarySees: ['肘角全程恒定微屈（防屈肘变三头）', '肩关节下压至大腿前侧完整行程', '躯干前倾稳定不晃'],
    alternatives: [{ angle: 'side-45', sees: ['避开龙门架立柱同时看双臂'] }],
    blindSpots: ['正前方被龙门架钢索遮挡，且看不清手臂前后下压轨迹与肘部是否弯曲'],
  },

  // ===== 腿臀（7） =====
  'leg-extension': {
    primary: 'side-left',
    primarySees: ['膝角伸展至接近伸直（顶峰防超伸锁死）', '完整回落角度', '腰背贴垫不后仰借力'],
    alternatives: [{ angle: 'side-45', sees: ['适合侧面空间受限时使用'] }],
    blindSpots: ['正前方小腿前后伸缩与镜头重合，完全无法测量膝关节角度'],
  },
  'leg-press': {
    primary: 'side-45',
    primarySees: ['下放膝角深度与腰臀贴垫（防骨盆后倾）', '顶端微屈严禁锁膝', '兼顾双膝防内扣'],
    alternatives: [{ angle: 'side-left', sees: ['膝角深度与顶端防锁膝最精准'] }],
    blindSpots: ['正前方被脚踏板完全挡住身体'],
  },
  'hip-abduction-machine': {
    primary: 'front',
    primarySees: ['双腿向外打开的对称幅度', '上身端正贴垫不左右歪斜', '控制回放不砸片'],
    alternatives: [{ angle: 'side-45', sees: ['若器械正前方有配重挡板，可改放斜前方 45°'] }],
    blindSpots: ['正侧面双腿重叠，完全看不出髋外展开合幅度'],
  },
  'hip-adduction-machine': {
    primary: 'front',
    primarySees: ['双腿匀速向内夹拢的对称控制', '上身端正不侧倾晃动'],
    alternatives: [{ angle: 'side-45', sees: ['若正前方有配重挡板，可改放斜前方 45°'] }],
    blindSpots: ['正侧面双腿前后遮挡，无法识别内收开合幅度'],
  },
  'seated-leg-press': {
    primary: 'side-45',
    primarySees: ['蹬腿伸膝微屈护膝不锁死', '下放深度与腰臀贴垫', '双膝轨迹对齐防内扣'],
    alternatives: [{ angle: 'side-left', sees: ['膝角行程与防锁死判定最准确'] }],
    blindSpots: ['正前方被踏板挡住，无法识别膝角'],
  },
  'bulgarian-split-squat': {
    primary: 'side-45',
    primarySees: ['前膝下蹲深度与脚尖对齐', '躯干稳定微前倾角度', '前膝防内扣与骨盆防歪斜'],
    alternatives: [{ angle: 'side-left', sees: ['下蹲深度与躯干前倾最直观'] }],
    blindSpots: ['正后方无法看清前膝深度与躯干倾角'],
  },
  'barbell-squat': {
    primary: 'side-45',
    primarySees: ['膝角与髋角下蹲深度', '躯干前倾角度（防折叠弓背）', '兼顾双膝轨迹与对称性'],
    alternatives: [
      { angle: 'side-left', sees: ['深度、髋角与杠铃重心线最准'] },
      { angle: 'front', sees: ['专项排查膝内扣与左右发力偏斜'] },
    ],
    blindSpots: ['正前方看不清下蹲深度与髋部折叠，正侧面看不清膝盖内扣'],
  },

  // ===== 肩部（5） =====
  'reverse-pec-deck': {
    primary: 'side-45-back',
    primarySees: ['双臂向后平展幅度与对称性', '肘角保持恒定微屈', '沉肩不夹背耸肩、胸贴垫不后仰'],
    alternatives: [{ angle: 'back', sees: ['正后方看双臂展开对称性最直观'] }],
    blindSpots: ['正前方被器械胸垫与配重架完全遮挡，必须放斜后方或正后方'],
  },
  'machine-shoulder-press': {
    primary: 'front',
    primarySees: ['双臂上推高度与顶端微屈护肘', '左右同步对称推举', '沉肩防耸肩与躯干左右不歪'],
    alternatives: [{ angle: 'side-45', sees: ['同时观察腰部是否反弓离垫'] }],
    blindSpots: ['正侧面远侧手臂完全被遮挡，看不到双臂对称与耸肩'],
  },
  'db-lateral-raise': {
    primary: 'front',
    primarySees: ['大臂外展至肩平高度（防抬过高或不够）', '肘部微屈固定', '沉肩不耸肩与双侧同步'],
    alternatives: [{ angle: 'side-45', sees: ['兼顾观察身体前后借力甩动'] }],
    blindSpots: ['正侧面手臂向身体两侧抬起会严重透视缩短，无法判断抬举高度'],
  },
  'db-front-raise': {
    primary: 'side-left',
    primarySees: ['手臂向前抬至水平肩高角度', '肘部微屈恒定', '躯干直立严禁后仰甩腰借力'],
    alternatives: [{ angle: 'side-45', sees: ['兼顾左右双臂同步性'] }],
    blindSpots: ['正前方手臂直指镜头，前平举高度与躯干后仰均严重失真'],
  },
  'db-bent-rear-delt-fly': {
    primary: 'side-45',
    primarySees: ['俯身角度稳定不上下甩腰', '双臂向两侧后展幅度', '肘角固定微屈不耸肩'],
    alternatives: [{ angle: 'front', sees: ['俯身双臂外展对称性最明显'] }],
    blindSpots: ['正侧面双臂向外展开幅度会被透视压缩，斜 45° 可兼顾俯身角与展开幅度'],
  },
  'face-pull': {
    primary: 'side-45',
    primarySees: ['绳索拉向太阳穴与肩外旋幅度', '肘与肩同高不掉肘', '躯干稳定不后仰借力'],
    alternatives: [{ angle: 'side-left', sees: ['后拉行程与躯干后仰最清晰'] }],
    blindSpots: ['正前方被龙门架钢索遮挡，看不清后拉深度与后仰'],
  },

  // ===== 手臂（4） =====
  'preacher-curl': {
    primary: 'side-left',
    primarySees: ['大臂紧贴牧师斜垫不离垫', '肘角弯举顶峰收紧与底端微屈不锁死', '上身贴稳不后仰'],
    alternatives: [{ angle: 'side-45', sees: ['侧面空间受限时可斜前 45° 拍摄'] }],
    blindSpots: ['正前方被牧师凳托板挡住肘关节与前臂角度'],
  },
  'db-curl': {
    primary: 'side-45',
    primarySees: ['肘角弯举全程幅度（顶峰收紧+底端微屈）', '大臂贴身不前后甩肘', '躯干直立防后仰/左右晃动'],
    alternatives: [{ angle: 'side-left', sees: ['肘角与大臂前甩检测最精准'] }],
    blindSpots: ['正前方手臂前后弯举与镜头重合，肘角和甩大臂极易误判'],
  },
  'seated-overhead-db-triceps': {
    primary: 'side-left',
    primarySees: ['颈后下放深度与顶端伸肘幅度', '大臂全程垂直贴耳不前掉', '腰背直立防反弓代偿'],
    alternatives: [{ angle: 'side-45', sees: ['同时观察双肘是否过度外开'] }],
    blindSpots: ['正前方手臂藏在头后方完全被头部遮挡，必须侧面拍摄'],
  },
  'bar-pushdown': {
    primary: 'side-left',
    primarySees: ['大臂夹紧躯干不前后摆动', '肘角下压伸直与回放至 90° 行程', '躯干稳定防压体重借力'],
    alternatives: [{ angle: 'side-45', sees: ['避开龙门架立柱同时观察双侧'] }],
    blindSpots: ['正前方被龙门架直杆与钢索遮挡，看不清肘角屈伸与大臂摆动'],
  },

  // ===== 核心（2） =====
  'floor-leg-raise': {
    primary: 'side-left',
    primarySees: ['骨盆后倾主动卷腹抬腿幅度', '下放控制速度防借力甩腿', '腰背紧贴靠垫防塌腰反弓'],
    alternatives: [{ angle: 'side-45', sees: ['器械侧面有遮挡时可微斜 45°'] }],
    blindSpots: ['正前方双腿上下摆动与镜头透视重合，无法测量髋角卷腹幅度与摆荡'],
  },
  'ab-wheel': {
    primary: 'side-left',
    primarySees: ['肩-髋-膝身体直线（严防塌腰伤腰椎）', '推出幅度与回拉控制', '双臂伸直稳定'],
    alternatives: [{ angle: 'side-45', sees: ['空间窄时可斜 45°，但尽量偏正侧'] }],
    blindSpots: ['正前方完全看不出塌腰、撅屁股和推出距离，必须正侧面拍摄'],
  },
};
