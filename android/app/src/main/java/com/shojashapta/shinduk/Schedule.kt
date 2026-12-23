package com.shojashapta.shinduk

import android.content.Context
import android.provider.MediaStore
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import java.time.Duration
import java.util.concurrent.atomic.AtomicInteger

/**
 * When a backup runs (docs/adr/0012). Android keeps these across restarts:
 * - after a new or changed file anywhere in shared storage,
 * - every hour, for files Android's own index misses,
 * - whenever the app is started for any reason (App.kt),
 * - at once, while the page still has files to send; cut off by a lost
 *   connection, it starts again by itself when there is one.
 *
 * Most of these find nothing new. Then the page stays closed (Look.kt).
 */
object Schedule {
    private const val HOURLY = "hourly"
    private const val WATCH = "watch"
    const val NOW = "now"

    /** How often a backup was asked for, so one that is just ending notices a new wish. */
    val asked = AtomicInteger()

    fun start(context: Context) {
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            HOURLY,
            ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<NudgeWorker>(Duration.ofHours(1)).build(),
        )
        watch(context, ExistingWorkPolicy.KEEP)
    }

    /** Waits for the next change in shared storage. A content trigger works once, so each run sets the next. */
    fun watch(context: Context, policy: ExistingWorkPolicy) {
        val trigger = Constraints.Builder()
            .addContentUriTrigger(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL), true)
            .setTriggerContentUpdateDelay(Duration.ofSeconds(10))
            .setTriggerContentMaxDelay(Duration.ofMinutes(2))
            .build()
        val request = OneTimeWorkRequestBuilder<NudgeWorker>()
            .setConstraints(trigger)
            .addTag(WATCH)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(WATCH, policy, request)
    }

    /**
     * Waits for a connection, and a charger if the person wants that, then backs
     * up. A backup already waiting or running is left alone, unless `again`: it
     * would go on waiting for what was asked of it before.
     */
    fun now(context: Context, again: Boolean = false) =
        enqueue(context, if (again) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP)

    /** From a backup that ran out of time but got files sent: another one right after it. */
    fun goOn(context: Context) = enqueue(context, ExistingWorkPolicy.APPEND_OR_REPLACE)

    private fun enqueue(context: Context, policy: ExistingWorkPolicy) {
        asked.incrementAndGet()
        val network = if (Settings.wifiOnly(context)) NetworkType.UNMETERED else NetworkType.CONNECTED
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(network)
                    .setRequiresCharging(Settings.chargingOnly(context))
                    .build(),
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, Duration.ofSeconds(30))
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(NOW, policy, request)
    }

    fun isWatch(tags: Set<String>) = WATCH in tags
}
