import { createClient } from "https://esm.sh/@supabase/supabase-js@2.93.3";
import { duplicate, handleMedia } from "./handler.ts";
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
      const db = caller(token);
      const target = { p_run: i.run, p_mode: i.mode, p_id: i.id };
      const { data, error } = i.shared
        ? await db.rpc("adventure_scrapbook_asset", target)
        : await db.rpc("adventure_asset", { ...target, p_upload: i.upload });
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
      if (!error) return;
      if (!duplicate(error)) throw error;
      const prior = await bucket.download(path);
      if (prior.error || !prior.data || prior.data.size !== bytes.length) {
        throw new Error("Cannot verify duplicate");
      }
      return new Uint8Array(await prior.data.arrayBuffer());
    },
    commit: async (token, i) => {
      const { data, error } = await caller(token).rpc(
        "adventure_commit_photo",
        { p_run: i.run, p_mode: i.mode, p_id: i.id },
      );
      if (error?.code === "42501") return { error: "Unavailable" };
      if (error && ["40001", "P0001"].includes(error.code)) {
        return { error: "Refresh photo status" };
      }
      if (error || !data) throw new Error("Commit failed");
      return data;
    },
  })
);
