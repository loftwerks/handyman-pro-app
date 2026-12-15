// Load environment variables with proper priority (system > .env)
import "./scripts/load-env.js";
import type { ExpoConfig } from "expo/config";

// Bundle ID format: space.manus.<project_name_dots>.<timestamp>
// e.g., "my-app" created at 2024-01-15 10:30:45 -> "space.manus.my.app.t20240115103045"
const bundleId = "space.manus.handyman.pro.app.t20251231110311";
// Extract timestamp from bundle ID and prefix with "manus" for deep link scheme
// e.g., "space.manus.my.app.t20240115103045" -> "manus20240115103045"
const timestamp = bundleId.split(".").pop()?.replace(/^t/, "") ?? "";
const schemeFromBundleId = `manus${timestamp}`;

const env = {
  // App branding - update these values directly (do not use env vars)
  appName: "Handyman Pro",
  appSlug: "handyman-pro-app",
  // S3 URL of the app logo - set this to the URL returned by generate_image when creating custom logo
  // Leave empty to use the default icon from assets/images/icon.png
  logoUrl: "https://files.manuscdn.com/user_upload_by_module/session_file/115431259/xrQglpgHbLXJgCjA.png",
  scheme: schemeFromBundleId,
  iosBundleId: bundleId,
  androidPackage: bundleId,
};

const config: ExpoConfig = {
  name: env.appName,
  slug: env.appSlug,
  version: "1.0.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: env.scheme,
  extra: {
    eas: {
      projectId: "c2061e63-d77b-4c9c-916c-a37da14341a4",
    },
    // Dec 6, 2026: no Google Maps API key exists yet. Map screens read
    // this build-time flag (see lib/maps.ts) and render a placeholder
    // instead of a MapView when false — creating a MapView without a key
    // throws IllegalStateException and kills the whole app.
    googleMapsApiKeyConfigured: Boolean(process.env.GOOGLE_MAPS_API_KEY),
  },
  userInterfaceStyle: "automatic",
  ios: {
    supportsTablet: true,
    bundleIdentifier: env.iosBundleId,
  },
  android: {
    adaptiveIcon: {
      backgroundColor: "#E6F4FE",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    package: env.androidPackage,
    // Google Maps key for react-native-maps, from the build environment.
    // None is configured (no key exists) — Expo's config plugin only
    // writes the manifest meta-data when the key is non-empty, so an
    // unset key leaves the manifest clean. Set GOOGLE_MAPS_API_KEY at
    // build time to enable maps; never commit a real key here.
    config: {
      googleMaps: {
        apiKey: process.env.GOOGLE_MAPS_API_KEY ?? "",
      },
    },
    permissions: [
      "POST_NOTIFICATIONS",
      // Phase 3 (field operations): foreground location only. No
      // background location — the map screen requests foreground
      // permission at runtime and only tracks while it is open.
      "ACCESS_FINE_LOCATION",
      "ACCESS_COARSE_LOCATION",
    ],
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: [
          {
            scheme: env.scheme,
            host: "*",
          },
        ],
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  web: {
    bundler: "metro",
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-font",
    "expo-image",
    "expo-secure-store",
    "expo-status-bar",
    "expo-web-browser",
    [
      // Phase 3: foreground location for the GPS map. Background
      // location is deliberately NOT enabled (isAndroidBackgroundLocationEnabled
      // / isIosBackgroundLocationEnabled default false) — tracking only
      // happens while the map screen is open.
      "expo-location",
      {
        locationWhenInUsePermission:
          "Allow HandyPro to access your location while using the app to show nearby job sites and share your location with dispatch while the map is open.",
        locationAlwaysAndWhenInUsePermission:
          "Allow HandyPro to access your location while using the app to show nearby job sites and share your location with dispatch while the map is open.",
      },
    ],
    [
      "expo-audio",
      {
        microphonePermission: "Allow $(PRODUCT_NAME) to access your microphone.",
      },
    ],
    [
      "expo-video",
      {
        supportsBackgroundPlayback: true,
        supportsPictureInPicture: true,
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        backgroundColor: "#ffffff",
        dark: {
          backgroundColor: "#000000",
        },
      },
    ],
    [
      "expo-build-properties",
      {
        android: {
          buildArchs: ["armeabi-v7a", "arm64-v8a"],
          // Dec 6, 2026: the first standalone release APK crashed on every
          // launch before any JS ran — R8 minification stripped Room's
          // generated WorkDatabase_Impl (loaded reflectively), so
          // WorkManager init (androidx.startup) threw
          // "Failed to create an instance of class
          // androidx.work.impl.WorkDatabase" and the app died at the splash
          // (bug report: 30+ identical crashes on Galaxy S25 Ultra,
          // Android 17). Disabling release minification fixes it; the JS
          // bundle is already minified by Metro, so the only cost is a
          // slightly larger APK. Do not re-enable without adding ProGuard
          // keep rules for androidx.work / androidx.room first.
          enableMinifyInReleaseBuilds: false,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
