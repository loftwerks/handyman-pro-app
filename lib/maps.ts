/**
 * Google Maps availability (Dec 6, 2026).
 *
 * react-native-maps on Android throws `IllegalStateException: API key
 * not found` the moment a MapView is created when no Google Maps API key
 * is in the manifest — and that kills the whole app. No key exists yet,
 * so every screen that renders a MapView must check this flag first and
 * render a placeholder instead. The flag is set at build time in
 * app.config.ts (extra.googleMapsApiKeyConfigured, from the
 * GOOGLE_MAPS_API_KEY build env var) and the key itself is wired via
 * android.config.googleMaps.apiKey in the same file.
 */
import Constants from "expo-constants";

export function isGoogleMapsConfigured(): boolean {
  return Constants.expoConfig?.extra?.googleMapsApiKeyConfigured === true;
}
