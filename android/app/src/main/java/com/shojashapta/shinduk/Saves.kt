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

/**
 * A file being written. `ready` gives its address once it is whole, `drop`
 * leaves nothing of it behind.
 */
class NewFile(val out: FileOutputStream, val ready: () -> Uri, val drop: () -> Unit)

/** Files the page writes: to Downloads, to a private place for the share sheet, or into a folder (Files.create). */
class Saves(private val context: Context) {
    private val open = mutableMapOf<Int, NewFile>()
    private var next = 1

    @Synchronized
    fun open(file: NewFile): Int {
        val id = next++
        open[id] = file
        return id
    }

    fun open(name: String, type: String, share: Boolean) =
        open(if (share) toShare(name) else toDownloads(name, type))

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
            done.drop()
            return null
        }
        return done.ready().toString()
    }

    @Synchronized
    fun close() {
        open.values.forEach {
            runCatching { it.out.close() }
            runCatching { it.drop() }
        }
        open.clear()
    }

    private fun toDownloads(name: String, type: String): NewFile {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, type.ifEmpty { "application/octet-stream" })
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Shinduk")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw FileNotFoundException(name)
        val file = context.contentResolver.openFileDescriptor(uri, "w") ?: throw FileNotFoundException(name)
        return NewFile(
            ParcelFileDescriptor.AutoCloseOutputStream(file),
            ready = {
                val ready = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                context.contentResolver.update(uri, ready, null, null)
                uri
            },
            drop = { context.contentResolver.delete(uri, null, null) },
        )
    }

    private fun toShare(name: String): NewFile {
        val folder = File(context.cacheDir, "shared")
        // Yesterday's shares have long been read by the other app.
        folder.listFiles()
            ?.filter { System.currentTimeMillis() - it.lastModified() > DAY_MS }
            ?.forEach { it.deleteRecursively() }
        val place = File(folder, System.nanoTime().toString()).apply { mkdirs() }
        val file = File(place, name.replace(Regex("[/\\\\]"), "_").ifEmpty { "file" })
        return NewFile(
            FileOutputStream(file),
            ready = { FileProvider.getUriForFile(context, "${context.packageName}.files", file) },
            drop = { file.delete() },
        )
    }

    private companion object {
        const val DAY_MS = 24 * 60 * 60 * 1000L
    }
}
