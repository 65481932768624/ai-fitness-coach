import type { CapacitorConfig } from '@capacitor/cli';

/**
 * 《态界 · FormEdge》v2.0 原生 Android APK / iOS App 打包配置。
 *
 * 打包流：
 *   1. npm run build:mobile
 *   2. npx cap sync android
 *   3. android\gradlew.bat assembleDebug
 */
const config: CapacitorConfig = {
  appId: 'com.formedge.fitness',
  appName: '态界 FormEdge',
  webDir: 'dist',
  backgroundColor: '#F4F7FB',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    backgroundColor: '#F4F7FB',
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: 'automatic',
    allowsLinkPreview: false,
    backgroundColor: '#F4F7FB',
  },
};

export default config;
