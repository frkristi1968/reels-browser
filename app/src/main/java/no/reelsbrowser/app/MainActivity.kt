package no.reelsbrowser.app

import android.app.Activity
import android.app.AlertDialog
import android.app.Dialog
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
import android.os.Message
import android.os.SystemClock
import android.view.Gravity
import android.view.InputDevice
import android.view.MotionEvent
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
        private const val SIGN_IN = "https://www.instagram.com/accounts/login/?next=%2Freels%2F"
        private const val FACEBOOK_LOGIN = "https://m.facebook.com/login.php"
        private const val ACCOUNT_CENTER = "https://accountscenter.instagram.com/"
        private const val PREFS = "reels_browser_v1"
        private const val POLL_INTERVAL = 800L
        private const val KI_POLL_INTERVAL = 450L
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
    private lateinit var aiButton: TextView
    private lateinit var authActions: LinearLayout
    private lateinit var facebookAction: TextView
    private lateinit var returnInstagramAction: TextView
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
    private var aiEnabled = false
    private var hideMenus = true
    private var fullscreen = false
    private var viewportRevision = 0
    private var viewportBlockedUntil = 0L
    private val viewportSync = Runnable { syncFilter() }
    private var active = false
    private var ready = false
    private var rendererGone = false
    private var pageFailed = false
    private var polling = false
    private var scriptInstalled = false
    private var generation = 0
    private var total = 0L
    private var aiTotal = 0L
    private var latestAiInspection: IntArray? = null
    private data class AiSwipe(val epoch: Int, val downTime: Long, val x: Float, val startY: Float, val endY: Float, var y: Float)
    private var aiSwipe: AiSwipe? = null
    private var claimingSwipe = false
    private var lastSwipeSession = ""
    private var lastSwipeToken = 0
    private var lastSwipeAt = 0L
    private var lastManualTouch = 0L
    private var manualTouchActive = false
    private var skips = 0L
    private var lastSession = ""
    private var lastCount = 0L
    private var lastAICount = 0L
    private var lastSkips = 0L
    private var statisticsResetPending = false
    private var customVideo: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fullscreenBeforeVideo = false
    private var authInProgress = false
    private var authOverlayVisible = false
    private var authCookiePolicy = false
    private var navigationUrl: String? = null
    private var facebookFlow = false
    private var loginPopup: WebView? = null
    private var loginPopupDialog: Dialog? = null

    private fun recognizeFacebook(url: String?) {
        if (AuthNavigationPolicy.facebookAuthentication(url)) facebookFlow = true
    }

    private fun allowedPage(url: String?) = AuthNavigationPolicy.allowed(url, facebookFlow)
    private fun authenticationPage(url: String?) = AuthNavigationPolicy.authentication(url, facebookFlow)

    private fun authActive(): Boolean = authInProgress || authOverlayVisible ||
        loginPopup != null || authenticationPage(navigationUrl)

    private val tick = object : Runnable {
        override fun run() {
            if (!active || rendererGone) return
            syncFilter()
            handler.postDelayed(this, if (aiEnabled && reelsRoute()) KI_POLL_INTERVAL else POLL_INTERVAL)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        preferences = getSharedPreferences(PREFS, MODE_PRIVATE)
        filterEnabled = preferences.getBoolean("filterEnabled", true)
        aiEnabled = preferences.getBoolean("aiEnabled", false)
        hideMenus = preferences.getBoolean("hideMenus", true)
        total = preferences.getLong("total", 0)
        aiTotal = preferences.getLong("aiTotal", 0)
        skips = preferences.getLong("skips", 0)
        authInProgress = savedInstanceState?.getBoolean("authInProgress", false) ?: false
        facebookFlow = savedInstanceState?.getBoolean("facebookFlow", false) ?: false
        filterSource = assets.open("reels_filter.js").bufferedReader().use { it.readText() }
        buildUi()
        configureWebView()
        applyAuthenticationCookiePolicy()
        if (savedInstanceState?.getBundle("webState")?.let { web.restoreState(it) } == null) {
            if (!preferences.getBoolean("hasOpenedLogin", false) || authInProgress) {
                startAuthentication()
            } else {
                val lastTab = preferences.getString("tab", "reels")
                navigate(if (lastTab == "feed") FEED else REELS)
            }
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
            if (authActive()) {
                showAuthenticationHelp()
            } else {
                filterEnabled = !filterEnabled
                preferences.edit().putBoolean("filterEnabled", filterEnabled).apply()
                updateChrome()
                syncFilter()
            }
        }
        headerRow.addView(filterButton, LinearLayout.LayoutParams(-2, dp(48)))
        header.addView(headerRow)

        val statsRow = horizontal().apply {
            setPadding(dp(11), dp(5), dp(8), dp(5))
            background = rounded(surface, 12)
        }
        counter = textLabel("0 annonser skjult", 13f, accent, true)
        statsRow.addView(counter, LinearLayout.LayoutParams(0, -2, 1f))
        aiButton = action("KI av", "Slå KI-filteret av eller på") {
            aiEnabled = !aiEnabled
            if (!aiEnabled) cancelAiSwipe()
            latestAiInspection = null
            preferences.edit().putBoolean("aiEnabled", aiEnabled).apply()
            updateChrome()
            syncFilter()
        }
        statsRow.addView(aiButton, LinearLayout.LayoutParams(-2, dp(48)).apply { marginEnd = dp(4) })
        val refresh = action("Oppdater", "Last inn denne siden på nytt") {
            if (rendererGone) recreate()
            else if (authActive()) {
                AlertDialog.Builder(this)
                    .setTitle("Oppdatere sikkerhetssiden?")
                    .setMessage("En omlasting kan avbryte en pågående sikkerhetskontroll. Godkjenn eventuelt først i Instagram-appen og gå tilbake hit.")
                    .setNegativeButton("Behold siden", null)
                    .setPositiveButton("Oppdater") { _, _ -> web.reload() }.show()
            } else web.reload()
        }.apply { minHeight = dp(48) }
        statsRow.addView(refresh, LinearLayout.LayoutParams(-2, dp(48)))
        header.addView(statsRow, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
        authActions = horizontal().apply { visibility = View.GONE }
        facebookAction = action("Fortsett med Facebook") { showFacebookOptions() }.apply {
            setTextColor(accent)
        }
        authActions.addView(facebookAction, LinearLayout.LayoutParams(0, dp(48), 1f))
        returnInstagramAction = action("Til Instagram") { returnToInstagram() }.apply {
            setTextColor(accent)
            visibility = View.GONE
        }
        authActions.addView(returnInstagramAction, LinearLayout.LayoutParams(0, dp(48), 1f).apply {
            marginStart = dp(6)
        })
        header.addView(authActions, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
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
            if (rendererGone) recreate() else startAuthentication()
        }, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(8) })
        browserFrame.addView(errorView, FrameLayout.LayoutParams(-1, -1))

        footer = horizontal().apply {
            setBackgroundColor(chromeBackground)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        reelsButton = action("Reels", "Åpne Reels") { navigateContent(REELS) }
        feedButton = action("Feed", "Åpne Instagram-feeden") { navigateContent(FEED) }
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
        web.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) {
                noteViewportChange(false)
            }
        }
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
            // Third-party cookies are temporarily enabled only during official
            // authentication navigation and restored to the stricter default afterwards.
            setAcceptThirdPartyCookies(web, false)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress < 100 && !pageFailed) View.VISIBLE else View.GONE
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                if (!isUserGesture || !authActive() || loginPopup != null) return false
                return showAuthenticationPopup(resultMsg)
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
                val destination = uri.toString()
                recognizeFacebook(destination)
                if (allowedPage(destination)) {
                    if (authenticationPage(destination)) {
                        authInProgress = true
                        applyAuthenticationCookiePolicy()
                    }
                    return false
                }
                // Never send an unattended authentication redirect to an external app.
                if (uri.scheme.equals("https", ignoreCase = true) && request.hasGesture()) {
                    offerExternal(uri)
                } else if (authActive()) {
                    Toast.makeText(this@MainActivity,
                        "En ukjent videresending ble blokkert. Behold sikkerhetssiden og bruk en av Instagrams egne innloggingsmetoder.",
                        Toast.LENGTH_LONG).show()
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                cancelAiSwipe()
                generation++
                latestAiInspection = null
                ready = false
                scriptInstalled = false
                pageFailed = false
                authOverlayVisible = false
                navigationUrl = url
                recognizeFacebook(url)
                errorView.visibility = View.GONE
                // shouldOverrideUrlLoading is not called for every form POST.
                // Stop unapproved top-level loads as soon as WebView reports them.
                if (url != "about:blank" && !allowedPage(url)) {
                    view.stopLoading()
                    showError("Videresendingen gikk utenfor de godkjente HTTPS-sidene til Instagram og Meta.")
                    return
                }
                updateAuthenticationState(url, finished = false)
                updateChrome()
            }

            override fun onPageCommitVisible(view: WebView, url: String?) {
                ready = !pageFailed && allowedPage(url)
                navigationUrl = url
                updateAuthenticationState(url, finished = false)
                syncFilter()
                updateChrome()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                ready = !pageFailed && allowedPage(url)
                navigationUrl = url
                if (ready) updateAuthenticationState(url, finished = true)
                CookieManager.getInstance().flush()
                syncFilter()
                updateChrome()
            }

            override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
                navigationUrl = url
                if (allowedPage(url)) {
                    updateAuthenticationState(url, finished = ready && !pageFailed)
                    syncFilter()
                }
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

    private fun applyAuthenticationCookiePolicy() {
        if (!::web.isInitialized || rendererGone) return
        val allow = authActive()
        if (allow != authCookiePolicy) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(web, allow)
            web.settings.setSupportMultipleWindows(allow)
            authCookiePolicy = allow
        }
    }

    private fun updateAuthenticationState(url: String?, finished: Boolean) {
        recognizeFacebook(url)
        if (authenticationPage(url)) {
            authInProgress = true
            authOverlayVisible = false
            if (fullscreen && customVideo == null) setFullscreen(false)
        } else if (finished && allowedPage(url) && loginPopup == null) {
            authInProgress = false
            facebookFlow = false
            if (!AuthNavigationPolicy.filterAllowed(url)) authOverlayVisible = false
        }
        applyAuthenticationCookiePolicy()
    }

    private fun startAuthentication() {
        if (rendererGone) { recreate(); return }
        facebookFlow = false
        authInProgress = true
        authOverlayVisible = false
        preferences.edit().putBoolean("hasOpenedLogin", true).apply()
        applyAuthenticationCookiePolicy()
        if (fullscreen) setFullscreen(false)
        navigate(SIGN_IN)
    }

    private fun navigateContent(url: String) {
        if (!authActive()) {
            navigate(url)
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Forlate sikkerhetssiden?")
            .setMessage("Fullfør først Instagrams forespørsel om kode eller godkjenning. Hvis du allerede er godkjent, kan du fortsette til innholdet.")
            .setNegativeButton("Behold sikkerhetssiden", null)
            .setPositiveButton("Fortsett") { _, _ ->
                facebookFlow = false
                authInProgress = false
                authOverlayVisible = false
                navigate(url)
            }.show()
    }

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
        recognizeFacebook(url)
        if (!allowedPage(url)) return
        navigationUrl = url
        updateAuthenticationState(url, finished = false)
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
        // Do not inject or read any DOM data on dedicated authentication pages.
        if (!active || !ready || polling || rendererGone || authInProgress || loginPopup != null || !AuthNavigationPolicy.filterAllowed(web.url)) return
        polling = true
        val epoch = generation
        val install = if (scriptInstalled) "" else filterSource
        // The origin check also runs INSIDE JavaScript, so a racing navigation
        // cannot cause filter execution on a non-Instagram document.
        val js = """
            (function(){
              if (location.protocol !== 'https:' ||
                 !['www.instagram.com','instagram.com','m.instagram.com'].includes(location.hostname) ||
                 (location.port && location.port !== '443') ||
                 !(/^\/(?:reels|reel|feed)(?:\/|$)/i.test(location.pathname) || location.pathname === '/')) return null;
              ${install}
              if (!window.__reelsBrowserV1 || window.__reelsBrowserV1.version !== 1) return null;
              window.__reelsBrowserV1.configure({enabled:${filterEnabled},aiEnabled:${aiEnabled},hideMenus:${hideMenus},advanceAllowed:${hasWindowFocus() && active && !manualTouchActive && aiSwipe == null && customVideo == null && !pageFailed && SystemClock.uptimeMillis() >= viewportBlockedUntil},fullscreen:$fullscreen,viewportRevision:$viewportRevision});
              return JSON.stringify(window.__reelsBrowserV1.report());
            })()
        """.trimIndent()
        try {
            web.evaluateJavascript(js) { raw ->
                polling = false
                if (generation != epoch || rendererGone || isFinishing || authInProgress || loginPopup != null || !AuthNavigationPolicy.filterAllowed(web.url)) return@evaluateJavascript
                val report = runCatching {
                    val decoded = JSONTokener(raw ?: "null").nextValue()
                    if (decoded is String && decoded.length <= 1024) JSONObject(decoded) else null
                }.getOrNull()
                if (report == null || report.optInt("version") != 1) {
                    scriptInstalled = false
                    return@evaluateJavascript
                }
                scriptInstalled = true
                val overlay = report.optBoolean("authVisible", false)
                if (overlay != authOverlayVisible) {
                    authOverlayVisible = overlay
                    applyAuthenticationCookiePolicy()
                    if (overlay && fullscreen && customVideo == null) setFullscreen(false)
                    updateChrome()
                }
                val counts = intArrayOf(
                    report.optInt("aiCandidates", -1), report.optInt("aiMapped", -1),
                    report.optInt("aiUnresolved", -1), report.optInt("aiHidden", -1),
                    report.optInt("aiVisible", -1), report.optInt("aiFallbackAttempts", -1),
                    report.optInt("aiFallbackSuccess", -1), report.optInt("aiNextKnown", -1),
                    report.optInt("scanMs", -1), report.optInt("aiBuffered", -1), report.optInt("aiBufferedMarked", -1), report.optInt("aiNextReady", -1),
                    report.optInt("positionCorrections", -1), report.optInt("positionErrorPx", -1), report.optInt("positionSlots", -1)
                )
                latestAiInspection = if (counts.all { it in 0..100_000 } && report.optBoolean("aiActive") == aiEnabled) counts else null
                updateStats(report)
                if (report.optBoolean("authVisible")) cancelAiSwipe()
                else tryAiSwipe(report.optString("session"), report.optInt("aiSwipeRequest", 0))
            }
        } catch (_: IllegalStateException) {
            polling = false
        }
    }

    private fun reelsRoute(): Boolean {
        if (rendererGone || !::web.isInitialized || !AuthNavigationPolicy.filterAllowed(web.url)) return false
        val path = runCatching { Uri.parse(web.url ?: "").path.orEmpty() }.getOrDefault("")
        return path == "/reels" || path.startsWith("/reels/") || path == "/reel" || path.startsWith("/reel/")
    }

    private fun canAiSwipe(): Boolean = active && ready && aiEnabled && !rendererGone &&
        !pageFailed && !authActive() && customVideo == null && hasWindowFocus() &&
        !manualTouchActive && SystemClock.uptimeMillis() >= viewportBlockedUntil && SystemClock.uptimeMillis() - lastManualTouch >= 280 &&
        web.width > dp(100) && web.height > dp(160) && reelsRoute()

    private fun tryAiSwipe(session: String, token: Int) {
        if (token !in 1..100_000 || session.isBlank() || session.length > 128 ||
            claimingSwipe || aiSwipe != null || !canAiSwipe() ||
            SystemClock.uptimeMillis() - lastSwipeAt < 450 ||
            (session == lastSwipeSession && token == lastSwipeToken)) return
        val epoch = generation
        claimingSwipe = true
        // Revalidate immediately before requesting a gesture: the label may
        // have moved since the previous poll. No arbitrary script or URLs.
        val js = """
            (function(){
              if (location.protocol !== 'https:' ||
                 !['www.instagram.com','instagram.com','m.instagram.com'].includes(location.hostname) ||
                 (location.port && location.port !== '443') ||
                 !(/^\/(?:reels|reel)(?:\/|$)/i.test(location.pathname))) return false;
              const f=window.__reelsBrowserV1;
              return !!(f && f.version===1 && f.claimAiSwipe($token));
            })()
        """.trimIndent()
        try {
            web.evaluateJavascript(js) { accepted ->
                claimingSwipe = false
                if (accepted != "true" || generation != epoch || !canAiSwipe()) return@evaluateJavascript
                lastSwipeSession = session
                lastSwipeToken = token
                lastSwipeAt = SystemClock.uptimeMillis()
                beginAiSwipe(epoch)
            }
        } catch (_: IllegalStateException) { claimingSwipe = false }
    }

    private fun dispatchSwipeEvent(swipe: AiSwipe, action: Int, positionY: Float) {
        if (rendererGone || !::web.isInitialized) return
        val properties = MotionEvent.PointerProperties().apply {
            id = 0
            toolType = MotionEvent.TOOL_TYPE_FINGER
        }
        val coordinates = MotionEvent.PointerCoords().apply {
            x = swipe.x
            this.y = positionY
            pressure = if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) 0f else 1f
            size = .12f
        }
        val event = MotionEvent.obtain(swipe.downTime, SystemClock.uptimeMillis(), action,
            1, arrayOf(properties), arrayOf(coordinates), 0, 0, 1f, 1f, 0, 0,
            InputDevice.SOURCE_TOUCHSCREEN, 0)
        try { web.dispatchTouchEvent(event) } finally { event.recycle() }
    }

    private fun beginAiSwipe(epoch: Int) {
        if (!canAiSwipe()) return
        val down = SystemClock.uptimeMillis()
        // Stay near the middle of content, clear of account and side buttons.
        val x = web.width * .45f
        val start = web.height * .80f
        val end = web.height * .14f
        val gesture = AiSwipe(epoch, down, x, start, end, start)
        aiSwipe = gesture
        dispatchSwipeEvent(gesture, MotionEvent.ACTION_DOWN, start)
        val steps = 8
        fun move(index: Int) {
            handler.postDelayed({
                if (aiSwipe !== gesture) return@postDelayed
                if (generation != epoch || !canAiSwipe()) {
                    cancelAiSwipe()
                    return@postDelayed
                }
                gesture.y = gesture.startY + (gesture.endY - gesture.startY) * index / steps
                dispatchSwipeEvent(gesture, MotionEvent.ACTION_MOVE, gesture.y)
                if (index < steps) move(index + 1)
                else {
                    dispatchSwipeEvent(gesture, MotionEvent.ACTION_UP, gesture.endY)
                    aiSwipe = null
                    handler.postDelayed({ syncFilter() }, 250)
                }
            }, 28)
        }
        move(1)
    }

    private fun cancelAiSwipe() {
        val gesture = aiSwipe ?: return
        aiSwipe = null
        dispatchSwipeEvent(gesture, MotionEvent.ACTION_CANCEL, gesture.y)
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        lastManualTouch = SystemClock.uptimeMillis()
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            cancelAiSwipe()
            manualTouchActive = true
        } else if (ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
            manualTouchActive = false
            if (::web.isInitialized && reelsRoute()) {
                handler.post { syncFilter() }
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) {
            cancelAiSwipe()
            manualTouchActive = false
        }
        if (::web.isInitialized && active && ready && !rendererGone) syncFilter()
    }

    private fun updateStats(report: JSONObject) {
        val session = report.optString("session")
        if (session.isBlank() || session.length > 128) return
        val count = report.optLong("count", -1)
        val aiCount = report.optLong("aiCount", -1)
        val skipped = report.optLong("skipCount", -1)
        if (count !in 0L..100_000L || aiCount !in 0L..100_000L || skipped !in 0L..100_000L) return
        if (lastSession != session) {
            lastSession = session
            lastCount = 0
            lastAICount = 0
            lastSkips = 0
        }
        if (statisticsResetPending) {
            lastCount = count
            lastAICount = aiCount
            lastSkips = skipped
            statisticsResetPending = false
            return
        }
        val delta = (count - lastCount).coerceAtLeast(0)
        val aiDelta = (aiCount - lastAICount).coerceAtLeast(0)
        val skipDelta = (skipped - lastSkips).coerceAtLeast(0)
        lastCount = maxOf(lastCount, count)
        lastAICount = maxOf(lastAICount, aiCount)
        lastSkips = maxOf(lastSkips, skipped)
        if (delta > 0 || aiDelta > 0 || skipDelta > 0) {
            total = (total + delta).coerceAtMost(999_999_999L)
            aiTotal = (aiTotal + aiDelta).coerceAtMost(999_999_999L)
            skips = (skips + skipDelta).coerceAtMost(999_999_999L)
            preferences.edit().putLong("total", total).putLong("aiTotal", aiTotal).putLong("skips", skips).apply()
            updateChrome()
        }
    }

    private fun updateChrome() {
        if (!::filterButton.isInitialized) return
        counter.text = (if (total == 1L) "1 annonse skjult" else "$total annonser skjult") +
            (if (aiEnabled || aiTotal > 0L) "\n$aiTotal KI-merkede filtrert" else "")
        counter.setTextColor(if (filterEnabled || aiEnabled) accent else muted)
        aiButton.text = if (aiEnabled) "KI på" else "KI av"
        aiButton.setTextColor(if (aiEnabled) chromeBackground else ink)
        aiButton.background = rounded(if (aiEnabled) accent else raised, 12)
        aiButton.contentDescription = if (aiEnabled) "KI-filter på. Trykk for å slå av." else "KI-filter av. Trykk for å slå på."
        aiButton.visibility = if (authActive()) View.GONE else View.VISIBLE
        filterButton.text = if (filterEnabled) "Annonser på" else "Annonser av"
        filterButton.setTextColor(if (filterEnabled) chromeBackground else ink)
        filterButton.background = rounded(if (filterEnabled) accent else raised, 12)
        filterButton.contentDescription = if (filterEnabled) "Annonsefilter på. Trykk for å slå av." else "Annonsefilter av. Trykk for å slå på."
        val url = if (!rendererGone) (navigationUrl ?: web.url).orEmpty() else ""
        val host = AuthNavigationPolicy.displayHost(url)
        val path = runCatching { Uri.parse(url).path.orEmpty() }.getOrDefault("")
        val filterRoute = AuthNavigationPolicy.filterAllowed(url)
        val isReels = filterRoute && (path.startsWith("/reels") || path.startsWith("/reel/"))
        val isFeed = filterRoute && (path == "/" || path.startsWith("/feed"))
        authActions.visibility = if (authActive()) View.VISIBLE else View.GONE
        returnInstagramAction.visibility = if (authActive() && facebookFlow) View.VISIBLE else View.GONE
        facebookAction.visibility = if (facebookFlow && AuthNavigationPolicy.facebookPage(url)) View.GONE else View.VISIBLE
        if (authActive()) {
            counter.text = if (AuthNavigationPolicy.facebookReturn(url, facebookFlow)) "Facebook · gå til Instagram"
                else if (facebookFlow) "Facebook-innlogging · filter pauset"
                else "Innlogging · filter pauset"
            counter.setTextColor(muted)
            filterButton.text = "Hjelp"
            filterButton.setTextColor(chromeBackground)
            filterButton.background = rounded(accent, 12)
            filterButton.contentDescription = "Hjelp med Instagram-innlogging og sikkerhetskontroll"
        }
        reelsButton.setTextColor(if (isReels) accent else ink)
        reelsButton.background = rounded(if (isReels) raised else surface)
        feedButton.setTextColor(if (isFeed) accent else ink)
        feedButton.background = rounded(if (isFeed) raised else surface)
        siteLabel.text = when {
            pageFailed -> "Tilkoblingsfeil"
            authActive() -> if (host.isNotEmpty()) host else "Sikker innlogging"
            !ready -> "Kobler til instagram.com …"
            isReels -> "instagram.com / reels"
            isFeed -> "instagram.com / feed"
            host.isNotEmpty() -> host
            else -> "instagram.com"
        }
    }

    private fun showFacebookOptions() {
        if (rendererGone) { recreate(); return }
        val body = vertical().apply { setPadding(dp(22), dp(10), dp(22), dp(10)) }
        body.addView(textLabel("Bruk Facebook-profilen som er koblet til Instagram. Meta avgjør om automatisk innlogging er tilgjengelig.", 14f, ink))
        body.addView(textLabel("Appen kan ikke hente innloggingen fra den installerte Facebook-appen, men kan huske Facebook-økten i sin egen nettleser.", 13f, muted).apply {
            setPadding(0, dp(10), 0, dp(10))
        })
        val dialog = AlertDialog.Builder(this)
            .setTitle("Fortsett med Facebook")
            .setView(ScrollView(this).apply { addView(body) })
            .setNegativeButton("Avbryt", null)
            .create()
        body.addView(action("1. Bruk Instagrams Facebook-innlogging") {
            dialog.dismiss()
            beginFacebookFlow(false)
        }, LinearLayout.LayoutParams(-1, -2))
        body.addView(textLabel("Velg «Logg inn med Facebook» på den offisielle Instagram-siden hvis Meta viser den.", 13f, muted).apply {
            setPadding(0, dp(6), 0, dp(12))
        })
        body.addView(action("2. Logg inn på Facebook først") {
            dialog.dismiss()
            beginFacebookFlow(true)
        }, LinearLayout.LayoutParams(-1, -2))
        body.addView(textLabel("Logg inn på facebook.com her i appen. Når du er ferdig, trykk «Til Instagram» for å prøve den tilkoblede profilen.", 13f, muted).apply {
            setPadding(0, dp(6), 0, dp(6))
        })
        dialog.show()
    }

    private fun beginFacebookFlow(facebookFirst: Boolean) {
        fun start() {
            facebookFlow = true
            authInProgress = true
            authOverlayVisible = false
            preferences.edit().putBoolean("hasOpenedLogin", true).apply()
            applyAuthenticationCookiePolicy()
            if (fullscreen) setFullscreen(false)
            if (facebookFirst) navigate(FACEBOOK_LOGIN) else navigate(SIGN_IN)
            updateChrome()
        }
        // A deliberate switch of method may replace a still-active challenge.
        val url = navigationUrl ?: web.url
        if (authActive() && authenticationPage(url) && url != SIGN_IN &&
            !AuthNavigationPolicy.facebookReturn(url, facebookFlow)) {
            AlertDialog.Builder(this).setTitle("Bytte innloggingsmetode?")
                .setMessage("En pågående sikkerhetskontroll kan bli avbrutt. Nettleserens informasjonskapsler beholdes.")
                .setNegativeButton("Behold siden", null)
                .setPositiveButton("Fortsett") { _, _ -> start() }.show()
        } else start()
    }

    private fun returnToInstagram() {
        if (rendererGone) return
        fun go() {
            CookieManager.getInstance().flush()
            authInProgress = true
            facebookFlow = true
            applyAuthenticationCookiePolicy()
            navigate(SIGN_IN)
            updateChrome()
        }
        val url = navigationUrl ?: web.url
        if (authenticationPage(url) && !AuthNavigationPolicy.facebookReturn(url, facebookFlow) && url != SIGN_IN) {
            AlertDialog.Builder(this).setTitle("Til Instagram?")
                .setMessage("Fullfør eventuelle koder eller sikkerhetskontroller først. Nettleserens Facebook-økt beholdes.")
                .setNegativeButton("Behold siden", null)
                .setPositiveButton("Til Instagram") { _, _ -> go() }.show()
        } else go()
    }

    @Suppress("SetJavaScriptEnabled")
    private fun showAuthenticationPopup(resultMsg: Message): Boolean {
        val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
        val dialog = Dialog(this)
        val layout = vertical().apply { setBackgroundColor(chromeBackground) }
        val toolbar = horizontal().apply { setPadding(dp(10), dp(4), dp(6), dp(4)) }
        val domain = textLabel("Åpner sikker innlogging …", 14f, ink, true)
        toolbar.addView(domain, LinearLayout.LayoutParams(0, -2, 1f))
        toolbar.addView(action("Lukk") { dialog.dismiss() })
        layout.addView(toolbar, LinearLayout.LayoutParams(-1, -2))
        val popup = WebView(this)
        layout.addView(popup, LinearLayout.LayoutParams(-1, 0, 1f))
        popup.settings.apply {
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
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(popup, true)
        loginPopup = popup
        loginPopupDialog = dialog
        authInProgress = true
        applyAuthenticationCookiePolicy()
        updateChrome()
        fun blocked() {
            popup.stopLoading()
            Toast.makeText(this, "En ukjent innloggingsside ble blokkert.", Toast.LENGTH_LONG).show()
            dialog.dismiss()
        }
        popup.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val url = request.url.toString()
                recognizeFacebook(url)
                if (allowedPage(url)) return false
                blocked()
                return true
            }
            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                if (url == "about:blank") return
                recognizeFacebook(url)
                if (!allowedPage(url)) { blocked(); return }
                domain.text = AuthNavigationPolicy.displayHost(url)
            }
            override fun onPageFinished(view: WebView, url: String?) {
                CookieManager.getInstance().flush()
            }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                handler.cancel()
                blocked()
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                dialog.dismiss()
                return true
            }
        }
        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) { dialog.dismiss() }
        }
        dialog.setContentView(layout)
        dialog.setOnDismissListener {
            loginPopup = null
            loginPopupDialog = null
            (popup.parent as? ViewGroup)?.removeView(popup)
            popup.destroy()
            CookieManager.getInstance().flush()
            if (!isFinishing && !isDestroyed && !rendererGone) {
                // The original page remains intact for the provider's opener callback.
                updateAuthenticationState(navigationUrl ?: web.url, finished = ready && !pageFailed)
                updateChrome()
            }
        }
        dialog.show()
        dialog.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        transport.webView = popup
        resultMsg.sendToTarget()
        return true
    }

    private fun openOfficialFacebook() {
        val intent = packageManager.getLaunchIntentForPackage("com.facebook.katana")
        if (intent == null) {
            Toast.makeText(this, "Åpne Facebook manuelt for å godkjenne en eventuell forespørsel, og gå tilbake hit.", Toast.LENGTH_LONG).show()
            return
        }
        try { startActivity(intent) }
        catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Facebook-appen kunne ikke åpnes.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openOfficialInstagram() {
        val intent = packageManager.getLaunchIntentForPackage("com.instagram.android")
        if (intent == null) {
            Toast.makeText(this, "Åpne den offisielle Instagram-appen manuelt og gå tilbake hit etter godkjenning.", Toast.LENGTH_LONG).show()
            return
        }
        try { startActivity(intent) }
        catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "Instagram-appen kunne ikke åpnes.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showAuthenticationHelp() {
        val body = vertical().apply { setPadding(dp(22), dp(10), dp(22), dp(8)) }
        body.addView(textLabel("Instagram må selv sende sikkerhetskontrollen. Bruk alternativene Instagram viser på den gjeldende sikkerhetssiden.", 14f, ink))
        body.addView(textLabel("Google Authenticator: velg autentiseringsapp som metode og tast en fersk kode. Hvis du får «feil kode», velg Prøv en annen måte, SMS eller godkjenning i Instagram hvis alternativet tilbys.", 13f, muted).apply {
            setPadding(0, dp(10), 0, dp(12))
        })
        body.addView(textLabel("Hvis Instagram ber om godkjenning på en annen enhet, åpne den offisielle appen og godkjenn bare din egen innlogging. Gå deretter tilbake til Reels Browser uten å laste siden på nytt.", 13f, muted).apply {
            setPadding(0, 0, 0, dp(12))
        })
        val scroll = ScrollView(this).apply { addView(body) }
        val dialog = AlertDialog.Builder(this)
            .setTitle("Innlogging og challenge")
            .setView(scroll)
            .setPositiveButton("Fortsett her", null)
            .create()
        fun addChoice(title: String, click: () -> Unit) {
            body.addView(action(title) { dialog.dismiss(); click() },
                LinearLayout.LayoutParams(-1, dp(50)).apply { topMargin = dp(6) })
        }
        addChoice("Fortsett med Facebook") { showFacebookOptions() }
        addChoice("Åpne offisiell Facebook-app (godkjenning)") { openOfficialFacebook() }
        addChoice("Åpne offisiell Instagram-app") { openOfficialInstagram() }
        addChoice("Start ny Instagram-innlogging") {
            if (authActive()) {
                AlertDialog.Builder(this).setTitle("Starte ny innlogging?")
                    .setMessage("Dette kan avbryte den pågående sikkerhetskontrollen. Informasjonskapslene beholdes.")
                    .setNegativeButton("Avbryt", null)
                    .setPositiveButton("Start") { _, _ -> startAuthentication() }.show()
            } else startAuthentication()
        }
        addChoice("Åpne Instagram Kontosenter") {
            AlertDialog.Builder(this).setTitle("Åpne Kontosenter?")
                .setMessage("Dette erstatter den nåværende siden. Ikke gjør det mens du venter på en sikkerhetskode eller godkjenning.")
                .setNegativeButton("Avbryt", null)
                .setPositiveButton("Åpne") { _, _ ->
                    authInProgress = true
                    applyAuthenticationCookiePolicy()
                    navigate(ACCOUNT_CENTER)
                }.show()
        }
        dialog.show()
    }

    private fun showSettings() {
        val body = vertical().apply { setPadding(dp(22), dp(12), dp(22), dp(4)) }
        body.addView(textLabel("$total annonser skjult", 20f, accent, true))
        body.addView(textLabel("$aiTotal KI-merkede innlegg filtrert", 16f, accent, true))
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
        val aiSwitch = Switch(this).apply {
            text = "Skjul KI-merket innhold"
            isChecked = aiEnabled
            minHeight = dp(56)
            setOnCheckedChangeListener { _, checked ->
                aiEnabled = checked
                if (!aiEnabled) cancelAiSwipe()
                latestAiInspection = null
                preferences.edit().putBoolean("aiEnabled", checked).apply()
                updateChrome()
                syncFilter()
            }
        }
        body.addView(aiSwitch)
        body.addView(textLabel("Hopper over KI-merkede Reels og skjuler merkede feedinnlegg, f.eks. «KI-innhold», «AI info» eller «Laget med KI». Kan også omfatte redigert innhold. Umerket KI kan ikke oppdages sikkert.", 13f, muted).apply {
            setPadding(0, 0, 0, dp(10))
        })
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
        addSetting("KI-diagnose") { showAiDiagnostics() }
        addSetting("Fortsett med Facebook") { showFacebookOptions() }
        addSetting("Innlogging og challenge") { showAuthenticationHelp() }
        addSetting("Nullstill filterstatistikk") {
            total = 0
            aiTotal = 0
            skips = 0
            statisticsResetPending = ready
            preferences.edit().putLong("total", 0).putLong("aiTotal", 0).putLong("skips", 0).apply()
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
        body.addView(textLabel("Prototype 0.1.9 • Uavhengig nettleser, ikke tilknyttet Instagram.", 12f, muted).apply {
            setPadding(0, dp(16), 0, 0)
        })
        dialog.show()
    }

    private fun showAiDiagnostics() {
        val counts = latestAiInspection
        val message = when {
            !aiEnabled -> "KI-filteret er av. Slå på KI-filteret, åpne et merket innlegg eller en Reel og prøv på nytt."
            authActive() -> "Filtrene er pauset mens du logger inn."
            rendererGone || !ready || !AuthNavigationPolicy.filterAllowed(web.url) ->
                "Åpne Reels eller Feed og vent til siden er lastet."
            counts == null -> "Filteret har ikke rapportert ennå. Vent et øyeblikk og prøv igjen."
            else -> "KI-filteret er aktivt.\n\nMulige KI-merker på siden: ${counts[0]}\nMerker knyttet til innlegg: ${counts[1]}\nMerker uten tilhørende innlegg: ${counts[2]}\nKI-feedkort skjult nå: ${counts[3]}\nSynlige KI-merker uten kort: ${counts[4]}\nReservehopp forsøkt: ${counts[5]}\nReservehopp bekreftet: ${counts[6]}\nForhåndssjekk: ${counts[7]} neste KI-merker\nSiste filterrunde: ${counts[8]} ms\nForhåndssjekkede neste kort: ${counts[9]} (mål 6, maks 12)\nKI-merkede i bufferen: ${counts[10]}\nNeste uten synlig KI-merke i buffer: ${if (counts[11] > 0) counts[11].toString() else "ingen klar"}\nPosisjonsrettinger: ${counts[12]}\nSiste posisjonsavvik: ${counts[13]} CSS-piksler\nSynlige kort ved kontroll: ${counts[14]}\n\nHvis et synlig KI-merke ikke blir stoppet, kan disse tallene hjelpe oss å finne feilen."
        }
        AlertDialog.Builder(this)
            .setTitle("KI-diagnose")
            .setMessage(message + "\n\nBare lokale tellere. Ingen personopplysninger eller nettinnhold sendes.")
            .setPositiveButton("Lukk", null).show()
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
            startAuthentication()
        }
    }

    private fun noteViewportChange(announce: Boolean) {
        viewportRevision = (viewportRevision + 1) % 1_000_000
        viewportBlockedUntil = SystemClock.uptimeMillis() + 230L
        cancelAiSwipe()
        if (announce && ready && scriptInstalled && !rendererGone && !authActive() && customVideo == null && reelsRoute()) {
            // Keep only the local identity of the last whole Reel. Native
            // resize or script-side resize events will restore its position.
            val js = """
                (function(){
                  if (location.protocol !== 'https:' ||
                     !['www.instagram.com','instagram.com','m.instagram.com'].includes(location.hostname) ||
                     (location.port && location.port !== '443')) return;
                  const f=window.__reelsBrowserV1;
                  if (f && f.version===1 && typeof f.prepareViewportChange==='function') f.prepareViewportChange();
                })()
            """.trimIndent()
            runCatching { web.evaluateJavascript(js, null) }
        }
        handler.removeCallbacks(viewportSync)
        handler.postDelayed(viewportSync, 260L)
    }

    private fun setFullscreen(value: Boolean) {
        if (value && authActive() && customVideo == null) {
            Toast.makeText(this, "Sikkerhetssiden viser alltid nettstedsdomenet.", Toast.LENGTH_SHORT).show()
            return
        }
        if (fullscreen != value) noteViewportChange(true)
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
        loginPopup?.onResume()
        handler.removeCallbacks(tick)
        handler.post(tick)
    }

    override fun onPause() {
        cancelAiSwipe()
        manualTouchActive = false
        active = false
        handler.removeCallbacks(tick)
        CookieManager.getInstance().flush()
        if (!rendererGone) web.onPause()
        loginPopup?.onPause()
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
        outState.putBoolean("authInProgress", authActive())
        outState.putBoolean("facebookFlow", facebookFlow)
    }

    override fun onDestroy() {
        cancelAiSwipe()
        active = false
        handler.removeCallbacksAndMessages(null)
        loginPopupDialog?.dismiss()
        hideCustomVideo()
        if (!rendererGone) {
            web.stopLoading()
            (web.parent as? ViewGroup)?.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }
}
