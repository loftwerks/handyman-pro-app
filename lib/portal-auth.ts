import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/**
 * Customer-portal token storage (Phase 0). Separate from the staff session
 * token: the portal token is sent as an `x-portal-token` header (and as a
 * cookie on web, set by the server on login) and only ever grants access
 * to the owning client's own records.
 */

const PORTAL_TOKEN_KEY = "handypro_portal_token";

export async function getPortalToken(): Promise<string | null> {
  try {
    if (Platform.OS === "web") {
      return window.localStorage.getItem(PORTAL_TOKEN_KEY);
    }
    return await SecureStore.getItemAsync(PORTAL_TOKEN_KEY);
  } catch (error) {
    console.error("[PortalAuth] Failed to read portal token:", error);
    return null;
  }
}

export async function setPortalToken(token: string): Promise<void> {
  try {
    if (Platform.OS === "web") {
      window.localStorage.setItem(PORTAL_TOKEN_KEY, token);
      return;
    }
    await SecureStore.setItemAsync(PORTAL_TOKEN_KEY, token);
  } catch (error) {
    console.error("[PortalAuth] Failed to store portal token:", error);
    throw error;
  }
}

export async function removePortalToken(): Promise<void> {
  try {
    if (Platform.OS === "web") {
      window.localStorage.removeItem(PORTAL_TOKEN_KEY);
      return;
    }
    await SecureStore.deleteItemAsync(PORTAL_TOKEN_KEY);
  } catch (error) {
    console.error("[PortalAuth] Failed to remove portal token:", error);
  }
}
