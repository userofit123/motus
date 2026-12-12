package org.motus.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.content.ContextCompat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Fasting on the home screen (M-301): Running (the fast under way as a ring with the time so far, and End), Start (the
 * window Start uses, and Start; End while one runs) and Goal (this week's fasting goal as a ring). They draw only what
 * the app handed over (MotusWidgetsPlugin), kept in the app's private storage: no sign-in, no server, no database, so
 * local and server accounts work the same. Start and End open the app, which does it the way the + sheet does (an early
 * end asks first). The time so far counts on its own (a Chronometer); the ring is drawn again every 30 minutes.
 */
public final class FastWidgets {
    static final String ACTION = "org.motus.app.WIDGET", EXTRA = "widget";
    private static final String PREFS = "motus_widgets", KEY = "state";

    private FastWidgets() {}

    /** A secret kept in the app's private storage and put in the widgets' intents, so another app can't start or end a fast
     *  through the exported MainActivity with the same action */
    static String nonce(Context ctx) {
        android.content.SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String n = p.getString("nonce", null);
        if (n == null) { n = UUID.randomUUID().toString(); p.edit().putString("nonce", n).commit(); }
        return n;
    }

    static void save(Context ctx, String state) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, state).apply();
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        for (Class<?> c : new Class<?>[] { Running.class, Start.class, Goal.class }) {
            for (int id : m.getAppWidgetIds(new ComponentName(ctx, c))) m.updateAppWidget(id, draw(ctx, c));
        }
    }

    /** null until the app has run with an account open */
    private static JSONObject state(Context ctx) {
        String s = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null);
        try { return s == null ? null : new JSONObject(s); } catch (Exception e) { return null; }
    }

    private static RemoteViews draw(Context ctx, Class<?> c) {
        JSONObject s = state(ctx);
        return c == Running.class ? running(ctx, s) : c == Start.class ? start(ctx, s) : goal(ctx, s);
    }

    // ---- the three widgets

    private static RemoteViews running(Context ctx, JSONObject s) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_fast_running);
        JSONObject r = s == null ? null : s.optJSONObject("running"), last = s == null ? null : s.optJSONObject("last");
        v.setOnClickPendingIntent(R.id.wf_root, open(ctx, "fasting", 40));
        if (r != null) {
            long start = r.optLong("startedAt"), target = Math.round(r.optDouble("targetH") * 3600000);
            long now = System.currentTimeMillis(), end = start + target;
            v.setTextViewText(R.id.wf_title, r.optString("window") + " fast");
            // full once reached, without the check: the time so far sits inside this ring
            v.setImageViewBitmap(R.id.wf_ring, ring(ctx, (double) (now - start) / target, false));
            v.setChronometer(R.id.wf_time, SystemClock.elapsedRealtime() - (now - start), null, true);
            v.setViewVisibility(R.id.wf_time, View.VISIBLE);
            v.setTextViewText(R.id.wf_sub, "of " + num(r.optDouble("targetH")) + " h");
            v.setTextViewText(R.id.wf_line, now >= end ? "Length reached" : "Ends " + when(ctx, end));
            button(ctx, v, R.id.wf_btn, "End", "end", 41);
        } else {
            v.setTextViewText(R.id.wf_title, "Fasting");
            v.setImageViewBitmap(R.id.wf_ring, ring(ctx, 0, false));
            v.setChronometer(R.id.wf_time, SystemClock.elapsedRealtime(), null, false);
            v.setViewVisibility(R.id.wf_time, View.GONE);
            v.setTextViewText(R.id.wf_sub, "Not fasting");
            v.setTextViewText(R.id.wf_line, idleLine(s, last));
            if (s != null && s.optBoolean("on")) button(ctx, v, R.id.wf_btn, "Start", "start", 42);
            else button(ctx, v, R.id.wf_btn, "Open", "fasting", 43);
        }
        return v;
    }

    private static RemoteViews start(Context ctx, JSONObject s) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_fast_start);
        JSONObject r = s == null ? null : s.optJSONObject("running"), next = s == null ? null : s.optJSONObject("next");
        v.setOnClickPendingIntent(R.id.wf_root, open(ctx, "fasting", 50));
        if (r != null) {
            long end = r.optLong("startedAt") + Math.round(r.optDouble("targetH") * 3600000);
            v.setTextViewText(R.id.wf_title, r.optString("window") + " fast running");
            v.setTextViewText(R.id.wf_line, System.currentTimeMillis() >= end ? "Length reached" : "Ends " + when(ctx, end));
            button(ctx, v, R.id.wf_btn, "End", "end", 51);
        } else if (s != null && s.optBoolean("on")) {
            v.setTextViewText(R.id.wf_title, "Start fasting");
            v.setTextViewText(R.id.wf_line, startLine(next));
            button(ctx, v, R.id.wf_btn, "Start", "start", 52);
        } else {
            v.setTextViewText(R.id.wf_title, "Fasting");
            v.setTextViewText(R.id.wf_line, idleLine(s, null));
            button(ctx, v, R.id.wf_btn, "Open", "fasting", 53);
        }
        return v;
    }

    private static RemoteViews goal(Context ctx, JSONObject s) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_fast_goal);
        JSONObject g = s == null ? null : s.optJSONObject("goal");
        v.setOnClickPendingIntent(R.id.wf_root, open(ctx, "goals", 60));
        if (g != null) {
            v.setTextViewText(R.id.wf_title, g.optString("title"));
            v.setImageViewBitmap(R.id.wf_ring, ring(ctx, g.optDouble("pct"), g.optBoolean("done")));
            v.setTextViewText(R.id.wf_sub, g.optString("value"));
            v.setTextViewText(R.id.wf_line, g.optString("target") + " this week");
        } else {
            v.setTextViewText(R.id.wf_title, "Fasting goal");
            v.setImageViewBitmap(R.id.wf_ring, ring(ctx, 0, false));
            v.setTextViewText(R.id.wf_sub, "-");
            v.setTextViewText(R.id.wf_line, s == null || !s.optBoolean("on") ? idleLine(s, null) : "No weekly fasting goal yet. Tap to set one in Goals.");
        }
        return v;
    }

    // ---- pieces they share

    /** the window Start uses and where it comes from (worded as the + sheet's Start fasting) */
    private static String startLine(JSONObject next) {
        String from = next == null ? "" : next.optString("from");
        String why = from.equals("schedule") ? "your schedule's window" : from.equals("chosen") ? "your fasting window" : from.equals("last") ? "the window you used last" : "";
        return why.isEmpty() ? "Time a fast against a window such as 16:8" : next.optString("window") + ", " + why;
    }

    /** what an idle widget says: the last fast, or why there is nothing to show */
    private static String idleLine(JSONObject s, JSONObject last) {
        if (s == null) return "Open Motus once to show your fasts here";
        if (!s.optBoolean("on")) return "Switch on Fasting in Motus: Settings, Features";
        if (last != null && !last.optString("length").isEmpty()) return "Last fast " + last.optString("length") + ", " + last.optString("window");
        return "Time a fast against a window such as 16:8";
    }

    private static void button(Context ctx, RemoteViews v, int id, String label, String action, int code) {
        v.setTextViewText(id, label);
        v.setOnClickPendingIntent(id, open(ctx, action, code));
    }

    /** opens the app with the widget's action (each action its own request code, so their extras don't replace each other) */
    private static PendingIntent open(Context ctx, String action, int code) {
        Intent it = new Intent(ctx, MainActivity.class).setAction(ACTION).putExtra(EXTRA, action).putExtra("n", nonce(ctx))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(ctx, code, it, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /** "14:05" today, "Tue 14:05" on another day, in the phone's 12 or 24 hour clock */
    private static String when(Context ctx, long ms) {
        String t = DateFormat.getTimeFormat(ctx).format(new Date(ms));
        return DateUtils.isToday(ms) ? t : new SimpleDateFormat("EEE", Locale.getDefault()).format(new Date(ms)) + " " + t;
    }

    private static String num(double h) { return h == Math.rint(h) ? String.valueOf((long) h) : String.valueOf(h); }

    /** the ring as the app draws it: a track and the part done from the top; full with a check once reached */
    private static Bitmap ring(Context ctx, double pct, boolean done) {
        float d = ctx.getResources().getDisplayMetrics().density, w = 7 * d;
        int size = Math.round(88 * d);
        Bitmap b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(w);
        p.setStrokeCap(Paint.Cap.ROUND);
        RectF r = new RectF(w / 2, w / 2, size - w / 2, size - w / 2);
        p.setColor(ContextCompat.getColor(ctx, R.color.widget_track));
        c.drawArc(r, 0, 360, false, p);
        float sweep = done ? 360 : (float) (360 * Math.max(0, Math.min(1, pct)));
        p.setColor(ContextCompat.getColor(ctx, R.color.widget_acc));
        if (sweep > 0) c.drawArc(r, -90, sweep, false, p);
        // reached: the full ring holds a thin check, as Ring.vue draws it
        if (done) {
            Path k = new Path();
            float m = size / 2f, u = size * 0.12f;
            k.moveTo(m - u, m);
            k.lineTo(m - u / 3, m + u * 0.7f);
            k.lineTo(m + u, m - u * 0.6f);
            p.setStrokeWidth(w / 2);
            c.drawPath(k, p);
        }
        return b;
    }

    // ---- the widgets as Android knows them (AndroidManifest.xml, res/xml/widget_fast_*.xml)

    private static void update(Context ctx, AppWidgetManager m, int[] ids, Class<?> c) {
        for (int id : ids) m.updateAppWidget(id, draw(ctx, c));
    }

    public static class Running extends AppWidgetProvider {
        @Override
        public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) { update(ctx, m, ids, Running.class); }
    }

    public static class Start extends AppWidgetProvider {
        @Override
        public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) { update(ctx, m, ids, Start.class); }
    }

    public static class Goal extends AppWidgetProvider {
        @Override
        public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) { update(ctx, m, ids, Goal.class); }
    }
}
