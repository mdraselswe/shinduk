package com.shojashapta.shinduk

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.net.Uri
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.mlkit.vision.documentscanner.GmsDocumentScannerOptions
import com.google.mlkit.vision.documentscanner.GmsDocumentScanning
import com.google.mlkit.vision.documentscanner.GmsDocumentScanningResult
import kotlinx.coroutines.CompletableDeferred
import java.io.File

/**
 * Google's document scanner: a window of Google Play services that finds the
 * page, straightens and cleans it, all on the phone. The pictures stay here;
 * Google does get figures about the phone and how the scanner did
 * (docs/adr/0016), which the page says before the first scan.
 */
object Scanner {
    /** Google's own lower limit; below it the scanner refuses. */
    private const val LEAST_MEMORY = 1_700_000_000L
    private const val MAX_PAGES = 50

    fun works(context: Context): Boolean {
        val memory = ActivityManager.MemoryInfo()
        context.getSystemService(ActivityManager::class.java).getMemoryInfo(memory)
        return memory.totalMem >= LEAST_MEMORY &&
            GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    }

    suspend fun window(activity: Activity): IntentSender {
        val options = GmsDocumentScannerOptions.Builder()
            .setScannerMode(GmsDocumentScannerOptions.SCANNER_MODE_FULL)
            .setGalleryImportAllowed(true)
            .setPageLimit(MAX_PAGES)
            .setResultFormats(
                GmsDocumentScannerOptions.RESULT_FORMAT_JPEG,
                GmsDocumentScannerOptions.RESULT_FORMAT_PDF,
            )
            .build()
        val sender = CompletableDeferred<IntentSender>()
        GmsDocumentScanning.getClient(options).getStartScanIntent(activity)
            .addOnSuccessListener { sender.complete(it) }
            .addOnFailureListener { sender.completeExceptionally(it) }
        return sender.await()
    }

    /** Moves what was scanned into the inbox. False when nothing came, or not all of it. */
    fun take(context: Context, data: Intent?): Boolean {
        val result = GmsDocumentScanningResult.fromActivityResultIntent(data) ?: return false
        val pages = result.pages.orEmpty().map { it.imageUri }
        val pdf = result.pdf?.uri
        val whole = Inbox.scan(context, pages, pdf)
        (pages + listOfNotNull(pdf)).forEach { forget(context, it) }
        return whole
    }

    /** The scanner leaves its own copies in the app's cache: an open copy of somebody's papers. */
    private fun forget(context: Context, uri: Uri) {
        if (uri.scheme != "file") return
        val file = File(uri.path ?: return).canonicalFile
        if (file.path.startsWith(context.cacheDir.canonicalPath + File.separator)) file.delete()
    }
}
