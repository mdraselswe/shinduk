package com.shojashapta.shinduk

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.InputStream

/**
 * Files other apps shared with Shinduk, and papers it scanned, kept in the
 * app's own space until the page has sent them (docs/apps.md). They are copied
 * because the right to read a shared file ends with the window.
 *
 * Each has a folder of its own, named after where it came from: a share or a
 * scan, which one, and its place in it. The page calls a file by that name.
 */
object Inbox {
    private val ID = Regex("(share|scan)-\\d+-(\\d{3}|pdf)")
    private const val PART = ".part"

    fun isInbox(tree: Uri) = tree.scheme == "inbox"

    private fun home(context: Context) = File(context.filesDir, "inbox")

    /** The file called `id`; nothing else can be reached this way. */
    fun file(context: Context, id: String): File {
        if (!ID.matches(id)) throw SecurityException("Not in the inbox")
        return File(home(context), id).listFiles()?.singleOrNull { it.isFile } ?: throw FileNotFoundException(id)
    }

    fun list(context: Context): JSONArray {
        val out = JSONArray()
        val folders = home(context).listFiles().orEmpty().filter { ID.matches(it.name) }.sortedBy { it.name }
        for (folder in folders) {
            val file = folder.listFiles()?.singleOrNull { it.isFile } ?: continue
            out.put(
                JSONObject()
                    .put("doc", folder.name)
                    .put("name", file.name)
                    .put("dir", false)
                    .put("type", typeOf(file.name))
                    .put("size", file.length())
                    .put("modified", file.lastModified()),
            )
        }
        return out
    }

    fun drop(context: Context, id: String) {
        if (ID.matches(id)) File(home(context), id).deleteRecursively()
    }

    /** Copies what another app shared. Answers how many could not be read. */
    fun share(context: Context, uris: List<Uri>): Int {
        val group = "share-${System.currentTimeMillis()}"
        return uris.take(MAX_FILES).withIndex().count { (n, uri) ->
            !copied(context, "$group-${"%03d".format(n)}") {
                if (!foreign(context, uri)) throw SecurityException("Not another app's file")
                val (name, modified) = facts(context, uri)
                Triple(name, modified, context.contentResolver.openInputStream(uri))
            }
        } + maxOf(0, uris.size - MAX_FILES)
    }

    /** Copies a scan: its pages as pictures, and all of them as one PDF. False when a part is missing. */
    fun scan(context: Context, pages: List<Uri>, pdf: Uri?): Boolean {
        val group = "scan-${System.currentTimeMillis()}"
        val parts = pages.mapIndexed { n, uri -> Triple("$group-${"%03d".format(n)}", "${n + 1}.jpg", uri) } +
            listOfNotNull(pdf?.let { Triple("$group-pdf", "scan.pdf", it) })
        val whole = parts.isNotEmpty() && parts.all { (id, name, uri) ->
            copied(context, id) { Triple(name, null, context.contentResolver.openInputStream(uri)) }
        }
        if (!whole) parts.forEach { (id) -> drop(context, id) }
        return whole
    }

    /**
     * Never a file of Shinduk itself: another app could name one (the sign-in to
     * Telegram is in there) and have it sent along with its own.
     */
    private fun foreign(context: Context, uri: Uri): Boolean {
        if (uri.scheme != "content") return false
        val authority = uri.authority?.substringAfterLast('@') ?: return false
        val provider = context.packageManager.resolveContentProvider(authority, 0) ?: return false
        return provider.packageName != context.packageName
    }

    private fun facts(context: Context, uri: Uri): Pair<String, Long?> {
        var name: String? = null
        var modified: Long? = null
        runCatching {
            context.contentResolver.query(uri, null, null, null, null)?.use {
                if (!it.moveToFirst()) return@use
                val named = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (named >= 0) name = it.getString(named)
                val millis = it.getColumnIndex("last_modified")
                val seconds = it.getColumnIndex("date_modified")
                if (millis >= 0) modified = it.getLong(millis)
                else if (seconds >= 0) modified = it.getLong(seconds) * 1000
            }
        }
        return named(name ?: uri.lastPathSegment.orEmpty(), context.contentResolver.getType(uri)) to
            modified?.takeIf { it > 0 }
    }

    /** A name that is safe as a file's, with an ending that says what it is. */
    private fun named(name: String, type: String?): String {
        val plain = name.replace(Regex("[/\\\\\\p{Cntrl}]"), "_").trimStart('.').takeLast(MAX_NAME).ifBlank { "file" }
        if ('.' in plain) return plain
        val ending = MimeTypeMap.getSingleton().getExtensionFromMimeType(type) ?: return plain
        return "$plain.$ending"
    }

    /** Whole or not at all: it gets its own name only once every byte is there. */
    private fun copied(context: Context, id: String, open: () -> Triple<String, Long?, InputStream?>): Boolean {
        val part = File(home(context), id + PART)
        try {
            val (name, modified, from) = open()
            val source = from ?: throw FileNotFoundException(id)
            part.mkdirs()
            val file = File(part, name)
            source.use { input -> file.outputStream().use { input.copyTo(it) } }
            if (modified != null) file.setLastModified(modified)
            if (!part.renameTo(File(home(context), id))) throw FileNotFoundException(id)
            return true
        } catch (e: Exception) {
            Log.w(TAG, "Could not take in a file", e)
            part.deleteRecursively()
            return false
        }
    }

    /** What a copy that was cut off left behind. */
    fun tidy(context: Context) {
        home(context).listFiles().orEmpty().filter { it.name.endsWith(PART) }.forEach { it.deleteRecursively() }
    }

    private fun typeOf(name: String) =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()).orEmpty()

    private const val MAX_FILES = 500
    private const val MAX_NAME = 120
}
