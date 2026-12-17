import { createClient } from "https://esm.sh/@supabase/supabase-js@2.93.3";
import { adventureObjectAbsent, missingObject } from "../missing.ts";
const body = {
  message: "Object not found",
  code: "NoSuchKey",
  statusCode: "404",
};
const wrapped = (status: number, data: unknown = body) => ({
  originalError: new Response(JSON.stringify(data), { status }),
});
Deno.test("recognizes the wrapped binary-download miss and explicit Storage errors", async () => {
  for (
    const v of [wrapped(400), wrapped(404), { statusCode: "NoSuchKey" }, {
      statusCode: "404",
      message: "Object not found",
    }]
  ) if (!await missingObject(v)) throw Error("lost miss");
});
Deno.test("ambiguous errors and access failures cannot acknowledge removal", async () => {
  for (
    const v of [
      null,
      undefined,
      {},
      new Error("Network"),
      { originalError: new Response("html", { status: 400 }) },
      wrapped(200),
      wrapped(401),
      wrapped(403),
      wrapped(429),
      wrapped(500),
      wrapped(400, { ...body, code: "NoSuchBucket" }),
      wrapped(404, { ...body, statusCode: 403 }),
      wrapped(400, { ...body, statusCode: ["404"] }),
      wrapped(400, { ...body, message: ["Object not found"] }),
      { ...wrapped(400), statusCode: "403" },
      { statusCode: "404", code: "NoSuchBucket", message: "Object not found" },
      wrapped(400, { message: "Object not found" }),
      { status: 403, statusCode: "NoSuchKey" },
      { statusCode: 400, message: "Bad request" },
    ]
  ) if (await missingObject(v)) throw Error("false absence");
});

Deno.test("private removal requires a catalog miss and a confirmed binary download miss", async () => {
  const path = "a/12345678-abcd-4000-9000-123456789abc";
  let absent = false;
  let cancelled = false;
  const reads: string[] = [];
  const responses = [
    new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
    ),
    Response.json(body, { status: 403 }),
    Response.json(body, { status: 400 }),
  ];
  // Run the pinned SDK, including its binary error wrapper, without any network I/O.
  const admin = createClient("https://example.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(
          input instanceof Request ? input.url : String(input),
        );
        if (url.pathname === "/rest/v1/rpc/adventure_object_absent") {
          if (JSON.parse(String(init?.body)).p_path !== path) {
            throw Error("wrong catalog key");
          }
          return Response.json(absent);
        }
        reads.push(url.pathname + url.search);
        return responses.shift()!;
      },
    },
  });

  if (await adventureObjectAbsent(admin, path) || reads.length) {
    throw Error("catalog entry ignored");
  }
  absent = true;
  if (await adventureObjectAbsent(admin, path) || !cancelled) {
    throw Error("cache hit accepted");
  }
  if (await adventureObjectAbsent(admin, path)) throw Error("denial accepted");
  if (!await adventureObjectAbsent(admin, path)) {
    throw Error("SDK miss unrecognized");
  }
  if (
    reads.length !== 3 ||
    reads.some((url) => url !== "/storage/v1/object/anniversary-media/" + path)
  ) {
    throw Error("expected ordinary private downloads");
  }
});
