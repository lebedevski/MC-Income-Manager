package io.github.lebedevski.mccash;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.tts.TextToSpeech;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSArray;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.KeyStore;
import java.util.List;
import java.util.Map;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import android.speech.tts.UtteranceProgressListener;
import android.view.WindowManager;
import android.webkit.CookieManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Locale;
import java.util.UUID;

@CapacitorPlugin(name = "DingNative")
public class DingNativePlugin extends Plugin {
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    /** 后台保活：定时把 JS 拉醒一次（WebView 在后台会把 setTimeout 节流 / 暂停） */
    private Handler keepAliveHandler;
    private Runnable keepAliveTicker;
    private PowerManager.WakeLock keepAliveWakeLock;
    private boolean keepAliveWanted = false;
    private static final long KEEP_ALIVE_TICK_MS = 10_000L;
    private static final int NOTIFICATION_PERMISSION_REQUEST = 9001;

    @Override
    public void load() {
        super.load();
        initTts();
    }

    private synchronized void initTts() {
        if (tts != null) return;
        Context ctx = getContext();
        if (ctx == null) return;
        tts = new TextToSpeech(ctx.getApplicationContext(), status -> {
            if (status == TextToSpeech.SUCCESS && tts != null) {
                int res = tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts.setLanguage(Locale.CHINESE);
                }
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                tts.setAudioAttributes(attrs);
                ttsReady = true;
            }
        });
    }

    @PluginMethod
    public void speak(PluginCall call) {
        String text = call.getString("text", "");
        float rate = call.getFloat("rate", 1.05f);
        float volume = call.getFloat("volume", 1.0f);

        if (text == null || text.trim().isEmpty()) {
            call.resolve();
            return;
        }

        if (tts == null) {
            initTts();
        }
        if (tts == null || !ttsReady) {
            call.reject("Android TextToSpeech 尚未初始化完成");
            return;
        }

        String utteranceId = "dsy-" + UUID.randomUUID();
        tts.setSpeechRate(Math.max(0.5f, Math.min(2.0f, rate)));

        Bundle params = new Bundle();
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, Math.max(0.1f, Math.min(1.0f, volume)));

        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String id) {}

            @Override
            public void onDone(String id) {
                if (utteranceId.equals(id)) {
                    call.resolve();
                }
            }

            @Override
            public void onError(String id) {
                if (utteranceId.equals(id)) {
                    call.reject("语音播报失败");
                }
            }
        });

        int queued = tts.speak(text, TextToSpeech.QUEUE_ADD, params, utteranceId);
        if (queued != TextToSpeech.SUCCESS) {
            call.reject("Android TTS 队列添加失败");
        }
    }

    @PluginMethod
    public void stopSpeaking(PluginCall call) {
        if (tts != null) {
            tts.stop();
        }
        call.resolve();
    }

    @PluginMethod
    public void openNeteaseLogin(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity 不可用");
            return;
        }
        Intent intent = new Intent(activity, NeteaseLoginActivity.class);
        startActivityForResult(call, intent, "handleLoginResult");
    }

    @ActivityCallback
    private void handleLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            String cookie = result.getData().getStringExtra(NeteaseLoginActivity.EXTRA_COOKIE);
            if (cookie != null && !cookie.isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("cookie", cookie);
                call.resolve(ret);
                return;
            }
        }
        call.reject("已取消登录");
    }

    @PluginMethod
    public void setKeepAlive(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        String title = call.getString("title", "开发者收益平台正在监听模组收益");
        String text = call.getString("text", "定时统计与语音播报运行中");
        Context ctx = getContext();
        if (ctx == null) {
            call.resolve();
            return;
        }

        Intent serviceIntent = new Intent(ctx, MonitorKeepAliveService.class);
        serviceIntent.putExtra(MonitorKeepAliveService.EXTRA_TITLE, title);
        serviceIntent.putExtra(MonitorKeepAliveService.EXTRA_TEXT, text);

        try {
            if (enabled) {
                keepAliveWanted = true;
                requestNotificationPermissionIfNeeded();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(serviceIntent);
                } else {
                    ctx.startService(serviceIntent);
                }
                ensureWakeLock(ctx);
                startKeepAliveTicker();
            } else {
                keepAliveWanted = false;
                stopKeepAliveTicker();
                releaseWakeLock();
                ctx.stopService(serviceIntent);
            }
        } catch (Exception ignored) {
            // Do not crash if background restriction blocks starting service
        }
        call.resolve();
    }

    /** Android 13+ 需要运行时通知权限，否则前台服务通知不显示，很多 ROM 会顺手把服务清掉 */
    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < 33) return;
        Activity activity = getActivity();
        if (activity == null) return;
        if (activity.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            return;
        }
        activity.runOnUiThread(() -> activity.requestPermissions(
                new String[] { "android.permission.POST_NOTIFICATIONS" },
                NOTIFICATION_PERMISSION_REQUEST));
    }

    private void ensureWakeLock(Context ctx) {
        if (keepAliveWakeLock != null && keepAliveWakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        keepAliveWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "mccash:monitor");
        keepAliveWakeLock.setReferenceCounted(false);
        keepAliveWakeLock.acquire();
    }

    private void releaseWakeLock() {
        if (keepAliveWakeLock != null && keepAliveWakeLock.isHeld()) {
            keepAliveWakeLock.release();
        }
        keepAliveWakeLock = null;
    }

    /**
     * WebView 切到后台后 JS 定时器会被节流甚至挂起，光有前台服务还不够。
     * 这里由原生每 10 秒 evaluateJavascript 一次，把 JS 的轮询 tick 拉起来。
     */
    private void startKeepAliveTicker() {
        if (keepAliveHandler == null) {
            keepAliveHandler = new Handler(Looper.getMainLooper());
        }
        if (keepAliveTicker != null) return;
        keepAliveTicker = new Runnable() {
            @Override
            public void run() {
                if (!keepAliveWanted) return;
                try {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(
                                "(function(){if(window.__mccashKeepAliveTick){try{window.__mccashKeepAliveTick();}catch(e){}}})()",
                                null);
                    }
                } catch (Exception ignored) {
                }
                keepAliveHandler.postDelayed(this, KEEP_ALIVE_TICK_MS);
            }
        };
        keepAliveHandler.postDelayed(keepAliveTicker, KEEP_ALIVE_TICK_MS);
    }

    private void stopKeepAliveTicker() {
        if (keepAliveHandler != null && keepAliveTicker != null) {
            keepAliveHandler.removeCallbacks(keepAliveTicker);
        }
        keepAliveTicker = null;
    }

    @PluginMethod
    public void setIdleTimerDisabled(PluginCall call) {
        boolean disabled = Boolean.TRUE.equals(call.getBoolean("disabled", false));
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (disabled) {
                    activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } else {
                    activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }
        call.resolve();
    }

    /**
     * 自己发 HTTP 请求（网易开发者接口 / 网易通行证登录接口）。
     * 不走 CapacitorHttp：它在部分机型/版本上会丢掉手写的 Cookie 头，
     * 导致登录成功后马上「登录态失效」。这里用 HttpURLConnection 显式收发 Cookie。
     */
    /** 读取 WebView 里同一域名的 cookie（网页登录后的整套 cookie） */
    @PluginMethod
    public void getCookies(PluginCall call) {
        String url = call.getString("url", "https://mcdev.webapp.163.com/");
        try {
            String cookie = CookieManager.getInstance().getCookie(url);
            JSObject ret = new JSObject();
            ret.put("cookies", cookie == null ? "" : cookie);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "读取 cookie 失败" : e.getMessage());
        }
    }

    private static java.util.Map<String, String> parseCookieMap(String header) {
        java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
        if (header == null || header.isEmpty()) return map;
        for (String part : header.split(";")) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            map.put(part.substring(0, eq).trim(), part.substring(eq + 1).trim());
        }
        return map;
    }

    /**
     * 把 WebView CookieManager 里同一会话的 cookie 合并进请求头：
     * 只有 WebView 的 NTES_SESS 和本次请求的一致时才合并，避免切换账号后串 cookie。
     */
    private static String mergeWebViewCookies(String cookieHeader, String url) {
        String provided = cookieHeader == null ? "" : cookieHeader.trim();
        try {
            String web = CookieManager.getInstance().getCookie(url);
            if (web == null || web.isEmpty()) return provided;
            java.util.Map<String, String> webMap = parseCookieMap(web);
            java.util.Map<String, String> providedMap = parseCookieMap(provided);
            String webSess = webMap.get("NTES_SESS");
            String providedSess = providedMap.get("NTES_SESS");
            if (webSess == null || providedSess == null || !webSess.equals(providedSess)) {
                return provided;
            }
            java.util.Map<String, String> merged = new java.util.LinkedHashMap<>(webMap);
            merged.putAll(providedMap);
            StringBuilder sb = new StringBuilder();
            for (java.util.Map.Entry<String, String> entry : merged.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(entry.getKey()).append('=').append(entry.getValue());
            }
            return sb.toString();
        } catch (Exception e) {
            return provided;
        }
    }
    private static boolean isAllowedNeteaseUrl(String url) {
        return url.startsWith("https://mc-launcher.webapp.163.com/")
            || url.startsWith("https://dl.reg.163.com/");
    }

    private static boolean isRedirectStatus(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    /**
     * 自己发 HTTP 请求（网易开发者接口 / 网易通行证登录接口）。
     * 不走 CapacitorHttp：它在部分机型/版本上会丢掉手写的 Cookie 头，
     * 导致登录成功后马上「登录态失效」。这里用 HttpURLConnection 显式收发 Cookie。
     *
     * 另外：mc-launcher 的接口会 308 到带尾斜杠的地址（/incomes → /incomes/），
     * 不跟跳转就会拿到一页 HTML，所以这里手动跟最多 5 跳。
     */
    @PluginMethod
    public void httpRequest(PluginCall call) {
        String url = call.getString("url", "");
        String method = call.getString("method", "GET");
        String body = call.getString("body", "");
        String cookieHeader = call.getString("cookieHeader", "");

        if (url == null || url.isEmpty()) {
            call.reject("缺少 url");
            return;
        }
        if (!isAllowedNeteaseUrl(url)) {
            call.reject("仅允许请求网易官方接口");
            return;
        }

        String currentUrl = url;
        int status = 0;
        String responseBody = "";
        JSArray setCookies = new JSArray();
        HttpURLConnection conn = null;

        try {
            for (int hop = 0; hop < 5; hop++) {
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setRequestMethod("POST".equalsIgnoreCase(method) ? "POST" : "GET");
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("Accept", "application/json, text/plain, */*");
                conn.setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
                );
                // 开发者接口要整套 cookie：拿不到通行证 cookie（网页登录场景）时，
                // 用 WebView 的 CookieManager 里同一会话的 cookie 补齐
                String cookieForHop = cookieHeader == null ? "" : cookieHeader.trim();
                if (currentUrl.startsWith("https://mc-launcher.webapp.163.com/")) {
                    cookieForHop = mergeWebViewCookies(cookieForHop, currentUrl);
                }
                if (!cookieForHop.isEmpty()) {
                    conn.setRequestProperty("Cookie", cookieForHop);
                }

                if ("POST".equalsIgnoreCase(conn.getRequestMethod())) {
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/json");
                    byte[] payload = (body == null ? "" : body).getBytes("UTF-8");
                    conn.setFixedLengthStreamingMode(payload.length);
                    OutputStream out = conn.getOutputStream();
                    out.write(payload);
                    out.flush();
                    out.close();
                }

                status = conn.getResponseCode();

                for (Map.Entry<String, List<String>> entry : conn.getHeaderFields().entrySet()) {
                    if (entry.getKey() != null
                        && "Set-Cookie".equalsIgnoreCase(entry.getKey())
                        && entry.getValue() != null) {
                        for (String value : entry.getValue()) setCookies.put(value);
                    }
                }

                if (isRedirectStatus(status)) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.isEmpty()) break;
                    currentUrl = new URL(new URL(currentUrl), location).toString();
                    if (!isAllowedNeteaseUrl(currentUrl)) {
                        call.reject("重定向到了不支持的地址");
                        return;
                    }
                    continue;
                }

                InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (stream != null) {
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int n;
                    while ((n = stream.read(chunk)) != -1) buf.write(chunk, 0, n);
                    stream.close();
                    responseBody = buf.toString("UTF-8");
                }
                break;
            }

            android.util.Log.d("DingHttp", currentUrl + " | status=" + status + " | cookieLen=" + (cookieHeader == null ? 0 : cookieHeader.length()));
            JSObject ret = new JSObject();
            ret.put("status", status);
            ret.put("body", responseBody);
            ret.put("setCookies", setCookies);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "网络请求失败" : e.getMessage());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
    /* ---------------- 记住密码：AndroidKeyStore 里的 AES/GCM 密钥 ---------------- */

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "mccash_secure_store";

    private SecretKey secureKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE);
        keyStore.load(null);
        java.security.Key existing = keyStore.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) {
            return (SecretKey) existing;
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }

    @PluginMethod
    public void secureEncrypt(PluginCall call) {
        String plain = call.getString("plain", "");
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secureKey());
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(plain.getBytes("UTF-8"));
            byte[] combined = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(combined, Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "加密失败" : e.getMessage());
        }
    }

    @PluginMethod
    public void secureDecrypt(PluginCall call) {
        String cipherText = call.getString("cipher", "");
        try {
            byte[] combined = Base64.decode(cipherText, Base64.NO_WRAP);
            byte[] iv = new byte[12];
            byte[] encrypted = new byte[combined.length - 12];
            System.arraycopy(combined, 0, iv, 0, 12);
            System.arraycopy(combined, 12, encrypted, 0, encrypted.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secureKey(), new GCMParameterSpec(128, iv));
            byte[] plain = cipher.doFinal(encrypted);
            JSObject ret = new JSObject();
            ret.put("data", new String(plain, "UTF-8"));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "解密失败" : e.getMessage());
        }
    }
    @Override
    protected void handleOnDestroy() {
        if (tts != null) {
            tts.stop();
            tts.shutdown();
            tts = null;
            ttsReady = false;
        }
        super.handleOnDestroy();
    }
}
