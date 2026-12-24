package com.formedge.fitness;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

/**
 * 《态界 · FormEdge》Android 原生宿主 Activity。
 *
 * 核心原生增强：
 * 1. 自动申请 Android 运行时 CAMERA 权限，并在 WebView onPermissionRequest 放行 WebRTC 摄像头/音频流；
 * 2. 拦截系统返回键并桥接至前端 window.__formedgeBack()：优先关弹层/退回上一页，仅在首页双击 2 秒内确认退出；
 * 3. 暴露原生 FormEdgeNative.setKeepScreenOn()，保障训练时屏幕常亮不息屏；
 * 4. 允许无手势媒体与音频自动播放（确保 3D 动作演示视频与毫秒级犯错语音实时生效）。
 */
public class MainActivity extends BridgeActivity {
    private static final int CAMERA_PERMISSION_CODE = 1001;
    private static final long DOUBLE_BACK_EXIT_WINDOW_MS = 2000L;
    private PermissionRequest pendingWebPermissionRequest = null;
    private long lastExitAttemptMs = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 沉浸式冰晶瓷白系统栏 + 深色状态栏图标（匹配 Aero-Light 美学）
        Window window = getWindow();
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("#F4F7FB"));
        window.setNavigationBarColor(Color.parseColor("#FFFFFF"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            int flags = window.getDecorView().getSystemUiVisibility();
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            window.getDecorView().setSystemUiVisibility(flags);
        }

        // 配置 WebView 流畅度、媒体自动播放、原生常亮桥接与 WebRTC 摄像头权限自动放行
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#F4F7FB"));
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);

            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void setKeepScreenOn(final boolean keepOn) {
                    runOnUiThread(() -> {
                        if (keepOn) {
                            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                        } else {
                            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                        }
                    });
                }
            }, "FormEdgeNative");

            webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> {
                        if (!isAllowedLocalOrigin(request.getOrigin())) {
                            request.deny();
                            return;
                        }
                        if (!requestsVideoCapture(request)) {
                            request.deny();
                            return;
                        }
                        if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                                == PackageManager.PERMISSION_GRANTED) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                        } else {
                            if (pendingWebPermissionRequest != null && pendingWebPermissionRequest != request) {
                                pendingWebPermissionRequest.deny();
                            }
                            pendingWebPermissionRequest = request;
                            ActivityCompat.requestPermissions(
                                    MainActivity.this,
                                    new String[]{Manifest.permission.CAMERA},
                                    CAMERA_PERMISSION_CODE
                            );
                        }
                    });
                }

                @Override
                public void onPermissionRequestCanceled(final PermissionRequest request) {
                    runOnUiThread(() -> {
                        if (pendingWebPermissionRequest == request) {
                            pendingWebPermissionRequest = null;
                        }
                    });
                }
            });
        }

        // 拦截 Android 系统返回键/侧滑返回：优先关弹窗与返回上一页，仅在首页双击确认退出
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = (bridge != null) ? bridge.getWebView() : null;
                if (webView == null) {
                    handleExitConfirm();
                    return;
                }
                webView.evaluateJavascript(
                        "(function(){ try { return window.__formedgeBack ? window.__formedgeBack() : 'missing'; } catch(e) { return 'missing'; } })()",
                        result -> {
                            if ("\"handled\"".equals(result)) {
                                return;
                            }
                            if ("\"unhandled\"".equals(result)) {
                                handleExitConfirm();
                                return;
                            }
                            if (webView.canGoBack()) {
                                webView.goBack();
                                return;
                            }
                            handleExitConfirm();
                        }
                );
            }
        });

        // 仅在 WebView 发起摄像头权限请求时按需申请 Android CAMERA 权限
    }

    private boolean isAllowedLocalOrigin(Uri origin) {
        if (origin == null) {
            return false;
        }
        String scheme = origin.getScheme();
        String host = origin.getHost();
        return "https".equalsIgnoreCase(scheme) && "localhost".equalsIgnoreCase(host);
    }

    private boolean requestsVideoCapture(PermissionRequest request) {
        String[] resources = request.getResources();
        if (resources == null) {
            return false;
        }
        for (String res : resources) {
            if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                return true;
            }
        }
        return false;
    }

    private void handleExitConfirm() {
        long now = SystemClock.elapsedRealtime();
        if (now - lastExitAttemptMs <= DOUBLE_BACK_EXIT_WINDOW_MS) {
            finish();
        } else {
            lastExitAttemptMs = now;
            Toast.makeText(this, "再按一次退出态界", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode,
            @NonNull String[] permissions,
            @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERMISSION_CODE && pendingWebPermissionRequest != null) {
            PermissionRequest req = pendingWebPermissionRequest;
            pendingWebPermissionRequest = null;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED
                    && isAllowedLocalOrigin(req.getOrigin()) && requestsVideoCapture(req)) {
                req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                req.deny();
            }
        }
    }
}
