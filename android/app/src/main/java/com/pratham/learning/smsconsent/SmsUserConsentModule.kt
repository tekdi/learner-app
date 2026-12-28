package com.pratham.learning.smsconsent

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.google.android.gms.auth.api.phone.SmsRetriever
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Status

/**
 * Reads one incoming OTP SMS with Android's SMS User Consent API.
 *
 * No SMS permission is needed: when an SMS with a 4–10 character alphanumeric
 * code arrives (within 5 minutes of startListening), Android shows a system
 * sheet and the user taps "Allow". The full SMS text is then emitted to JS as
 * the "SmsUserConsent" event: { status: 'received' | 'denied' | 'timeout' | 'error', message? }.
 */
class SmsUserConsentModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "SmsUserConsent"
    const val EVENT = "SmsUserConsent"
    private const val TAG = "SmsUserConsent"
    private const val REQUEST_CODE = 0x5A1
  }

  private var receiver: BroadcastReceiver? = null

  private val activityListener =
      object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
          if (requestCode != REQUEST_CODE) return
          if (resultCode == Activity.RESULT_OK && data != null) {
            emit("received", data.getStringExtra(SmsRetriever.EXTRA_SMS_MESSAGE))
          } else {
            emit("denied")
          }
        }
      }

  init {
    reactContext.addActivityEventListener(activityListener)
  }

  override fun getName() = NAME

  @ReactMethod
  fun startListening(promise: Promise) {
    unregister()
    val rcv =
        object : BroadcastReceiver() {
          override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != SmsRetriever.SMS_RETRIEVED_ACTION) return
            val extras = intent.extras ?: return
            val status = getParcelable(extras, SmsRetriever.EXTRA_STATUS, Status::class.java) ?: return
            when (status.statusCode) {
              CommonStatusCodes.SUCCESS -> {
                val consentIntent =
                    getParcelable(extras, SmsRetriever.EXTRA_CONSENT_INTENT, Intent::class.java)
                showConsent(consentIntent)
              }
              CommonStatusCodes.TIMEOUT -> emit("timeout")
              else -> emit("error")
            }
            // The API delivers a single SMS per startSmsUserConsent call
            unregister()
          }
        }
    try {
      // targetSdk 34+: dynamic receivers must declare export state. The
      // broadcast comes from Google Play services, guarded by SEND_PERMISSION.
      ContextCompat.registerReceiver(
          reactContext,
          rcv,
          IntentFilter(SmsRetriever.SMS_RETRIEVED_ACTION),
          SmsRetriever.SEND_PERMISSION,
          null,
          ContextCompat.RECEIVER_EXPORTED)
      receiver = rcv
      SmsRetriever.getClient(reactContext)
          .startSmsUserConsent(null) // any sender (DLT alphanumeric sender IDs)
          .addOnSuccessListener { promise.resolve(true) }
          .addOnFailureListener { e ->
            Log.w(TAG, "startSmsUserConsent failed", e)
            unregister()
            promise.resolve(false)
          }
    } catch (e: Exception) {
      Log.w(TAG, "startListening failed", e)
      unregister()
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stopListening() {
    unregister()
  }

  // Required by NativeEventEmitter
  @ReactMethod fun addListener(eventName: String) {}

  @ReactMethod fun removeListeners(count: Int) {}

  override fun invalidate() {
    unregister()
    reactContext.removeActivityEventListener(activityListener)
    super.invalidate()
  }

  private fun showConsent(consentIntent: Intent?) {
    val activity = currentActivity
    if (consentIntent == null || activity == null) {
      emit("error")
      return
    }
    // Guard against intent redirection: only launch Play services' consent screen
    // and never pass URI permission grants along.
    val target = consentIntent.resolveActivity(activity.packageManager)
    val grantFlags =
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    if (target == null || target.packageName != "com.google.android.gms" ||
        (consentIntent.flags and grantFlags) != 0) {
      Log.w(TAG, "Rejected unexpected consent intent: $target")
      emit("error")
      return
    }
    try {
      activity.startActivityForResult(consentIntent, REQUEST_CODE)
    } catch (e: Exception) {
      Log.w(TAG, "Could not show consent screen", e)
      emit("error")
    }
  }

  private fun unregister() {
    receiver?.let {
      try {
        reactContext.unregisterReceiver(it)
      } catch (_: IllegalArgumentException) {}
    }
    receiver = null
  }

  private fun emit(status: String, message: String? = null) {
    if (!reactContext.hasActiveReactInstance()) return
    val params = Arguments.createMap().apply {
      putString("status", status)
      if (message != null) putString("message", message)
    }
    reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT, params)
  }

  // The typed getParcelable(key, Class) is buggy on Android 13 (API 33), so it
  // is only used from Android 14; androidx BundleCompat does the same.
  @Suppress("DEPRECATION")
  private fun <T> getParcelable(bundle: Bundle, key: String, clazz: Class<T>): T? =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        bundle.getParcelable(key, clazz)
      } else {
        bundle.getParcelable(key) as T?
      }
}
