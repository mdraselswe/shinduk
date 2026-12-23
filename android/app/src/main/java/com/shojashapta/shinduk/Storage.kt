package com.shojashapta.shinduk

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract.Document
import android.webkit.MimeTypeMap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream

/**
 * Folders read by their place on the phone, with "All files access" (docs/apps.md):
 * the whole phone in one yes, instead of Android's folder window for each one.
 * Such a folder is a `file:` address; a file in it is called by its whole path.
 * Only the folders the person ticked are read.
 */
object Storage {
    private val root: File get() = Environment.getExternalStorageDirectory()

    /** Where Android 11 and later keep apps' shared media (WhatsApp, Telegram). */
    private const val MEDIA = "Android/media"

    /** Suggested folders, by what they are; the first that exists of each. */
    private val SUGGESTED = linkedMapOf(
        "camera" to listOf("DCIM/Camera"),
        "screenshots" to listOf("Pictures/Screenshots", "DCIM/Screenshots"),
        "whatsapp" to listOf("$MEDIA/com.whatsapp/WhatsApp/Media", "WhatsApp/Media"),
        "telegram" to listOf("Pictures/Telegram", "$MEDIA/org.telegram.messenger/Telegram", "Telegram"),
        "pictures" to listOf("Pictures"),
        "movies" to listOf("Movies"),
        "download" to listOf("Download"),
        "documents" to listOf("Documents"),
        "recordings" to listOf("Recordings", "Music/Recordings"),
        "music" to listOf("Music"),
    )

    /** Android 11 and later have a switch in Settings; Android 10 asks in a window. */
    val bySettings = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

    fun allowed(context: Context): Boolean = if (bySettings) {
        Environment.isExternalStorageManager()
    } else {
        context.checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }

    /** May files be changed too? From Android 11 on, the switch gives both; Android 10 asks for it apart. */
    fun writable(context: Context): Boolean = allowed(context) &&
        (bySettings || context.checkSelfPermission(WRITE) == PackageManager.PERMISSION_GRANTED)

    const val WRITE = Manifest.permission.WRITE_EXTERNAL_STORAGE

    fun isPath(tree: Uri) = tree.scheme == "file"

    fun suggested(context: Context): JSONArray {
        if (!allowed(context)) throw SecurityException("No access to the phone's files")
        val out = JSONArray()
        for ((key, places) in SUGGESTED) {
            val folder = places.map { File(root, it) }.firstOrNull { it.isDirectory } ?: continue
            out.put(describe(folder).put("key", key))
        }
        return out
    }

    private fun describe(folder: File) = JSONObject()
        .put("tree", Uri.fromFile(folder).toString())
        .put("doc", folder.absolutePath)
        .put("name", folder.name)

    /** Remembers a ticked folder, also after a restart. */
    fun keep(context: Context, tree: Uri): JSONObject {
        val folder = folderOf(context, tree)
        Settings.addPath(context, tree.toString())
        return describe(folder)
    }

    fun forget(context: Context, tree: Uri) = Settings.removePath(context, tree.toString())

    fun kept(context: Context): List<Uri> = Settings.paths(context).map(Uri::parse)

    private fun folderOf(context: Context, tree: Uri): File {
        if (!allowed(context)) throw SecurityException("No access to the phone's files")
        val folder = File(tree.path ?: throw FileNotFoundException(tree.toString())).canonicalFile
        if (!folder.path.startsWith(root.canonicalPath)) throw SecurityException("Not on the phone's storage")
        if (!folder.isDirectory) throw FileNotFoundException(tree.toString())
        return folder
    }

    /** A file or folder inside a ticked folder, never outside it. */
    fun file(context: Context, tree: Uri, doc: String): File {
        val folder = folderOf(context, tree)
        val file = File(doc).canonicalFile
        if (file != folder && !file.path.startsWith(folder.path + File.separator)) {
            throw SecurityException("Not in this folder")
        }
        return file
    }

    fun list(context: Context, tree: Uri, doc: String): JSONArray {
        val folder = file(context, tree, doc)
        val out = JSONArray()
        // Hidden files and folders (".thumbnails", ".trashed-…") are the system's own.
        for (child in folder.listFiles().orEmpty()) if (!child.name.startsWith(".")) out.put(row(child))
        return out
    }

    fun stat(file: File): JSONObject? = if (file.exists()) row(file) else null

    private fun row(file: File) = JSONObject()
        .put("doc", file.absolutePath)
        .put("name", file.name)
        .put("dir", file.isDirectory)
        .put("type", if (file.isDirectory) Document.MIME_TYPE_DIR else typeOf(file))
        .put("size", if (file.isDirectory) 0 else file.length())
        .put("modified", file.lastModified())

    private fun typeOf(file: File) =
        MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"

    /** Deletes a backed-up file and tells Android's media index. */
    fun delete(context: Context, file: File) {
        if (!file.delete()) throw SecurityException("Couldn't delete ${file.name}")
        tellMediaIndex(context, file)
    }

    private fun tellMediaIndex(context: Context, file: File) =
        MediaScannerConnection.scanFile(context, arrayOf(file.absolutePath), null, null)

    fun makeFolder(context: Context, tree: Uri, parent: String, name: String): JSONObject {
        val folder = file(context, tree, File(parent, name).path)
        if (!folder.isDirectory && !folder.mkdir()) throw SecurityException("Couldn't make $name")
        return row(folder)
    }

    /** As Files.create: it gets its name once it is whole, and never takes the place of a file with something in it. */
    fun create(context: Context, tree: Uri, parent: String, name: String, part: String): NewFile {
        val rest = file(context, tree, File(parent, name + part).path)
        val whole = file(context, tree, File(parent, name).path)
        return NewFile(
            FileOutputStream(rest),
            ready = {
                if (whole.length() > 0 || !rest.renameTo(whole)) {
                    rest.delete()
                    throw FileNotFoundException("Couldn't name $name")
                }
                tellMediaIndex(context, whole)
                Uri.fromFile(whole)
            },
            drop = { rest.delete() },
        )
    }
}
