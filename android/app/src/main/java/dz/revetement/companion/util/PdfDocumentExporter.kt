package dz.revetement.companion.util

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import androidx.core.content.FileProvider
import dz.revetement.companion.data.InvoiceDto
import dz.revetement.companion.data.formatDzd
import dz.revetement.companion.data.invoiceStatusFr
import java.io.File
import java.io.FileOutputStream

/**
 * Offline A4 operational document export. It includes all invoice lines and
 * pagination, but intentionally does not certify legal invoice compliance.
 */
object PdfDocumentExporter {
    private const val PAGE_WIDTH = 595
    private const val PAGE_HEIGHT = 842
    private const val LEFT = 36f
    private const val RIGHT = 559f

    private fun sharePdf(context: Context, file: File, subject: String) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, subject)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Partager le PDF"))
    }

    fun exportAndShareInvoicePdf(context: Context, invoice: InvoiceDto) {
        val pdf = PdfDocument()
        val headerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(74, 19, 36) }
        val titlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            textSize = 21f
            isFakeBoldText = true
        }
        val subtitlePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(240, 196, 214)
            textSize = 9f
        }
        val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(110, 88, 98)
            textSize = 9f
        }
        val bodyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(26, 17, 21)
            textSize = 10.5f
        }
        val boldPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(26, 17, 21)
            textSize = 11f
            isFakeBoldText = true
        }
        val rightPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(26, 17, 21)
            textSize = 9.5f
            textAlign = Paint.Align.RIGHT
        }
        val totalPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(122, 22, 43)
            textSize = 14f
            isFakeBoldText = true
            textAlign = Paint.Align.RIGHT
        }
        val tableHeaderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(248, 243, 246) }

        val docKind = if (invoice.type == "QUOTE") "DEVIS" else "FACTURE"
        var pageNumber = 0

        fun newPage(firstPage: Boolean): PdfDocument.Page {
            pageNumber += 1
            val info = PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create()
            val page = pdf.startPage(info)
            val canvas = page.canvas
            canvas.drawColor(Color.WHITE)
            canvas.drawRect(0f, 0f, PAGE_WIDTH.toFloat(), 96f, headerPaint)
            canvas.drawText("REVÊTEMENT", LEFT, 44f, titlePaint)
            canvas.drawText("PEINTURE · DÉCORATION · PROTECTION", LEFT, 66f, subtitlePaint)
            val rightTitle = Paint(titlePaint).apply { textAlign = Paint.Align.RIGHT; textSize = 17f }
            val rightSub = Paint(subtitlePaint).apply { textAlign = Paint.Align.RIGHT }
            canvas.drawText(docKind, RIGHT, 44f, rightTitle)
            canvas.drawText(invoice.number, RIGHT, 66f, rightSub)

            if (firstPage) {
                var y = 128f
                canvas.drawText("CLIENT", LEFT, y, labelPaint)
                canvas.drawText("STATUT", 360f, y, labelPaint)
                y += 17f
                canvas.drawText(invoice.customerName.take(48), LEFT, y, boldPaint)
                canvas.drawText(invoiceStatusFr(invoice.status), 360f, y, boldPaint)
                y += 25f
                canvas.drawText("DATE D’ÉMISSION", LEFT, y, labelPaint)
                canvas.drawText("ÉCHÉANCE", 210f, y, labelPaint)
                if (!invoice.projectName.isNullOrBlank()) canvas.drawText("CHANTIER", 360f, y, labelPaint)
                y += 16f
                canvas.drawText(invoice.issueDate, LEFT, y, bodyPaint)
                canvas.drawText(invoice.dueDate, 210f, y, bodyPaint)
                if (!invoice.projectName.isNullOrBlank()) canvas.drawText(invoice.projectName.take(30), 360f, y, bodyPaint)
                y += 24f
                canvas.drawText("DÉTAIL DES PRESTATIONS", LEFT, y, boldPaint)
                y += 14f
                canvas.drawRect(LEFT, y, RIGHT, y + 24f, tableHeaderPaint)
                canvas.drawText("Désignation", 44f, y + 16f, labelPaint)
                canvas.drawText("Qté / unité", 290f, y + 16f, labelPaint)
                canvas.drawText("PU HT", 390f, y + 16f, labelPaint)
                canvas.drawText("TVA", 455f, y + 16f, labelPaint)
                canvas.drawText("Total TTC", 550f, y + 16f, Paint(rightPaint).apply { color = Color.rgb(110, 88, 98) })
            } else {
                canvas.drawText("DÉTAIL DES PRESTATIONS — SUITE", LEFT, 128f, boldPaint)
                canvas.drawRect(LEFT, 140f, RIGHT, 164f, tableHeaderPaint)
                canvas.drawText("Désignation", 44f, 156f, labelPaint)
                canvas.drawText("Qté / unité", 290f, 156f, labelPaint)
                canvas.drawText("PU HT", 390f, 156f, labelPaint)
                canvas.drawText("TVA", 455f, 156f, labelPaint)
                canvas.drawText("Total TTC", 550f, 156f, Paint(rightPaint).apply { color = Color.rgb(110, 88, 98) })
            }
            return page
        }

        fun drawFooter(page: PdfDocument.Page) {
            val footer = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = Color.rgb(120, 102, 112)
                textSize = 8f
                textAlign = Paint.Align.CENTER
            }
            page.canvas.drawText(
                "Document de gestion — vérifiez les mentions légales et règles fiscales avant émission officielle.",
                PAGE_WIDTH / 2f,
                810f,
                footer
            )
            page.canvas.drawText("Page $pageNumber", PAGE_WIDTH / 2f, 826f, footer)
        }

        var page = newPage(true)
        var y = 278f
        val lines = invoice.lines
        if (lines.isEmpty()) {
            page.canvas.drawText("Aucune ligne détaillée n’est disponible pour cette pièce.", LEFT, y, bodyPaint)
            y += 24f
        } else {
            for (line in lines) {
                if (y > 720f) {
                    drawFooter(page)
                    pdf.finishPage(page)
                    page = newPage(false)
                    y = 176f
                }
                val canvas = page.canvas
                val description = line.description.trim().ifBlank { "Prestation" }
                val descriptionPaint = Paint(bodyPaint).apply { textSize = 9.5f }
                val descriptionLines = mutableListOf<String>()
                var currentLine = ""
                for (word in description.split(Regex("\\s+"))) {
                    val candidate = if (currentLine.isEmpty()) word else "$currentLine $word"
                    if (descriptionPaint.measureText(candidate) > 232f && currentLine.isNotEmpty()) {
                        descriptionLines.add(currentLine)
                        currentLine = word
                    } else {
                        currentLine = candidate
                    }
                }
                if (currentLine.isNotEmpty()) descriptionLines.add(currentLine)
                val visibleDescriptionLines = descriptionLines.take(3)
                visibleDescriptionLines.forEachIndexed { index, text ->
                    canvas.drawText(text, 44f, y + index * 12f, descriptionPaint)
                }
                canvas.drawText(
                    "${line.quantity} ${line.unit}".take(18),
                    290f,
                    y,
                    Paint(bodyPaint).apply { textSize = 9f }
                )
                canvas.drawText(formatDzd(line.unitPriceMinor), 390f, y, Paint(rightPaint).apply { textSize = 8.5f })
                canvas.drawText("${(line.tvaRateBps / 100.0)}%", 455f, y, Paint(rightPaint).apply { textSize = 8.5f })
                canvas.drawText(formatDzd(line.lineTtcMinor), 550f, y, Paint(rightPaint).apply { textSize = 8.5f })
                y += visibleDescriptionLines.size.coerceAtLeast(1) * 12f
                canvas.drawText("HT : ${formatDzd(line.lineHtMinor)}  ·  TVA : ${formatDzd(line.lineTvaMinor)}", 44f, y, labelPaint)
                y += 20f
            }
        }

        if (y > 680f) {
            drawFooter(page)
            pdf.finishPage(page)
            page = newPage(false)
            y = 176f
        }
        val totalsTop = y + 8f
        page.canvas.drawRect(LEFT, totalsTop, RIGHT, totalsTop + 112f, tableHeaderPaint)
        var totalY = totalsTop + 25f
        page.canvas.drawText("Total HT", 54f, totalY, bodyPaint)
        page.canvas.drawText(formatDzd(invoice.totalHtMinor), 541f, totalY, rightPaint)
        totalY += 22f
        page.canvas.drawText("Total TVA", 54f, totalY, bodyPaint)
        page.canvas.drawText(formatDzd(invoice.totalTvaMinor), 541f, totalY, rightPaint)
        totalY += 25f
        page.canvas.drawText("TOTAL TTC", 54f, totalY, boldPaint)
        page.canvas.drawText(formatDzd(invoice.totalTtcMinor), 541f, totalY, totalPaint)
        totalY += 22f
        val remaining = (invoice.totalTtcMinor - invoice.paidMinor).coerceAtLeast(0L)
        page.canvas.drawText("Payé : ${formatDzd(invoice.paidMinor)}  ·  Reste dû : ${formatDzd(remaining)}", 54f, totalY, labelPaint)
        drawFooter(page)
        pdf.finishPage(page)

        val outDir = File(context.cacheDir, "pdfs").apply { mkdirs() }
        val safeName = invoice.number.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val file = File(outDir, "revetement-$safeName.pdf")
        try {
            FileOutputStream(file).use { pdf.writeTo(it) }
        } finally {
            pdf.close()
        }
        sharePdf(context, file, "$docKind ${invoice.number}")
    }
}
