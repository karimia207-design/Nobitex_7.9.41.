package ir.nobitex.scanner.plugins;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import ir.nobitex.scanner.MarketMonitorService;
import com.getcapacitor.Plugin;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.concurrent.atomic.AtomicBoolean;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Provider;
import java.security.Signature;
import java.util.Arrays;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Iterator;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "NobitexNative")
public class NobitexNativePlugin extends Plugin {
    private boolean exiting, rendererGone, listenerInstalled;
    @Override public void load() {
        super.load();
        MarketMonitorService.createChannels(getContext());
        MarketMonitorService.attachEngine(getBridge().getWebView());
        if (getActivity() != null) handleOnNewIntent(getActivity().getIntent());
    }

    private void installRendererRecovery() {
        // Builder replaces the listener list after Plugin.load() returns.
        if (listenerInstalled || Build.VERSION.SDK_INT < 26) return;
        listenerInstalled = true;
        getBridge().addWebViewListener(new com.getcapacitor.WebViewListener() {
            @Override public boolean onRenderProcessGone(android.webkit.WebView view, android.webkit.RenderProcessGoneDetail detail) {
                rendererGone = true;
                MarketMonitorService.detachEngine(view);
                if (view.getParent() instanceof android.view.ViewGroup parent) parent.removeView(view);
                Activity activity = getActivity();
                if (!exiting && activity != null && !activity.isFinishing()) activity.recreate();
                return true;
            }
        });
    }

    @Override protected void handleOnStop() {
        super.handleOnStop();
        android.webkit.WebView ui = getBridge().getWebView();
        if (MarketMonitorService.isRunning()) {
            ui.evaluateJavascript("window.dispatchEvent(new Event('nobitex:handoff37'))", null);
            MarketMonitorService.detachEngine(ui);
        }
    }

    @Override protected void handleOnResume() {
        super.handleOnResume();
        installRendererRecovery();
        if (exiting || rendererGone || getActivity().isFinishing()) return;
        MarketMonitorService.attachEngine(getBridge().getWebView());
        try { MarketMonitorService.beginSession(getContext(), getBridge().getWebView()); }
        catch (RuntimeException error) { android.util.Log.w("NobitexMonitor", "Will retry from active UI", error); }
        getBridge().getWebView().evaluateJavascript("window.dispatchEvent(new Event('nobitex:androidResumed'))", null);
    }

    @Override protected void handleOnDestroy() {
        MarketMonitorService.detachEngine(getBridge().getWebView());
        super.handleOnDestroy();
    }

    private static final ExecutorService EXPORTS = Executors.newSingleThreadExecutor();
    private ReportSpool report;
    private boolean picking;

    @PluginMethod public void monitorHistory38(PluginCall call) {
        JSObject response=new JSObject();
        response.put("rows",MarketMonitorService.history38());
        call.resolve(response);
    }
    @PluginMethod public synchronized void beginReport(PluginCall call) {
        if (report!=null) { call.reject("ذخیرهٔ دیگری در جریان است."); return; }
        try {
            report=new ReportSpool(getContext().getCacheDir(),call.getString("filename",""),call.getInt("size",0));
            JSObject response=new JSObject(); response.put("ticket",report.ticket); call.resolve(response);
        } catch(Exception e){ call.reject("ساخت فایل موقت گزارش ناموفق بود."); }
    }
    private boolean owns(PluginCall call){ return report!=null && report.ticket.equals(call.getString("ticket","")); }
    private void dropReport(){ if(report!=null)report.file.delete(); report=null; picking=false; }
    @PluginMethod public synchronized void abortReport(PluginCall call){
        if(!picking && owns(call))dropReport();
        call.resolve();
    }
    @PluginMethod public synchronized void appendReport(PluginCall call){
        if(!owns(call)||picking){call.reject("شناسهٔ گزارش معتبر نیست.");return;}
        try{report.append(call.getInt("index",-1),call.getString("chunk",""));call.resolve();}
        catch(Exception e){dropReport();call.reject("انتقال گزارش کامل نشد.");}
    }
    @PluginMethod public synchronized void saveReport(PluginCall call) {
        if(!owns(call)||picking||report.file.length()!=report.size){call.reject("گزارش کامل نیست.");return;}
        String name=report.filename;
        Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
        save.setType(name.endsWith(".json") ? "application/json" : "text/csv");
        save.putExtra(Intent.EXTRA_TITLE, name);
        try {
            picking=true;
            startActivityForResult(call, save, "onReportDestination");
        } catch (RuntimeException error) {
            dropReport(); call.reject("فایل‌گزین اندروید باز نشد.");
        }
    }

    @ActivityCallback
    private synchronized void onReportDestination(PluginCall call, ActivityResult result) {
        if(call==null){dropReport();return;}
        if(!owns(call)||!picking){call.reject("نشست ذخیره از دست رفت. دوباره خروجی بگیرید.");return;}
        if(result.getResultCode()!=Activity.RESULT_OK){
            dropReport(); JSObject response=new JSObject();response.put("saved",false);call.resolve(response);return;
        }
        Intent data=result.getData();
        if(data==null||data.getData()==null||!"content".equals(data.getData().getScheme())){
            dropReport();call.reject("مسیر فایل دریافت نشد.");return;
        }
        final ReportSpool ready=report;
        report=null; picking=false;
        android.content.ContentResolver resolver=getContext().getApplicationContext().getContentResolver();
        EXPORTS.execute(()->{
            try{
                byte[] digest;
                try(InputStream in=new FileInputStream(ready.file); OutputStream out=resolver.openOutputStream(data.getData(),"wt")){
                    if(out==null)throw new java.io.IOException();
                    digest=ready.transfer(in,out);out.flush();
                }
                try(InputStream saved=resolver.openInputStream(data.getData())){
                    if(!MessageDigest.isEqual(digest,ready.transfer(saved,null)))throw new java.io.IOException();
                }
                JSObject response=new JSObject();response.put("saved",true);response.put("bytes",ready.size);call.resolve(response);
            }catch(Exception error){call.reject("نوشتن یا بازخوانی گزارش تأیید نشد. دوباره در پوشهٔ دانلود دستگاه ذخیره کنید.");}
            finally{ready.file.delete();}
        });
    }

    // Legacy storage identifiers are intentionally retained so existing 7.5.x
    // installations do not lose credentials when updating the application.
    private static final String PREFS = "nobitex_secure_v756";
    private static final String KEY_ALIAS = "nobitex_scanner_v756_aes_gcm";
    private static final String PUBLIC_KEY = "nobitex_public_key";
    private static final String PRIVATE_KEY = "nobitex_private_key";
    private static final ExecutorService NETWORK = Executors.newSingleThreadExecutor();

    private boolean allowedStorageKey(String key) {
        return PUBLIC_KEY.equals(key) || PRIVATE_KEY.equals(key);
    }

    private SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }

    private String encrypt(String plainText) throws Exception {
        byte[] plainBytes = plainText.getBytes(StandardCharsets.UTF_8);
        byte[] iv = null;
        byte[] encrypted = null;
        byte[] packed = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey());
            iv = cipher.getIV();
            encrypted = cipher.doFinal(plainBytes);
            ByteBuffer buffer = ByteBuffer.allocate(4 + iv.length + encrypted.length);
            buffer.putInt(iv.length);
            buffer.put(iv);
            buffer.put(encrypted);
            packed = buffer.array();
            return Base64.encodeToString(packed, Base64.NO_WRAP);
        } finally {
            Arrays.fill(plainBytes, (byte) 0);
            if (iv != null) Arrays.fill(iv, (byte) 0);
            if (encrypted != null) Arrays.fill(encrypted, (byte) 0);
            if (packed != null) Arrays.fill(packed, (byte) 0);
        }
    }

    private String decrypt(String payload) throws Exception {
        byte[] bytes = Base64.decode(payload, Base64.NO_WRAP);
        ByteBuffer buffer = ByteBuffer.wrap(bytes);
        int ivLength = buffer.getInt();
        if (ivLength < 12 || ivLength > 16 || buffer.remaining() <= ivLength) {
            throw new IllegalArgumentException("Encrypted value is malformed");
        }
        byte[] iv = new byte[ivLength];
        buffer.get(iv);
        byte[] encrypted = new byte[buffer.remaining()];
        buffer.get(encrypted);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    // Legacy account code is not a Capacitor method in this public-only build.
    private void secureGet(PluginCall call) {
        String key = call.getString("key", "");
        if (!PUBLIC_KEY.equals(key)) {
            call.reject("فقط کلید عمومی از لایه بومی قابل خواندن است.");
            return;
        }
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String encrypted = prefs.getString(key, null);
            JSObject result = new JSObject();
            result.put("value", encrypted == null ? "" : decrypt(encrypted));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("خواندن اطلاعات رمزگذاری‌شده ناموفق بود.");
        }
    }

    private void secureSet(PluginCall call) {
        String key = call.getString("key", "");
        String value = call.getString("value", "");
        if (!allowedStorageKey(key) || value.isEmpty()) {
            call.reject("کلید یا مقدار ذخیره‌سازی معتبر نیست.");
            return;
        }
        try {
            String encrypted = encrypt(value);
            boolean saved = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(key, encrypted).commit();
            if (!saved) throw new IllegalStateException("Storage commit failed");
            call.resolve();
        } catch (Exception error) {
            call.reject("ذخیره رمزگذاری‌شده اطلاعات API ناموفق بود.");
        }
    }

    private void secureRemove(PluginCall call) {
        String key = call.getString("key", "");
        if (!allowedStorageKey(key)) {
            call.reject("کلید ذخیره‌سازی مجاز نیست.");
            return;
        }
        boolean removed = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().remove(key).commit();
        if (removed) call.resolve();
        else call.reject("حذف اطلاعات ذخیره‌شده ناموفق بود.");
    }

    private String readBody(InputStream stream) throws Exception {
        if (stream == null) return "";
        StringBuilder body = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) body.append(line);
        }
        return body.toString();
    }


    private byte[] decryptBytes(String payload) throws Exception {
        byte[] packed = Base64.decode(payload, Base64.NO_WRAP);
        try {
            ByteBuffer buffer = ByteBuffer.wrap(packed);
            int ivLength = buffer.getInt();
            if (ivLength < 12 || ivLength > 16 || buffer.remaining() <= ivLength) {
                throw new IllegalArgumentException("Encrypted value is malformed");
            }
            byte[] iv = new byte[ivLength];
            buffer.get(iv);
            byte[] encrypted = new byte[buffer.remaining()];
            buffer.get(encrypted);
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(128, iv));
                return cipher.doFinal(encrypted);
            } finally {
                Arrays.fill(iv, (byte) 0);
                Arrays.fill(encrypted, (byte) 0);
            }
        } finally {
            Arrays.fill(packed, (byte) 0);
        }
    }

    private byte[] decodeBase64Url(String value) {
        String clean = value == null ? "" : value.replaceAll("\\s+", "").replace('-', '+').replace('_', '/');
        int padding = (4 - clean.length() % 4) % 4;
        StringBuilder padded = new StringBuilder(clean);
        for (int i = 0; i < padding; i++) padded.append('=');
        return Base64.decode(padded.toString(), Base64.DEFAULT);
    }


    private byte[] decodeBase64Url(byte[] value) {
        byte[] clean = new byte[value.length + 4];
        int length = 0;
        try {
            for (byte raw : value) {
                int c = raw & 0xff;
                if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
                if (c == '-') c = '+';
                else if (c == '_') c = '/';
                clean[length++] = (byte) c;
            }
            while (length % 4 != 0) clean[length++] = '=';
            return Base64.decode(clean, 0, length, Base64.DEFAULT);
        } finally {
            Arrays.fill(clean, (byte) 0);
        }
    }

    private final AtomicBoolean confirming=new AtomicBoolean();
    private static final AtomicBoolean sending=new AtomicBoolean();
    private static final String PENDING="unresolved_spot_v1";

    private void manualSpot(PluginCall call){
        final SpotTicket order;
        final SharedPreferences prefs=getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        final String account=prefs.getString(PUBLIC_KEY,null);
        if(account==null||!prefs.contains(PRIVATE_KEY)){call.reject("ابتدا حساب را متصل کنید.");return;}
        try{order=new SpotTicket(call.getString("side",""),call.getString("asset",""),call.getString("amount",""),call.getString("price",""));}
        catch(Exception e){call.reject("نماد، سمت، مقدار یا قیمت معتبر نیست.");return;}
        Activity activity=getActivity();
        if(activity==null||sending.get()||!confirming.compareAndSet(false,true)){call.reject("پنجره یا درخواست دیگری در جریان است.");return;}
        activity.runOnUiThread(()->{
            try{
                if(activity.isFinishing()||activity.isDestroyed()||!activity.hasWindowFocus())throw new IllegalStateException();
                String previous=prefs.getString(PENDING,null);
                android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(activity)
                    .setTitle(previous==null?"تأیید سفارش واقعی نوبیتکس":"نتیجهٔ سفارش قبلی نامشخص است")
                    .setMessage(previous==null?order.summary():"ابتدا سفارش‌ها و معاملات نوبیتکس را بررسی کنید. شناسه: "+previous+"\nاین پنجره سفارش جدید نمی‌فرستد.")
                    .setNegativeButton("انصراف",(d,w)->call.reject("لغو شد؛ سفارشی ارسال نشد."))
                    .setOnCancelListener(d->call.reject("لغو شد؛ سفارشی ارسال نشد."))
                    .setPositiveButton(previous==null?"ارسال سفارش واقعی":"بررسی کردم؛ بازکردن قفل",(d,w)->{
                        if(previous!=null){
                            if(!sending.get()&&previous.equals(prefs.getString(PENDING,null))&&prefs.edit().remove(PENDING).commit())call.reject("قفل برداشته شد. سفارش جدیدی ارسال نشد.");
                            else call.reject("وضعیت سفارش قبلی را دوباره بررسی کنید.");
                            return;
                        }
                        if(order.expired()||activity.isFinishing()||activity.isDestroyed()||prefs.contains(PENDING)||!sending.compareAndSet(false,true)){
                            call.reject("تأیید معتبر نیست؛ سفارش جدیدی ارسال نشد.");return;
                        }
                        signedRequest(call,null,order,account);
                    }).create();
                dialog.setOnDismissListener(d->confirming.set(false));
                dialog.show();
                dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
            }catch(RuntimeException e){confirming.set(false);call.reject("پنجرهٔ تأیید در دسترس نیست.");}
        });
    }

    private void signedWalletRequest(PluginCall call) {
        final String publicKeyText = call.getString("publicKey", "").trim().replaceAll("\\s+", "");
        if (publicKeyText.isEmpty()) {
            call.reject("کلید عمومی API ثبت نشده است.");
            return;
        }
        signedRequest(call,publicKeyText,null,null);
    }
    private void signedRequest(PluginCall call,String walletPublic,SpotTicket order,String account){
        NETWORK.execute(() -> {
            HttpURLConnection connection = null;
            boolean attempted=false;
            byte[] seed = null;
            byte[] pkcs8 = null;
            byte[] signatureBytes = null;
            try {
                SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String publicKeyText=order==null?walletPublic:decrypt(account);
                byte[] publicBytes = decodeBase64Url(publicKeyText);
                try {
                    if (publicBytes.length != 32) throw new IllegalArgumentException("Public key length invalid");
                } finally {
                    Arrays.fill(publicBytes, (byte) 0);
                }

                // The private key is never returned to JavaScript. Signing always reads
                // the encrypted value from native SharedPreferences and decrypts it in-process.
                String encryptedPrivate = prefs.getString(PRIVATE_KEY, null);
                if (encryptedPrivate == null || encryptedPrivate.isEmpty()) throw new IllegalStateException("Private key is not enrolled");
                byte[] encodedPrivate = decryptBytes(encryptedPrivate);
                try {
                    seed = decodeBase64Url(encodedPrivate);
                } finally {
                    Arrays.fill(encodedPrivate, (byte) 0);
                }
                if (seed.length != 32) throw new IllegalArgumentException("Ed25519 private seed must be 32 bytes");

                byte[] prefix = new byte[] {
                    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05,
                    0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20
                };
                pkcs8 = new byte[prefix.length + seed.length];
                System.arraycopy(prefix, 0, pkcs8, 0, prefix.length);
                System.arraycopy(seed, 0, pkcs8, prefix.length, seed.length);
                Arrays.fill(prefix, (byte) 0);

                // Use an explicit provider instance instead of mutating the process-wide
                // security provider list (which may already contain an older Android BC).
                Provider signingProvider = new BouncyCastleProvider();
                PrivateKey privateKey = KeyFactory.getInstance("Ed25519", signingProvider)
                    .generatePrivate(new PKCS8EncodedKeySpec(pkcs8));
                String path = order==null?"/users/wallets/list":"/market/orders/add";
                String method=order==null?"GET":"POST";
                byte[] raw=(order==null?"":order.body).getBytes(StandardCharsets.UTF_8);
                String timestamp = String.valueOf(System.currentTimeMillis() / 1000L);
                Signature signer = Signature.getInstance("Ed25519", signingProvider);
                signer.initSign(privateKey);
                signer.update((timestamp + method + path).getBytes(StandardCharsets.UTF_8));
                signer.update(raw);
                signatureBytes = signer.sign();
                String signatureText = Base64.encodeToString(signatureBytes,
                    Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);

                URL url = new URL("https://apiv2.nobitex.ir" + path);
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod(method);
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(20000);
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setDoInput(true);
                connection.setRequestProperty("Accept", "application/json");
                connection.setRequestProperty("User-Agent", "NobitexScanner/7.9.40 Android");
                connection.setRequestProperty("Nobitex-Key", publicKeyText);
                connection.setRequestProperty("Nobitex-Timestamp", timestamp);
                connection.setRequestProperty("Nobitex-Signature", signatureText);
                if(order!=null){
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type","application/json");
                    connection.setFixedLengthStreamingMode(raw.length);
                    if(order.expired()||!account.equals(prefs.getString(PUBLIC_KEY,null))||!encryptedPrivate.equals(prefs.getString(PRIVATE_KEY,null))||prefs.contains(PENDING)||!prefs.edit().putString(PENDING,order.id).commit())throw new IllegalStateException();
                    attempted=true;
                    try(OutputStream out=connection.getOutputStream()){out.write(raw);}
                }
                int status = connection.getResponseCode();
                InputStream stream = status >= 200 && status < 400
                    ? connection.getInputStream()
                    : connection.getErrorStream();
                String body = readBody(stream);
                JSObject result = new JSObject();
                result.put("status", status);
                if(order!=null){
                    JSONObject json=new JSONObject(body);
                    JSONObject accepted=json.optJSONObject("order");
                    String id=accepted==null?"":accepted.optString("id","");
                    if(status>=200&&status<300&&"ok".equals(json.optString("status"))&&id.matches("[1-9][0-9]*")){
                        result.put("orderId",id);
                    }else if(status<500&&status!=408&&"failed".equals(json.optString("status"))&&!json.optString("code").toLowerCase(java.util.Locale.ROOT).contains("duplicate")){
                        result.put("rejected",true);
                    }else throw new IllegalStateException();
                    result.put("clientId",order.id);
                    prefs.edit().remove(PENDING).commit();
                    call.resolve(result);return;
                }
                try {
                    JSONObject json = new JSONObject(body);
                    JSObject data = new JSObject();
                    Iterator<String> keys = json.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        data.put(key, json.get(key));
                    }
                    result.put("data", data);
                } catch (Exception notJsonObject) {
                    result.put("data", body);
                }
                call.resolve(result);
            } catch (Exception error) {
                // Never log or return the private key, seed, PKCS#8 material, or signature.
                if(order!=null)call.reject(attempted?"نتیجه نامشخص است. دوباره نفرستید؛ سفارش‌های نوبیتکس را بررسی کنید. شناسه: "+order.id:"ارسال انجام نشد؛ اعتبار کلید، زمان تأیید و حافظه را بررسی کنید.");
                else call.reject("امضای بومی یا درخواست فقط‌خواندنی کیف‌پول نوبیتکس ناموفق بود.");
            } finally {
                if(order!=null)sending.set(false);
                if (connection != null) connection.disconnect();
                if (seed != null) Arrays.fill(seed, (byte) 0);
                if (pkcs8 != null) Arrays.fill(pkcs8, (byte) 0);
                if (signatureBytes != null) Arrays.fill(signatureBytes, (byte) 0);
            }
        });
    }

    @PluginMethod
    public void openEntrySettings(PluginCall call){
        try{
            Intent settings=new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getContext().getPackageName())
                .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,MarketMonitorService.ALERT_CHANNEL_ID)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settings);call.resolve();
        }catch(RuntimeException e){call.reject("تنظیمات اعلان در دسترس نیست.");}
    }

    @PluginMethod
    public void openMonitorChannelSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("تفکیک دسته‌های اعلان به اندروید ۸ یا بالاتر نیاز دارد.");
            return;
        }
        try {
            Intent settings = new Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName())
                .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, MarketMonitorService.SERVICE_CHANNEL_ID)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settings);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("در تنظیمات اعلان‌های برنامه فقط دستهٔ «پایش پس‌زمینه نوبیتکس» را خاموش کنید.");
        }
    }

    @PluginMethod
    public void startBackgroundMonitor(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                if (exiting || rendererGone || activity.isFinishing()) throw new IllegalStateException();
                MarketMonitorService.beginSession(getContext(), getBridge().getWebView());
                call.resolve();
            } catch (RuntimeException error) { call.reject("راه‌اندازی سرویس پایش پس‌زمینه ناموفق بود."); }
        });
    }

    @PluginMethod
    public void exitMonitor(PluginCall call) {
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            if (exiting) { call.resolve(); return; }
            exiting = true;
            try {
                MarketMonitorService.endSession(getContext(), getBridge().getWebView());
                activity.finishAndRemoveTask();
                call.resolve();
            } catch (RuntimeException error) {
                exiting = false;
                call.reject("خروج و توقف پایش ناموفق بود.");
            }
        });
    }

    @PluginMethod
    public void getBackgroundMonitorStatus(PluginCall call) {
        JSObject result = new JSObject();
        long[] times = MarketMonitorService.sessionTimes(getContext());
        result.put("startedAt", times[0]);
        result.put("previousStart", times[1]);
        result.put("previousEnd", times[2]);
        result.put("backgroundProof37", MarketMonitorService.proof37(getContext()));
        result.put("active", ir.nobitex.scanner.MarketMonitorService.isRunning());
        try{result.put("entryChannel",MarketMonitorService.entryChannelStatus(getContext()));}
        catch(RuntimeException ignored){result.put("entryChannel","unknown");}
        result.put("userStopped", ir.nobitex.scanner.MarketMonitorService.wasStoppedByUser(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void updateBackgroundMonitorStatus(PluginCall call) {
        ir.nobitex.scanner.MarketMonitorService.updateStatus(call.getString("status", "پایش بازار فعال است"));
        call.resolve();
    }

    // Capacitor routes both the launch intent and later singleTop taps here.
    @Override protected void handleOnNewIntent(Intent intent) {
        if (intent == null || intent.getAction() == null ||
                !intent.getAction().startsWith(MarketMonitorService.ACTION_ENTRY)) return;
        String symbol = intent.getStringExtra(MarketMonitorService.EXTRA_ENTRY_SYMBOL);
        intent.removeExtra(MarketMonitorService.EXTRA_ENTRY_SYMBOL);
        if (symbol == null || !symbol.matches("[A-Z0-9_]{1,24}USDT")) return;
        JSObject data = new JSObject();
        data.put("symbol", symbol);
        String prefix39 = MarketMonitorService.ACTION_ENTRY + symbol + ".";
        String action39 = intent.getAction();
        if (action39.startsWith(prefix39)) {
            String id39 = action39.substring(prefix39.length());
            if (id39.matches(symbol + ":[0-9]{1,15}")) data.put("signalId", id39);
        }
        notifyListeners("entryTap", data, true); // retain during cold WebView startup
    }

    @PluginMethod
    public void notifyEntry(PluginCall call) {
        String title = call.getString("title", "موقعیت ورود تأیید شد");
        String body = call.getString("body", "شرایط ورود بررسی شود.");
        String tag = call.getString("tag", "");
        JSObject result = new JSObject();
        try {
            String status = MarketMonitorService.postEntryNotification(getContext(), title, body, tag, call.getString("symbol", ""), Boolean.TRUE.equals(call.getBoolean("confirmed", false)));
            result.put("status", status);
        } catch (SecurityException error) {
            result.put("status", "permission");
        } catch (RuntimeException error) {
            // The manager may have accepted it already. Do not post a second copy.
            result.put("status", "unknown");
        }
        call.resolve(result);
    }

}
