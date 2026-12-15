package com.highsoar.exlibris;

import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.WebViewListener;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VolumeKeyPlugin")
public class VolumeKeyPlugin extends Plugin {

    private static final String EVENT_VOLUME_KEY_PRESSED = "volumeKeyPressed";

    private static volatile boolean captureEnabled = false;
    private static volatile VolumeKeyPlugin instance;

    private WebViewListener webViewListener;

    @Override
    public void load() {
        super.load();
        synchronized (this) {
            instance = this;
            captureEnabled = false;
            Bridge bridge = getBridge();
            if (bridge != null) {
                if (webViewListener != null) {
                    bridge.removeWebViewListener(webViewListener);
                }
                webViewListener = new WebViewListener() {
                    @Override
                    public void onPageStarted(WebView webView) {
                        synchronized (VolumeKeyPlugin.this) {
                            if (instance == VolumeKeyPlugin.this) {
                                captureEnabled = false;
                            }
                        }
                    }
                };
                bridge.addWebViewListener(webViewListener);
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (this) {
            Bridge bridge = getBridge();
            if (bridge != null && webViewListener != null) {
                bridge.removeWebViewListener(webViewListener);
            }
            webViewListener = null;
            if (instance == this) {
                captureEnabled = false;
                instance = null;
            }
        }
        super.handleOnDestroy();
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void addListener(PluginCall call) {
        synchronized (this) {
            if (call != null) {
                super.addListener(call);
            }
        }
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_NONE)
    public void removeListener(PluginCall call) {
        synchronized (this) {
            if (call != null && getBridge() != null) {
                super.removeListener(call);
            }
            if (instance == this && !hasListeners(EVENT_VOLUME_KEY_PRESSED)) {
                captureEnabled = false;
            }
        }
    }

    @Override
    @PluginMethod(returnType = PluginMethod.RETURN_PROMISE)
    public void removeAllListeners(PluginCall call) {
        synchronized (this) {
            if (instance == this) {
                captureEnabled = false;
            }
            if (call != null) {
                super.removeAllListeners(call);
            }
        }
    }

    @Override
    public void removeAllListeners() {
        synchronized (this) {
            if (instance == this) {
                captureEnabled = false;
            }
            super.removeAllListeners();
        }
    }

    @PluginMethod
    public void setCaptureEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        synchronized (this) {
            if (instance == this) {
                captureEnabled = enabled;
            }
        }
        call.resolve();
    }

    private boolean isCaptureActiveLocked() {
        if (instance != this) {
            return false;
        }
        if (!captureEnabled || !hasListeners(EVENT_VOLUME_KEY_PRESSED)) {
            captureEnabled = false;
            return false;
        }
        return true;
    }

    public static boolean isCaptureEnabled() {
        VolumeKeyPlugin plugin = instance;
        if (plugin == null || !captureEnabled) {
            return false;
        }
        synchronized (plugin) {
            return plugin.isCaptureActiveLocked();
        }
    }

    public static void emitVolumeKey(String direction) {
        VolumeKeyPlugin plugin = instance;
        if (plugin == null || !captureEnabled) {
            return;
        }
        synchronized (plugin) {
            if (!plugin.isCaptureActiveLocked()) {
                return;
            }
            JSObject payload = new JSObject();
            payload.put("direction", direction);
            plugin.notifyListeners(EVENT_VOLUME_KEY_PRESSED, payload);
        }
    }
}
