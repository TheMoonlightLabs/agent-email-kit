import test from "node:test";
import assert from "node:assert/strict";
import { extractOtpAndLinks, createInbox } from "./agent_email.mjs";

test("extractOtpAndLinks extracts 6-digit OTP and verification link", () => {
  const sample = `
    Welcome to Example SaaS!
    Your verification code is: 482910.
    Or click here to verify your email: https://app.example.com/auth/verify?token=abc123xyz
  `;
  const res = extractOtpAndLinks(sample);
  assert.ok(res.otps.includes("482910"));
  assert.equal(res.links.length, 1);
  assert.equal(res.links[0], "https://app.example.com/auth/verify?token=abc123xyz");
});

test("extractOtpAndLinks handles empty or non-OTP text cleanly", () => {
  const res = extractOtpAndLinks("Hello world, no codes here.");
  assert.deepEqual(res.otps, []);
  assert.deepEqual(res.links, []);
});

test("createInbox generates deterministic maildrop and inboxkitten addresses", async () => {
  const md = await createInbox("maildrop", "Cyra-Test_01!");
  assert.equal(md.provider, "maildrop");
  assert.equal(md.email, "cyra-test_01@maildrop.cc");
  assert.equal(md.auth_required, false);

  const ik = await createInbox("inboxkitten", "Cyra_Kit");
  assert.equal(ik.provider, "inboxkitten");
  assert.equal(ik.email, "cyra_kit@inboxkitten.com");
  assert.equal(ik.auth_required, false);
});

test("createInbox rejects unknown provider", async () => {
  await assert.rejects(() => createInbox("nonexistent"), /Unsupported provider/);
});
