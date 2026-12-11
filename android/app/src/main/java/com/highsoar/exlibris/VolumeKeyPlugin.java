package com.highsoar.exlibris;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "VolumeKeyPlugin")
public class VolumeKeyPlugin extends Plugin {

    private static volatile boolean captureEnabled = false;
    private static volatile VolumeKeyPlugin instance;

    @Override
    public void load() {
        super.load();
        instance = this;
        captureEnabled = false;
    }

    @Override
    protected void handleOnDestroy() {
        captureEnabled = false;
        if (instance == this) {
            instance = null;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setCaptureEnabled(PluginCall call) {
        captureEnabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        call.resolve();
    }

    public static boolean isCaptureEnabled() {
        return captureEnabled;
    }

    public static void emitVolumeKey(String direction) {
        VolumeKeyPlugin plugin = instance;
        if (plugin == null || !captureEnabled) {
            return;
        }
        JSObject payload = new JSObject();
        payload.put("direction", direction);
        plugin.notifyListeners("volumeKeyPressed", payload);
    }
}
