package dz.revetement.companion.update

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidUpdateManagerTest {
    @Test fun detectsHigherPatchVersion() {
        assertTrue(AndroidUpdateManager.isNewerVersion("1.2.9", "1.2.8"))
    }

    @Test fun detectsHigherMinorAndMajorVersions() {
        assertTrue(AndroidUpdateManager.isNewerVersion("1.3.0", "1.2.99"))
        assertTrue(AndroidUpdateManager.isNewerVersion("2.0.0", "1.99.99"))
    }

    @Test fun ignoresSameOrOlderVersions() {
        assertFalse(AndroidUpdateManager.isNewerVersion("1.2.8", "1.2.8"))
        assertFalse(AndroidUpdateManager.isNewerVersion("1.2.7", "1.2.8"))
    }

    @Test fun ignoresBuildMetadataAndPrereleaseSuffixForNumericComparison() {
        assertFalse(AndroidUpdateManager.isNewerVersion("1.2.8+build.4", "1.2.8"))
        assertTrue(AndroidUpdateManager.isNewerVersion("1.2.9-rc.1", "1.2.8"))
    }
}
