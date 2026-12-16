import { createClient } from "https://esm.sh/@supabase/supabase-js@2.93.3";
import { handleMedia } from "./handler.ts";
const url = Deno.env.get("SUPABASE_URL")!;
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth,
});
const bucket = admin.storage.from("anniversary-media");
const caller = (token: string) =>
  createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth,
    global: { headers: { Authorization: "Bearer " + token } },
  });
Deno.serve((req) =>
  handleMedia(req, {
    authenticate: async (token) => {
      const { data, error } = await admin.auth.getUser(token);
      return !error && !!data.user;
    },
    authorize: async (token, i) => {
      const { data, error } = await caller(token).rpc("adventure_asset", {
        p_run: i.run,
        p_mode: i.mode,
        p_id: i.id,
        p_upload: i.upload,
      });
      if (error && error.code !== "42501") throw error;
      return error ? null : data;
    },
    sign: async (path, seconds) => {
      const { data, error } = await bucket.createSignedUrl(path, seconds);
      if (error || !data?.signedUrl) throw new Error("Signing failed");
      return data.signedUrl;
    },
    upload: async (path, bytes) => {
      const { error } = await bucket.upload(path, bytes, {
        contentType: "image/jpeg",
        upsert: false,
        cacheControl: "0",
      });
      // A lost upload response may leave the exact verified immutable object.
      // No caller can write it directly. Commit rechecks membership, size and MIME.
      if (
        error && !("statusCode" in error && String(error.statusCode) === "409")
      ) throw error;
    },
    commit: async (token, i) => {
      const { data, error } = await caller(token).rpc(
        "adventure_commit_photo",
        { p_run: i.run, p_mode: i.mode, p_id: i.id },
      );
      if (error && ["42501", "40001", "P0001"].includes(error.code)) {
        return { error: "Refresh photo status" };
      }
      if (error || !data) throw new Error("Commit failed");
      return data;
    },
  })
);
