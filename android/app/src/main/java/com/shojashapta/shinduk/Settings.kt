package com.shojashapta.shinduk

import android.content.Context
import android.os.PowerManager
import androidx.core.content.edit

/** The little the app must know while the page isn't open. */
object Settings {
    private fun prefs(context: Context) = context.getSharedPreferences("shell", Context.MODE_PRIVATE)

    fun wifiOnly(context: Context) = prefs(context).getBoolean("wifiOnly", false)

    fun setWifiOnly(context: Context, on: Boolean) = prefs(context).edit { putBoolean("wifiOnly", on) }

    /** Is there any folder to back up? Without one nothing has to start by itself. */
    fun hasFolders(context: Context) = context.contentResolver.persistedUriPermissions.any { it.isReadPermission }

    /** May Shinduk start a long backup by itself, without a window? */
    fun unrestricted(context: Context): Boolean =
        context.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(context.packageName)
}
