package com.shojashapta.shinduk

import android.content.Context
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore

/** While the page is open: tells it when files in shared storage changed, at most every few seconds. */
class Wake(private val context: Context, private val changed: () -> Unit) {
    private val handler = Handler(Looper.getMainLooper())
    private val tell = Runnable { changed() }
    private val observer = object : ContentObserver(handler) {
        override fun onChange(selfChange: Boolean) {
            handler.removeCallbacks(tell)
            handler.postDelayed(tell, SETTLE_MS)
        }
    }

    fun start() = context.contentResolver.registerContentObserver(
        MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL),
        true,
        observer,
    )

    fun stop() {
        context.contentResolver.unregisterContentObserver(observer)
        handler.removeCallbacks(tell)
    }

    private companion object {
        const val SETTLE_MS = 6_000L
    }
}
