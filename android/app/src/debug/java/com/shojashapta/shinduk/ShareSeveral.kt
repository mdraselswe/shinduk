package com.shojashapta.shinduk

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/** Shares several files as another app's share sheet does; adb can't (android/test/background.py). */
class ShareSeveral : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val files = intent.getStringArrayListExtra("files").orEmpty().map(Uri::parse)
        startActivity(
            Intent(Intent.ACTION_SEND_MULTIPLE)
                .setClass(this, MainActivity::class.java)
                .setType("*/*")
                .putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(files))
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK),
        )
        finish()
    }
}
