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

  override fun onDestroy() {
    pendingRelayout?.let { findViewById<ViewGroup>(android.R.id.content)?.removeCallbacks(it) }
    pendingRelayout = null
    super.onDestroy()
  }

  private var pendingRelayout: Runnable? = null

  private fun syncLiveFontScale(currentFontScale: Float) {
    if (currentFontScale == lastFontScale) return
    lastFontScale = currentFontScale
    DisplayMetricsHolder.initDisplayMetrics(this)
    // Emit didUpdateDimensions FIRST so JS useWindowDimensions() re-renders
    // commit before we force Fabric's SurfaceHandler::constraintLayout to run
    // dirtyMeasurableNodes(). Otherwise a trailing JS commit overwrites the
    // dirtied ParagraphShadowNodes with pre-relayout Fiber shadow nodes.
    emitLiveFontScaleDimensions(currentFontScale)
    val content = findViewById<ViewGroup>(android.R.id.content) ?: return
    pendingRelayout?.let { content.removeCallbacks(it) }
    val scheduleRelayout = Runnable {
      if (isFinishing || isDestroyed) return@Runnable
      DisplayMetricsHolder.initDisplayMetrics(this)
      forceRelayoutReactRoots(content, forceDirtyMeasurableNodes = true)
    }
    pendingRelayout = scheduleRelayout
    val reactContext = reactHost?.currentReactContext
    val queuedOnJs = reactContext != null &&
      reactContext.getJSMessageQueueThread() != null &&
      runCatching {
        reactContext.runOnJSQueueThread {
          content.postDelayed(scheduleRelayout, 160L)
        }
      }.getOrDefault(false)
    if (!queuedOnJs) {
      content.postDelayed(scheduleRelayout, 160L)
    }
  }

  private fun emitLiveFontScaleDimensions(currentFontScale: Float) {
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
  }

  private fun forceRelayoutReactRoots(view: View, forceDirtyMeasurableNodes: Boolean = false) {
    if (view is ReactRootView) {
      if (forceDirtyMeasurableNodes && view.width > 0 && view.height > 0) {
        // SurfaceHandler::constraintLayout only calls dirtyMeasurableNodes()
        // when layoutContext.fontSizeMultiplier differs from the previous
        // commit. If Android's own traversal already committed the new scale
        // before JS finished rendering, a plain requestLayout() early-returns.
        // Cycling a sub-thousandth delta synchronously across two forced
        // measures triggers dirtyMeasurableNodes() on the committed JS tree
        // while leaving DisplayMetrics and the final fontScale exact.
        val cfg = view.context.resources.configuration
        val exactScale = cfg.fontScale
        val wSpec = View.MeasureSpec.makeMeasureSpec(view.width, View.MeasureSpec.EXACTLY)
        val hSpec = View.MeasureSpec.makeMeasureSpec(view.height, View.MeasureSpec.EXACTLY)
        try {
          cfg.fontScale = exactScale + 0.0005f
          view.forceLayout()
          view.measure(wSpec, hSpec)
        } finally {
          cfg.fontScale = exactScale
          view.forceLayout()
          view.measure(wSpec, hSpec)
        }
      }
      view.forceLayout()
      view.requestLayout()
    }
    if (view is ViewGroup) {
      for (i in 0 until view.childCount) {
        forceRelayoutReactRoots(view.getChildAt(i), forceDirtyMeasurableNodes)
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
