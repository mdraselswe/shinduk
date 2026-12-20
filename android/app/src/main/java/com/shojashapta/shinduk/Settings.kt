package com.shojashapta.shinduk

import android.content.Context
import android.os.PowerManager
import androidx.core.content.edit

/** The little the app must know while the page isn't open. */
object Settings {
    private fun prefs(context: Context) = context.getSharedPreferences("shell", Context.MODE_PRIVATE)

    fun wifiOnly(context: Context) = prefs(context).getBoolean("wifiOnly", false)

    fun chargingOnly(context: Context) = prefs(context).getBoolean("chargingOnly", false)

    /** When backups may run; true if that is new. */
    fun setWhen(context: Context, wifiOnly: Boolean, chargingOnly: Boolean): Boolean {
        if (wifiOnly == wifiOnly(context) && chargingOnly == chargingOnly(context)) return false
        prefs(context).edit {
            putBoolean("wifiOnly", wifiOnly)
            putBoolean("chargingOnly", chargingOnly)
        }
        return true
    }

    /** Is there an app lock? Known before the page opens. */
    fun hidden(context: Context) = prefs(context).getBoolean("hidden", false)

    fun setHidden(context: Context, on: Boolean) = prefs(context).edit { putBoolean("hidden", on) }

    /** What the folders looked like (Look.kt) when everything in them was last backed up; null if something waits. */
    fun backedUp(context: Context): String? = prefs(context).run {
        val age = System.currentTimeMillis() - getLong("backedUpAt", 0)
        getString("backedUp", null).takeIf { age in 0..DAY_MS }
    }

    fun setBackedUp(context: Context, look: String) = prefs(context).edit {
        putString("backedUp", look)
        putLong("backedUpAt", System.currentTimeMillis())
    }

    /** Something waits to be sent: the next time, the page has to open. */
    fun forgetBackedUp(context: Context) {
        if (prefs(context).contains("backedUp")) prefs(context).edit { remove("backedUp") }
    }

    /** Once a day the page opens anyway, for files that failed and for anything a look from here can't see. */
    private const val DAY_MS = 24 * 60 * 60 * 1000L

    /** Is there any folder to back up? Without one nothing has to start by itself. */
    fun hasFolders(context: Context) =
        context.contentResolver.persistedUriPermissions.any { it.isReadPermission } ||
            (paths(context).isNotEmpty() && Storage.allowed(context))

    /** Folders ticked for the whole-phone backup (Storage.kt), as file: addresses. */
    fun paths(context: Context): Set<String> = prefs(context).getStringSet("paths", null).orEmpty()

    fun addPath(context: Context, path: String) = prefs(context).edit { putStringSet("paths", paths(context) + path) }

    fun removePath(context: Context, path: String) =
        prefs(context).edit { putStringSet("paths", paths(context) - path) }

    /** May Shinduk start a long backup by itself, without a window? */
    fun unrestricted(context: Context): Boolean =
        context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
}
