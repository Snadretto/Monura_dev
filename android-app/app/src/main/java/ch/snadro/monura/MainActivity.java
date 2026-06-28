package ch.snadro.monura;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebViewDatabase;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int EXPORT_DOCUMENT_REQUEST = 1002;
    private static final String KNOWN_HTTP_APP_HOST = "monura.snadro.ddns.net";

    private static final int COLOR_CORAL = Color.rgb(252, 97, 93);
    private static final int COLOR_INK = Color.rgb(44, 44, 44);
    private static final int COLOR_MUTED = Color.rgb(100, 96, 91);
    private static final int COLOR_PAPER = Color.rgb(247, 244, 238);
    private static final int COLOR_WHITE = Color.WHITE;

    private final ExecutorService downloadExecutor = Executors.newSingleThreadExecutor();

    private WebView webView;
    private ProgressBar pageProgress;
    private FrameLayout browserContent;
    private View errorPanel;
    private TextView errorMessage;
    private String currentBaseUrl;
    private ValueCallback<Uri[]> pendingFileCallback;
    private PendingDownload pendingDownload;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(COLOR_PAPER);
        getWindow().setNavigationBarColor(COLOR_PAPER);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        );

        purgePreviousSessionFiles();
        showEmptyRoot();
        clearWebData(this::showServerSelector);
    }

    private void showEmptyRoot() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(COLOR_PAPER);
        setContentView(root);
    }

    private void showServerSelector() {
        if (isFinishing() || isDestroyed()) {
            return;
        }

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(COLOR_PAPER);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        int pagePadding = dp(24);
        page.setPadding(pagePadding, pagePadding, pagePadding, pagePadding);
        scroll.addView(page, match());

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setPadding(dp(28), dp(32), dp(28), dp(32));
        card.setBackground(roundedBackground(COLOR_WHITE, 28, Color.rgb(229, 224, 215), 1));
        LinearLayout.LayoutParams cardParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        cardParams.setMargins(0, dp(24), 0, dp(24));
        page.addView(card, cardParams);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ic_monura);
        card.addView(logo, new LinearLayout.LayoutParams(dp(84), dp(84)));

        TextView title = text("Connect to Monura", 28, COLOR_INK);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams titleParams = wrap();
        titleParams.setMargins(0, dp(20), 0, dp(8));
        card.addView(title, titleParams);

        TextView copy = text(
            "Enter the public URL of this or another Monura instance.",
            16,
            COLOR_MUTED
        );
        copy.setGravity(Gravity.CENTER);
        copy.setLineSpacing(0, 1.15f);
        card.addView(copy, wrap());

        TextView label = text("Public URL", 14, COLOR_INK);
        label.setTypeface(label.getTypeface(), android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams labelParams = matchWrap();
        labelParams.setMargins(0, dp(28), 0, dp(8));
        card.addView(label, labelParams);

        EditText urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setText(getString(R.string.default_monura_url));
        urlInput.setSelectAllOnFocus(false);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setTextColor(COLOR_INK);
        urlInput.setTextSize(16);
        urlInput.setPadding(dp(16), dp(13), dp(16), dp(13));
        urlInput.setBackground(roundedBackground(Color.rgb(252, 251, 248), 14, Color.rgb(207, 200, 190), 1));
        card.addView(urlInput, matchWrap());

        TextView validationMessage = text("", 13, Color.rgb(177, 47, 42));
        validationMessage.setVisibility(View.GONE);
        LinearLayout.LayoutParams validationParams = matchWrap();
        validationParams.setMargins(0, dp(8), 0, 0);
        card.addView(validationMessage, validationParams);

        Button connect = button("Open Monura", true);
        LinearLayout.LayoutParams connectParams = matchWrap();
        connectParams.setMargins(0, dp(18), 0, 0);
        card.addView(connect, connectParams);

        TextView privacy = text(
            "Stateless client: the URL is not saved. Cookies, cache, form data, and WebView storage are cleared between app sessions. Alternate instances must use HTTPS.",
            13,
            COLOR_MUTED
        );
        privacy.setGravity(Gravity.CENTER);
        privacy.setLineSpacing(0, 1.12f);
        LinearLayout.LayoutParams privacyParams = matchWrap();
        privacyParams.setMargins(0, dp(22), 0, 0);
        card.addView(privacy, privacyParams);

        TextView transportWarning = text(
            "The pre-filled compatibility URL uses unencrypted HTTP. Configure HTTPS for Monura and Keycloak before using real credentials on a public network.",
            13,
            Color.rgb(177, 47, 42)
        );
        transportWarning.setGravity(Gravity.CENTER);
        transportWarning.setLineSpacing(0, 1.12f);
        LinearLayout.LayoutParams warningParams = matchWrap();
        warningParams.setMargins(0, dp(14), 0, 0);
        card.addView(transportWarning, warningParams);

        View.OnClickListener connectAction = ignored -> {
            try {
                String normalized = normalizeServerUrl(urlInput.getText().toString());
                validationMessage.setVisibility(View.GONE);
                showBrowser(normalized);
            } catch (IllegalArgumentException error) {
                validationMessage.setText(error.getMessage());
                validationMessage.setVisibility(View.VISIBLE);
                urlInput.requestFocus();
            }
        };
        connect.setOnClickListener(connectAction);
        urlInput.setOnEditorActionListener((view, actionId, event) -> {
            connectAction.onClick(view);
            return true;
        });

        setContentView(scroll);
    }

    private String normalizeServerUrl(String input) {
        String candidate = input == null ? "" : input.trim();
        if (candidate.isEmpty()) {
            throw new IllegalArgumentException("Enter a Monura server URL.");
        }
        if (!candidate.matches("(?i)^https?://.*")) {
            candidate = "https://" + candidate;
        }

        try {
            URI uri = new URI(candidate);
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!scheme.equals("https") && !scheme.equals("http")) {
                throw new IllegalArgumentException("Only HTTP or HTTPS URLs are supported.");
            }
            if (host.isEmpty() || uri.getUserInfo() != null) {
                throw new IllegalArgumentException("Enter a valid public URL without credentials.");
            }
            if (uri.getQuery() != null || uri.getFragment() != null) {
                throw new IllegalArgumentException("Use the instance base URL without a query or fragment.");
            }
            if (scheme.equals("http") && !host.equals(KNOWN_HTTP_APP_HOST)) {
                throw new IllegalArgumentException("Alternate Monura instances must use HTTPS.");
            }

            String normalized = uri.normalize().toASCIIString();
            return TextUtils.isEmpty(uri.getRawPath()) ? normalized + "/" : normalized;
        } catch (URISyntaxException error) {
            throw new IllegalArgumentException("Enter a valid public Monura URL.");
        }
    }

    private void showBrowser(String baseUrl) {
        currentBaseUrl = baseUrl;

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setBackgroundColor(COLOR_WHITE);

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setPadding(dp(12), dp(6), dp(8), dp(6));
        toolbar.setBackgroundColor(COLOR_PAPER);
        toolbar.setElevation(dp(3));
        page.addView(toolbar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(58)
        ));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ic_monura);
        toolbar.addView(logo, new LinearLayout.LayoutParams(dp(38), dp(38)));

        TextView serverName = text(displayHost(baseUrl), 15, COLOR_INK);
        serverName.setSingleLine(true);
        serverName.setEllipsize(TextUtils.TruncateAt.END);
        serverName.setTypeface(serverName.getTypeface(), android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams serverParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        serverParams.setMargins(dp(10), 0, dp(8), 0);
        toolbar.addView(serverName, serverParams);

        Button changeServer = button("Change server", false);
        changeServer.setTextSize(13);
        changeServer.setMinHeight(0);
        changeServer.setMinimumHeight(0);
        changeServer.setPadding(dp(12), dp(8), dp(12), dp(8));
        changeServer.setOnClickListener(ignored -> leaveBrowser());
        toolbar.addView(changeServer, wrap());

        pageProgress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        pageProgress.setMax(100);
        pageProgress.setProgressTintList(ColorStateList.valueOf(COLOR_CORAL));
        pageProgress.setProgressBackgroundTintList(ColorStateList.valueOf(Color.rgb(231, 226, 218)));
        page.addView(pageProgress, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            dp(3)
        ));

        browserContent = new FrameLayout(this);
        page.addView(browserContent, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1
        ));

        createWebView();
        createErrorPanel();
        setContentView(page);
        webView.loadUrl(baseUrl);
    }

    private void createWebView() {
        webView = new WebView(this);
        webView.setBackgroundColor(COLOR_WHITE);
        browserContent.addView(webView, match());

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setDatabaseEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setSaveFormData(false);
        settings.setGeolocationEnabled(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(true);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUserAgentString(settings.getUserAgentString() + " MonuraAndroid/1.0");

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new MonuraWebViewClient());
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int progress) {
                if (pageProgress == null) {
                    return;
                }
                pageProgress.setProgress(progress);
                pageProgress.setVisibility(progress < 100 ? View.VISIBLE : View.INVISIBLE);
            }

            @Override
            public boolean onShowFileChooser(
                WebView view,
                ValueCallback<Uri[]> filePathCallback,
                FileChooserParams fileChooserParams
            ) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                }
                pendingFileCallback = filePathCallback;
                try {
                    Intent chooser = fileChooserParams.createIntent();
                    startActivityForResult(chooser, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (ActivityNotFoundException error) {
                    pendingFileCallback = null;
                    Toast.makeText(MainActivity.this, "No document picker is available.", Toast.LENGTH_LONG).show();
                    return false;
                }
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) ->
            prepareExport(url, userAgent, contentDisposition, mimeType)
        );
    }

    private void createErrorPanel() {
        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setGravity(Gravity.CENTER);
        panel.setPadding(dp(28), dp(28), dp(28), dp(28));
        panel.setBackgroundColor(COLOR_PAPER);
        panel.setVisibility(View.GONE);
        browserContent.addView(panel, match());
        errorPanel = panel;

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.ic_monura);
        panel.addView(logo, new LinearLayout.LayoutParams(dp(68), dp(68)));

        TextView title = text("Monura is unavailable", 23, COLOR_INK);
        title.setTypeface(title.getTypeface(), android.graphics.Typeface.BOLD);
        LinearLayout.LayoutParams titleParams = wrap();
        titleParams.setMargins(0, dp(18), 0, dp(8));
        panel.addView(title, titleParams);

        errorMessage = text("The server could not be reached.", 15, COLOR_MUTED);
        errorMessage.setGravity(Gravity.CENTER);
        panel.addView(errorMessage, wrap());

        Button retry = button("Retry", true);
        retry.setOnClickListener(ignored -> {
            hideBrowserError();
            if (webView != null && currentBaseUrl != null) {
                webView.loadUrl(currentBaseUrl);
            }
        });
        LinearLayout.LayoutParams retryParams = wrap();
        retryParams.setMargins(0, dp(20), 0, dp(8));
        panel.addView(retry, retryParams);

        Button change = button("Change server", false);
        change.setOnClickListener(ignored -> leaveBrowser());
        panel.addView(change, wrap());
    }

    private final class MonuraWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
            if (scheme.equals("http") || scheme.equals("https") || scheme.equals("about")) {
                return false;
            }
            if (request.isForMainFrame()) {
                Toast.makeText(MainActivity.this, "This link type is not supported.", Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
            hideBrowserError();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                showBrowserError("Check the public URL and the phone's network connection.");
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            showBrowserError("The server certificate is not trusted. The connection was blocked.");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            Toast.makeText(MainActivity.this, "The web content stopped unexpectedly.", Toast.LENGTH_LONG).show();
            leaveBrowser();
            return true;
        }
    }

    private void showBrowserError(String message) {
        if (errorPanel == null || errorMessage == null) {
            return;
        }
        errorMessage.setText(message);
        errorPanel.setVisibility(View.VISIBLE);
        errorPanel.bringToFront();
        if (pageProgress != null) {
            pageProgress.setVisibility(View.INVISIBLE);
        }
    }

    private void hideBrowserError() {
        if (errorPanel != null) {
            errorPanel.setVisibility(View.GONE);
        }
    }

    private void prepareExport(String url, String userAgent, String contentDisposition, String mimeType) {
        if (!sameOrigin(url, currentBaseUrl)) {
            Toast.makeText(this, "Only exports from the active Monura instance are allowed.", Toast.LENGTH_LONG).show();
            return;
        }
        String safeMimeType = TextUtils.isEmpty(mimeType) ? "application/octet-stream" : mimeType;
        String fileName = URLUtil.guessFileName(url, contentDisposition, safeMimeType);
        pendingDownload = new PendingDownload(url, userAgent, safeMimeType);

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(safeMimeType);
        intent.putExtra(Intent.EXTRA_TITLE, fileName);
        try {
            startActivityForResult(intent, EXPORT_DOCUMENT_REQUEST);
        } catch (ActivityNotFoundException error) {
            pendingDownload = null;
            Toast.makeText(this, "No document provider is available.", Toast.LENGTH_LONG).show();
        }
    }

    private boolean sameOrigin(String first, String second) {
        if (first == null || second == null) {
            return false;
        }
        try {
            URI a = new URI(first);
            URI b = new URI(second);
            return a.getScheme() != null
                && a.getScheme().equalsIgnoreCase(b.getScheme())
                && a.getHost() != null
                && a.getHost().equalsIgnoreCase(b.getHost())
                && effectivePort(a) == effectivePort(b);
        } catch (URISyntaxException error) {
            return false;
        }
    }

    private int effectivePort(URI uri) {
        if (uri.getPort() >= 0) {
            return uri.getPort();
        }
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST) {
            if (pendingFileCallback != null) {
                pendingFileCallback.onReceiveValue(
                    resultCode == RESULT_OK ? WebChromeClient.FileChooserParams.parseResult(resultCode, data) : null
                );
                pendingFileCallback = null;
            }
            return;
        }

        if (requestCode == EXPORT_DOCUMENT_REQUEST) {
            PendingDownload download = pendingDownload;
            pendingDownload = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && download != null) {
                downloadExport(download, data.getData());
            }
        }
    }

    private void downloadExport(PendingDownload download, Uri destination) {
        Toast.makeText(this, "Exporting…", Toast.LENGTH_SHORT).show();
        downloadExecutor.execute(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(download.url).openConnection();
                connection.setConnectTimeout(15_000);
                connection.setReadTimeout(30_000);
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setRequestProperty("Accept", download.mimeType);
                if (!TextUtils.isEmpty(download.userAgent)) {
                    connection.setRequestProperty("User-Agent", download.userAgent);
                }
                String cookie = CookieManager.getInstance().getCookie(download.url);
                if (!TextUtils.isEmpty(cookie)) {
                    connection.setRequestProperty("Cookie", cookie);
                }

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IOException("Server returned HTTP " + status);
                }

                try (
                    InputStream input = connection.getInputStream();
                    OutputStream output = getContentResolver().openOutputStream(destination, "w")
                ) {
                    if (output == null) {
                        throw new IOException("The selected document could not be opened.");
                    }
                    byte[] buffer = new byte[16 * 1024];
                    int read;
                    while ((read = input.read(buffer)) != -1) {
                        output.write(buffer, 0, read);
                    }
                }

                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Export saved.", Toast.LENGTH_LONG).show()
                );
            } catch (Exception error) {
                getContentResolver().delete(destination, null, null);
                runOnUiThread(() ->
                    Toast.makeText(MainActivity.this, "Export failed: " + error.getMessage(), Toast.LENGTH_LONG).show()
                );
            } finally {
                if (connection != null) {
                    connection.disconnect();
                }
            }
        });
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        if (webView != null) {
            leaveBrowser();
            return;
        }
        super.onBackPressed();
    }

    private void leaveBrowser() {
        showEmptyRoot();
        destroyWebView();
        currentBaseUrl = null;
        clearWebData(this::showServerSelector);
    }

    private void destroyWebView() {
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        pendingDownload = null;
        if (webView == null) {
            return;
        }
        webView.stopLoading();
        webView.setDownloadListener(null);
        webView.setWebChromeClient(null);
        webView.setWebViewClient(null);
        webView.clearHistory();
        webView.clearFormData();
        webView.clearSslPreferences();
        webView.clearCache(true);
        if (webView.getParent() instanceof ViewGroup) {
            ((ViewGroup) webView.getParent()).removeView(webView);
        }
        webView.destroy();
        webView = null;
        pageProgress = null;
        browserContent = null;
        errorPanel = null;
        errorMessage = null;
    }

    private void clearWebData(Runnable after) {
        WebStorage.getInstance().deleteAllData();
        WebViewDatabase database = WebViewDatabase.getInstance(this);
        database.clearFormData();
        database.clearHttpAuthUsernamePassword();
        CookieManager.getInstance().removeAllCookies(ignored -> {
            if (after != null) {
                runOnUiThread(after);
            }
        });
    }

    private void purgePreviousSessionFiles() {
        purgeDirectory(getCacheDir());
        purgeDirectory(getCodeCacheDir());

        java.io.File dataDirectory = new java.io.File(getApplicationInfo().dataDir);
        java.io.File[] entries = dataDirectory.listFiles();
        if (entries == null) {
            return;
        }
        for (java.io.File entry : entries) {
            String name = entry.getName();
            if (
                name.startsWith("app_webview")
                    || name.equals("databases")
                    || name.equals("shared_prefs")
                    || name.equals("files")
            ) {
                deleteRecursively(entry);
            }
        }
    }

    private void purgeDirectory(java.io.File directory) {
        java.io.File[] entries = directory.listFiles();
        if (entries == null) {
            return;
        }
        for (java.io.File entry : entries) {
            deleteRecursively(entry);
        }
    }

    private void deleteRecursively(java.io.File entry) {
        if (entry.isDirectory()) {
            java.io.File[] children = entry.listFiles();
            if (children != null) {
                for (java.io.File child : children) {
                    deleteRecursively(child);
                }
            }
        }
        // A failed deletion is harmless; the framework cleanup APIs run immediately afterward.
        entry.delete();
    }

    @Override
    protected void onDestroy() {
        destroyWebView();
        clearWebData(null);
        downloadExecutor.shutdownNow();
        super.onDestroy();
    }

    private String displayHost(String value) {
        try {
            URI uri = new URI(value);
            return uri.getHost() == null ? value : uri.getHost();
        } catch (URISyntaxException error) {
            return value;
        }
    }

    private TextView text(String value, float size, int color) {
        TextView view = new TextView(this);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    private Button button(String label, boolean primary) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextSize(15);
        button.setAllCaps(false);
        button.setTextColor(primary ? COLOR_WHITE : COLOR_INK);
        button.setBackgroundTintList(ColorStateList.valueOf(primary ? COLOR_CORAL : Color.rgb(232, 226, 217)));
        button.setPadding(dp(18), dp(10), dp(18), dp(10));
        return button;
    }

    private android.graphics.drawable.GradientDrawable roundedBackground(
        int fillColor,
        int radiusDp,
        int strokeColor,
        int strokeDp
    ) {
        android.graphics.drawable.GradientDrawable background = new android.graphics.drawable.GradientDrawable();
        background.setColor(fillColor);
        background.setCornerRadius(dp(radiusDp));
        background.setStroke(dp(strokeDp), strokeColor);
        return background;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private ViewGroup.LayoutParams match() {
        return new ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
    }

    private LinearLayout.LayoutParams matchWrap() {
        return new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
    }

    private LinearLayout.LayoutParams wrap() {
        return new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
    }

    private static final class PendingDownload {
        private final String url;
        private final String userAgent;
        private final String mimeType;

        private PendingDownload(String url, String userAgent, String mimeType) {
            this.url = url;
            this.userAgent = userAgent;
            this.mimeType = mimeType;
        }
    }
}
