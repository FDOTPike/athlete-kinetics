package com.athletekinetics

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.ReactNativeHost
import com.facebook.react.ReactPackage
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.defaults.DefaultReactNativeHost
import com.facebook.react.internal.featureflags.ReactNativeFeatureFlags
import com.facebook.react.internal.featureflags.ReactNativeNewArchitectureFeatureFlagsDefaults

class MainApplication : Application(), ReactApplication {

  override val reactNativeHost: ReactNativeHost =
      object : DefaultReactNativeHost(this) {
        override fun getPackages(): List<ReactPackage> =
            PackageList(this).packages.apply {
              add(BackupCopyPackage())
            }

        override fun getJSMainModuleName(): String = "index"

        override fun getUseDeveloperSupport(): Boolean = BuildConfig.DEBUG

        override val isNewArchEnabled: Boolean = BuildConfig.IS_NEW_ARCHITECTURE_ENABLED
        override val isHermesEnabled: Boolean = BuildConfig.IS_HERMES_ENABLED
      }

  override val reactHost: ReactHost
    get() = getDefaultReactHost(applicationContext, reactNativeHost)

  override fun onCreate() {
    super.onCreate()
    loadReactNative(this)
    if (BuildConfig.IS_NEW_ARCHITECTURE_ENABLED) {
      // RN 0.81 ships live Android fontScale layout invalidation behind this flag.
      // Preserve every RNOSS_Stable_Android default while turning live font-scale
      // layout updates on so Fabric re-measures mounted text without a cold restart.
      ReactNativeFeatureFlags.dangerouslyForceOverride(
        object : ReactNativeNewArchitectureFeatureFlagsDefaults(newArchitectureEnabled = true) {
          override fun useFabricInterop(): Boolean = true
          override fun enableFabricRenderer(): Boolean = true
          override fun useTurboModules(): Boolean = true
          override fun useShadowNodeStateOnClone(): Boolean = true
          override fun enableFontScaleChangesUpdatingLayout(): Boolean = true
          override fun disableTextLayoutManagerCacheAndroid(): Boolean = true
        },
      )
    }
  }
}
