/**
 * Capacitor 原生手机端 App 打包配置（Android APK / iOS App）。
 *
 * 使用步骤：
 *   1. npm run build:mobile
 *   2. npx @capacitor/cli add android   (或 add ios)
 *   3. npx @capacitor/cli sync
 *   4. npx @capacitor/cli open android  (在 Android Studio 一键出 APK)
 */
const config = {
  appId: 'com.aifitness.coach',
  appName: 'AI健身教练',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: 'automatic',
    allowsLinkPreview: false,
  },
};

export default config;
