package ir.nobitex.scanner;

import android.annotation.SuppressLint;
import android.content.Context;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/** Single offline page for a session whose Activity has been destroyed. No Capacitor plugins. */
final class BackgroundScanner {
    private static final String ORIGIN = "https://localhost/";
    private static final String PAGE = ORIGIN + "scanner.html";
    private static final Pattern MARKET = Pattern.compile("market/(?:stats\\?dstCurrency=usdt|udf/history\\?symbol=[A-Z0-9][A-Z0-9_]{0,23}USDT&resolution=(?:5|15|60|240|D)&(?:countback=500|from=[0-9]{1,11})&to=[0-9]{1,11})");
    final WebView view;
    private volatile boolean closed;
    private final Context context;

    @SuppressLint("SetJavaScriptEnabled")
    BackgroundScanner(Context app, Consumer<WebView> onGone) {
        context = app;
        view = new WebView(app);
        try {
            WebSettings settings = view.getSettings();
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setDomStorageEnabled(true);
            settings.setJavaScriptEnabled(true);
            view.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
                @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                    String url = request.getUrl().toString();
                    if (closed || !"GET".equals(request.getMethod()) || !url.startsWith(ORIGIN)) return blocked();
                    String path = url.substring(ORIGIN.length());
                    try {
                        if (request.isForMainFrame()) {
                            if (!PAGE.equals(url)) return blocked();
                            return asset(path, "text/html");
                        }
                        if (path.matches("(?:scanner-bridge|vendor-lightweight-charts|trading-session-core|signal39|review|pullback|app)\\.js")) return asset(path,"application/javascript");
                        if (MARKET.matcher(path).matches()) return market(path, request.getRequestHeaders());
                    } catch (IOException | RuntimeException error) {
                        return new WebResourceResponse("text/plain", "UTF-8", 503, "Market unavailable", null, new ByteArrayInputStream(new byte[0]));
                    }
                    return blocked();
                }
                @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                    if (!closed) onGone.accept(v);
                    return true;
                }
            });
            view.addJavascriptInterface(new EntryOnly(), "ScannerEntry");
            view.loadUrl(PAGE);
        } catch (RuntimeException error) { close(); throw error; }
    }
    private WebResourceResponse asset(String path,String mime) throws IOException {
        return new WebResourceResponse(mime,"UTF-8",context.getAssets().open("public/"+path));
    }
    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,new ByteArrayInputStream(new byte[0]));
    }
    // The only network requests forwarded are fixed-host public GETs. No WebView headers or redirects.
    private WebResourceResponse market(String path, Map<String,String> headers) throws IOException {
        int timeout=12000;
        for (Map.Entry<String,String> e: headers.entrySet()) if ("X-Scanner-Timeout".equalsIgnoreCase(e.getKey()))
            timeout=Math.min(60000,Math.max(1000,Integer.parseInt(e.getValue())));
        HttpURLConnection c=(HttpURLConnection)new URL("https://apiv2.nobitex.ir/"+path).openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestProperty("Cache-Control","no-cache, no-store");
            c.setRequestProperty("Accept","application/json");
            c.setConnectTimeout(Math.min(timeout,5000));
            c.setReadTimeout(timeout);
            int code=c.getResponseCode();
            if (code<200 || code>=300 && code<400 || code>599) return blocked();
            Map<String,String> h=new HashMap<>();
            h.put("Cache-Control","no-store");
            if(c.getHeaderField("Retry-After")!=null) h.put("Retry-After",c.getHeaderField("Retry-After"));
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            try(InputStream in=code>=400?c.getErrorStream():c.getInputStream()) {
                byte[] buf=new byte[16384];
                if(in!=null) for(int n;(n=in.read(buf))!=-1;) {
                    if(closed || data.size()+n>8388608) throw new IOException("Request aborted");
                    data.write(buf,0,n);
                }
            }
            return new WebResourceResponse("application/json","UTF-8",code,"Market",h,new ByteArrayInputStream(data.toByteArray()));
        } finally { c.disconnect(); }
    }
    private final class EntryOnly {
        @JavascriptInterface public String channel() {
            return closed ? "disabled" : MarketMonitorService.entryChannelStatus(context);
        }
        @JavascriptInterface public String post(String symbol, String tag, boolean confirmed) {
            if (closed || !MarketMonitorService.isRunning()) return "disabled";
            try { return MarketMonitorService.postEntryNotification(context,"","",tag,symbol,confirmed); }
            catch (RuntimeException error) { return "unknown"; }
        }
    }
    void close() {
        closed = true;
        view.destroy();
    }
}
