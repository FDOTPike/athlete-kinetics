package com.athletekinetics

import android.content.res.Configuration
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import com.facebook.fbreact.specs.NativeDeviceInfoSpec
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.ReactRootView
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.uimanager.DisplayMetricsHolder
import dev.matinzd.healthconnect.permissions.HealthConnectPermissionDelegate

class MainActivity : ReactActivity() {

  private var lastFontScale: Float = 1f

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    lastFontScale = resources.configuration.fontScale
    // Health Connect's permission contract MUST be registered here, before
    // any permission request: the library stores a lateinit
    // ActivityResultLauncher, and launching it unregistered throws an
    // uncatchable native exception (the v0.11.0 boot crash, 2026-06-13).
    // runCatching: if registration itself ever fails, the app boots and the
    // JS layer simply reports biometrics as unavailable.
    runCatching { HealthConnectPermissionDelegate.setPermissionDelegate(this) }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    syncLiveFontScale(newConfig.fontScale)
  }

  override fun onResume() {
    super.onResume()
    syncLiveFontScale(resources.configuration.fontScale)
  }

  private fun syncLiveFontScale(currentFontScale: Float) {
    if (currentFontScale == lastFontScale) return
    lastFontScale = currentFontScale
    DisplayMetricsHolder.initDisplayMetrics(this)
    runCatching {
      val context = reactHost?.currentReactContext
      val deviceInfo = context?.getNativeModule(NativeDeviceInfoSpec.NAME)
      if (deviceInfo is LifecycleEventListener) {
        deviceInfo.onHostResume()
      } else {
        context?.emitDeviceEvent(
          "didUpdateDimensions",
          DisplayMetricsHolder.getDisplayMetricsWritableMap(currentFontScale.toDouble()),
        )
      }
    }
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    forceRelayoutReactRoots(content)
    content.post { forceRelayoutReactRoots(content) }
  }

  private fun forceRelayoutReactRoots(view: View) {
    if (view is ReactRootView) {
      view.forceLayout()
      view.requestLayout()
    }
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        forceRelayoutReactRoots(view.getChildAt(i))
      }
    }
    view.requestLayout()
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   *
   * R8 §2.6: MUST equal the `name` in apps/mobile/app.json — that is the string
   * index.js passes to AppRegistry.registerComponent. A mismatch cold-launches
   * into 'Invariant Violation: ... has not been registered' (caught on device,
   * 2026-08-25); verify_store_sql's R8 section pins the parity statically.
   */
  override fun getMainComponentName(): String = "pikeMethods"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
