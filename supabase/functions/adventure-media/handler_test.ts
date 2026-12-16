import { handleMedia, type Services } from "./handler.ts";
const id = "12345678-abcd-4000-9000-123456789abc";
const photo = new Uint8Array([255, 216, 255, 123, 255, 217]);
const digest = await crypto.subtle.digest("SHA-256", photo);
const asset = {
  path: "a/" + id,
  bytes: photo.length,
  mime: "image/jpeg",
  sha256: Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  ).join(""),
};
function assert(value: unknown) {
  if (!value) throw new Error("Assertion failed");
}
function request(body?: Uint8Array<ArrayBuffer>, token = "ok") {
  return new Request(
    "https://example.test/?mode=preview&run=" + id + "&id=" + id +
      "&path=ignored&ttl=99999",
    {
      method: body ? "PUT" : "POST",
      body,
      headers: {
        authorization: "Bearer " + token,
        "content-type": "image/jpeg",
      },
    },
  );
}
function fixture() {
  const calls: string[] = [];
  const services: Services = {
    authenticate: async (t) => t === "ok",
    authorize: async (_, i) => {
      calls.push(i.upload ? "write" : "read");
      return asset;
    },
    sign: async (p, s) => {
      assert(p === asset.path && s === 300);
      calls.push("sign");
      return "temporary";
    },
    upload: async (p) => {
      assert(p === asset.path);
      calls.push("upload");
    },
    commit: async () => {
      calls.push("commit");
      return { id };
    },
  };
  return { calls, services };
}
Deno.test("valid user gets only a bounded authorized URL and must reauthorize", async () => {
  const { calls, services } = fixture();
  assert(
    (await handleMedia(request(undefined, "bad"), services)).status === 401,
  );
  const response = await handleMedia(request(), services);
  assert(
    (await response.json()).expiresIn === 300 &&
      response.headers.get("cache-control")?.includes("no-store"),
  );
  services.authorize = async () => null;
  assert((await (await handleMedia(request(), services)).json()).error);
  assert(calls.join() === "read,sign");
});
Deno.test("reject mismatched bytes and oversized stream before any privileged upload", async () => {
  const { calls, services } = fixture();
  for (
    const data of [
      photo.slice(0, 4),
      new Uint8Array(7),
      new Uint8Array([255, 216, 255, 1, 255, 217]),
    ]
  ) {
    assert((await (await handleMedia(request(data), services)).json()).error);
  }
  assert(calls.join() === "write,write,write");
  assert(
    (await (await handleMedia(request(photo), services)).json()).id === id,
  );
  assert(calls.slice(-3).join() === "write,upload,commit");
});
Deno.test("authorization and storage errors never expose upstream messages or succeed", async () => {
  const { services } = fixture();
  services.commit = services.sign = async () => {
    throw new Error("private");
  };
  for (const req of [request(), request(photo)]) {
    const result = await handleMedia(req, services);
    assert(result.status === 503 && !(await result.text()).includes("private"));
  }
});
