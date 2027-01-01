package com.shojashapta.shinduk

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Color
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import android.view.ContextThemeWrapper
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The web app, open once per process: shown by MainActivity, used without a
 * window by SyncWorker. Main thread only.
 */
class Page private constructor(private val app: Context) {
    private val holder = MutableContextWrapper(ContextThemeWrapper(app, R.style.AppTheme))
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val bridge = Bridge(app, this, scope)
    private val wake = Wake(app) { bridge.event("changed") }

    val view: WebView = AwakeWebView(holder)
    var activity: MainActivity? = null
        private set

    /** Backups using the page right now. */
    var workers = 0

    /** True after the page didn't open (no internet): it is tried again while someone waits. */
    var failed = false
        private set

    /** What was still waiting when the page last said it was done; null when it didn't say, or started again. */
    var waiting: Int? = null
        private set

    /** Its process ended, or nobody needed it: this page never answers again. */
    var closed = false
        private set

    /** Bytes the page has sent to Telegram since it opened. */
    val sent get() = status.sent

    private var loadedAt = 0L
    private var status = Status()
    private var synced = 0
    private var whenChanged = false

    /** `waits`: there are files to send, but not before there is Wi-Fi or a charger. */
    data class Status(
        val busy: Boolean = false,
        val waits: Boolean = false,
        val text: String = "",
        val sent: Long = 0,
    )

    init {
        setUp()
        load()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setUp() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        view.setBackgroundColor(Color.TRANSPARENT)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = "$userAgentString ShindukAndroid/${BuildConfig.VERSION_NAME}"
        }
        view.webViewClient = Client()
        if (supported()) {
            WebViewCompat.addWebMessageListener(view, "shindukAndroid", setOf(BuildConfig.SITE), bridge)
        }
        wake.start()
    }

    fun load() {
        failed = false
        loadedAt = SystemClock.elapsedRealtime()
        view.loadUrl("${BuildConfig.SITE}/app/")
    }

    fun attach(to: MainActivity) {
        (view.parent as? ViewGroup)?.removeView(view)
        holder.setBaseContext(to)
        activity = to
        view.webChromeClient = to.chrome
    }

    /** The page itself always counts as visible (AwakeWebView): it is told when its window comes and goes. */
    fun onWindow(shown: Boolean) = bridge.event(if (shown) "back" else "away")

    /** Files came into the inbox: shared by another app, or scanned. */
    fun onInbox() = bridge.event("inbox")

    /** With an app lock on, the list of open apps shows no picture of the page. */
    fun hide(on: Boolean) {
        Settings.setHidden(app, on)
        activity?.hideInRecents(on)
    }

    fun detach(from: MainActivity) {
        if (activity !== from) return
        (view.parent as? ViewGroup)?.removeView(view)
        view.webChromeClient = null
        holder.setBaseContext(ContextThemeWrapper(app, R.style.AppTheme))
        activity = null
        closeIfUnused()
    }

    /** A page nobody needs is closed: the next backup starts with a fresh one, and with any new version. */
    fun closeIfUnused() {
        if (activity == null && workers == 0 && current === this) close()
    }

    private fun close() {
        closed = true
        if (current === this) current = null
        wake.stop()
        scope.cancel()
        bridge.close()
        (view.parent as? ViewGroup)?.removeView(view)
        view.destroy()
    }

    fun onStatus(next: Status) {
        status = next
        if (next.busy || next.waits) {
            waiting = null
            Settings.forgetBackedUp(app)
        }
        // Files are waiting while the app is on screen: the backup must outlive the window.
        if ((next.busy || next.waits) && workers == 0) Schedule.now(app)
    }

    /** When backups may run was changed: one that waits has to wait for the new conditions instead. */
    fun onWhenChanged() {
        if (workers > 0) whenChanged = true else askAgain()
    }

    /** A running backup is left to end first. */
    fun onWorkerEnded() {
        workers -= 1
        if (workers == 0 && whenChanged) askAgain()
        closeIfUnused()
    }

    private fun askAgain() {
        whenChanged = false
        if (Settings.hasFolders(app)) Schedule.now(app, again = true)
    }

    fun onSynced(left: Int?) {
        synced += 1
        waiting = left
    }

    /**
     * The page closes what is open on top first (src/infrastructure/native/back.ts):
     * a photo, a menu, a selection. A page that doesn't answer soon must not keep
     * the person in.
     */
    fun onBack(nothing: () -> Unit) {
        var answered = false
        fun go(answer: String) {
            if (answered || closed) return
            answered = true
            when {
                "closed" in answer -> Unit
                "leave" !in answer && view.canGoBack() -> view.goBack()
                else -> nothing()
            }
        }
        view.evaluateJavascript("window.shindukBack?.() ?? ''") { go(it.orEmpty()) }
        scope.launch {
            delay(BACK_MS)
            go("")
        }
    }

    /**
     * Has the page look through the folders and waits until it has nothing left
     * to do. False when the page never answered, or ended meanwhile.
     */
    suspend fun sync(show: suspend (String) -> Unit): Boolean {
        val start = SystemClock.elapsedRealtime()
        val before = synced
        waiting = null
        var shown: String? = null
        var asked = 0L
        var quietSince = 0L
        while (true) {
            if (closed) return false
            val now = SystemClock.elapsedRealtime()
            if (failed) {
                if (now - start > GIVE_UP_MS) return false
                if (now - loadedAt > ASK_EVERY_MS) load()
            }
            // Asked again until it answers: the page may still be opening.
            if (synced == before && now - asked >= ASK_EVERY_MS) {
                bridge.event("sync")
                asked = now
            }
            if (status.busy) {
                quietSince = 0L
                if (status.text != shown) {
                    shown = status.text
                    show(status.text)
                }
            } else if (quietSince == 0L) {
                quietSince = now
            }
            val quiet = quietSince > 0L && now - quietSince > QUIET_MS
            if (quiet && synced > before) return true
            // Signed out: the page spoke, but has nothing to do. Just after an upload it may still be saving its index.
            if (quiet && now - quietSince > SILENT_MS && now - start > GIVE_UP_MS) return bridge.heard
            delay(1000)
        }
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (isOurs(request.url)) return false
            activity?.openOutside(request.url)
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            Log.w(TAG, "Page didn't open: ${error.description}")
            failed = true
            activity?.showWaiting()
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (!failed) activity?.showPage()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "Page process ended, crashed: ${detail.didCrash()}")
            val shownIn = activity
            close()
            shownIn?.recreate()
            return true
        }
    }

    /**
     * Stays "visible" after its window goes away, else Chromium slows its timers
     * down. Without any window a WebView already counts as visible.
     */
    private class AwakeWebView(context: Context) : WebView(context) {
        override fun onWindowVisibilityChanged(visibility: Int) {
            super.onWindowVisibilityChanged(View.VISIBLE)
        }
    }

    companion object {
        private const val ASK_EVERY_MS = 15_000L
        private const val BACK_MS = 700L
        private const val QUIET_MS = 8_000L
        private const val SILENT_MS = 90_000L
        private const val GIVE_UP_MS = 180_000L

        @SuppressLint("StaticFieldLeak") // Holds the application's context; an activity only while attached.
        private var current: Page? = null

        fun get(context: Context): Page = current ?: Page(context.applicationContext).also { current = it }

        fun supported() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)

        fun isOurs(url: Uri): Boolean {
            val site = Uri.parse(BuildConfig.SITE)
            return url.scheme == site.scheme && url.authority == site.authority
        }
    }
}
