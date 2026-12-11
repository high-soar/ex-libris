package com.highsoar.exlibris;

import android.graphics.Color;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(ScreenPrivacyPlugin.class);
        registerPlugin(VolumeKeyPlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        if (window != null) {
            window.getDecorView().setBackgroundColor(Color.BLACK);
            WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(window, window.getDecorView());
            if (insetsController != null) {
                insetsController.setAppearanceLightStatusBars(false);
                insetsController.setAppearanceLightNavigationBars(false);
            }
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (VolumeKeyPlugin.isCaptureEnabled()) {
            int keyCode = event.getKeyCode();
            if (
                keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
                keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
            ) {
                int action = event.getAction();
                if (action == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0) {
                        VolumeKeyPlugin.emitVolumeKey(
                            keyCode == KeyEvent.KEYCODE_VOLUME_UP
                                ? "up"
                                : "down"
                        );
                    }
                    return true;
                }
                if (action == KeyEvent.ACTION_UP) {
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }
}
