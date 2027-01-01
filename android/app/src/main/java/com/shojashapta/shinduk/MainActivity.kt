package com.shojashapta.shinduk

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Process
import android.provider.DocumentsContract
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The window on the page. Closing it doesn't stop a backup: the page lives on in SyncWorker. */
class MainActivity : ComponentActivity() {
    private lateinit var waiting: TextView
    private var page: Page? = null

    private var folder: CompletableDeferred<Uri?>? = null
    private var power: CompletableDeferred<Boolean>? = null
    private var deleting: CompletableDeferred<Boolean>? = null
    private var chosen: ValueCallback<Array<Uri>>? = null

    private val folderWindow = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) {
        folder?.complete(it)
        folder = null
    }
    private val powerWindow = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        power?.complete(Settings.unrestricted(this))
        power = null
    }
    private val fileWindow = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        chosen?.onReceiveValue(several(it.data) ?: WebChromeClient.FileChooserParams.parseResult(it.resultCode, it.data))
        chosen = null
    }
    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private var storage: CompletableDeferred<Boolean>? = null
    private val storageWindow = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        storage?.complete(Storage.allowed(this))
        storage = null
    }
    private val storageAsk = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        storage?.complete(it)
        storage = null
    }

    private var scanning: CompletableDeferred<Boolean>? = null

    /** Android may have closed the app behind the scanner: then nobody waits, and the page finds the scan in the inbox. */
    private val scanWindow = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        val waiting = scanning
        scanning = null
        val data = result.data.takeIf { result.resultCode == RESULT_OK }
        takeIn {
            val whole = data != null && Scanner.take(applicationContext, data)
            if (data != null && !whole) say(R.string.scan_failed)
            waiting?.complete(whole)
        }
    }

    val chrome = object : WebChromeClient() {
        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            chosen?.onReceiveValue(null)
            chosen = callback
            val several = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
            val intent = params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, several)
            return try {
                fileWindow.launch(intent)
                true
            } catch (_: ActivityNotFoundException) {
                chosen = null
                false
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        hideInRecents(Settings.hidden(this))
        waiting = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 17f
            setPadding(64, 64, 64, 64)
            setText(R.string.offline)
            visibility = View.GONE
        }
        if (!Page.supported()) {
            waiting.setText(R.string.webview_old)
            waiting.visibility = View.VISIBLE
            setContentView(waiting)
            return
        }
        val shown = Page.get(this)
        page = shown
        shown.attach(this)
        val frame = FrameLayout(this).apply {
            addView(shown.view, FrameLayout.LayoutParams(MATCH, MATCH))
            addView(waiting, FrameLayout.LayoutParams(MATCH, MATCH))
        }
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)
        // Opened again from the list of recent apps, or after a restart, Android hands over the old share once more.
        val old = savedInstanceState != null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        if (!old) takeShared(intent)
        if (shown.failed) showWaiting() else showPage()

        // Out of the app like Home: the page stays as it is for the next time.
        onBackPressedDispatcher.addCallback(this) { shown.onBack { moveTaskToBack(true) } }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    if (shown.failed) shown.load()
                    delay(RETRY_MS)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        takeShared(intent)
    }

    /** Files another app sent with its share sheet go into the inbox; the page asks where to keep them. */
    private fun takeShared(intent: Intent) {
        if (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE) return
        val uris = sharedFiles(intent)
        if (uris.isEmpty()) return say(R.string.share_empty)
        say(R.string.share_taking)
        takeIn { if (Inbox.share(applicationContext, uris) > 0) say(R.string.share_failed) }
    }

    @Suppress("DEPRECATION") // The typed getters are Android 13's, and fail on some phones that have it.
    private fun sharedFiles(intent: Intent): List<Uri> = runCatching {
        if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty().filterNotNull()
        } else {
            listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
        }
    }.getOrDefault(emptyList())

    /** Copying goes on while the window is there, then the page hears of it. */
    private fun takeIn(copy: () -> Unit) {
        lifecycleScope.launch {
            withContext(Dispatchers.IO) { copy() }
            page?.onInbox()
        }
    }

    private fun say(text: Int) = runOnUiThread { Toast.makeText(this, text, Toast.LENGTH_LONG).show() }

    /** Opens the document scanner. True once a scan is in the inbox. */
    suspend fun scan(): Boolean {
        scanning?.complete(false)
        val result = CompletableDeferred<Boolean>()
        scanning = result
        scanWindow.launch(IntentSenderRequest.Builder(Scanner.window(this)).build())
        return result.await()
    }

    override fun onStart() {
        super.onStart()
        page?.onWindow(true)
    }

    override fun onStop() {
        page?.onWindow(false)
        super.onStop()
    }

    override fun onDestroy() {
        folder?.complete(null)
        power?.complete(false)
        deleting?.complete(false)
        storage?.complete(false)
        scanning?.complete(false)
        chosen?.onReceiveValue(null)
        page?.detach(this)
        super.onDestroy()
    }

    /** Before Android 13 this also keeps screenshots from being taken. */
    fun hideInRecents(on: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            setRecentsScreenshotEnabled(!on)
        } else if (on) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    fun showWaiting() {
        waiting.visibility = View.VISIBLE
        page?.view?.visibility = View.INVISIBLE
    }

    fun showPage() {
        waiting.visibility = View.GONE
        page?.view?.visibility = View.VISIBLE
    }

    private suspend fun askForFolder(start: Uri): Uri? {
        folder?.complete(null)
        val result = CompletableDeferred<Uri?>()
        folder = result
        folderWindow.launch(start)
        return result.await()
    }

    /**
     * May files in this folder be changed? `delete`: its name, when files are to
     * be deleted; that is asked in a window of ours first. Android's own folder
     * window then gives the right to write, for as long as this window lives.
     */
    suspend fun askToChange(tree: Uri, delete: String?): Boolean {
        if (delete != null && !confirmDelete(delete)) return false
        // A folder ticked for the whole-phone backup: All files access is the right to write. Android 10 asks apart.
        if (Storage.isPath(tree)) return Storage.writable(this) || (!Storage.bySettings && askForStorage(Storage.WRITE))
        val write = Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val allowed = checkUriPermission(tree, Process.myPid(), Process.myUid(), write)
        if (allowed == PackageManager.PERMISSION_GRANTED) return true
        val start = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        return askForFolder(start) == tree
    }

    private suspend fun confirmDelete(name: String): Boolean {
        val result = CompletableDeferred<Boolean>()
        deleting = result
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.delete_title, name))
            .setMessage(R.string.delete_body)
            .setPositiveButton(R.string.allow) { _, _ -> result.complete(true) }
            .setNegativeButton(android.R.string.cancel, null)
            .setOnDismissListener { result.complete(false) }
            .show()
        return result.await()
    }

    suspend fun pickFolder(): Uri? {
        val picked = askForFolder(DocumentsContract.buildDocumentUri(STORAGE, "primary:DCIM"))
        // Now there is something to say in a notification.
        if (picked != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        return picked
    }

    private suspend fun askForStorage(permission: String): Boolean {
        storage?.complete(false)
        val result = CompletableDeferred<Boolean>()
        storage = result
        storageAsk.launch(permission)
        return result.await()
    }

    /** The switch for "All files access" in Settings (Android 11 and later), or Android 10's window. */
    suspend fun askStorage(): Boolean {
        if (Storage.allowed(this)) return true
        if (!Storage.bySettings) return askForStorage(Manifest.permission.READ_EXTERNAL_STORAGE)
        storage?.complete(false)
        val result = CompletableDeferred<Boolean>()
        storage = result
        val mine = Intent(
            android.provider.Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
            Uri.parse("package:$packageName"),
        )
        try {
            storageWindow.launch(mine)
        } catch (_: ActivityNotFoundException) {
            storageWindow.launch(Intent(android.provider.Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
        }
        return result.await()
    }

    /** Android's own window that asks to let Shinduk run in the background. */
    @SuppressLint("BatteryLife") // Not on the Play Store; see docs/apps.md.
    suspend fun askUnrestricted(): Boolean {
        if (Settings.unrestricted(this)) return true
        power?.complete(false)
        val result = CompletableDeferred<Boolean>()
        power = result
        val ask = Intent(
            android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            Uri.parse("package:$packageName"),
        )
        try {
            powerWindow.launch(ask)
        } catch (_: ActivityNotFoundException) {
            powerWindow.launch(Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
        return result.await()
    }

    fun openOutside(url: Uri) {
        if (url.scheme in setOf("https", "tg", "mailto")) start(Intent(Intent.ACTION_VIEW, url))
    }

    fun share(text: String, files: List<Uri>) {
        val intent = Intent(if (files.size > 1) Intent.ACTION_SEND_MULTIPLE else Intent.ACTION_SEND)
        if (text.isNotEmpty()) intent.putExtra(Intent.EXTRA_TEXT, text)
        if (files.isEmpty()) {
            intent.type = "text/plain"
        } else {
            intent.type = files.map { contentResolver.getType(it) ?: "*/*" }.distinct().singleOrNull() ?: "*/*"
            if (files.size > 1) {
                intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(files))
            } else {
                intent.putExtra(Intent.EXTRA_STREAM, files.first())
            }
            intent.clipData = ClipData.newRawUri(null, files.first()).apply {
                files.drop(1).forEach { addItem(ClipData.Item(it)) }
            }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        start(Intent.createChooser(intent, null))
    }

    private fun start(intent: Intent) {
        try {
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show()
        }
    }

    /** Several files chosen at once; FileChooserParams understands only one. */
    private fun several(data: Intent?): Array<Uri>? {
        val clip = data?.clipData ?: return null
        return Array(clip.itemCount) { clip.getItemAt(it).uri }
    }

    private companion object {
        const val MATCH = FrameLayout.LayoutParams.MATCH_PARENT
        const val RETRY_MS = 15_000L
        const val STORAGE = "com.android.externalstorage.documents"
    }
}
