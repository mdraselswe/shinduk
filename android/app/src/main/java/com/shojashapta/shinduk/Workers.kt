package com.shojashapta.shinduk

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.time.Duration.Companion.minutes

/** Asks for a backup, and goes on watching for changes if that is what woke it. */
class NudgeWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (Settings.hasFolders(applicationContext)) Schedule.now(applicationContext)
        if (Schedule.isWatch(tags)) Schedule.watch(applicationContext, ExistingWorkPolicy.APPEND_OR_REPLACE)
        return Result.success()
    }
}

/**
 * One backup, if there is anything new in the folders: opens the page without a window if it isn't open, has it look
 * through the folders, and stays until everything is sent. With a notification
 * it may take as long as it needs. Android allows that from the background only
 * when the person lets Shinduk run unrestricted; otherwise it gets a few
 * minutes at a time and goes on from where it stopped.
 */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        if (nothingNew()) {
            Log.i(TAG, "Nothing new, the page stays closed")
            return Result.success()
        }
        val unlimited = try {
            setForeground(foreground(null))
            true
        } catch (e: CancellationException) {
            throw e
        } catch (e: IllegalStateException) {
            Log.i(TAG, "No notification allowed now, working briefly: ${e.message}")
            false
        }
        Log.i(TAG, "Backup starts, unlimited: $unlimited")
        val done = withContext(Dispatchers.Main) {
            val page = Page.get(applicationContext)
            page.workers += 1
            try {
                if (unlimited) {
                    backUp(page) { setForeground(foreground(it)) }
                } else {
                    withTimeoutOrNull(BRIEF) { backUp(page) { } } ?: false
                }
            } finally {
                page.workers -= 1
                page.closeIfUnused()
            }
        }
        Log.i(TAG, "Backup ends, finished: $done")
        return if (done) Result.success() else Result.retry()
    }

    /**
     * Has the page back up until nothing new came in meanwhile: a wish for a
     * backup made while one is running is not kept by WorkManager.
     */
    private suspend fun backUp(page: Page, show: suspend (String) -> Unit): Boolean {
        while (true) {
            val asked = Schedule.asked.get()
            // Seen before the page looks: a file that comes in after this counts as new.
            val look = Look.at(applicationContext)
            if (!page.sync(show)) return false
            if (look == null) return true
            if (Schedule.asked.get() != asked && Look.at(applicationContext) != look) continue
            if (page.waiting == 0) Settings.setBackedUp(applicationContext, look)
            return true
        }
    }

    private suspend fun nothingNew(): Boolean {
        while (true) {
            val asked = Schedule.asked.get()
            val before = Settings.backedUp(applicationContext) ?: return false
            if (Look.at(applicationContext) != before) return false
            // Asked again while looking: that change may be in a folder already passed.
            if (Schedule.asked.get() == asked) return true
        }
    }

    override suspend fun getForegroundInfo() = foreground(null)

    private fun foreground(text: String?): ForegroundInfo {
        val notification = notification(applicationContext, text)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ForegroundInfo(NOTIFICATION, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            ForegroundInfo(NOTIFICATION, notification)
        }
    }

    private fun notification(context: Context, text: String?): Notification {
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, context.getString(R.string.channel_backup), NotificationManager.IMPORTANCE_LOW),
        )
        val open = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(context.getColor(R.color.brand))
            .setContentTitle(context.getString(R.string.notification_title))
            .setContentText(text?.ifEmpty { null } ?: context.getString(R.string.notification_checking))
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    private companion object {
        const val CHANNEL = "backup"
        const val NOTIFICATION = 1

        /** Android stops a worker without a notification after ten minutes; looking first takes some of them. */
        val BRIEF = 8.minutes
    }
}
