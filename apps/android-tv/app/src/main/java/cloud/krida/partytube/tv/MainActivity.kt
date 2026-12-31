package cloud.krida.partytube.tv

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    companion object {
        private const val PREFS_NAME = "partytube_tv_prefs"
        private const val KEY_SERVER_URL = "server_url"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var overlayContainer: FrameLayout
    private var customFullscreenView: View? = null
    private var customFullscreenCallback: WebChromeClient.CustomViewCallback? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep TV screen awake at the OS level (works on both HTTP LAN and HTTPS).
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersiveMode()

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#121212"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = createConfiguredWebView()
        overlayContainer = FrameLayout(this).apply {
            visibility = View.GONE
            setBackgroundColor(Color.parseColor("#121212"))
        }

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        rootContainer.addView(
            overlayContainer,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootContainer)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customFullscreenView != null) {
                    exitWebFullscreen()
                    return
                }
                showTvMenu()
            }
        })

        val savedUrl = resolveServerUrl()
        if (savedUrl.isBlank()) {
            showUrlSetupOverlay(initialUrl = "", errorDetail = null)
        } else {
            loadTvPairing(savedUrl)
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) enterImmersiveMode()
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        enterImmersiveMode()
    }

    override fun onPause() {
        super.onPause()
        webView.onPause()
    }

    override fun onDestroy() {
        exitWebFullscreen()
        webView.removeJavascriptInterface("PartyTubeAndroid")
        webView.loadUrl("about:blank")
        webView.destroy()
        super.onDestroy()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.togglePlayPause?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.play?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.pause?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.skipTrack?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_INFO, KeyEvent.KEYCODE_GUIDE -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.toggleQueue?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_CAPTIONS, KeyEvent.KEYCODE_PROG_BLUE -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.toggleHideVideo?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_PROG_YELLOW -> {
                    webView.evaluateJavascript("window.__partytubeRemote?.toggleQr?.()", null)
                    return true
                }
                KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_SETTINGS -> {
                    showTvMenu()
                    return true
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun enterImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createConfiguredWebView(): WebView {
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        val view = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#121212"))
            isFocusable = true
            isFocusableInTouchMode = true
        }

        val settings = view.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        // Unlock YouTube IFrame autoplay with sound on Android TV!
        settings.mediaPlaybackRequiresUserGesture = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.setSupportMultipleWindows(false)

        // Strip the "; wv" token so YouTube IFrame treats this cleanly as a Chromium TV browser.
        val defaultUa = WebSettings.getDefaultUserAgent(this)
        settings.userAgentString = defaultUa.replace("; wv", "")

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(view, true)
        }

        view.addJavascriptInterface(TvBridge(), "PartyTubeAndroid")

        view.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(customView: View?, callback: CustomViewCallback?) {
                if (customView == null) return
                exitWebFullscreen()
                customFullscreenView = customView
                customFullscreenCallback = callback
                rootContainer.addView(
                    customView,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                enterImmersiveMode()
            }

            override fun onHideCustomView() {
                exitWebFullscreen()
            }
        }

        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                webView: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                // Keep all PartyTube and YouTube player navigation inside this TV app.
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (url != null && url != "about:blank") {
                    overlayContainer.visibility = View.GONE
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    val detail = error?.description?.toString() ?: "Network error"
                    showUrlSetupOverlay(
                        initialUrl = resolveServerUrl(),
                        errorDetail = detail
                    )
                }
            }
        }

        return view
    }

    private fun exitWebFullscreen() {
        customFullscreenView?.let { rootContainer.removeView(it) }
        customFullscreenView = null
        customFullscreenCallback?.onCustomViewHidden()
        customFullscreenCallback = null
    }

    private fun resolveServerUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()?.trimEnd('/')
        if (!saved.isNullOrBlank()) return saved
        return BuildConfig.DEFAULT_WEB_URL.trim().trimEnd('/')
    }

    private fun saveServerUrl(url: String) {
        val cleaned = url.trim().trimEnd('/')
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, cleaned)
            .apply()
    }

    private fun isValidServerUrl(raw: String): Boolean {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return false
        val uri = Uri.parse(trimmed)
        val scheme = uri.scheme?.lowercase()
        return (scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()
    }

    private fun loadTvPairing(baseUrl: String) {
        val normalized = baseUrl.trim().trimEnd('/')
        overlayContainer.visibility = View.GONE
        webView.loadUrl("$normalized/tv")
        webView.requestFocus()
    }

    private fun showTvMenu() {
        val items = arrayOf(
            getString(R.string.menu_skip),
            getString(R.string.menu_toggle_queue),
            getString(R.string.menu_show_qr),
            getString(R.string.menu_toggle_mv),
            getString(R.string.menu_pair),
            getString(R.string.menu_reload),
            getString(R.string.menu_settings),
            getString(R.string.menu_exit)
        )
        AlertDialog.Builder(this)
            .setTitle(R.string.menu_title)
            .setItems(items) { _, which ->
                when (which) {
                    0 -> webView.evaluateJavascript("window.__partytubeRemote?.skipTrack?.()", null)
                    1 -> webView.evaluateJavascript("window.__partytubeRemote?.toggleQueue?.()", null)
                    2 -> webView.evaluateJavascript("window.__partytubeRemote?.toggleQr?.()", null)
                    3 -> webView.evaluateJavascript("window.__partytubeRemote?.toggleHideVideo?.()", null)
                    4 -> {
                        val url = resolveServerUrl()
                        if (url.isBlank()) showUrlSetupOverlay("", null)
                        else loadTvPairing(url)
                    }
                    5 -> webView.reload()
                    6 -> showUrlSetupOverlay(resolveServerUrl(), null)
                    7 -> finish()
                }
            }
            .show()
    }

    private fun showUrlSetupOverlay(initialUrl: String, errorDetail: String?) {
        overlayContainer.removeAllViews()
        overlayContainer.visibility = View.VISIBLE

        val dp = { value: Int -> (value * resources.displayMetrics.density).toInt() }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(36), dp(32), dp(36), dp(32))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1D1E1D"))
                cornerRadius = dp(18).toFloat()
                setStroke(dp(1), Color.parseColor("#363635"))
            }
        }

        val title = TextView(this).apply {
            text = if (errorDetail != null) getString(R.string.error_title) else getString(R.string.setup_title)
            setTextColor(Color.parseColor("#F5F2EA"))
            textSize = 24f
            setTypeface(typeface, Typeface.BOLD)
            gravity = Gravity.CENTER
        }
        card.addView(title)

        val subtitle = TextView(this).apply {
            text = if (errorDetail != null) {
                "${getString(R.string.setup_hint)}\n($errorDetail)"
            } else {
                getString(R.string.setup_hint)
            }
            setTextColor(Color.parseColor("#C9C5BD"))
            textSize = 15f
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(20))
        }
        card.addView(subtitle)

        val urlInput = EditText(this).apply {
            setText(initialUrl)
            hint = getString(R.string.setup_url_placeholder)
            setTextColor(Color.parseColor("#F5F2EA"))
            setHintTextColor(Color.parseColor("#AAA69E"))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            isSingleLine = true
            setPadding(dp(16), dp(14), dp(16), dp(14))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#121212"))
                cornerRadius = dp(10).toFloat()
                setStroke(dp(2), Color.parseColor("#747471"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(520), ViewGroup.LayoutParams.WRAP_CONTENT)
        }
        card.addView(urlInput)

        val buttonRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            setPadding(0, dp(20), 0, 0)
        }

        val connectBtn = Button(this).apply {
            text = if (errorDetail != null) getString(R.string.retry_button) else getString(R.string.connect_button)
            setTextColor(Color.parseColor("#121212"))
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(28), dp(12), dp(28), dp(12))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#F4BC59"))
                cornerRadius = dp(10).toFloat()
            }
            setOnClickListener {
                val entered = urlInput.text.toString().trim()
                if (!isValidServerUrl(entered)) {
                    Toast.makeText(this@MainActivity, R.string.invalid_url, Toast.LENGTH_LONG).show()
                    urlInput.requestFocus()
                    return@setOnClickListener
                }
                saveServerUrl(entered)
                loadTvPairing(entered)
            }
        }
        buttonRow.addView(connectBtn)
        card.addView(buttonRow)

        val wrapperParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        )
        overlayContainer.addView(card, wrapperParams)
        if (initialUrl.isBlank()) urlInput.requestFocus() else connectBtn.requestFocus()
    }

    inner class TvBridge {
        @JavascriptInterface
        fun openSettings() {
            runOnUiThread {
                showUrlSetupOverlay(resolveServerUrl(), null)
            }
        }

        @JavascriptInterface
        fun reload() {
            runOnUiThread {
                val url = resolveServerUrl()
                if (url.isNotBlank()) loadTvPairing(url)
            }
        }

        @JavascriptInterface
        fun getServerUrl(): String = resolveServerUrl()

        @JavascriptInterface
        fun isAndroidTv(): Boolean = true
    }
}
