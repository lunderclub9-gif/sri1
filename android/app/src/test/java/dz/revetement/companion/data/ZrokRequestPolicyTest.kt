package dz.revetement.companion.data

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ZrokRequestPolicyTest {
    @Test
    fun addsInterstitialBypassHeaderForReservedZrokShare() {
        val request = Request.Builder()
            .url("https://revetement-dz.shares.zrok.io/api/health")
            .build()

        val actual = ZrokRequestPolicy.addInterstitialBypass(request)

        assertEquals("1", actual.header("skip_zrok_interstitial"))
    }

    @Test
    fun doesNotAddInterstitialHeaderForCustomerDomain() {
        val request = Request.Builder()
            .url("https://erp.example.com/api/health")
            .build()

        val actual = ZrokRequestPolicy.addInterstitialBypass(request)

        assertNull(actual.header("skip_zrok_interstitial"))
    }

    @Test
    fun doesNotMatchLookalikeDomain() {
        val request = Request.Builder()
            .url("https://notzrok.io/api/health")
            .build()

        val actual = ZrokRequestPolicy.addInterstitialBypass(request)

        assertNull(actual.header("skip_zrok_interstitial"))
    }
}
