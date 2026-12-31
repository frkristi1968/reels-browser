package no.reelsbrowser.app

import java.net.URI
import java.util.Locale

/**
 * Top-level navigation policy. Authentication stays on the official HTTPS
 * Instagram/Meta/Facebook pages; no unofficial login endpoint is used.
 * A host is matched exactly, never by a permissive substring or suffix.
 */
internal object AuthNavigationPolicy {
    enum class Page { CONTENT, AUTHENTICATION, FACEBOOK_RETURN, INSTAGRAM_PAGE, EXTERNAL, INVALID }

    private val instagram = setOf("instagram.com", "www.instagram.com", "m.instagram.com")
    private val metaAuth = setOf(
        "accountscenter.instagram.com",
        "accountscenter.facebook.com",
        "auth.meta.com",
        "accounts.meta.com"
    )
    private val facebook = setOf("facebook.com", "www.facebook.com", "m.facebook.com", "web.facebook.com", "touch.facebook.com")
    private val versionedFacebookOauth = Regex("""^/v[0-9]+(?:\.[0-9]+)?/dialog/oauth(?:/|$)""")
    private val facebookReturnPaths = setOf("/", "/home", "/home/", "/home.php")
    private val instagramAuthPaths = listOf(
        "/accounts", "/challenge", "/checkpoint", "/two_factor", "/two-factor",
        "/login", "/oauth", "/consent", "/security", "/auth", "/account"
    )
    private val facebookAuthPaths = listOf(
        "/login", "/login.php", "/checkpoint", "/recover", "/security",
        "/dialog/oauth", "/oauth/authorize", "/two_factor", "/two-factor",
        "/confirmemail.php", "/confirmemail", "/accounts", "/consent",
        "/privacy/consent", "/device", "/auth", "/dialog/return/arbiter", "/twofactor", "/settings/security"
    )

    private fun parse(url: String?): URI? {
        if (url.isNullOrBlank()) return null
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true) ||
            uri.host.isNullOrBlank() || uri.userInfo != null ||
            (uri.port != -1 && uri.port != 443)) return null
        return uri
    }

    private fun prefix(path: String, segment: String): Boolean =
        path == segment || path.startsWith("$segment/")

    fun classify(url: String?, facebookContinuation: Boolean = false): Page {
        val uri = parse(url) ?: return Page.INVALID
        val host = uri.host.lowercase(Locale.ROOT)
        val path = uri.path.orEmpty().ifEmpty { "/" }.lowercase(Locale.ROOT)
        return when {
            host in instagram -> when {
                instagramAuthPaths.any { prefix(path, it) } -> Page.AUTHENTICATION
                path == "/" || listOf("/feed", "/reel", "/reels").any { prefix(path, it) } -> Page.CONTENT
                else -> Page.INSTAGRAM_PAGE
            }
            host in metaAuth -> Page.AUTHENTICATION
            host in facebook && (facebookAuthPaths.any { prefix(path, it) } ||
                versionedFacebookOauth.containsMatchIn(path)) -> Page.AUTHENTICATION
            host in facebook && facebookContinuation && path in facebookReturnPaths -> Page.FACEBOOK_RETURN
            else -> Page.EXTERNAL
        }
    }

    fun allowed(url: String?, facebookContinuation: Boolean = false): Boolean =
        when (classify(url, facebookContinuation)) {
            Page.CONTENT, Page.AUTHENTICATION, Page.FACEBOOK_RETURN, Page.INSTAGRAM_PAGE -> true
            Page.EXTERNAL, Page.INVALID -> false
        }

    fun filterAllowed(url: String?): Boolean = classify(url) == Page.CONTENT

    fun authentication(url: String?, facebookContinuation: Boolean = false): Boolean {
        val page = classify(url, facebookContinuation)
        return page == Page.AUTHENTICATION || page == Page.FACEBOOK_RETURN
    }

    fun facebookAuthentication(url: String?): Boolean =
        displayHost(url) in facebook && classify(url) == Page.AUTHENTICATION

    fun facebookReturn(url: String?, facebookContinuation: Boolean): Boolean =
        classify(url, facebookContinuation) == Page.FACEBOOK_RETURN

    fun facebookPage(url: String?): Boolean = displayHost(url) in facebook

    fun displayHost(url: String?): String = parse(url)?.host?.lowercase(Locale.ROOT).orEmpty()
}
