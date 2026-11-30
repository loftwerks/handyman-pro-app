/**
 * Portal job-photo image (Phase 5).
 *
 * GET /api/uploads/:key is scoped to the portal session (Phase 5
 * backend): it accepts the portal JWT via Bearer token, the
 * `x-portal-token` header, or the `portal_session` cookie.
 *
 * - Web: the portal login sets the `portal_session` cookie, so a plain
 *   <Image> fetch carries the session — use the URL directly.
 * - Native: <Image> sends no auth headers and there is no cookie, so a
 *   plain URL would 401. Download the bytes with the portal token in
 *   the `x-portal-token` header (expo-file-system, already a dep) into
 *   the cache dir and render the local file instead.
 *
 * Failures render a small placeholder, never a crash and never a
 * leaked URL.
 */
import { useEffect, useState } from "react";
import { Image, Platform, Text, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import { useColors } from "@/hooks/use-colors";
import * as PortalAuth from "@/lib/portal-auth";

export function PortalPhotoImage({
  url,
  storageKey,
  size = 96,
}: {
  url: string;
  storageKey: string | null;
  size?: number;
}) {
  const colors = useColors();
  const [localUri, setLocalUri] = useState<string | null>(Platform.OS === "web" ? url : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Platform.OS === "web") return;
    let cancelled = false;
    void (async () => {
      try {
        const cacheDir = FileSystem.cacheDirectory;
        if (!cacheDir) {
          setFailed(true);
          return;
        }
        const safeKey = (storageKey ?? "photo").replace(/[^A-Za-z0-9._-]/g, "_");
        const target = `${cacheDir}portal-photo-${safeKey}`;
        const info = await FileSystem.getInfoAsync(target);
        if (info.exists) {
          if (!cancelled) setLocalUri(target);
          return;
        }
        const token = await PortalAuth.getPortalToken();
        const res = await FileSystem.downloadAsync(url, target, {
          headers: token ? { "x-portal-token": token } : {},
        });
        if (cancelled) return;
        if (res.status === 200) {
          setLocalUri(res.uri);
        } else {
          setFailed(true);
        }
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, storageKey]);

  if (failed || !localUri) {
    return (
      <View
        style={{ width: size, height: size, borderRadius: 12, marginRight: 8, backgroundColor: colors.surface }}
        className="items-center justify-center border border-border"
      >
        <Text className="text-xs text-muted text-center px-1">
          {failed ? "Photo unavailable" : "Loading…"}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={{ uri: localUri }}
      style={{ width: size, height: size, borderRadius: 12, marginRight: 8 }}
    />
  );
}
