package dz.revetement.companion

import dz.revetement.companion.data.*
import org.junit.Assert.*
import org.junit.Test

class ErpModelsTest {

    @Test
    fun `normalizeFr strips French diacritics and case`() {
        assertEquals("epoxy — vehicule depot", normalizeFr("  Époxy — Véhicule Dépôt  "))
        assertEquals("", normalizeFr(""))
    }

    @Test
    fun `matchesQuery matches accented records using unaccented input`() {
        assertTrue(matchesQuery("preparation beton", "Lot 1", "Préparation Béton"))
        assertTrue(matchesQuery("", "N'importe quel texte"))
        assertFalse(matchesQuery("compresseur", "VEH-001", "Renault Kangoo"))
    }

    @Test
    fun `formatDzd formats exact integer centimes without floating drift`() {
        val formatted = formatDzd(1234567L)
        assertTrue(formatted.endsWith("DZD"))
        assertTrue(formatted.contains("12") && formatted.contains("345,67"))
    }

    @Test
    fun `formatFileSize formats bytes kilobytes and megabytes`() {
        assertEquals("512 o", formatFileSize(512L))
        assertEquals("2 Ko", formatFileSize(2048L))
        assertTrue(formatFileSize(2L * 1024L * 1024L).endsWith("Mo"))
    }

    @Test
    fun `French status labels map cleanly`() {
        assertEquals("Actif", contractStatusFr("ACTIVE"))
        assertEquals("Approuvée", approvalStatusFr("APPROVED"))
        assertEquals("Payée", invoiceStatusFr("PAID"))
        assertEquals("Opérationnel", assetConditionFr("GOOD"))
        assertEquals("En congé", employeeStatusFr("ON_LEAVE"))
    }
}
