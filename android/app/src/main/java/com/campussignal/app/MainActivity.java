package com.campussignal.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.*;
import android.widget.*;
import androidx.core.content.FileProvider;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;

public class MainActivity extends Activity {
    private static final String PREVIEW = "https://campus-signal.invalid";
    private static final int PHOTO = 41, GPS = 42;
    private String server;
    private WebView web;
    private Button connection;
    private ValueCallback<Uri[]> photoCallback;
    private Uri cameraUri;
    private String gpsOrigin;
    private GeolocationPermissions.Callback gpsCallback;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        server = getPreferences(MODE_PRIVATE).getString("server", PREVIEW);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(getColor(R.color.forest));
        layout.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        connection = new Button(this);
        connection.setAllCaps(false);
        connection.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.forest)));
        connection.setTextColor(getColor(R.color.cream));
        connection.setOnClickListener(v -> configure());
        layout.addView(connection);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.cream));
        layout.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(layout);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !sameOrigin(request.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!sameOrigin(url)) return message(403, "Forbidden");
                if (!PREVIEW.equals(server)) return null;
                String path = url.getPath();
                String file;
                String mime;
                if ("/".equals(path)) { file = "index.html"; mime = "text/html"; }
                else if ("/app.js".equals(path)) { file = "app.js"; mime = "text/javascript"; }
                else if ("/style.css".equals(path)) { file = "style.css"; mime = "text/css"; }
                else return message(503, "Connect your campus server to use this feature.");
                try { return new WebResourceResponse(mime, "UTF-8", getAssets().open(file)); }
                catch (IOException e) { return message(404, "Asset missing"); }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (photoCallback != null) { callback.onReceiveValue(null); return true; }
                photoCallback = callback;
                try {
                    Intent intent;
                    if (params.isCaptureEnabled()) {
                        File dir = new File(getCacheDir(), "capture");
                        dir.mkdirs();
                        File photo = new File(dir, "camera.jpg");
                        try (FileOutputStream cleared = new FileOutputStream(photo)) { cleared.flush(); }
                        cameraUri = FileProvider.getUriForFile(MainActivity.this, "com.campussignal.app.photos", photo);
                        intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                        intent.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                        intent.setClipData(ClipData.newRawUri("Damage photo", cameraUri));
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    } else {
                        intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType("image/*");
                    }
                    startActivityForResult(intent, PHOTO);
                } catch (RuntimeException | IOException e) {
                    finishPhoto(null);
                    Toast.makeText(MainActivity.this, "Camera or picker unavailable. Try Browse files.", Toast.LENGTH_LONG).show();
                }
                return true;
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!sameOrigin(Uri.parse(origin))) { callback.invoke(origin, false, false); return; }
                if (checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                    callback.invoke(origin, true, false);
                } else {
                    gpsOrigin = origin;
                    gpsCallback = callback;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION}, GPS);
                }
            }
        });
        loadServer();
    }

    private boolean sameOrigin(Uri url) {
        return "https".equals(url.getScheme()) && Uri.parse(server).getEncodedAuthority().equalsIgnoreCase(url.getEncodedAuthority());
    }
    private WebResourceResponse message(int code, String text) {
        byte[] bytes = ("{\"error\":\"" + text + "\"}").getBytes(StandardCharsets.UTF_8);
        return new WebResourceResponse("application/json", "UTF-8", code, "Unavailable", null, new ByteArrayInputStream(bytes));
    }
    private void configure() {
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://your-campus-host");
        if (!PREVIEW.equals(server)) input.setText(server);
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Campus Signal server")
            .setMessage("Enter the HTTPS address assigned to Campus Signal by your facilities team.")
            .setView(input).setNegativeButton("Cancel", null).setPositiveButton("Connect", null).create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            try {
                URI uri = new URI(input.getText().toString().trim());
                if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null ||
                    uri.getQuery() != null || uri.getFragment() != null || !(uri.getPath().isEmpty() || "/".equals(uri.getPath())))
                    throw new IllegalArgumentException();
                server = "https://" + uri.getRawAuthority();
                getPreferences(MODE_PRIVATE).edit().putString("server", server).apply();
                dialog.dismiss();
                loadServer();
            } catch (Exception e) { input.setError("Enter a full HTTPS server address."); }
        });
    }
    private void loadServer() {
        connection.setText(PREVIEW.equals(server) ? "Preview  ·  Connect campus server" : "Server  ·  " + Uri.parse(server).getAuthority());
        web.loadUrl(server + "/");
    }
    private void finishPhoto(Uri result) {
        if (photoCallback != null) photoCallback.onReceiveValue(result == null ? null : new Uri[]{result});
        photoCallback = null;
        if (cameraUri != null) revokeUriPermission(cameraUri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        cameraUri = null;
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PHOTO) return;
        Uri selected = cameraUri;
        if (selected == null && data != null && data.getData() != null &&
            "content".equals(data.getData().getScheme()) && !getPackageName().concat(".photos").equals(data.getData().getAuthority())) selected = data.getData();
        finishPhoto(result == RESULT_OK ? selected : null);
    }
    @Override public void onRequestPermissionsResult(int request, String[] perms, int[] results) {
        super.onRequestPermissionsResult(request, perms, results);
        if (request == GPS && gpsCallback != null) {
            gpsCallback.invoke(gpsOrigin, results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED && sameOrigin(Uri.parse(gpsOrigin)), false);
            gpsCallback = null;
        }
    }
    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
