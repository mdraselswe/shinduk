package com.shojashapta.shinduk

import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.FileNotFoundException
import java.nio.ByteBuffer

/**
 * What the page may ask of the phone; src/infrastructure/native/android.ts is
 * the other end. Only the Shinduk site's own page can reach it.
 *
 * Page to app: `{id, call, args}`. App to page: `{id, result}`, `{id, error}`
 * or `{event}`. File bytes travel as an ArrayBuffer: the call's id in the first
 * four bytes (big endian), then the bytes; to save a file, four more for which.
 */
class Bridge(private val context: Context, private val page: Page, private val scope: CoroutineScope) :
    WebViewCompat.WebMessageListener {
    private val files = Files(context)
    private val saves = Saves(context)
    private var reply: JavaScriptReplyProxy? = null

    /** The page spoke at least once. */
    var heard = false
        private set

    override fun onPostMessage(
        view: WebView,
        message: WebMessageCompat,
        sourceOrigin: Uri,
        isMainFrame: Boolean,
        replyProxy: JavaScriptReplyProxy,
    ) {
        if (!isMainFrame || !Page.isOurs(sourceOrigin)) return
        reply = replyProxy
        heard = true
        if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
            val bytes = ByteBuffer.wrap(message.arrayBuffer)
            val id = bytes.int
            val save = bytes.int
            answer(replyProxy, id) { io { saves.write(save, bytes) } }
            return
        }
        val request = JSONObject(message.data ?: return)
        val id = request.getInt("id")
        val args = request.optJSONObject("args") ?: JSONObject()
        answer(replyProxy, id) { run(id, request.getString("call"), args) }
    }

    fun event(name: String) {
        reply?.postMessage(JSONObject().put("event", name).toString())
    }

    fun close() {
        files.close()
        saves.close()
        reply = null
    }

    private fun answer(to: JavaScriptReplyProxy, id: Int, work: suspend () -> Any?) {
        scope.launch {
            try {
                when (val result = work()) {
                    is ByteArray -> to.postMessage(result)
                    is Unit, null -> to.postMessage(JSONObject().put("id", id).put("result", JSONObject.NULL).toString())
                    else -> to.postMessage(JSONObject().put("id", id).put("result", result).toString())
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "Call failed", e)
                to.postMessage(JSONObject().put("id", id).put("error", errorName(e)).toString())
            }
        }
    }

    private suspend fun run(id: Int, call: String, args: JSONObject): Any? = when (call) {
        "hello" ->
            JSONObject()
                .put("version", BuildConfig.VERSION_CODE)
                .put("unrestricted", Settings.unrestricted(context))
        "status" -> {
            val changed = Settings.setWhen(context, args.optBoolean("wifiOnly"), args.optBoolean("chargingOnly"))
            if (changed) page.onWhenChanged()
            page.onStatus(
                Page.Status(
                    args.optBoolean("busy"),
                    args.optBoolean("waits"),
                    args.optString("text").take(120),
                    args.optLong("sent"),
                ),
            )
        }
        "synced" -> page.onSynced(if (args.has("waiting")) args.getInt("waiting") else null)
        "unrestrict" -> page.activity?.askUnrestricted() ?: false
        "biometry" -> Finger.works(context)
        "askFinger" ->
            page.activity?.let { Finger.ask(it, args.getString("title"), args.getString("cancel")) } ?: false
        "hide" -> page.hide(args.getBoolean("on"))
        "storage" -> JSONObject().put("allowed", Storage.allowed(context)).put("settings", Storage.bySettings)
        "allowStorage" -> page.activity?.askStorage() ?: Storage.allowed(context)
        "phoneFolders" -> io { Storage.suggested(context) }
        "keepPhoneFolder" -> io { Storage.keep(context, tree(args)) }
        "pickFolder" -> {
            val change = args.optBoolean("change")
            page.activity?.pickFolder()?.let { io { if (change) files.fill(it) else files.keep(it) } }
        }
        "allowChanges" -> {
            val tree = tree(args)
            val delete = args.getBoolean("delete")
            val name = if (!delete) null else if (Storage.isPath(tree)) tree.lastPathSegment else io { files.nameOf(tree) }
            val yes = page.activity?.askToChange(tree, name) ?: false
            if (yes) files.allowChanges(tree, delete)
            yes
        }
        "delete" -> io {
            files.delete(tree(args), args.getString("doc"), args.getLong("size"), args.getLong("modified"))
        }
        "makeFolder" -> io { files.makeFolder(tree(args), args.getString("doc"), args.getString("name")) }
        "create" -> io {
            val replaces = if (args.has("replaces")) args.getString("replaces") else null
            saves.open(files.create(tree(args), args.getString("doc"), args.getString("name"), replaces))
        }
        "inbox" -> io { Inbox.list(context) }
        "dropInbox" -> io {
            val docs = args.getJSONArray("docs")
            for (n in 0 until docs.length()) Inbox.drop(context, docs.getString(n))
        }
        "canScan" -> io { Scanner.works(context) }
        "scan" -> page.activity?.scan() ?: false
        "forgetFolder" -> files.forget(tree(args))
        "allowed" -> files.allowed(tree(args))
        "list" -> io { files.list(tree(args), args.getString("doc")) }
        "stat" -> io { files.stat(document(args)) }
        "hash" -> io { files.hash(document(args)) }
        "info" -> io { files.info(document(args), args.getString("kind"), args.optInt("light")) }
        "read" -> io { files.read(document(args), args.getLong("start"), args.getInt("length"), id) }
        "save" -> io { saves.open(args.getString("name"), args.optString("type"), args.optBoolean("share")) }
        "saved" -> io { saves.finish(args.getInt("save"), args.optBoolean("cancelled")) }
        "share" -> {
            val list = args.optJSONArray("files") ?: JSONArray()
            val uris = (0 until list.length()).map { Uri.parse(list.getString(it)) }
            page.activity?.share(args.optString("text"), uris)
        }
        else -> throw IllegalArgumentException("Unknown call: $call")
    }

    private fun tree(args: JSONObject) = Uri.parse(args.getString("tree"))

    private fun document(args: JSONObject) = files.document(tree(args), args.getString("doc"))

    private suspend fun <T> io(work: () -> T): T = withContext(Dispatchers.IO) { work() }

    private fun errorName(e: Exception) = when (e) {
        is SecurityException -> "NotAllowedError"
        is FileNotFoundException -> "NotFoundError"
        else -> "NotReadableError"
    }
}
