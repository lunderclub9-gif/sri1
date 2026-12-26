package dz.revetement.companion.data

import okhttp3.Request

/**
 * Bypasses the confirmation interstitial on free zrok public shares for native API traffic.
 * The header is deliberately restricted to zrok.io hosts; customer-owned HTTPS domains
 * receive no zrok-specific request metadata.
 */
internal object ZrokRequestPolicy {
    private const val HEADER_NAME = "skip_zrok_interstitial"
    private const val HEADER_VALUE = "1"

    fun addInterstitialBypass(request: Request): Request {
        val host = request.url.host.lowercase()
        val isZrokHost = host == "zrok.io" || host.endsWith(".zrok.io")
        return if (isZrokHost) {
            request.newBuilder().header(HEADER_NAME, HEADER_VALUE).build()
        } else {
            request
        }
    }
}
