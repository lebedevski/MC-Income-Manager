package io.github.lebedevski.mccash;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;

public class NeteaseLoginActivity extends AppCompatActivity {
    public static final String EXTRA_COOKIE = "cookie";
    private static final String LOGIN_URL = "https://mcdev.webapp.163.com/#/login/";
    private static final String[] COOKIE_URLS = new String[] {
        "https://mcdev.webapp.163.com/",
        "https://mc-launcher.webapp.163.com/",
        "https://163.com/"
    };

    private WebView webView;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private String initialCookie;
    private int pollTicks = 0;
    private boolean finished = false;

    private final Runnable cookiePoller = new Runnable() {
        @Override
        public void run() {
            if (finished) return;
            pollTicks++;
            checkForSessionCookie();
            if (!finished) {
                handler.postDelayed(this, 800);
            }
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0F172A"));

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        int padH = dp(14);
        int padV = dp(10);
        header.setPadding(padH, padV + dp(24), padH, padV);
        header.setBackgroundColor(Color.parseColor("#131E35"));

        TextView title = new TextView(this);
        title.setText("登录网易开发者平台");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
            0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f
        );
        header.addView(title, titleLp);

        Button doneBtn = new Button(this);
        doneBtn.setText("已完成登录");
        doneBtn.setTextColor(Color.parseColor("#22C55E"));
        doneBtn.setBackgroundColor(Color.TRANSPARENT);
        doneBtn.setOnClickListener(v -> {
            // 兜底：用户已经登录好，但 cookie 值和进来时一样（网易复用了同一个会话值）
            String cookie = findNtesSess();
            if (cookie != null && !cookie.isEmpty()) {
                finishWithCookie(cookie);
            }
        });
        header.addView(doneBtn);

        Button cancelBtn = new Button(this);
        cancelBtn.setText("取消");
        cancelBtn.setTextColor(Color.parseColor("#38BDF8"));
        cancelBtn.setBackgroundColor(Color.TRANSPARENT);
        cancelBtn.setOnClickListener(v -> {
            setResult(RESULT_CANCELED);
            finish();
        });
        header.addView(cancelBtn);

        root.addView(header, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        initialCookie = findNtesSess();

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                checkForSessionCookie();
            }
        });

        root.addView(webView, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        ));
        setContentView(root);

        webView.loadUrl(LOGIN_URL);
        handler.postDelayed(cookiePoller, 1000);
    }

    /**
     * 只认「新拿到的」会话。
     * 如果 WebView 里还留着上次登录的旧 NTES_SESS（很可能已过期），
     * 之前会在 2 个 tick 后直接把它返回，外层校验报「登录态已失效」，用户还来不及登录。
     */
    private void checkForSessionCookie() {
        String found = findNtesSess();
        if (found == null || found.isEmpty()) return;

        boolean changed = initialCookie == null || !initialCookie.equals(found);
        if (changed) {
            finishWithCookie(found);
        }
    }

    /** 把 WebView 里所有 .163.com 的 cookie 拼成整套 Cookie 头（NTES_SESS + S_INFO + P_INFO…） */
    private String buildFullCookieHeader() {
        CookieManager cm = CookieManager.getInstance();
        java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
        for (String url : COOKIE_URLS) {
            String raw = cm.getCookie(url);
            if (raw == null || raw.isEmpty()) continue;
            for (String part : raw.split(";")) {
                int eq = part.indexOf('=');
                if (eq <= 0) continue;
                String k = part.substring(0, eq).trim();
                String v = part.substring(eq + 1).trim();
                if (!k.isEmpty() && !v.isEmpty()) map.put(k, v);
            }
        }
        StringBuilder sb = new StringBuilder();
        for (java.util.Map.Entry<String, String> e : map.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private void finishWithCookie(String cookie) {
        if (finished) return;
        finished = true;
        handler.removeCallbacks(cookiePoller);
        String header = buildFullCookieHeader();
        if (cookie != null && !cookie.isEmpty() && !header.contains("NTES_SESS=")) {
            header = header.isEmpty() ? ("NTES_SESS=" + cookie) : ("NTES_SESS=" + cookie + "; " + header);
        }
        Intent data = new Intent();
        data.putExtra(EXTRA_COOKIE, header.isEmpty() ? cookie : header);
        setResult(RESULT_OK, data);
        finish();
    }

    private String findNtesSess() {
        CookieManager cm = CookieManager.getInstance();
        for (String url : COOKIE_URLS) {
            String raw = cm.getCookie(url);
            if (raw == null || raw.isEmpty()) continue;
            for (String part : raw.split(";")) {
                int eq = part.indexOf('=');
                if (eq <= 0) continue;
                String k = part.substring(0, eq).trim();
                String v = part.substring(eq + 1).trim();
                if ("NTES_SESS".equals(k) && !v.isEmpty()) {
                    return v;
                }
            }
        }
        return null;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    @Override
    protected void onDestroy() {
        finished = true;
        handler.removeCallbacks(cookiePoller);
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
