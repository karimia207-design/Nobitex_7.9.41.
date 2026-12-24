package ir.nobitex.scanner;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import java.lang.ref.WeakReference;
import android.os.PowerManager;
import android.text.TextUtils;
import android.util.Log;
import org.json.JSONObject;
import org.json.JSONException;

public class MarketMonitorService extends Service {
    private static final String ACTION_START = "ir.nobitex.scanner.action.MONITOR_SESSION";
    private static final String PREFS = "nobitex_background_monitor";
    private static final String KEY_ACTIVE = "active";
    private static final String KEY_USER_STOPPED = "user_stopped";
    private static final String KEY_STARTED = "monitor_started_ms";
    private static final String KEY_PREVIOUS_START = "previous_start_ms";
    private static final String KEY_PREVIOUS_END = "previous_end_ms";
    public static long[] sessionTimes(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        return new long[]{requested(context) ? prefs.getLong(KEY_STARTED, 0L) : 0L,
            prefs.getLong(KEY_PREVIOUS_START, 0L), prefs.getLong(KEY_PREVIOUS_END, 0L)};
    }
    private static final int SERVICE_NOTIFICATION_ID = 75801;
    public static final String SERVICE_CHANNEL_ID = "nobitex_background_monitor";
    private static final String CONNECTION_CHANNEL_ID = "nobitex_connection_loss";
    private static final int CONNECTION_NOTIFICATION_ID = 75803;
    public static final String ALERT_CHANNEL_ID = "nobitex_entry_alerts";
    private static volatile MarketMonitorService instance;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wakeLock;
    private long lastHeartbeatAt;
    private volatile boolean started;
    private static WeakReference<WebView> engine = new WeakReference<>(null);
    // WebView and lifecycle callbacks run on the main looper. Invalidate replies
    // from the previous Activity, including callbacks queued before a stop.
    private BackgroundScanner fallback;
    private static boolean requested(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        return prefs.getBoolean(KEY_ACTIVE, false) && !prefs.getBoolean(KEY_USER_STOPPED, false);
    }
    // All ownership changes are serialized on the main looper. Only a visible
    // Activity can opt in; a queued service start cannot undo a later exit.
    public static void beginSession(Context context, WebView view) {
        if (view == null || engine.get() != view) throw new IllegalStateException("Stale screen");
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        SharedPreferences.Editor edit = prefs.edit();
        if (!requested(context) || prefs.getLong(KEY_STARTED, 0L) <= 0L) {
            edit.putLong(KEY_STARTED, System.currentTimeMillis());
        }
        edit.putBoolean(KEY_ACTIVE, true).putBoolean(KEY_USER_STOPPED, false).apply();
        if (isRunning()) return;
        Intent start = new Intent(context, MarketMonitorService.class).setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(start);
        else context.startService(start);
    }
    public static void endSession(Context context, WebView view) {
        if (view == null || engine.get() != view) throw new IllegalStateException("Stale screen");
        finishSession(context);
    }
    private static void finishSession(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        SharedPreferences.Editor edit = prefs.edit();
        long startedAt = prefs.getLong(KEY_STARTED, 0L);
        if (requested(context) && startedAt > 0L) {
            edit.putLong(KEY_PREVIOUS_START, startedAt).putLong(KEY_PREVIOUS_END, System.currentTimeMillis());
        }
        if (!edit.remove(KEY_STARTED)
                .putBoolean(KEY_USER_STOPPED, true).putBoolean(KEY_ACTIVE, false).commit()) {
            throw new IllegalStateException("Could not persist exit");
        }
        MarketMonitorService service = instance;
        if (service != null) service.shutdown();
        context.stopService(new Intent(context, MarketMonitorService.class));
    }
    // One service-owned ring for both renderers. Never store account or quote data.
    private static final java.util.ArrayDeque<JSONObject> journal38 = new java.util.ArrayDeque<>();
    public static String history38() {
        synchronized(journal38) { return new org.json.JSONArray(journal38).toString(); }
    }
    private long lastSample38;
    private String previous38="";
    private JSONObject reply38;
    private WebView source38;
    private long replyAt38;
    private void record38(String event) {
        long now=SystemClock.elapsedRealtime();
        WebView current=engine.get();
        String owner=current==null?"none":fallback!=null&&fallback.view==current?"background":"page";
        String net="unknown";
        try {
            android.net.ConnectivityManager cm=(android.net.ConnectivityManager)getSystemService(CONNECTIVITY_SERVICE);
            if(Build.VERSION.SDK_INT>=23){
                android.net.NetworkCapabilities caps=cm.getNetworkCapabilities(cm.getActiveNetwork());
                net=caps==null?"absent":caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)?"validated":"unvalidated";
            }
        } catch(RuntimeException ignored) {}
        boolean screen=((PowerManager)getSystemService(POWER_SERVICE)).isInteractive();
        boolean locked=((android.app.KeyguardManager)getSystemService(KEYGUARD_SERVICE)).isKeyguardLocked();
        String state=owner+net+screen+locked;
        if(event.equals("sample") && state.equals(previous38) && now-lastSample38<30000L)return;
        previous38=state; lastSample38=now;
        try {
            JSONObject row=new JSONObject().put("at",System.currentTimeMillis()).put("elapsedMs",now).put("event",event)
                .put("owner",owner).put("interactive",screen).put("locked",locked).put("network",net);
            if(current!=null && source38==current && reply38!=null){
                row.put("replyAgeMs",now-replyAt38).put("candleAt",reply38.optLong("engineProgressAt"))
                   .put("validScanAt",reply38.optLong("validScanAt38")).put("coverage",reply38.optJSONObject("coverage"));
            }
            synchronized(journal38){while(journal38.size()>=1440)journal38.removeFirst();journal38.addLast(row);}
        } catch(JSONException ignored) {}
    }
    private final Runnable sampler38=new Runnable(){public void run(){
        if(!started || instance!=MarketMonitorService.this)return;
        record38("sample"); handler.postDelayed(this,5000L);
    }};
    private long lastProof37;
    public static String proof37(Context context) {
        SharedPreferences p = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        return new org.json.JSONArray().put(p.getLong("bgPulse37",0L)).put(p.getLong("bgProgress37",0L)).put(p.getString("bgCoverage37", "")).toString();
    }
    private boolean recoveryQueued;
    private final Runnable recoverScanner = this::restoreScanner;
    private void restoreScanner() {
        recoveryQueued = false;
        if (!started || instance != this || engine.get() != null || !requested(this)) return;
        try {
            fallback = new BackgroundScanner(getApplicationContext(), this::lostRenderer);
            engine = new WeakReference<>(fallback.view);
            lastHeartbeatAt = SystemClock.elapsedRealtime();
            stale = false;
            acquireOrRenewWakeLock();
            handler.removeCallbacks(enginePulse);
            handler.postDelayed(enginePulse, 1500L);
        } catch (RuntimeException error) {
            Log.w("NobitexMonitor", "Cannot restore local scanner", error);
            discardFallback();
            scheduleRecovery(30_000L);
        }
    }
    private void lostRenderer(WebView view) {
        if (fallback == null || fallback.view != view) return;
        discardFallback();
        scheduleRecovery(5000L);
    }
    private void discardFallback() {
        if (fallback == null) return;
        BackgroundScanner old = fallback;
        fallback = null;
        if (engine.get() == old.view) engine.clear();
        invalidatePulse();
        old.close();
    }
    private void scheduleRecovery(long delay) {
        handler.removeCallbacks(recoverScanner);
        recoveryQueued = started && engine.get() == null;
        if (recoveryQueued) handler.postDelayed(recoverScanner, delay);
    }
    private void shutdown() {
        started = false;
        handler.removeCallbacksAndMessages(null);
        invalidatePulse();
        discardFallback();
        releaseWakeLock();
    }
    public static void attachEngine(WebView view) {
        boolean changed = engine.get() != view;
        MarketMonitorService service = instance;
        if (service != null) {
            service.recoveryQueued = false;
            service.handler.removeCallbacks(service.recoverScanner);
            service.discardFallback();
        }
        engine = new WeakReference<>(view);
        if (service == null || !service.started) return;
        if (changed) {
            service.invalidatePulse();
            service.lastHeartbeatAt = SystemClock.elapsedRealtime();
        }
        service.handler.removeCallbacks(service.enginePulse);
        service.handler.post(service.enginePulse);
    }
    public static void detachEngine(WebView view) {
        if (engine.get() != view) return;
        engine.clear();
        if (instance != null) {
            instance.invalidatePulse();
            instance.scheduleRecovery(750L);
        }
    }
    private static final long PULSE_TIMEOUT = 20_000L;
    private static final long RECOVERY_INTERVAL = 45_000L;
    private static final long STALE_AFTER = 120_000L;
    private long pulseStarted, pulseId, lastRecoveryAt;
    private static final long ENGINE_STALL = 5 * 60_000L;
    private long pendingEngineSince, engineProgressAt, lastEngineRecovery;
    private boolean stale;
    private void invalidatePulse() {
        source38=null; reply38=null;
        pulseId++; pulseStarted = 0;
        pendingEngineSince = engineProgressAt = 0;
    }

    // Bounded public-only history worker, independent of JS timers. Never reads account state.
    private final java.util.concurrent.ExecutorService historyWorker = java.util.concurrent.Executors.newSingleThreadExecutor();
    private volatile java.net.HttpURLConnection activeHistory;
    private volatile long retryHistory, transferred;
    private volatile String issue33 = "";
    private volatile boolean fetching;
    private int failures33, cursor33;
    private String[] jobs33 = new String[0];
    private long next33, pulse33, progressWall, lastDelivery;
    private String detail33 = "";
    private void plan33(JSONObject result, WebView view, long now) {
        pulse33 = now;
        retryHistory = Math.max(retryHistory, result.optLong("cooldown",0));
        org.json.JSONArray a = result.optJSONArray("jobs");
        java.util.ArrayList<String> allowed = new java.util.ArrayList<>();
        if (a != null) for (int i=0;i<Math.min(60,a.length());i++) {
            String job=a.optString(i);
            if(job.matches("[A-Z0-9][A-Z0-9_]{0,23}USDT[|](5m|15m)")) allowed.add(job);
        }
        jobs33=allowed.toArray(new String[0]);
        JSONObject h=result.optJSONObject("coverage");
        progressWall=result.optLong("engineProgressAt",0);
        boolean empty=h!=null && h.optInt("total")>0 && h.optInt("usable")==0;
        if (h!=null) detail33=h.optString("state")+" • "+h.optInt("usable")+"/"+h.optInt("total")+" • "+(issue33.isEmpty()?result.optString("lastIssue",""):issue33)+" • پیشرفت: "+(progressWall>0?android.text.format.DateFormat.getTimeFormat(this).format(new java.util.Date(progressWall)):"—");
        if(empty)showHealth(true);
        if(now-lastDelivery<8000)return;
        lastDelivery=now;
        view.evaluateJavascript("window.nobitexNativeInfo33?.("+transferred+","+JSONObject.quote(issue33)+")",null);
        android.content.SharedPreferences cache=getSharedPreferences("public33",MODE_PRIVATE);
        for(String job:jobs33){
            long at=cache.getLong(job+"_at",0);
            if(at<=0||System.currentTimeMillis()-at>90000)continue;
            String data=cache.getString(job,null);
            if(data!=null){
                view.evaluateJavascript("window.nobitexCache33?.("+JSONObject.quote(job)+","+at+",JSON.parse("+JSONObject.quote(data)+"))",null);
                cache.edit().remove(job).remove(job+"_at").apply();break;
            }
        }
    }
    private void independent33(long now){
        if(!started||fetching||jobs33.length==0||now<next33||System.currentTimeMillis()<retryHistory)return;
        if(now-pulse33<45000 && !stalled32)return;
        String job=jobs33[cursor33++%jobs33.length];
        next33=now+15000;fetching=true;
        historyWorker.execute(()->{
            java.net.HttpURLConnection c=null;
            try{
                if(!started)return;
                int split=job.indexOf('|');
                String url="https://apiv2.nobitex.ir/market/udf/history?symbol="+job.substring(0,split)+"&resolution="+(job.endsWith("|5m")?5:15)+"&countback=500&to="+System.currentTimeMillis()/1000;
                c=(java.net.HttpURLConnection)new java.net.URL(url).openConnection();activeHistory=c;
                c.setConnectTimeout(5000);c.setReadTimeout(9000);c.setInstanceFollowRedirects(false);c.setUseCaches(false);
                int code=c.getResponseCode();
                if(code==429){long wait=c.getHeaderFieldInt("Retry-After",120);retryHistory=Math.max(retryHistory,System.currentTimeMillis()+Math.max(120L,wait)*1000L);}
                if(code!=200)throw new java.io.IOException("HTTP "+code);
                java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();
                try(java.io.InputStream in=c.getInputStream()){
                    byte[] buf=new byte[8192];
                    for(int n;(n=in.read(buf))!=-1;){
                        if(!started||bytes.size()+n>196608)throw new java.io.IOException("limit");
                        bytes.write(buf,0,n);transferred+=n;
                    }
                }
                JSONObject data=new JSONObject(bytes.toString("UTF-8"));
                if(!"ok".equals(data.optString("s"))||data.getJSONArray("t").length()==0)throw new java.io.IOException("no_data");
                if(started){
                    android.content.SharedPreferences cache=getSharedPreferences("public33",MODE_PRIVATE);
                    android.content.SharedPreferences.Editor edit=cache.edit();
                    if(cache.getAll().size()>=40)edit.clear();
                    edit.putString(job,data.toString()).putLong(job+"_at",System.currentTimeMillis()).apply();
                }
                failures33=0;issue33="";
            }catch(Exception ex){
                issue33=ex instanceof java.net.UnknownHostException?"DNS":ex instanceof java.net.SocketTimeoutException?"timeout":String.valueOf(ex.getMessage()).matches("HTTP [0-9]+|no_data")?ex.getMessage():"network";
                retryHistory=Math.max(retryHistory,System.currentTimeMillis()+Math.min(300000L,15000L<<Math.min(5,failures33++)));
            }finally{if(c!=null)c.disconnect();activeHistory=null;fetching=false;}
        });
    }
    private boolean stalled32;
    private void showHealth(boolean fault) {
        if (stalled32 == fault) return;
        stalled32 = fault;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(SERVICE_NOTIFICATION_ID, buildServiceNotification());
        } catch (RuntimeException ex) { Log.w("NobitexMonitor", "Status notification unavailable", ex); }
    }
    private void watchEngine(WebView view, JSONObject result) {
        long now = SystemClock.elapsedRealtime();
        long progress = result.optLong("engineProgressAt", 0L);
        plan33(result,view,now);
        JSONObject coverage=result.optJSONObject("coverage");
        if (progress > 0 && coverage!=null && coverage.optInt("usable")>0) showHealth(false);
        if (!result.optBoolean("engineWorkPending", false)) { pendingEngineSince = 0; engineProgressAt = progress; return; }
        if (pendingEngineSince == 0 || progress != engineProgressAt) pendingEngineSince = now;
        engineProgressAt = progress;
        if (now - pendingEngineSince < ENGINE_STALL || (lastEngineRecovery != 0 && now - lastEngineRecovery < ENGINE_STALL)) return;
        showHealth(true);
        lastEngineRecovery = pendingEngineSince = now;
        // A responsive bridge is not proof of scanner progress. Never reload a live Activity.
        if (fallback != null && fallback.view == view) {
            discardFallback();
            scheduleRecovery(5000L);
        } else {
            view.onResume();
            view.evaluateJavascript("window.nobitexRecover32?.()", null);
        }
    }

    private void acceptStatus(String status) {
        if (!started || instance != this || TextUtils.isEmpty(status)) return;
        lastHeartbeatAt = SystemClock.elapsedRealtime();
        stale = false;
        if (wakeLock == null || !wakeLock.isHeld()) acquireOrRenewWakeLock();
    }

    private final Runnable enginePulse = new Runnable() {
        @Override public void run() {
            if (!started || instance != MarketMonitorService.this) return;
            WebView view = engine.get();
            long now = SystemClock.elapsedRealtime();
            independent33(SystemClock.elapsedRealtime());
            if (view == null && !recoveryQueued) scheduleRecovery(750L);
            if (view != null && (pulseStarted == 0 || now - pulseStarted >= PULSE_TIMEOUT)) {
                final long id = ++pulseId;
                pulseStarted = now;
                try {
                    if (now - lastHeartbeatAt >= RECOVERY_INTERVAL && now - lastRecoveryAt >= RECOVERY_INTERVAL) {
                        lastRecoveryAt = now;
                        // Resume this WebView only. Do not reload the page or globally resume timers.
                        view.onResume();
                    }
                    view.evaluateJavascript("typeof window.nobitexMonitorPulse==='function' ? window.nobitexMonitorPulse() : null", reply -> {
                        if (!started || instance != MarketMonitorService.this || id != pulseId || engine.get() != view) return;
                        pulseStarted = 0;
                        if (SystemClock.elapsedRealtime() - now >= PULSE_TIMEOUT || reply == null || !reply.startsWith("{")) return;
                        try {
                            JSONObject result = new JSONObject(reply);
                            reply38=result; source38=view; replyAt38=SystemClock.elapsedRealtime();
                            if (result.optBoolean("running", false)) {
                                acceptStatus(result.optString("status", ""));
                                if (fallback != null && fallback.view == view) {
                                    long wall = System.currentTimeMillis();
                                    if (wall - lastProof37 >= 30000L) {
                                        lastProof37 = wall;
                                        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                                            .putLong("bgPulse37", wall)
                                            .putLong("bgProgress37", result.optLong("engineProgressAt", 0L))
                                            .putString("bgCoverage37", result.optString("coverage", ""))
                                            .apply();
                                    }
                                }
                                watchEngine(view, result);
                            } else pendingEngineSince = 0;
                        } catch (JSONException error) {
                            Log.w("NobitexMonitor", "Invalid monitor response");
                        }
                    });
                } catch (RuntimeException error) {
                    pulseStarted = 0;
                    Log.w("NobitexMonitor", "WebView pulse failed", error);
                }
            }
            handler.postDelayed(this, 4000L);
        }
    };

    private final Runnable wakeRenewal = new Runnable() {
        @Override public void run() {
            if (!started) return;
            if (engine.get() != null && !stale && SystemClock.elapsedRealtime() - lastHeartbeatAt <= STALE_AFTER) acquireOrRenewWakeLock();
            handler.postDelayed(this, 4 * 60 * 1000L);
        }
    };

    private final Runnable heartbeatWatch = new Runnable() {
        @Override public void run() {
            if (!started) return;
            long age = SystemClock.elapsedRealtime() - lastHeartbeatAt;
            if (age > STALE_AFTER && !stale) {
                stale = true;
                showHealth(true);
                // Rebuild only an unresponsive service-owned page, never a live Activity.
                releaseWakeLock();
                if (fallback != null) {
                    discardFallback();
                    scheduleRecovery(5000L);
                }
            }
            handler.postDelayed(this, 30_000L);
        }
    };

    @Override public void onCreate() {
        super.onCreate();
        instance = this;
        createChannels(this);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (!requested(this) || (intent != null && !ACTION_START.equals(intent.getAction()))) {
            shutdown();
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (started) return START_STICKY;
        try {
            invalidatePulse();
            stale = false;
            lastRecoveryAt = lastHeartbeatAt = SystemClock.elapsedRealtime();
            Notification notification = buildServiceNotification();
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(SERVICE_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(SERVICE_NOTIFICATION_ID, notification);
            }
            if(!started)record38("start");
            started = true;
            handler.removeCallbacks(sampler38);
            handler.post(sampler38);
            if (engine.get() != null) acquireOrRenewWakeLock();
            else scheduleRecovery(750L);
            handler.removeCallbacks(wakeRenewal);
            handler.removeCallbacks(heartbeatWatch);
            handler.removeCallbacks(enginePulse);
            handler.postDelayed(enginePulse, 4000L);
            handler.postDelayed(wakeRenewal, 4 * 60 * 1000L);
            handler.postDelayed(heartbeatWatch, 30_000L);
        } catch (Exception error) {
            Log.w("NobitexMonitor", "Foreground service unavailable", error);
            shutdown();
            stopSelf(startId);
            return START_NOT_STICKY;
        }
        return START_STICKY;
    }

    public static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            SERVICE_CHANNEL_ID, "پایش پس‌زمینه نوبیتکس", NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("نشان ثابت و بی‌صدای سرویس؛ مستقل از اعلان تأیید ورود");
        channel.setShowBadge(false);
        channel.setSound(null, null);
        channel.enableVibration(false);
        manager.createNotificationChannel(channel);
        manager.cancel("nobitex-connection", CONNECTION_NOTIFICATION_ID);
        if (manager.getNotificationChannel(CONNECTION_CHANNEL_ID) != null) manager.deleteNotificationChannel(CONNECTION_CHANNEL_ID);
        createAlertChannel(context);
    }

    public static void createAlertChannel(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(ALERT_CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            ALERT_CHANNEL_ID, "هشدار موقعیت ورود", NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("هشدار هنگام تأیید کامل شروط و ماشه ورود سامانه");
        channel.enableVibration(true);
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
        manager.createNotificationChannel(channel);
    }

    private Notification buildServiceNotification() {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 7580, open,
            PendingIntent.FLAG_UPDATE_CURRENT | immutableFlag());
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, SERVICE_CHANNEL_ID)
            : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.ic_popup_sync)
            .setContentTitle("پایش پس‌زمینه نوبیتکس")
            .setContentText(stalled32 ? "پایش با وقفه روبه‌رو است؛ بازیابی • "+detail33 : "برای مدیریت پایش، برنامه را باز کنید.")
            .setShowWhen(false)
            .setPriority(Notification.PRIORITY_LOW)
            .setSound(null)
            .setDefaults(0)
            .setContentIntent(content)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE);
        return builder.build();
    }

    private int immutableFlag() {
        return Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0;
    }

    private void acquireOrRenewWakeLock() {
        try {
            PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
            if (power == null) return;
            if (wakeLock == null) {
                wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, getPackageName() + ":MarketMonitor");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) wakeLock.acquire(5 * 60 * 1000L);
            else {
                wakeLock.release();
                wakeLock.acquire(5 * 60 * 1000L);
            }
        } catch (Exception error) {
            Log.w("NobitexMonitor", "WakeLock acquire/renew failed", error);
        }
    }

    private void releaseWakeLock() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); }
        catch (Exception error) {
            Log.w("NobitexMonitor", "WakeLock release failed", error);
        }
    }

    public static boolean isRunning() {
        MarketMonitorService service = instance;
        return service != null && service.started;
    }

    public static boolean wasStoppedByUser(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_USER_STOPPED, false);
    }

    public static void updateStatus(String value) {
        MarketMonitorService service = instance;
        if (service == null || !service.started) return;
        final long received = SystemClock.elapsedRealtime();
        service.handler.post(() -> {
            if (received >= service.lastHeartbeatAt && SystemClock.elapsedRealtime() - received < PULSE_TIMEOUT) {
                service.acceptStatus(value);
            }
        });
    }

    public static final String EXTRA_ENTRY_SYMBOL = "ir.nobitex.scanner.ENTRY_SYMBOL";
    public static final String ACTION_ENTRY = "ir.nobitex.scanner.OPEN_ENTRY.";

    public static String entryChannelStatus(Context context) {
        createAlertChannel(context);
        if(Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)return "permission";
        NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager==null)return "unavailable";
        if(Build.VERSION.SDK_INT>=24&&!manager.areNotificationsEnabled())return "permission";
        if(Build.VERSION.SDK_INT>=26){
            NotificationChannel entry=manager.getNotificationChannel(ALERT_CHANNEL_ID);
            if(entry==null||entry.getImportance()==NotificationManager.IMPORTANCE_NONE)return "channel";
            if(entry.getImportance()<NotificationManager.IMPORTANCE_HIGH||entry.getSound()==null)return "quiet";
        }
        return "enabled";
    }

    public static synchronized String postEntryNotification(Context context, String title, String body, String tag, String symbol, boolean confirmed) {
        if (!confirmed || symbol == null || !symbol.matches("[A-Z0-9_]{1,24}USDT") || tag == null ||
            !tag.matches(symbol + ":[0-9]{1,15}")) return "unconfirmed";
        if (!requested(context)) return "disabled";
        long candle = Long.parseLong(tag.substring(symbol.length() + 1));
        SharedPreferences ledger = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        String sentKey = "entry:" + symbol;
        if (ledger.getLong(sentKey, 0L) >= candle) return "unknown";
        createAlertChannel(context);
        if (Build.VERSION.SDK_INT >= 33
            && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            return "permission";
        }
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return "unavailable";
        if (Build.VERSION.SDK_INT >= 24 && !manager.areNotificationsEnabled()) return "permission";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel entry = manager.getNotificationChannel(ALERT_CHANNEL_ID);
            if (entry == null || entry.getImportance() == NotificationManager.IMPORTANCE_NONE) return "channel";
        }
        Intent open = new Intent(context, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        // PendingIntent identity ignores extras. Distinct actions prevent one alert from
        // overwriting another's destination when multiple alerts are still visible.
        String key = TextUtils.isEmpty(tag) ? Long.toString(System.currentTimeMillis()) : tag;
        if (symbol != null && symbol.matches("[A-Z0-9_]{1,24}USDT")) {
            open.setAction(ACTION_ENTRY + symbol + "." + key);
            open.putExtra(EXTRA_ENTRY_SYMBOL, symbol);
        }
        PendingIntent content = PendingIntent.getActivity(context, 7582, open,
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(context, ALERT_CHANNEL_ID)
            : new Notification.Builder(context);
        if (symbol == null || !symbol.matches("[A-Z0-9_]{1,24}USDT") || TextUtils.isEmpty(tag)) return "unconfirmed";
        builder.setSmallIcon(android.R.drawable.ic_dialog_alert)
            .setColor(0xff008577)
            .setContentTitle("تأیید موقعیت ورود دریافت شد")
            .setOnlyAlertOnce(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(content)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_ALARM)
            .setDefaults(Notification.DEFAULT_SOUND | Notification.DEFAULT_VIBRATE);
        // Persist before dispatch: a dead renderer or lost reply must not replay this authorization.
        if (!ledger.edit().putLong(sentKey, candle).commit()) return "unknown";
        manager.notify("nobitex-entry:" + key, 7582, builder.build());
        return "posted"; // Accepted by NotificationManager, not proof of user visibility.
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        if (started) {
            try { finishSession(this); }
            catch (RuntimeException failure) {
                Log.e("NobitexMonitor", "Task exit failed", failure);
                shutdown();
                stopSelf();
            }
        }
    }

    @Override public void onDestroy() {
        record38("destroy"); source38=null; reply38=null;
        historyWorker.shutdownNow();
        java.net.HttpURLConnection running33=activeHistory;
        if(running33!=null)running33.disconnect();
        // Destruction by Android does not cancel the user's requested session.
        shutdown();
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
        else stopForeground(true);
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
