package com.shojashapta.shinduk

import android.app.Application

const val TAG = "Shinduk"

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Inbox.tidy(this)
        Schedule.start(this)
        // Whatever woke the app, look now. After it was swiped away, WorkManager takes the first
        // wake-up for a forced stop and cancels the very work a new photo had started.
        if (Settings.hasFolders(this)) Schedule.now(this)
    }
}
