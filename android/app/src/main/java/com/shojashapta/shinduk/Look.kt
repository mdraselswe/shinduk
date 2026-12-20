package com.shojashapta.shinduk

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.security.MessageDigest
import kotlin.time.Duration.Companion.seconds

/**
 * Looks at the chosen folders without opening the page: one short text that
 * says which files there are, how big and from when. The same text as after the
 * last complete backup means there is nothing to send, so the page (a whole web
 * app, and a connection to Telegram) can stay closed.
 */
object Look {
    /** Longer than this isn't worth it any more: the page looks itself. */
    private val LIMIT = 45.seconds

    private val COLUMNS = arrayOf(
        Document.COLUMN_DOCUMENT_ID,
        Document.COLUMN_MIME_TYPE,
        Document.COLUMN_SIZE,
        Document.COLUMN_LAST_MODIFIED,
    )

    /** Null when the folders couldn't all be read. */
    suspend fun at(context: Context): String? = withTimeoutOrNull(LIMIT) {
        withContext(Dispatchers.IO) {
            val start = SystemClock.elapsedRealtime()
            val digest = MessageDigest.getInstance("SHA-256")
            var files = 0
            try {
                // A new version of the app starts with a look of its own.
                digest.update("${BuildConfig.VERSION_CODE}".toByteArray())
                for (tree in folders(context)) files += tree(context, tree, digest)
                Log.i(TAG, "Looked at $files files in ${SystemClock.elapsedRealtime() - start} ms")
                digest.digest().joinToString("") { "%02x".format(it) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.i(TAG, "Couldn't look at the folders: $e")
                null
            }
        }
    }

    private fun folders(context: Context) =
        context.contentResolver.persistedUriPermissions.filter { it.isReadPermission }.map { it.uri }.sorted()

    private suspend fun tree(context: Context, tree: Uri, digest: MessageDigest): Int {
        digest.update("\n$tree".toByteArray())
        var files = 0
        val waiting = ArrayDeque(listOf(DocumentsContract.getTreeDocumentId(tree)))
        while (waiting.isNotEmpty()) {
            currentCoroutineContext().ensureActive()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, waiting.removeFirst())
            val rows = ArrayList<String>()
            val cursor = context.contentResolver.query(children, COLUMNS, null, null, null)
                ?: throw IllegalStateException("No answer for a folder")
            cursor.use {
                while (it.moveToNext()) {
                    if (it.getString(1) == Document.MIME_TYPE_DIR) {
                        waiting.add(it.getString(0))
                    } else {
                        rows.add("${it.getString(0)}\t${it.getLong(2)}\t${it.getLong(3)}")
                    }
                }
            }
            // Android promises no order.
            rows.sort()
            for (row in rows) digest.update("\n$row".toByteArray())
            files += rows.size
        }
        return files
    }
}
