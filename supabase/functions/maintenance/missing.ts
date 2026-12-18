import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.93.3";

// Storage can acknowledge removal while ordinary private reads still serve
// cached bytes. Confirm both the catalog and the same read a client would make.
export async function adventureObjectAbsent(
  admin: SupabaseClient,
  path: string,
): Promise<boolean> {
  const catalog = await admin.rpc("adventure_object_absent", { p_path: path });
  if (catalog.error || catalog.data !== true) return false;
  const { data, error } = await admin.storage.from("anniversary-media")
    .download(path).asStream();
  if (data) {
    await data.cancel();
    return false;
  }
  return missingObject(error);
}

// A binary download can leave the Storage error inside the original HTTP response.
export async function missingObject(error: unknown): Promise<boolean> {
  if (!error || typeof error !== "object") return false;
  const { status, statusCode, code, message, originalError } = error as Record<
    string,
    unknown
  >;
  const missingStatus = (v: unknown) =>
    v === 400 || v === 404 || v === "400" || v === "404";
  if (status !== undefined && !missingStatus(status)) return false;
  if (code !== undefined && code !== "NoSuchKey") return false;
  if (originalError !== undefined) {
    if (
      statusCode !== undefined && statusCode !== "NoSuchKey" &&
      !missingStatus(statusCode)
    ) return false;
    if (
      !(originalError instanceof Response) ||
      !missingStatus(originalError.status)
    ) return false;
    try {
      const detail = await originalError.json();
      return detail?.code === "NoSuchKey" &&
        (detail.statusCode === "404" || detail.statusCode === 404) &&
        typeof detail.message === "string" &&
        /^object not found$/i.test(detail.message);
    } catch {
      return false;
    }
  }
  return statusCode === "NoSuchKey" ||
    (missingStatus(statusCode) && typeof message === "string" &&
      /^object not found$/i.test(message));
}
