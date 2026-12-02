package com.inideanetwork.staff;

import android.annotation.SuppressLint;
import android.text.TextUtils;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.net.URLDecoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Two apps, one code base (build.gradle flavors): "IN IDEA ทีมงาน" opens the back office (/admin), "IN IDEA NETWORK"
 * opens the company's site (/) for customers. Server: render.yaml.
 * Pages of the company's server stay inside; every other link (maps, Drive, phone, LINE) opens in its own app.
 * Extras a browser tab lacks: camera / gallery for photo fields, quotation print → "Save as PDF" (A4),
 * CSV downloads that keep the sign-in, a screen to change the server address, and a clear offline screen.
 */
public class MainActivity extends Activity {
    private static final int REQ_FILE = 7;
    private static final int NIGHT = 0xFF0A0C10, BRAND = 0xFF1663F0, INK = 0xFF111318, MUTED = 0xFF4A5262, PAPER = 0xFFFFFFFF, LINE = 0xFFDFE3EA;

    private WebView web, printWeb;
    private ProgressBar bar;
    private View splash;
    private View errorView;
    private TextView errorTitle, errorSub;
    private ValueCallback<Uri[]> fileCb;
    private File cameraFile;
    private Uri cameraUri;

    /* ---------- the server address (changeable in the app) ---------- */
    private SharedPreferences prefs() { return getSharedPreferences("ini", MODE_PRIVATE); }
    private String server() { return prefs().getString("server", BuildConfig.SERVER_URL).replaceAll("/+$", ""); }
    /** the sheet version (Apps Script web app): https://script.google.com/macros/s/…/exec — pages live on googleusercontent.com */
    private boolean isGas() { return "script.google.com".equalsIgnoreCase(Uri.parse(server()).getHost()); }
    private String home() { return isGas() ? server() + (BuildConfig.STAFF ? "?page=admin" : "") : server() + BuildConfig.START; }
    private boolean inApp(Uri u) {
        if (u == null || !"https".equals(u.getScheme()) || u.getHost() == null) return false;
        String h = u.getHost().toLowerCase();
        if (isGas()) return h.equals("script.google.com") || h.endsWith(".googleusercontent.com");
        Uri s = Uri.parse(server());
        return s.getHost() != null && s.getHost().equalsIgnoreCase(h);
    }
    // any ?page= of the sheet version is a team page (admin, exec, staff, dashboard, backoffice); the customer site has none
    private boolean adminLink(Uri u) { return isGas() ? !TextUtils.isEmpty(u.getQueryParameter("page")) : String.valueOf(u.getPath()).startsWith("/admin"); }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setStatusBarColor(NIGHT);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(NIGHT);
        web = new WebView(this);
        web.setBackgroundColor(PAPER);
        root.addView(web, match());
        bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        bar.setMax(100);
        bar.setProgressTintList(android.content.res.ColorStateList.valueOf(BRAND));
        root.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3), Gravity.TOP));
        errorView = errorView();
        errorView.setVisibility(View.GONE);
        root.addView(errorView, match());
        if (saved == null) { splash = splashView(); root.addView(splash, match()); }
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false); // target=_blank (the print page) opens here; back returns
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " INIApp/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true); // the sheet version's page sits in a Google frame
        web.addJavascriptInterface(new Bridge(), "INIApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setDownloadListener(this::download);

        if (saved != null) web.restoreState(saved);
        else if (server().isEmpty()) { showError("ตั้งค่าลิงก์ระบบ", "วางลิงก์ระบบของบริษัท (ลงท้ายด้วย /exec) ที่ได้จากเจ้าของ"); askServer(); }
        else web.loadUrl(home());
    }

    @Override protected void onResume() { super.onResume(); web.onResume(); }
    @Override protected void onPause() { web.onPause(); CookieManager.getInstance().flush(); super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); web.saveState(out); }
    @Override protected void onDestroy() { if (printWeb != null) printWeb.destroy(); web.destroy(); super.onDestroy(); }
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        if (errorView.getVisibility() == View.VISIBLE || !web.canGoBack()) super.onBackPressed();
        else web.goBack();
    }

    /* ---------- web page ↔ app: print the quotation as A4 (the page's own "พิมพ์ / บันทึก PDF" button) ---------- */
    private class Bridge {
        @JavascriptInterface public void print(String title) {
            runOnUiThread(() -> { if (inApp(Uri.parse(String.valueOf(web.getUrl())))) printView(web, title); });
        }
        /** the sheet version's quotation preview hands over its HTML: print it as A4 */
        @JavascriptInterface public void printHtml(String html, String title) {
            runOnUiThread(() -> {
                if (!inApp(Uri.parse(String.valueOf(web.getUrl()))) || html == null || html.length() > 2_000_000) return;
                if (printWeb != null) printWeb.destroy();
                printWeb = new WebView(MainActivity.this);
                printWeb.getSettings().setJavaScriptEnabled(false);
                printWeb.setWebViewClient(new WebViewClient() {
                    @Override public void onPageFinished(WebView v, String u) { printView(v, title); }
                });
                printWeb.loadDataWithBaseURL("https://script.google.com/", html, "text/html", "UTF-8", null);
                toast("กำลังเตรียมหน้าพิมพ์…");
            });
        }
        /** from the preview frame: print that page on its own, not the screen around it */
        @JavascriptInterface public void printUrl(String url, String title) {
            runOnUiThread(() -> {
                if (!inApp(Uri.parse(url))) return;
                if (printWeb != null) printWeb.destroy();
                printWeb = new WebView(MainActivity.this);
                printWeb.getSettings().setJavaScriptEnabled(false);
                printWeb.setWebViewClient(new WebViewClient() {
                    @Override public void onPageFinished(WebView v, String u) { printView(v, title); }
                });
                printWeb.loadUrl(url);
                toast("กำลังเตรียมหน้าพิมพ์…");
            });
        }
    }
    private void printView(WebView v, String title) {
        String name = title == null || title.trim().isEmpty() ? "IN IDEA NETWORK" : title.trim();
        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
        pm.print(name, v.createPrintDocumentAdapter(name), new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
    }

    /* ---------- CSV and other files from the server: download with this sign-in ---------- */
    private static final Pattern FILENAME_STAR = Pattern.compile("filename\\*=UTF-8''([^;]+)", Pattern.CASE_INSENSITIVE);
    private void download(String url, String ua, String disposition, String mime, long len) {
        Uri u = Uri.parse(url);
        if (!inApp(u)) { openOutside(u); return; }
        try {
            String name = null;
            Matcher m = FILENAME_STAR.matcher(disposition == null ? "" : disposition);
            if (m.find()) name = URLDecoder.decode(m.group(1), "UTF-8");
            if (name == null || name.isEmpty()) name = URLUtil.guessFileName(url, disposition, mime);
            name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            DownloadManager.Request r = new DownloadManager.Request(u)
                    .addRequestHeader("Cookie", String.valueOf(CookieManager.getInstance().getCookie(url)))
                    .addRequestHeader("User-Agent", ua)
                    .setTitle(name).setMimeType(mime)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
            toast("กำลังดาวน์โหลด " + name + " (ดูได้ในโฟลเดอร์ Download)");
        } catch (Exception e) { toast("ดาวน์โหลดไม่ได้: " + e.getMessage()); }
    }

    /* ---------- links: the company's server stays here, everything else opens outside ---------- */
    private void openOutside(Uri u) {
        try {
            Intent i = "intent".equals(u.getScheme()) ? Intent.parseUri(u.toString(), Intent.URI_INTENT_SCHEME) : new Intent(Intent.ACTION_VIEW, u);
            i.addCategory(Intent.CATEGORY_BROWSABLE).setComponent(null).setSelector(null);
            startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (Exception e) { toast("ไม่มีแอปที่เปิดลิงก์นี้ได้"); }
    }

    private class Client extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String s = u.getScheme() == null ? "" : u.getScheme();
            if (!s.equals("http") && !s.equals("https")) { openOutside(u); return true; } // tel:, mailto:, line:, intent:
            if (!r.isForMainFrame()) return false;
            if (inApp(u)) {
                if (BuildConfig.STAFF || !adminLink(u)) return false;
                openOutside(u); // the back office is for the team app / a browser, not the customer app
                return true;
            }
            openOutside(u);
            return true;
        }
        @Override public void onPageFinished(WebView v, String url) {
            bar.setVisibility(View.GONE);
            hideSplash();
            if (inApp(Uri.parse(url))) v.evaluateJavascript("window.print=function(){INIApp.print(document.title)}", null);
        }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
            if (r.isForMainFrame()) showError(BuildConfig.STAFF ? "ต่อระบบ IN IDEA NETWORK ไม่ได้" : "เปิดหน้าเว็บไม่ได้", "ตรวจอินเทอร์เน็ต (Wi‑Fi / เน็ตมือถือ) แล้วลองใหม่" + (BuildConfig.STAFF ? "\n" + Uri.parse(server()).getHost() : ""));
        }
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse resp) {
            if (r.isForMainFrame() && resp.getStatusCode() >= 502 && resp.getStatusCode() <= 504)
                showError("เซิร์ฟเวอร์กำลังเริ่มทำงาน", "รอสักครู่แล้วกด \"ลองใหม่\" (หลังอัปเดตระบบใช้เวลาประมาณ 1–2 นาที)");
        }
    }

    private class Chrome extends WebChromeClient {
        @Override public void onProgressChanged(WebView v, int p) { bar.setVisibility(p < 100 ? View.VISIBLE : View.GONE); bar.setProgress(p); if (p >= 90) hideSplash(); }

        /* photo fields (ผลงานหน้าเว็บ, หลักฐาน): camera or gallery */
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (fileCb != null) fileCb.onReceiveValue(null);
            fileCb = cb;
            String type = p.getAcceptTypes() != null && p.getAcceptTypes().length > 0 && !p.getAcceptTypes()[0].isEmpty() ? p.getAcceptTypes()[0].split(",")[0] : "*/*";
            Intent camera = type.startsWith("image") ? cameraIntent() : null;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type);
            Intent chooser = Intent.createChooser(pick, "เลือกรูป");
            if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
            try { startActivityForResult(chooser, REQ_FILE); }
            catch (ActivityNotFoundException e) { fileCb = null; cb.onReceiveValue(null); return false; }
            return true;
        }
    }

    private Intent cameraIntent() {
        try {
            File dir = new File(getCacheDir(), "camera");
            if (!dir.exists() && !dir.mkdirs()) return null;
            cameraFile = new File(dir, "ini_" + System.currentTimeMillis() + ".jpg");
            cameraUri = FileProvider.getUriForFile(this, getPackageName() + ".files", cameraFile);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraUri)
                    .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            return i.resolveActivity(getPackageManager()) != null ? i : null;
        } catch (Exception e) { return null; }
    }

    @SuppressWarnings("deprecation")
    @Override protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_FILE) return;
        Uri[] out = null;
        if (res == RESULT_OK) {
            ClipData cd = data == null ? null : data.getClipData();
            if (cd != null && cd.getItemCount() > 0) {
                out = new Uri[cd.getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = cd.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) out = new Uri[]{data.getData()};
            else if (cameraFile != null && cameraFile.length() > 0) out = new Uri[]{cameraUri};
        }
        if (fileCb != null) fileCb.onReceiveValue(out);
        fileCb = null;
    }

    /* ---------- screens of the app itself ---------- */
    private View splashView() {
        LinearLayout l = column(NIGHT);
        l.setClickable(true);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        l.addView(icon, new LinearLayout.LayoutParams(dp(84), dp(84)));
        l.addView(label("IN IDEA NETWORK", 21, true, 0xFFF3F5F8, dp(18)));
        l.addView(label(BuildConfig.STAFF ? "กำลังเปิดหลังบ้าน…" : "เดินสาย LAN · CCTV · Wi‑Fi · Smart Systems", 14, false, 0xFFA9B1BF, dp(4)));
        l.postDelayed(this::hideSplash, 12_000);
        return l;
    }
    private void hideSplash() {
        if (splash == null || splash.getVisibility() != View.VISIBLE) return;
        final View v = splash;
        v.animate().alpha(0f).setDuration(220).withEndAction(() -> v.setVisibility(View.GONE)).start();
    }

    private View errorView() {
        LinearLayout l = column(0xFFF3F5F8);
        l.setPadding(dp(24), dp(24), dp(24), dp(24));
        LinearLayout card = column(PAPER);
        card.setPadding(dp(22), dp(26), dp(22), dp(22));
        card.setBackground(round(PAPER, 18, LINE));
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.ic_launcher);
        card.addView(icon, new LinearLayout.LayoutParams(dp(56), dp(56)));
        errorTitle = label("", 19, true, INK, dp(14));
        errorSub = label("", 15, false, MUTED, dp(6));
        card.addView(errorTitle);
        card.addView(errorSub);
        Button retry = button("ลองใหม่", BRAND, Color.WHITE);
        retry.setOnClickListener(x -> { errorView.setVisibility(View.GONE); web.loadUrl(home()); });
        card.addView(retry, wide(18));
        if (BuildConfig.STAFF) { // customers never need to change the server
            Button change = button("เปลี่ยนที่อยู่เซิร์ฟเวอร์", PAPER, INK);
            change.setBackground(round(PAPER, 12, LINE));
            change.setOnClickListener(x -> askServer());
            card.addView(change, wide(10));
        }
        l.addView(card, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return l;
    }
    private void showError(String title, String sub) {
        errorTitle.setText(title);
        errorSub.setText(sub);
        errorView.setVisibility(View.VISIBLE);
        hideSplash();
    }

    /** the address of the company's server, e.g. https://inidea-network.onrender.com */
    private void askServer() {
        EditText in = new EditText(this);
        in.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        in.setText(server());
        in.setSelection(in.getText().length());
        FrameLayout box = new FrameLayout(this);
        box.setPadding(dp(22), dp(8), dp(22), 0);
        box.addView(in);
        new AlertDialog.Builder(this)
                .setTitle("ที่อยู่เซิร์ฟเวอร์ของบริษัท")
                .setMessage("ลิงก์ระบบของบริษัท เช่น https://script.google.com/macros/s/…/exec (เวอร์ชันชีต) หรือ https://….onrender.com")
                .setView(box)
                .setPositiveButton("บันทึก", (d, w) -> {
                    String v = in.getText().toString().trim().replaceAll("/+$", "");
                    v = v.replaceAll("\\?.*$", ""); // a pasted ?page=admin link works too
                    if (!v.startsWith("https://") || Uri.parse(v).getHost() == null) { toast("ต้องขึ้นต้นด้วย https://"); return; }
                    prefs().edit().putString("server", v).apply();
                    errorView.setVisibility(View.GONE);
                    web.loadUrl(home());
                })
                .setNeutralButton("ค่าเริ่มต้น", (d, w) -> { prefs().edit().remove("server").apply(); errorView.setVisibility(View.GONE); web.loadUrl(home()); })
                .setNegativeButton("ยกเลิก", null)
                .show();
    }

    /* ---------- small view helpers ---------- */
    private LinearLayout column(int bg) {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(bg);
        return l;
    }
    private TextView label(String s, int sp, boolean bold, int color, int top) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, top, 0, 0);
        return t;
    }
    private Button button(String s, int bg, int fg) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(16);
        b.setTextColor(fg);
        b.setBackground(round(bg, 12, bg));
        b.setMinHeight(dp(48));
        return b;
    }
    private GradientDrawable round(int fill, int radius, int stroke) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(radius));
        g.setStroke(dp(1), stroke);
        return g;
    }
    private LinearLayout.LayoutParams wide(int top) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(top);
        return p;
    }
    private FrameLayout.LayoutParams match() { return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT); }
    private void toast(String s) { Toast.makeText(this, s, Toast.LENGTH_LONG).show(); }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
}
