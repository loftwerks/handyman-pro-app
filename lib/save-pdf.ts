/**
 * Save a base64 PDF to a file the user can find (Phase 3).
 *
 * - Web: triggers a browser download of `fileName`.
 * - Android: asks the user to pick a folder via the Storage Access
 *   Framework, then writes the PDF there. If the user cancels the
 *   folder picker, falls back to the app's document directory and
 *   reports that path instead.
 * - iOS: writes to the app's document directory (no SAF on iOS).
 *
 * Uses the expo-file-system legacy API, which still ships the
 * StorageAccessFramework in SDK 58 (`expo-file-system/legacy`).
 */
import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

export interface SavePdfResult {
  /** Human-readable location to show in the confirmation. */
  location: string;
  /** How the file was saved: "download" | "folder" | "app storage". */
  via: "download" | "folder" | "app storage";
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function savePdf(base64: string, fileName: string): Promise<SavePdfResult> {
  if (Platform.OS === "web") {
    const blob = new Blob([base64ToBytes(base64) as unknown as BlobPart], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { location: fileName, via: "download" };
  }

  const documentDir = FileSystem.documentDirectory;
  if (!documentDir) {
    throw new Error("No document directory available on this device");
  }

  // Android: let the user choose a real folder (Downloads, Documents, ...)
  // via the Storage Access Framework so the file is findable outside the app.
  if (Platform.OS === "android") {
    try {
      const perm = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (perm.granted) {
        const fileUri = await FileSystem.StorageAccessFramework.createFileAsync(
          perm.directoryUri,
          fileName,
          "application/pdf"
        );
        await FileSystem.writeAsStringAsync(fileUri, base64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        return { location: `the folder you chose (${fileName})`, via: "folder" };
      }
      // Picker cancelled/denied: fall through to app storage below.
    } catch (error) {
      console.warn("[Save PDF] SAF save failed, falling back to app storage:", error);
    }
  }

  const fileUri = `${documentDir}${fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return { location: fileUri, via: "app storage" };
}
