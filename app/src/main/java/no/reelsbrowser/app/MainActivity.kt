package no.reelsbrowser.app

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.SharedPreferences
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import org.json.JSONTokener

/**
 * Independent, native browser controls around the official Instagram website.
 * The app never reads form inputs, passwords or authentication cookies.
 * Only the DOM filter's bounded, numeric counters are read by native code.
 */
class MainActivity : Activity() {
    companion object {
        private const val REELS = "https://www.instagram.com/reels/"
        private const val FEED = "https://www.instagram.com/"
        private const val SIGN_IN = "https://www.instagram.com/accounts/login/"
        private val TRUSTED_HOSTS = setOf("www.instagram.com", "instagram.com", "m.instagram.com")
        private const val PREFS = "reels_browser_v1"
        private const val POLL_INTERVAL = 800L
    }

    private val chromeBackground = Color.rgb(16, 20, 22)
    private val surface = Color.rgb(27, 33, 36)
    private val raised = Color.rgb(38, 47, 50)
    private val muted = Color.rgb(156, 174, 175)
    private val ink = Color.rgb(235, 243, 240)
    private val accent = Color.rgb(112, 226, 178)

    private lateinit var preferences: SharedPreferences
    private lateinit var root: FrameLayout
    private lateinit var column: LinearLayout
    private lateinit var header: LinearLayout
    private lateinit var browserFrame: FrameLayout
    private lateinit var footer: LinearLayout
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var filterButton: TextView
    private lateinit var reelsButton: TextView
    private lateinit var feedButton: TextView
    private lateinit var counter: TextView
    private lateinit var siteLabel: TextView
    private lateinit var exitFullscreen: TextView
    private lateinit var errorView: LinearLayout
    private lateinit var errorMessage: TextView
    private lateinit var filterSource: String

    private val handler = Handler(Looper.getMainLooper())
    private var filterEnabled = true
    private var hideMenus = true
    private var fullscreen = false
    private var active = false
    private var ready = false
    private var rendererGone = false
    private var pageFailed = false
    private var polling = false
    private var scriptInstalled = false
    private var generation = 0
    private var total = 0L
    private var skips = 0L
    private var lastSession = ""
    private var lastCount = 0L
    private var lastSkips = 0L
    private var statisticsResetPending = false
    private var customVideo: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fullscreenBeforeVideo = false

    private val tick = object : Runnable {
        override fun run() {
            if (!active || rendererGone) return
            syncFilter()
            handler.postDelayed(this, POLL_INTERVAL)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        preferences = getSharedPreferences(PREFS, MODE_PRIVATE)
        filterEnabled = preferences.getBoolean("filterEnabled", true)
        hideMenus = preferences.getBoolean("hideMenus", true)
        total = preferences.getLong("total", 0)
        skips = preferences.getLong("skips", 0)
        filterSource = assets.open("reels_filter.js").bufferedReader().use { it.readText() }
        buildUi()
        configureWebView()
        if (savedInstanceState?.getBundle("webState")?.let { web.restoreState(it) } == null) {
            val lastTab = preferences.getString("tab", "reels")
            navigate(if (lastTab == "feed") FEED else REELS)
        }
        setFullscreen(savedInstanceState?.getBoolean("fullscreen", false) ?: false)
        updateChrome()
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density + 0.5f).toInt()

    private fun rounded(color: Int, radius: Int = 12, outline: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(radius).toFloat()
            outline?.let { setStroke(dp(1), it) }
        }

    private fun textLabel(value: String, size: Float, color: Int = ink, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            gravity = Gravity.CENTER_VERTICAL
            if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        }

    private fun action(value: String, description: String = value, click: () -> Unit): TextView =
        textLabel(value, 13f, ink, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(10), dp(8), dp(10), dp(8))
            minHeight = dp(48)
            minWidth = dp(48)
            contentDescription = description
            isClickable = true
            isFocusable = true
            background = rounded(surface)
            setOnClickListener { click() }
        }

    private fun horizontal(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    private fun vertical(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
    }

    private fun buildUi() {
        root = FrameLayout(this).apply { setBackgroundColor(chromeBackground) }
        column = vertical()
        root.addView(column, FrameLayout.LayoutParams(-1, -1))
        header = vertical().apply {
            setPadding(dp(14), dp(10), dp(14), dp(9))
            setBackgroundColor(chromeBackground)
        }
        val headerRow = horizontal()
        val identity = vertical()
        identity.addView(textLabel("Reels Browser", 19f, ink, true))
        siteLabel = textLabel("instagram.com", 12f, muted)
        identity.addView(siteLabel)
        headerRow.addView(identity, LinearLayout.LayoutParams(0, -2, 1f))
        filterButton = action("Filter på", "Slå annonsefilteret av eller på") {
            filterEnabled = !filterEnabled
            preferences.edit().putBoolean("filterEnabled", filterEnabled).apply()
            updateChrome()
            syncFilter()
        }
        headerRow.addView(filterButton, LinearLayout.LayoutParams(-2, dp(48)))
        header.addView(headerRow)

        val statsRow = horizontal().apply {
            setPadding(dp(11), dp(5), dp(8), dp(5))
            background = rounded(surface, 12)
        }
        counter = textLabel("0 annonser skjult", 13f, accent, true)
        statsRow.addView(counter, LinearLayout.LayoutParams(0, -2, 1f))
        val refresh = action("Oppdater", "Last inn denne siden på nytt") {
            if (!rendererGone) web.reload() else recreate()
        }.apply { minHeight = dp(48) }
        statsRow.addView(refresh, LinearLayout.LayoutParams(-2, dp(48)))
        header.addView(statsRow, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        column.addView(header, LinearLayout.LayoutParams(-1, -2))

        browserFrame = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        column.addView(browserFrame, LinearLayout.LayoutParams(-1, 0, 1f))
        web = WebView(this).apply { setBackgroundColor(Color.BLACK) }
        browserFrame.addView(web, FrameLayout.LayoutParams(-1, -1))

        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(accent)
            progressBackgroundTintList = ColorStateList.valueOf(raised)
            visibility = View.GONE
        }
        browserFrame.addView(progress, FrameLayout.LayoutParams(-1, dp(3), Gravity.TOP))

        errorView = vertical().apply {
            gravity = Gravity.CENTER
            setPadding(dp(28), dp(28), dp(28), dp(28))
            setBackgroundColor(chromeBackground)
            visibility = View.GONE
        }
        errorView.addView(textLabel("Siden kunne ikke lastes", 21f, ink, true))
        errorMessage = textLabel("Sjekk tilkoblingen og prøv igjen.", 14f, muted).apply {
            gravity = Gravity.CENTER
            setPadding(0, dp(10), 0, dp(20))
        }
        errorView.addView(errorMessage)
        errorView.addView(action("Prøv igjen") {
            if (rendererGone) recreate() else {
                pageFailed = false
                errorView.visibility = View.GONE
                web.reload()
            }
        })
        errorView.addView(action("Åpne innlogging") {
            if (rendererGone) recreate() else navigate(SIGN_IN)
        }, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8) })
        browserFrame.addView(errorView, FrameLayout.LayoutParams(-1, -1))

        footer = horizontal().apply {
            setBackgroundColor(chromeBackground)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        reelsButton = action("Reels", "Åpne Reels") { navigate(REELS) }
        feedButton = action("Feed", "Åpne Instagram-feeden") { navigate(FEED) }
        val full = action("Fullskjerm", "Gå til fullskjerm") { setFullscreen(true) }
        val settings = action("Meny", "Åpne innstillinger") { showSettings() }
        listOf(reelsButton, feedButton, full, settings).forEach { button ->
            footer.addView(button, LinearLayout.LayoutParams(0, dp(50), 1f).apply {
                marginStart = dp(3)
                marginEnd = dp(3)
            })
        }
        column.addView(footer, LinearLayout.LayoutParams(-1, -2))

        exitFullscreen = action("Avslutt fullskjerm", "Vis nettleserkontroller") {
            if (customVideo != null) hideCustomVideo() else setFullscreen(false)
        }.apply {
            setTextColor(ink)
            background = rounded(Color.argb(225, 16, 20, 22), 18, Color.argb(100, 112, 226, 178))
            elevation = dp(4).toFloat()
            visibility = View.GONE
        }
        root.addView(exitFullscreen, FrameLayout.LayoutParams(-2, dp(48), Gravity.TOP or Gravity.END).apply {
            topMargin = dp(12)
            marginEnd = dp(12)
        })
        setContentView(root)
    }

    @Suppress("SetJavaScriptEnabled")
    private fun configureWebView() {
        WebView.setWebContentsDebuggingEnabled(false)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            setSupportZoom(false)
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, false)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress < 100 && !pageFailed) View.VISIBLE else View.GONE
            }

            override fun onShowCustomView(view: View, callback: WebChromeClient.CustomViewCallback) {
                if (customVideo != null) {
                    callback.onCustomViewHidden()
                    return
                }
                fullscreenBeforeVideo = fullscreen
                customVideo = view
                customCallback = callback
                root.addView(view, FrameLayout.LayoutParams(-1, -1))
                exitFullscreen.bringToFront()
                setFullscreen(true)
            }

            override fun onHideCustomView() = hideCustomVideo()
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val uri = request.url
                if (trusted(uri)) return false
                if (uri.scheme.equals("https", ignoreCase = true)) offerExternal(uri)
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                generation++
                ready = false
                scriptInstalled = false
                pageFailed = false
                errorView.visibility = View.GONE
                updateChrome()
            }

            override fun onPageCommitVisible(view: WebView, url: String?) {
                ready = !pageFailed && trustedUrl(url)
                syncFilter()
                updateChrome()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                ready = !pageFailed && trustedUrl(url)
                CookieManager.getInstance().flush()
                syncFilter()
                updateChrome()
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                updateChrome()
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) showError("Sjekk nettverket, eller prøv å åpne siden på nytt.")
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
                if (request.isForMainFrame && errorResponse.statusCode >= 500) {
                    showError("Instagram svarte med en serverfeil. Prøv igjen senere.")
                }
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel() // Never bypass certificate validation.
                if (error.url == view.url) showError("Tilkoblingen kunne ikke verifiseres. Siden ble blokkert.")
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                rendererGone = true
                ready = false
                generation++
                (view.parent as? ViewGroup)?.removeView(view)
                view.destroy()
                showError("Nettlesermotoren ble avsluttet. Åpne appen på nytt.")
                return true
            }
        }
    }

    private fun trusted(uri: Uri?): Boolean {
        if (uri == null) return false
        val host = uri.host?.lowercase() ?: return false
        return uri.scheme.equals("https", ignoreCase = true) &&
            host in TRUSTED_HOSTS && uri.userInfo == null &&
            (uri.port == -1 || uri.port == 443)
    }

    private fun trustedUrl(url: String?): Boolean = url != null && runCatching { trusted(Uri.parse(url)) }.getOrDefault(false)

    private fun offerExternal(uri: Uri) {
        if (isFinishing) return
        AlertDialog.Builder(this)
            .setTitle("Åpne ekstern lenke?")
            .setMessage("Dette åpner ${uri.host ?: "en annen nettside"} i den vanlige nettleseren. Reels-filteret virker ikke der.")
            .setNegativeButton("Avbryt", null)
            .setPositiveButton("Åpne") { _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this, "Ingen nettleser er tilgjengelig.", Toast.LENGTH_SHORT).show()
                }
            }.show()
    }

    private fun navigate(url: String) {
        if (rendererGone) {
            recreate()
            return
        }
        if (!trustedUrl(url)) return
        if (url == REELS || url == FEED) {
            preferences.edit().putString("tab", if (url == REELS) "reels" else "feed").apply()
        }
        pageFailed = false
        errorView.visibility = View.GONE
        web.loadUrl(url)
    }

    private fun showError(message: String) {
        pageFailed = true
        ready = false
        progress.visibility = View.GONE
        errorMessage.text = message
        errorView.visibility = View.VISIBLE
        updateChrome()
    }

    private fun syncFilter() {
        if (!active || !ready || polling || rendererGone || !trustedUrl(web.url)) return
        polling = true
        val epoch = generation
        val install = if (scriptInstalled) "" else filterSource
        // The origin check also runs INSIDE JavaScript, so a racing navigation
        // cannot cause filter execution on a non-Instagram document.
        val js = """
            (function(){
              if (location.protocol !== 'https:' ||
                 !['www.instagram.com','instagram.com','m.instagram.com'].includes(location.hostname) ||
                 (location.port && location.port !== '443')) return null;
              ${install}
              if (!window.__reelsBrowserV1 || window.__reelsBrowserV1.version !== 1) return null;
              window.__reelsBrowserV1.configure({enabled:${filterEnabled},hideMenus:${hideMenus}});
              return JSON.stringify(window.__reelsBrowserV1.report());
            })()
        """.trimIndent()
        try {
            web.evaluateJavascript(js) { raw ->
                polling = false
                if (generation != epoch || rendererGone || isFinishing || !trustedUrl(web.url)) return@evaluateJavascript
                val report = runCatching {
                    val decoded = JSONTokener(raw ?: "null").nextValue()
                    if (decoded is String && decoded.length <= 1024) JSONObject(decoded) else null
                }.getOrNull()
                if (report == null || report.optInt("version") != 1) {
                    scriptInstalled = false
                    return@evaluateJavascript
                }
                scriptInstalled = true
                updateStats(report)
            }
        } catch (_: IllegalStateException) {
            polling = false
        }
    }

    private fun updateStats(report: JSONObject) {
        val session = report.optString("session")
        if (session.isBlank() || session.length > 128) return
        val count = report.optLong("count", -1)
        val skipped = report.optLong("skipCount", -1)
        if (count !in 0L..100_000L || skipped !in 0L..100_000L) return
        if (lastSession != session) {
            lastSession = session
            lastCount = 0
            lastSkips = 0
        }
        if (statisticsResetPending) {
            lastCount = count
            lastSkips = skipped
            statisticsResetPending = false
            return
        }
        val delta = (count - lastCount).coerceAtLeast(0)
        val skipDelta = (skipped - lastSkips).coerceAtLeast(0)
        lastCount = maxOf(lastCount, count)
        lastSkips = maxOf(lastSkips, skipped)
        if (delta > 0 || skipDelta > 0) {
            total = (total + delta).coerceAtMost(999_999_999L)
            skips = (skips + skipDelta).coerceAtMost(999_999_999L)
            preferences.edit().putLong("total", total).putLong("skips", skips).apply()
            updateChrome()
        }
    }

    private fun updateChrome() {
        if (!::filterButton.isInitialized) return
        counter.text = if (total == 1L) "1 annonse skjult" else "$total annonser skjult"
        counter.setTextColor(if (filterEnabled) accent else muted)
        filterButton.text = if (filterEnabled) "Filter på" else "Filter av"
        filterButton.setTextColor(if (filterEnabled) chromeBackground else ink)
        filterButton.background = rounded(if (filterEnabled) accent else raised, 12)
        filterButton.contentDescription = if (filterEnabled) "Annonsefilter på. Trykk for å slå av." else "Annonsefilter av. Trykk for å slå på."
        val url = if (!rendererGone) web.url.orEmpty() else ""
        val path = runCatching { Uri.parse(url).path.orEmpty() }.getOrDefault("")
        val isReels = path.startsWith("/reels") || path.startsWith("/reel/")
        val isFeed = path == "/" || path.startsWith("/feed")
        reelsButton.setTextColor(if (isReels) accent else ink)
        reelsButton.background = rounded(if (isReels) raised else surface)
        feedButton.setTextColor(if (isFeed) accent else ink)
        feedButton.background = rounded(if (isFeed) raised else surface)
        siteLabel.text = when {
            pageFailed -> "Frakoblet"
            !ready -> "Kobler til instagram.com …"
            isReels -> "instagram.com / reels"
            isFeed -> "instagram.com / feed"
            path.startsWith("/accounts") -> "instagram.com / konto"
            else -> "instagram.com"
        }
    }

    private fun showSettings() {
        val body = vertical().apply { setPadding(dp(22), dp(12), dp(22), dp(4)) }
        body.addView(textLabel("$total annonser skjult", 20f, accent, true))
        body.addView(textLabel("$skips automatiske hopp forsøkt", 13f, muted).apply {
            setPadding(0, dp(4), 0, dp(10))
        })
        val filterSwitch = Switch(this).apply {
            text = "Blokker sponsede innlegg"
            isChecked = filterEnabled
            minHeight = dp(56)
            setOnCheckedChangeListener { _, checked ->
                filterEnabled = checked
                preferences.edit().putBoolean("filterEnabled", checked).apply()
                updateChrome()
                syncFilter()
            }
        }
        body.addView(filterSwitch)
        val menuSwitch = Switch(this).apply {
            text = "Skjul distraherende nettmenyer"
            isChecked = hideMenus
            minHeight = dp(56)
            setOnCheckedChangeListener { _, checked ->
                hideMenus = checked
                preferences.edit().putBoolean("hideMenus", checked).apply()
                syncFilter()
            }
        }
        body.addView(menuSwitch)
        body.addView(textLabel("Innlogging huskes lokalt av Instagram via WebView. Appen lagrer ikke passord.", 13f, muted).apply {
            setPadding(0, dp(10), 0, dp(12))
        })
        val scroll = ScrollView(this).apply {
            isFillViewport = false
            addView(body)
        }
        val dialog = AlertDialog.Builder(this).setTitle("Innstillinger")
            .setView(scroll).setPositiveButton("Ferdig", null).create()
        fun addSetting(title: String, click: () -> Unit) {
            body.addView(action(title) { dialog.dismiss(); click() },
                LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(6) })
        }
        addSetting("Åpne Instagram-innlogging") { navigate(SIGN_IN) }
        addSetting("Nullstill annonsestatistikk") {
            total = 0
            skips = 0
            statisticsResetPending = ready
            preferences.edit().putLong("total", 0).putLong("skips", 0).apply()
            updateChrome()
            syncFilter()
        }
        addSetting("Slett lokal innlogging") {
            AlertDialog.Builder(this)
                .setTitle("Slette lokal innlogging?")
                .setMessage("Dette sletter WebView-informasjonskapsler og lokal nettlagring. Du må logge inn igjen.")
                .setNegativeButton("Avbryt", null)
                .setPositiveButton("Slett") { _, _ -> clearSession() }.show()
        }
        body.addView(textLabel("Prototype 0.1.0 • Uavhengig nettleser, ikke tilknyttet Instagram.", 12f, muted).apply {
            setPadding(0, dp(16), 0, 0)
        })
        dialog.show()
    }

    private fun clearSession() {
        if (rendererGone) return
        web.stopLoading()
        ready = false
        generation++
        // Local app data only; no remote account deletion.
        web.loadUrl("about:blank")
        CookieManager.getInstance().removeAllCookies {
            if (isFinishing || rendererGone) return@removeAllCookies
            CookieManager.getInstance().flush()
            WebStorage.getInstance().deleteAllData()
            web.clearCache(true)
            web.clearHistory()
            navigate(SIGN_IN)
        }
    }

    private fun setFullscreen(value: Boolean) {
        fullscreen = value
        header.visibility = if (value) View.GONE else View.VISIBLE
        footer.visibility = if (value) View.GONE else View.VISIBLE
        exitFullscreen.visibility = if (value) View.VISIBLE else View.GONE
        if (Build.VERSION.SDK_INT >= 30) {
            window.insetsController?.apply {
                systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (value) hide(WindowInsets.Type.systemBars()) else show(WindowInsets.Type.systemBars())
            }
        } else {
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = if (value) {
                View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            } else View.SYSTEM_UI_FLAG_VISIBLE
        }
    }

    private fun hideCustomVideo() {
        val view = customVideo ?: return
        root.removeView(view)
        customVideo = null
        customCallback?.onCustomViewHidden()
        customCallback = null
        setFullscreen(fullscreenBeforeVideo)
    }

    @Deprecated("Uses the standard WebView back stack")
    override fun onBackPressed() {
        when {
            customVideo != null -> hideCustomVideo()
            fullscreen -> setFullscreen(false)
            !rendererGone && web.canGoBack() -> web.goBack()
            else -> super.onBackPressed()
        }
    }

    override fun onResume() {
        super.onResume()
        active = true
        if (!rendererGone) web.onResume()
        handler.removeCallbacks(tick)
        handler.post(tick)
    }

    override fun onPause() {
        active = false
        handler.removeCallbacks(tick)
        CookieManager.getInstance().flush()
        if (!rendererGone) web.onPause()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!rendererGone) {
            val state = Bundle()
            web.saveState(state)
            outState.putBundle("webState", state)
        }
        outState.putBoolean("fullscreen", fullscreen)
    }

    override fun onDestroy() {
        active = false
        handler.removeCallbacksAndMessages(null)
        hideCustomVideo()
        if (!rendererGone) {
            web.stopLoading()
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }
}
