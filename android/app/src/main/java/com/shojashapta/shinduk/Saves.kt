package com.shojashapta.shinduk

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.nio.ByteBuffer

/** Files the page saves: to Downloads, or to a private place for the share sheet. */
class Saves(private val context: Context) {
    private class Save(val uri: Uri, val file: File?, val out: FileOutputStream)

    private val open = mutableMapOf<Int, Save>()
    private var next = 1

    @Synchronized
    fun open(name: String, type: String, share: Boolean): Int {
        val id = next++
        open[id] = if (share) toShare(name) else toDownloads(name, type)
        return id
    }

    @Synchronized
    fun write(save: Int, bytes: ByteBuffer) {
        val channel = (open[save] ?: throw FileNotFoundException("Not saving")).out.channel
        while (bytes.hasRemaining()) channel.write(bytes)
    }

    /** The saved file's address, or null when the page gave up and nothing is left behind. */
    @Synchronized
    fun finish(save: Int, cancelled: Boolean): String? {
        val done = open.remove(save) ?: throw FileNotFoundException("Not saving")
        done.out.close()
        if (cancelled) {
            drop(done)
            return null
        }
        if (done.file == null) {
            val ready = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
            context.contentResolver.update(done.uri, ready, null, null)
        }
        return done.uri.toString()
    }

    @Synchronized
    fun close() {
        open.values.forEach {
            runCatching { it.out.close() }
            runCatching { drop(it) }
        }
        open.clear()
    }

    private fun drop(save: Save) {
        if (save.file != null) save.file.delete() else context.contentResolver.delete(save.uri, null, null)
    }

    private fun toDownloads(name: String, type: String): Save {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, type.ifEmpty { "application/octet-stream" })
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Shinduk")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw FileNotFoundException(name)
        val file = context.contentResolver.openFileDescriptor(uri, "w") ?: throw FileNotFoundException(name)
        return Save(uri, null, ParcelFileDescriptor.AutoCloseOutputStream(file))
    }

    private fun toShare(name: String): Save {
        val folder = File(context.cacheDir, "shared")
        // Yesterday's shares have long been read by the other app.
        folder.listFiles()
            ?.filter { System.currentTimeMillis() - it.lastModified() > DAY_MS }
            ?.forEach { it.deleteRecursively() }
        val place = File(folder, System.nanoTime().toString()).apply { mkdirs() }
        val file = File(place, name.replace(Regex("[/\\\\]"), "_").ifEmpty { "file" })
        val out = FileOutputStream(file)
        return Save(FileProvider.getUriForFile(context, "${context.packageName}.files", file), file, out)
    }

    private companion object {
        const val DAY_MS = 24 * 60 * 60 * 1000L
    }
}
