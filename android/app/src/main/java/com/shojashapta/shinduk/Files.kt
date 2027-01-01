package com.shojashapta.shinduk

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.util.Base64
import androidx.core.graphics.scale
import androidx.exifinterface.media.ExifInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * The folders the person chose in Android's own folder window. Only the right
 * to read is kept. Deleting files and putting them back needs a new yes
 * (MainActivity.askToChange), which ends some time after it was last used.
 */
class Files(private val context: Context) {
    private val resolver = context.contentResolver

    /** Files being sent, kept open: Android takes a while to open one, and uploads read in small pieces. */
    private val open = object : LinkedHashMap<Uri, ParcelFileDescriptor>(8, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Uri, ParcelFileDescriptor>): Boolean {
            if (size <= OPEN_FILES) return false
            eldest.value.close()
            return true
        }
    }

    /** Folders files may be put into, and those they may be deleted from; until when. */
    private val filling = ConcurrentHashMap<Uri, Long>()
    private val emptying = ConcurrentHashMap<Uri, Long>()

    fun document(tree: Uri, doc: String): Uri = if (Inbox.isInbox(tree)) {
        Uri.fromFile(Inbox.file(context, doc))
    } else if (Storage.isPath(tree)) {
        Uri.fromFile(Storage.file(context, tree, doc))
    } else {
        DocumentsContract.buildDocumentUriUsingTree(tree, doc)
    }

    /** Remembers the access to a folder just chosen, also after a restart of the phone. */
    fun keep(tree: Uri): JSONObject {
        resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        letGoOfWriting(tree)
        return describe(tree)
    }

    /**
     * Choosing a folder also gives the right to write, which Android would
     * leave with the app until the phone restarts. After this it ends with the
     * window that asked. Giving it up as a persistable permission isn't enough:
     * Android goes on allowing it.
     */
    private fun letGoOfWriting(tree: Uri) {
        runCatching {
            context.revokeUriPermission(tree, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
    }

    /** A folder just chosen to put files in: nothing of the access is kept. */
    fun fill(tree: Uri): JSONObject {
        allowChanges(tree, delete = false)
        return describe(tree)
    }

    private fun describe(tree: Uri): JSONObject {
        val doc = if (Storage.isPath(tree)) tree.path.orEmpty() else DocumentsContract.getTreeDocumentId(tree)
        val name = stat(document(tree, doc))?.getString("name") ?: doc.substringAfterLast('/')
        return JSONObject().put("tree", tree.toString()).put("doc", doc).put("name", name)
    }

    fun nameOf(tree: Uri): String = describe(tree).getString("name")

    fun allowChanges(tree: Uri, delete: Boolean) {
        letGoOfWriting(tree)
        renew(tree, delete)
    }

    private fun renew(tree: Uri, delete: Boolean) {
        (if (delete) emptying else filling)[tree] = SystemClock.elapsedRealtime() + CHANGE_MS
    }

    private fun may(tree: Uri, delete: Boolean) =
        ((if (delete) emptying else filling)[tree] ?: 0) > SystemClock.elapsedRealtime()

    private fun change(tree: Uri, delete: Boolean) {
        if (!may(tree, delete)) throw SecurityException("No leave to change this folder")
        renew(tree, delete)
    }

    /** Deletes a file for good, unless it is no longer the one the page looked at. */
    fun delete(tree: Uri, doc: String, size: Long, modified: Long) {
        if (Storage.isPath(tree)) return deletePath(tree, doc, size, modified)
        val uri = document(tree, doc)
        val now = stat(uri) ?: throw FileNotFoundException(doc)
        // What a restore that was cut off left behind goes with the next one.
        change(tree, delete = !now.getString("name").endsWith(PART))
        if (now.getBoolean("dir") || now.getLong("size") != size || now.getLong("modified") != modified) {
            throw FileNotFoundException("Changed meanwhile: $doc")
        }
        synchronized(open) { open.remove(uri)?.close() }
        DocumentsContract.deleteDocument(resolver, uri)
    }

    private fun deletePath(tree: Uri, doc: String, size: Long, modified: Long) {
        change(tree, delete = !doc.endsWith(PART))
        val file = Storage.file(context, tree, doc)
        if (!file.isFile || file.length() != size || file.lastModified() != modified) {
            throw FileNotFoundException("Changed meanwhile: $doc")
        }
        synchronized(open) { open.remove(Uri.fromFile(file))?.close() }
        Storage.delete(context, file)
    }

    fun makeFolder(tree: Uri, parent: String, name: String): JSONObject {
        change(tree, delete = false)
        if (Storage.isPath(tree)) return Storage.makeFolder(context, tree, parent, name)
        val made = DocumentsContract.createDocument(resolver, document(tree, parent), Document.MIME_TYPE_DIR, name)
        return made?.let { stat(it) } ?: throw FileNotFoundException(name)
    }

    /**
     * A new file. It gets its name only when it is whole, so a restore that is
     * cut off never leaves half a photo that looks like one. `replaces`: an
     * empty file of that name.
     */
    fun create(tree: Uri, parent: String, name: String, replaces: String?): NewFile {
        change(tree, delete = false)
        if (Storage.isPath(tree)) return Storage.create(context, tree, parent, name, PART)
        val part = DocumentsContract.createDocument(resolver, document(tree, parent), PART_TYPE, name + PART)
            ?: throw FileNotFoundException(name)
        val file = resolver.openFileDescriptor(part, "w") ?: throw FileNotFoundException(name)
        return NewFile(
            ParcelFileDescriptor.AutoCloseOutputStream(file),
            ready = {
                change(tree, delete = false)
                val empty = replaces?.let { document(tree, it) }
                if (empty != null && stat(empty)?.getLong("size") == 0L) {
                    DocumentsContract.deleteDocument(resolver, empty)
                }
                DocumentsContract.renameDocument(resolver, part, name) ?: part
            },
            drop = { DocumentsContract.deleteDocument(resolver, part) },
        )
    }

    fun forget(tree: Uri) {
        if (Storage.isPath(tree)) return Storage.forget(context, tree)
        if (kept(tree)) resolver.releasePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }

    private fun kept(tree: Uri) = resolver.persistedUriPermissions.any { it.uri == tree && it.isReadPermission }

    fun allowed(tree: Uri) = if (Storage.isPath(tree)) {
        Storage.allowed(context) && tree.toString() in Settings.paths(context)
    } else {
        kept(tree) || may(tree, delete = false)
    }

    fun list(tree: Uri, doc: String): JSONArray {
        if (!allowed(tree)) throw SecurityException("No access")
        if (Storage.isPath(tree)) return Storage.list(context, tree, doc)
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, doc)
        val out = JSONArray()
        val cursor = resolver.query(children, COLUMNS, null, null, null) ?: throw FileNotFoundException(doc)
        cursor.use {
            while (it.moveToNext()) {
                out.put(row(it.getString(0), it.getString(1), it.getString(2), it.getLong(3), it.getLong(4)))
            }
        }
        return out
    }

    fun stat(uri: Uri): JSONObject? = if (uri.scheme == "file") {
        Storage.stat(java.io.File(uri.path ?: ""))
    } else {
        statDocument(uri)
    }

    private fun statDocument(uri: Uri): JSONObject? = try {
        resolver.query(uri, COLUMNS, null, null, null)?.use {
            if (it.moveToFirst()) {
                row(it.getString(0), it.getString(1), it.getString(2), it.getLong(3), it.getLong(4))
            } else {
                null
            }
        }
    } catch (_: IllegalArgumentException) {
        null // Android's word for a file that is gone.
    }

    private fun row(doc: String, name: String?, mime: String?, size: Long, modified: Long) = JSONObject()
        .put("doc", doc)
        .put("name", name ?: doc.substringAfterLast('/'))
        .put("dir", mime == Document.MIME_TYPE_DIR)
        .put("type", mime ?: "")
        .put("size", size)
        .put("modified", modified)

    /**
     * SHA-256 in base64url, as src/lib/crypto writes it. What is read after this
     * is the file as it was hashed: a copy opened before may have been replaced.
     */
    fun hash(uri: Uri): String {
        synchronized(open) { open.remove(uri)?.close() }
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(1 shl 20)
        val input = resolver.openInputStream(uri) ?: throw FileNotFoundException(uri.toString())
        input.use {
            while (true) {
                val n = it.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
        }
        return Base64.encodeToString(digest.digest(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    }

    /** `length` bytes from `start` (fewer at the end of the file), after the call's id. */
    fun read(uri: Uri, start: Long, length: Int, id: Int): ByteArray {
        val out = ByteBuffer.allocate(4 + length.coerceIn(0, MAX_READ)).putInt(id)
        synchronized(open) {
            val file = open.getOrPut(uri) {
                resolver.openFileDescriptor(uri, "r") ?: throw FileNotFoundException(uri.toString())
            }
            // Not closed here: closing the stream would close the shared descriptor.
            val channel = FileInputStream(file.fileDescriptor).channel
            var at = start
            while (out.hasRemaining()) {
                val n = channel.read(out, at)
                if (n < 0) break
                at += n
            }
        }
        return out.array().copyOf(out.position())
    }

    /**
     * Date, size in pixels and a small JPEG of a photo or video, and with
     * `light` a copy of a photo that many pixels long. Whatever can't be read is left out.
     */
    fun info(uri: Uri, kind: String, light: Int = 0): JSONObject {
        val out = JSONObject()
        if (kind == "photo") {
            runCatching { photoDate(uri)?.let { out.put("takenAt", it) } }
            runCatching {
                val longest = max(THUMB, light.coerceAtMost(MAX_LIGHT))
                val photo = smallPhoto(uri, out, longest)
                out.put("thumb", jpeg(photo))
                // Clearly smaller than the photo, or it would save nothing.
                if (longest > THUMB && max(out.getInt("width"), out.getInt("height")) > longest * 5 / 4) {
                    out.put("light", encoded(photo))
                }
            }
        } else if (kind == "video") {
            runCatching { video(uri, out) }
        }
        return out
    }

    private fun smallPhoto(uri: Uri, out: JSONObject, longest: Int): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
            val (width, height) = info.size.width to info.size.height
            out.put("width", width).put("height", height)
            val scale = longest / max(width, height).toFloat()
            if (scale < 1) {
                decoder.setTargetSize(max(1, (width * scale).roundToInt()), max(1, (height * scale).roundToInt()))
            }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }

    private fun photoDate(uri: Uri): Long? = resolver.openInputStream(uri)?.use {
        val exif = ExifInterface(it)
        val text = exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)
            ?: exif.getAttribute(ExifInterface.TAG_DATETIME_DIGITIZED)
            ?: return null
        val format = SimpleDateFormat("yyyy:MM:dd HH:mm:ss", Locale.US)
        val offset = exif.getAttribute(ExifInterface.TAG_OFFSET_TIME_ORIGINAL)
        if (offset != null) format.timeZone = TimeZone.getTimeZone("GMT$offset")
        format.parse(text)?.time
    }

    private fun video(uri: Uri, out: JSONObject) {
        val media = MediaMetadataRetriever()
        try {
            media.setDataSource(context, uri)
            fun number(key: Int) = media.extractMetadata(key)?.toLongOrNull()
            val turned = (number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) ?: 0) % 180 != 0L
            val width = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
            val height = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
            if (width != null && height != null) {
                out.put("width", if (turned) height else width).put("height", if (turned) width else height)
            }
            val ms = number(MediaMetadataRetriever.METADATA_KEY_DURATION)
            if (ms != null) out.put("duration", (ms / 1000.0).roundToInt())
            media.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)?.let { text ->
                val format = SimpleDateFormat("yyyyMMdd'T'HHmmss", Locale.US)
                format.timeZone = TimeZone.getTimeZone("UTC")
                runCatching { format.parse(text)?.time?.let { out.put("takenAt", it) } }
            }
            val at = minOf(1_000_000L, (ms ?: 3000) * 1000 / 3)
            media.getScaledFrameAtTime(at, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, THUMB, THUMB)
                ?.let { out.put("thumb", jpeg(it)) }
        } finally {
            media.release()
        }
    }

    private fun jpeg(image: Bitmap): String {
        val scale = THUMB / max(image.width, image.height).toFloat()
        val small = if (scale < 1) {
            image.scale(max(1, (image.width * scale).roundToInt()), max(1, (image.height * scale).roundToInt()))
        } else {
            image
        }
        return encoded(small)
    }

    private fun encoded(image: Bitmap): String {
        val bytes = ByteArrayOutputStream()
        image.compress(Bitmap.CompressFormat.JPEG, 80, bytes)
        return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
    }

    fun close() = synchronized(open) {
        open.values.forEach { it.close() }
        open.clear()
    }

    private companion object {
        const val OPEN_FILES = 6
        const val MAX_READ = 8 * 1024 * 1024
        const val CHANGE_MS = 30 * 60_000L

        /** android-files.ts knows this ending too. A type Android has no ending for, so it adds none of its own. */
        const val PART = ".shinduk.part"
        const val PART_TYPE = "application/octet-stream"

        /** Telegram takes thumbnails up to 320 pixels. */
        const val THUMB = 320
        /** The longest light copy the page may ask for, in pixels. */
        const val MAX_LIGHT = 2560

        val COLUMNS = arrayOf(
            Document.COLUMN_DOCUMENT_ID,
            Document.COLUMN_DISPLAY_NAME,
            Document.COLUMN_MIME_TYPE,
            Document.COLUMN_SIZE,
            Document.COLUMN_LAST_MODIFIED,
        )
    }
}
