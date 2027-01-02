package me.keres.desktop

import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    // Android WebView never reports cross-origin isolation from COOP/COEP alone (one shared
    // renderer process per app, so there is no process isolation to promise). The opt-in
    // allowlist plus the Document-Isolation-Policy response header enables the isolated APIs
    // the client needs (SharedArrayBuffer for expo-sqlite's synchronous web driver) for our
    // own app origin only. Older WebViews without the feature skip this; the probe and the
    // client's database error then state why the driver is unavailable.
    if (
      WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) &&
      WebViewFeature.isFeatureSupported(WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST)
    ) {
      WebViewCompat.getProfile(webView).setCrossOriginIsolatedAllowlist(
        setOf("http://tauri.localhost")
      )
    } else {
      Logger.warn(
        "Cross-origin isolation allowlist is not supported by this WebView; SharedArrayBuffer will be unavailable."
      )
    }
  }
}
