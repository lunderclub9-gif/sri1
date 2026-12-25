-keep class dz.revetement.companion.** { *; }
-dontwarn okhttp3.**
-dontwarn okio.**

# Tink (used by androidx.security EncryptedSharedPreferences) relies on internal
# registries/reflection: keep its classes and ignore optional/compile-time-only deps.
-keep class com.google.crypto.tink.** { *; }
-dontwarn com.google.errorprone.annotations.**
-dontwarn com.google.api.client.**
-dontwarn org.joda.time.**
