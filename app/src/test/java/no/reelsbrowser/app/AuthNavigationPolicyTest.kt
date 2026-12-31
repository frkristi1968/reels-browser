package no.reelsbrowser.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AuthNavigationPolicyTest {
    private val policy = AuthNavigationPolicy

    @Test fun allowsInstagramContent() {
        for (url in listOf("https://instagram.com/", "https://www.instagram.com/reels/",
            "https://m.instagram.com/reel/example/", "https://www.instagram.com/feed/")) {
            assertTrue(url, policy.allowed(url))
            assertTrue(url, policy.filterAllowed(url))
            assertFalse(url, policy.authentication(url))
        }
    }

    @Test fun handlesOfficialInstagramLoginAndChallenge() {
        for (route in listOf("/accounts/login/?next=%2Freels%2F", "/challenge/example/",
            "/checkpoint/", "/accounts/login/two_factor/", "/two_factor/", "/consent/")) {
            val url = "https://www.instagram.com$route"
            assertTrue(url, policy.allowed(url))
            assertTrue(url, policy.authentication(url))
            assertFalse(url, policy.filterAllowed(url))
        }
    }

    @Test fun supportsOfficialMetaAccountCenters() {
        for (host in listOf("accountscenter.instagram.com", "accountscenter.facebook.com",
            "auth.meta.com", "accounts.meta.com")) {
            val url = "https://$host/settings/"
            assertTrue(url, policy.allowed(url))
            assertTrue(url, policy.authentication(url))
            assertFalse(url, policy.filterAllowed(url))
        }
    }

    @Test fun supportsFacebookAuthenticationOnly() {
        for (route in listOf("/login.php?next=example", "/login/device-based/",
            "/checkpoint/", "/dialog/oauth", "/oauth/authorize", "/recover/")) {
            val url = "https://www.facebook.com$route"
            assertTrue(url, policy.authentication(url))
            assertFalse(url, policy.filterAllowed(url))
        }
        assertFalse(policy.allowed("https://www.facebook.com/"))
        assertFalse(policy.allowed("https://www.facebook.com/reels/"))
    }

    @Test fun rejectsLookalikeHosts() {
        for (url in listOf("https://instagram.com.example.org/accounts/login",
            "https://www-instagram.com/challenge/", "https://auth.meta.com.invalid/",
            "https://accountscenter.instagram.com.example.org/")) {
            assertFalse(url, policy.allowed(url))
            assertFalse(url, policy.filterAllowed(url))
        }
    }

    @Test fun rejectsNonHttpsAndUnexpectedPorts() {
        for (url in listOf("http://www.instagram.com/challenge/", "https://www.instagram.com:8080/",
            "file:///sdcard/index.html", "javascript:alert(1)", "intent://login",
            "https://www.instagram.com@invalid.example/", "https://user@www.instagram.com/")) {
            assertFalse(url, policy.allowed(url))
            assertFalse(url, policy.authentication(url))
        }
    }

    @Test fun doesNotMistakePrefixForAuthenticationPath() {
        assertEquals(AuthNavigationPolicy.Page.INSTAGRAM_PAGE,
            policy.classify("https://www.instagram.com/challenge-not-an-auth-route/"))
        assertFalse(policy.allowed("https://www.facebook.com/login-not-real/"))
    }

    @Test fun queryCannotChangeTrustedHost() {
        val official = "https://www.instagram.com/accounts/login/?next=https://example.com/"
        assertTrue(policy.authentication(official))
        assertFalse(policy.allowed("https://example.com/?next=https://www.instagram.com/"))
    }

    @Test fun supportsNonFeedInstagramPagesWithoutFilter() {
        val url = "https://www.instagram.com/direct/inbox/"
        assertTrue(policy.allowed(url))
        assertFalse(policy.filterAllowed(url))
        assertFalse(policy.authentication(url))
    }

    @Test fun displaysOnlyVerifiedOriginHost() {
        assertEquals("www.instagram.com", policy.displayHost("https://WWW.INSTAGRAM.COM/challenge/?token=fixture"))
        assertEquals("", policy.displayHost("http://www.instagram.com/login/"))
        assertEquals("", policy.displayHost("https://name@www.instagram.com/"))
    }
    @Test fun supportsVersionedFacebookOAuthRoutes() {
        for (url in listOf("https://www.facebook.com/v20.0/dialog/oauth?state=fixture",
            "https://m.facebook.com/v2.12/dialog/oauth/confirm",
            "https://touch.facebook.com/dialog/oauth/?state=fixture")) {
            assertTrue(url, policy.facebookAuthentication(url))
            assertTrue(url, policy.allowed(url))
            assertFalse(url, policy.filterAllowed(url))
        }
        assertFalse(policy.allowed("https://www.facebook.com/v20.0/dialog/oauth-not-a-route"))
    }

    @Test fun facebookHomepageIsAllowedOnlyDuringExplicitContinuation() {
        for (url in listOf("https://www.facebook.com/", "https://m.facebook.com/?_rdr",
            "https://web.facebook.com/home.php", "https://facebook.com/home/")) {
            assertFalse(url, policy.allowed(url))
            assertTrue(url, policy.allowed(url, facebookContinuation = true))
            assertTrue(url, policy.facebookReturn(url, facebookContinuation = true))
            assertTrue(url, policy.authentication(url, facebookContinuation = true))
            assertFalse(url, policy.filterAllowed(url))
        }
    }

    @Test fun facebookContinuationDoesNotAllowUnrelatedRoutes() {
        for (url in listOf("https://www.facebook.com/reels/", "https://www.facebook.com/groups/example/",
            "https://www.facebook.com/messages/")) {
            assertFalse(url, policy.allowed(url, facebookContinuation = true))
        }
    }

    @Test fun facebookContinuationCannotTrustAnImpostor() {
        for (url in listOf("https://www.facebook.com.example.org/", "https://www.facebook.com@evil.example/",
            "http://m.facebook.com/login.php", "https://m.facebook.com:8443/login.php")) {
            assertFalse(url, policy.allowed(url, facebookContinuation = true))
        }
    }

    @Test fun facebookAuthClassificationPreservesInstagramReturnPolicy() {
        assertTrue(policy.facebookAuthentication("https://www.facebook.com/login.php"))
        assertFalse(policy.facebookAuthentication("https://www.facebook.com/"))
        assertEquals(AuthNavigationPolicy.Page.CONTENT, policy.classify("https://www.instagram.com/reels/", true))
        assertTrue(policy.filterAllowed("https://www.instagram.com/reels/"))
    }

}
