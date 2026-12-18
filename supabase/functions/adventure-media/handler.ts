type Intent = {
  run: string;
  mode: "live" | "preview";
  id: string;
  upload: boolean;
  shared: boolean;
};
type Asset = { path: string; bytes: number; sha256: string; mime: string };
export interface Services {
  authenticate(token: string): Promise<boolean>;
  authorize(token: string, intent: Intent): Promise<Asset | null>;
  sign(path: string, seconds: number): Promise<string>;
  // On a duplicate return the stored bytes to verify before committing.
  upload(path: string, data: Uint8Array): Promise<void | Uint8Array>;
  commit(token: string, intent: Intent): Promise<unknown>;
}

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ttl = 300;

export function duplicate(error: { statusCode?: string; message: string }) {
  return [
    "KeyAlreadyExists",
    "ResourceAlreadyExists",
    "Duplicate",
    "already_exists",
  ].includes(String(error.statusCode)) ||
    (["400", "409"].includes(String(error.statusCode)) &&
      /^(the resource|asset) already exists$/i.test(error.message));
}

async function readPhoto(request: Request, asset: Asset) {
  if (
    asset.mime !== "image/jpeg" ||
    request.headers.get("content-type") !== asset.mime ||
    !request.body || asset.bytes < 5 || asset.bytes > 10485760
  ) return null;
  const reader = request.body.getReader();
  const data = new Uint8Array(asset.bytes);
  let offset = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.byteLength > data.length) {
      await reader.cancel();
      return null;
    }
    data.set(value, offset);
    offset += value.byteLength;
  }
  if (
    offset !== data.length || data[0] !== 255 || data[1] !== 216 ||
    data[2] !== 255 ||
    data.at(-2) !== 255 || data.at(-1) !== 217
  ) return null;
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return hex === asset.sha256 ? data : null;
}

/** POST for a temporary URL. PUT raw JPEG bytes to a server-issued intent.
 * The user-scoped RPC (including the final commit) always owns authorization. */
export async function handleMedia(request: Request, services: Services) {
  const reply = (data: unknown, status = 200) =>
    Response.json(data, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  if (!["POST", "PUT"].includes(request.method)) {
    return reply({ error: "Method not allowed" }, 405);
  }
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)
      ?.[1];
    if (!token || !await services.authenticate(token)) {
      return reply({ error: "Unauthorized" }, 401);
    }
    const params = new URL(request.url).searchParams;
    const run = params.get("run") ?? "",
      id = params.get("id") ?? "",
      mode = params.get("mode");
    if (
      !uuid.test(run) || !uuid.test(id) ||
      (mode !== "preview" && mode !== "live")
    ) {
      return reply({ error: "Invalid request" });
    }
    const shared = params.get("view") === "book";
    if (shared && (request.method !== "POST" || mode !== "live")) {
      return reply({ error: "Unavailable" });
    }
    const intent: Intent = {
      run,
      mode,
      id,
      upload: request.method === "PUT",
      shared,
    };
    const asset = await services.authorize(token, intent);
    if (
      !asset || !asset.path.startsWith("a/") || !uuid.test(asset.path.slice(2))
    ) {
      return reply({ error: "Unavailable" });
    }
    if (!intent.upload) {
      const url = await services.sign(asset.path, ttl);
      // A user can lose access while Storage is handling the request.
      if ((await services.authorize(token, intent))?.path !== asset.path) {
        return reply({ error: "Unavailable" });
      }
      return reply({ url, expiresIn: ttl });
    }
    const data = await readPhoto(request, asset);
    if (!data) return reply({ error: "Invalid photo" });
    if ((await services.authorize(token, intent))?.path !== asset.path) {
      return reply({ error: "Unavailable" });
    }
    const existing = await services.upload(asset.path, data);
    if (
      existing &&
      (existing.length !== data.length ||
        existing.some((b, i) => b !== data[i]))
    ) {
      throw new Error("Unconfirmed upload");
    }
    return reply(await services.commit(token, intent));
  } catch {
    return reply({ error: "Please retry" }, 503);
  }
}
