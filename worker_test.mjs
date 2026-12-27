import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

async function req(path, opts = {}) {
  const r = new Request(`https://email-otp-rail.local${path}`, opts);
  const res = await worker.fetch(r);
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

test("GET /health returns 200 and providers", async () => {
  const r = await req("/health");
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.deepEqual(r.json.providers, ["guerrillamail", "maildrop", "inboxkitten"]);
});

test("POST /v1/inbox/create maildrop returns 200", async () => {
  const r = await req("/v1/inbox/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "maildrop", name: "cyra-sla-01" }),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.email, "cyra-sla-01@maildrop.cc");
});

test("POST /v1/otp/extract extracts 6-digit OTP and link", async () => {
  const r = await req("/v1/otp/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "Your OTP code is 918273. Verify: https://app.example.com/verify?t=abc" }),
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.ok(r.json.otps.includes("918273"));
  assert.equal(r.json.links.length, 1);
});

test("Negative paths return 400/404/405 with zero 500s", async () => {
  // Malformed JSON -> 400
  const badJson = await req("/v1/inbox/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  assert.equal(badJson.status, 400);

  // Unknown provider -> 400
  const badProv = await req("/v1/inbox/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "invalid" }),
  });
  assert.equal(badProv.status, 400);

  // Missing sid_token -> 400
  const missingSid = await req("/v1/inbox/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "guerrillamail" }),
  });
  assert.equal(missingSid.status, 400);

  // Wrong method -> 405
  const wrongMethod = await req("/v1/inbox/create", { method: "GET" });
  assert.equal(wrongMethod.status, 405);

  // Unknown route -> 404
  const notFound = await req("/v1/unknown");
  assert.equal(notFound.status, 404);
});
