import { duplicate, handleMedia, type Services } from "./handler.ts";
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
  assert(calls.join() === "read,sign,read");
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

Deno.test("rechecks a revoked run after signing or reading the upload body", async () => {
  for (const req of [request(), request(photo)]) {
    const { calls, services } = fixture();
    let reads = 0;
    services.authorize = async () => ++reads === 1 ? asset : null;
    const result = await (await handleMedia(req, services)).json();
    assert(result.error && !result.url && !result.id);
    assert(!calls.includes("upload") && !calls.includes("commit"));
  }
});

Deno.test("lost upload reply accepts only a matching immutable duplicate", async () => {
  const { calls, services } = fixture();
  services.upload = async () => new Uint8Array([255, 216, 255, 124, 255, 217]);
  assert((await handleMedia(request(photo), services)).status === 503);
  assert(!calls.includes("commit"));
  services.upload = async () => photo.slice();
  assert(
    (await (await handleMedia(request(photo), services)).json()).id === id,
  );
  assert(
    duplicate({ statusCode: "400", message: "The resource already exists" }),
  );
  assert(duplicate({ statusCode: "409", message: "Asset already exists" }));
  assert(duplicate({ statusCode: "KeyAlreadyExists", message: "" }));
  assert(!duplicate({ statusCode: "400", message: "Bad request" }));
});

Deno.test("the shared book only signs live reads and rechecks membership after signing", async () => {
  const { calls, services } = fixture();
  const book = (mode: string, method = "POST") =>
    new Request(
      "https://example.test/?view=book&run=" + id + "&id=" + id + "&mode=" +
        mode,
      { method, headers: { authorization: "Bearer ok" } },
    );
  for (const req of [book("preview"), book("live", "PUT")]) {
    assert((await (await handleMedia(req, services)).json()).error);
  }
  assert(calls.length === 0);
  let revoked = false;
  services.authorize = async (_, i) => {
    assert(i.shared && !i.upload && i.mode === "live");
    calls.push("shared");
    return revoked ? null : asset;
  };
  assert(
    (await (await handleMedia(book("live"), services)).json()).expiresIn ===
      300,
  );
  assert(calls.join() === "shared,sign,shared");
  services.sign = async () => {
    revoked = true;
    return "expired";
  };
  const failed = await (await handleMedia(book("live"), services)).json();
  assert(failed.error && !failed.url);
});
