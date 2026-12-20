package com.shojashapta.shinduk

import android.app.Activity
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import kotlinx.coroutines.CompletableDeferred

/** The phone's own window for a finger or face, for the app lock of the page (src/features/app-lock). */
object Finger {
    private const val KINDS = BiometricManager.Authenticators.BIOMETRIC_WEAK
    private var open: CancellationSignal? = null

    fun works(context: Context): Boolean {
        val manager = context.getSystemService(BiometricManager::class.java) ?: return false
        val answer = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            manager.canAuthenticate(KINDS)
        } else {
            @Suppress("DEPRECATION")
            manager.canAuthenticate()
        }
        return answer == BiometricManager.BIOMETRIC_SUCCESS
    }

    /** True once the finger is right; false when the person chose `cancel` or the phone gave up. */
    suspend fun ask(activity: Activity, title: String, cancel: String): Boolean {
        open?.cancel()
        val signal = CancellationSignal()
        open = signal
        val result = CompletableDeferred<Boolean>()
        val prompt = BiometricPrompt.Builder(activity)
            .setTitle(title)
            .setNegativeButton(cancel, activity.mainExecutor) { _, _ -> result.complete(false) }
            .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setAllowedAuthenticators(KINDS) }
            .build()
        val heard = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(found: BiometricPrompt.AuthenticationResult) {
                result.complete(true)
            }

            override fun onAuthenticationError(code: Int, message: CharSequence) {
                result.complete(false)
            }
        }
        prompt.authenticate(signal, activity.mainExecutor, heard)
        return result.await().also { if (open === signal) open = null }
    }
}
