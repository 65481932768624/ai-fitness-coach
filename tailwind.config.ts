import type { Config } from 'tailwindcss';

/**
 * 《态界 · FormEdge》v2.1 Aero-Frosted Light Athletic 设计系统
 * 灵感融合 Apple Health / 极简冰晶玻璃运动美学 + 健身房实操高对比优化：
 * - 通透瓷白画布 (#F4F7FB) + 纯白冰晶玻璃卡片 (#FFFFFF) + 柔和天蓝弥散阴影
 * - 标志性液态渐变：天青蓝 (#56B8FF) → 薄荷碧 (#3EE8BC)
 * - 辅助数据光谱：钴蓝 (#4B8BF5) · 碧荷 (#10C997) · 活力珊瑚 (#F45D48) · 深海墨蓝标签 (#0F1C2E)
 * - 3D 白色解剖视窗零割裂无缝融入瓷白界面；实时训练相机框保留深色光学取景器保驾护航
 */
const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: {
          DEFAULT: '#F4F7FB',
          900: '#EDF2F8',
          800: '#FFFFFF',
          700: '#F1F5FA',
          600: '#E2E9F2',
        },
        paper: {
          DEFAULT: '#F4F7FB',
          soft: '#EEF3F9',
          pure: '#FFFFFF',
        },
        ink: {
          900: '#0F1C2E',
          800: '#1E2D42',
          700: '#33465E',
          600: '#4C6078',
          500: '#647992',
          400: '#8195AD',
          300: '#A5B5C9',
          200: '#D4DFEC',
        },
        /** 保留深色光学胶囊 / 峰顶气泡标签 / 相机底框专用色 */
        deep: {
          DEFAULT: '#122134',
          800: '#182A40',
          700: '#213650',
          600: '#2D4564',
          500: '#3B587A',
          400: '#4D6E94',
        },
        /** 主题高能强调：碧荷薄荷（在白底上保持 AA+ 可读性，大按钮配冰晶天青薄荷渐变） */
        lime: {
          DEFAULT: '#0EBA8F',
          deep: '#0A9A76',
          soft: '#44EBBF',
          tint: 'rgba(16, 201, 151, 0.12)',
        },
        mint: {
          DEFAULT: '#10C997',
          bright: '#3EE8BC',
          soft: '#A7F7E1',
          tint: 'rgba(16, 201, 151, 0.12)',
        },
        azure: {
          DEFAULT: '#4B8BF5',
          sky: '#38BDF8',
          soft: '#93C5FD',
          tint: 'rgba(75, 139, 245, 0.12)',
        },
        cyanbio: {
          DEFAULT: '#0EA5E9',
          soft: '#38BDF8',
          tint: 'rgba(14, 165, 233, 0.12)',
        },
        coral: {
          DEFAULT: '#F45D48',
          soft: '#FB7185',
          tint: 'rgba(244, 93, 72, 0.12)',
        },
        aqua: {
          DEFAULT: '#38BDF8',
          deep: '#0284C7',
        },
        line: {
          DEFAULT: 'rgba(15, 28, 46, 0.075)',
          soft: 'rgba(15, 28, 46, 0.048)',
        },
        danger: '#E5484D',
        warn: '#D97706',
        ok: '#0EBA8F',
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'PingFang SC',
          'HarmonyOS Sans SC',
          'MiSans',
          'Hiragino Sans GB',
          'Microsoft YaHei',
          'system-ui',
          'sans-serif',
        ],
      },
      borderRadius: {
        card: '22px',
        panel: '26px',
        block: '30px',
      },
      boxShadow: {
        soft: '0 10px 28px -12px rgba(15, 35, 65, 0.09), 0 2px 6px -2px rgba(15, 35, 65, 0.04)',
        lift: '0 20px 42px -16px rgba(15, 35, 65, 0.14), 0 4px 10px -4px rgba(15, 35, 65, 0.06)',
        block: '0 24px 56px -24px rgba(15, 35, 65, 0.14), 0 4px 14px -4px rgba(15, 35, 65, 0.05)',
        pill: '0 8px 22px -10px rgba(15, 35, 65, 0.12)',
        glow: '0 12px 28px -8px rgba(56, 212, 198, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.72)',
        mintring: '0 0 0 1px rgba(62, 232, 188, 0.38), 0 16px 36px -14px rgba(56, 212, 198, 0.30)',
        frame: '0 0 0 1px rgba(56, 189, 248, 0.28), 0 22px 46px -18px rgba(15, 35, 65, 0.26)',
      },
      backgroundImage: {
        'hero-scene':
          'radial-gradient(68% 60% at 88% 8%, rgba(62, 232, 188, 0.18) 0%, rgba(62, 232, 188, 0) 65%), radial-gradient(60% 54% at 10% 10%, rgba(75, 139, 245, 0.14) 0%, rgba(75, 139, 245, 0) 62%), linear-gradient(168deg, #FFFFFF 0%, #F7FAFD 60%, #F1F8FA 100%)',
        'aero-cta':
          'linear-gradient(96deg, #62B8FF 0%, #43DFD0 52%, #58F0C4 100%)',
        'aqua-bar':
          'linear-gradient(90deg, #4B8BF5 0%, #38BDF8 50%, #3EE8BC 100%)',
        'paper-fade': 'linear-gradient(180deg, #FFFFFF 0%, #F6F9FC 100%)',
      },
      keyframes: {
        'slide-up': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.96)', opacity: '0.65' },
          '70%': { transform: 'scale(1.14)', opacity: '0' },
          '100%': { transform: 'scale(1.14)', opacity: '0' },
        },
      },
      animation: {
        'slide-up': 'slide-up .26s cubic-bezier(.16,1,.3,1)',
        'fade-in': 'fade-in .26s ease-out',
        'pulse-ring': 'pulse-ring 2.4s cubic-bezier(0.24, 0, 0.38, 1) infinite',
      },
    },
  },
  plugins: [],
};

export default config;
