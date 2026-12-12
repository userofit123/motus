package org.motus.app;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The fasting widgets on the home screen (FastWidgets). The page hands over what they show (fastWidgets.ts), kept in
 * the app's private storage; Start, End and a tap on a widget open the app with the widget's action, which goes to the
 * page as an "action" event. It is kept until the page listens, so the tap that started the app is not lost.
 */
@CapacitorPlugin(name = "MotusWidgets")
public class MotusWidgetsPlugin extends Plugin {
    @Override
    public void load() { take(getActivity().getIntent()); }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        take(intent);
    }

    private void take(Intent it) {
        if (it == null || !FastWidgets.ACTION.equals(it.getAction())) return;
        // only the widgets' own intents (they carry the app's secret); another app can't start or end a fast this way
        if (!FastWidgets.nonce(getContext()).equals(it.getStringExtra("n"))) return;
        String a = it.getStringExtra(FastWidgets.EXTRA);
        // once: coming back to the app, or the screen turning, doesn't run it again
        it.setAction(null);
        if (a == null) return;
        JSObject o = new JSObject();
        o.put("action", a);
        notifyListeners("action", o, true);
    }

    /** What the widgets show, as JSON (see fastWidgets.ts); every widget is drawn again with it. */
    @PluginMethod
    public void set(PluginCall call) {
        String state = call.getString("state");
        if (state == null) { call.reject("No state"); return; }
        FastWidgets.save(getContext(), state);
        call.resolve();
    }
}
