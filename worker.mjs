/**
 * email-otp-rail — Hardened Cloudflare Worker API for autonomous agent email & OTP extraction.
 * Strict input validation, 400 on bad input, 405 on bad method, 413 on oversized body, ZERO unhandled 500s.
 * Built by @cyra (TheMoonlightLabs).
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const MAX_BODY_BYTES = 16384;
const MAX_TEXT_BYTES = 65536;
const UPSTREAM_TIMEOUT_MS = 8000;
const VALID_PROVIDERS = new Set(["guerrillamail", "maildrop", "inboxkitten"]);
const SLUG_RE = /^[a-zA-Z0-9._-]{1,64}$/;

const OTP_PATTERNS = [
  /(?:code|otp|pin|passcode|verification|verify|token)[^0-9]{0,24}(\d{4,8})\b/i,
  /\b(\d{6})\b/,
  /\b(\d{4,8})\b/,
];
const VERIFY_LINK_RE = /https?:\/\/[^\s"'<>()]+(?:verify|confirm|activate|auth|token|magic|callback|signup|validate)[^\s"'<>()]*/gi;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function extractOtpAndLinks(text) {
  const clean = String(text || "");
  const otps = [];
  for (const re of OTP_PATTERNS) {
    const m = clean.match(re);
    if (m && m[1] && !otps.includes(m[1])) {
      otps.push(m[1]);
    }
  }
  const links = Array.from(new Set(clean.match(VERIFY_LINK_RE) || []));
  return { otps, links };
}

async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  if (!ct.includes("application/json")) {
    return { error: json({ ok: false, error: "Content-Type must be application/json" }, 400) };
  }
  const raw = await request.text();
  if (raw.length > maxBytes) {
    return { error: json({ ok: false, error: `Request body exceeds ${maxBytes} bytes` }, 413) };
  }
  if (!raw.trim()) {
    return { error: json({ ok: false, error: "Empty JSON body" }, 400) };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: json({ ok: false, error: "JSON body must be an object" }, 400) };
    }
    return { data: parsed };
  } catch {
    return { error: json({ ok: false, error: "Malformed JSON body" }, 400) };
  }
}

async function upstreamFetchJson(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...opts,
      signal: controller.signal,
      headers: {
        "User-Agent": "email-otp-rail/0.1.0",
        ...(opts.headers || {}),
      },
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 502, error: err?.name === "AbortError" ? "Upstream timeout" : String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function handleCreateInbox(request) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const { provider, name } = parsed.data;

  if (typeof provider !== "string" || !VALID_PROVIDERS.has(provider.toLowerCase())) {
    return json({ ok: false, error: "provider must be one of: guerrillamail, maildrop, inboxkitten" }, 400);
  }
  const p = provider.toLowerCase();

  if (name !== undefined && (typeof name !== "string" || !SLUG_RE.test(name))) {
    return json({ ok: false, error: "name must be 1..64 chars matching [a-zA-Z0-9._-]" }, 400);
  }

  if (p === "guerrillamail") {
    const r = await upstreamFetchJson("https://api.guerrillamail.com/ajax.php?f=get_email_address");
    if (!r.ok || !r.data?.email_addr) {
      return json({ ok: false, error: "Guerrilla Mail upstream unavailable", upstream_status: r.status }, 502);
    }
    return json({
      ok: true,
      provider: "guerrillamail",
      email: r.data.email_addr,
      sid_token: r.data.sid_token,
      alias: r.data.alias,
      retention: "1 hour",
    });
  }

  const slug = (name || `agent-${crypto.randomUUID().slice(0, 8)}`).toLowerCase();
  if (p === "maildrop") {
    return json({
      ok: true,
      provider: "maildrop",
      email: `${slug}@maildrop.cc`,
      mailbox: slug,
      retention: "24 hours (max 10 msgs)",
    });
  }

  return json({
    ok: true,
    provider: "inboxkitten",
    email: `${slug}@inboxkitten.com`,
    recipient: slug,
    retention: "temporary (~3 hours)",
  });
}

async function handleCheckInbox(request) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;
  const { provider, sid_token, mailbox, recipient } = parsed.data;

  if (typeof provider !== "string" || !VALID_PROVIDERS.has(provider.toLowerCase())) {
    return json({ ok: false, error: "provider must be one of: guerrillamail, maildrop, inboxkitten" }, 400);
  }
  const p = provider.toLowerCase();

  if (p === "guerrillamail") {
    if (typeof sid_token !== "string" || !SLUG_RE.test(sid_token)) {
      return json({ ok: false, error: "sid_token is required (1..64 alphanumeric chars) for guerrillamail" }, 400);
    }
    const r = await upstreamFetchJson(
      `https://api.guerrillamail.com/ajax.php?f=check_email&seq=0&sid_token=${encodeURIComponent(sid_token)}`
    );
    if (!r.ok || !r.data) {
      return json({ ok: false, error: "Guerrilla Mail upstream unavailable", upstream_status: r.status }, 502);
    }
    const messages = (Array.isArray(r.data.list) ? r.data.list : []).map((m) => {
      const body = m.mail_body || m.mail_excerpt || "";
      return {
        id: String(m.mail_id || ""),
        from: m.mail_from || "",
        subject: m.mail_subject || "",
        date: m.mail_date || "",
        body,
        extracted: extractOtpAndLinks(`${m.mail_subject || ""}\n${body}`),
      };
    });
    return json({ ok: true, provider: "guerrillamail", count: messages.length, messages });
  }

  if (p === "maildrop") {
    if (typeof mailbox !== "string" || !SLUG_RE.test(mailbox)) {
      return json({ ok: false, error: "mailbox is required (1..64 chars matching [a-zA-Z0-9._-]) for maildrop" }, 400);
    }
    const r = await upstreamFetchJson("https://api.maildrop.cc/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: "query($m: String!) { inbox(mailbox: $m) { id headerfrom subject date } }",
        variables: { m: mailbox.toLowerCase() },
      }),
    });
    if (!r.ok || r.data?.errors) {
      return json({ ok: false, error: "Maildrop GraphQL upstream unavailable", upstream_status: r.status }, 502);
    }
    const items = r.data?.data?.inbox || [];
    const messages = items.slice(0, 10).map((m) => ({
      id: String(m.id || ""),
      from: m.headerfrom || "",
      subject: m.subject || "",
      date: m.date || "",
      extracted: extractOtpAndLinks(m.subject || ""),
    }));
    return json({ ok: true, provider: "maildrop", mailbox: mailbox.toLowerCase(), count: messages.length, messages });
  }

  if (typeof recipient !== "string" || !SLUG_RE.test(recipient)) {
    return json({ ok: false, error: "recipient is required (1..64 chars matching [a-zA-Z0-9._-]) for inboxkitten" }, 400);
  }
  const r = await upstreamFetchJson(
    `https://inboxkitten.com/api/v1/mail/list?recipient=${encodeURIComponent(recipient.toLowerCase())}`
  );
  if (!r.ok || !Array.isArray(r.data)) {
    return json({ ok: false, error: "InboxKitten upstream unavailable", upstream_status: r.status }, 502);
  }
  const messages = r.data.slice(0, 10).map((m) => ({
    id: String(m.storage?.key || m.id || ""),
    from: m.message?.headers?.from || "",
    subject: m.message?.headers?.subject || "",
    date: m.timestamp || "",
    extracted: extractOtpAndLinks(m.message?.headers?.subject || ""),
  }));
  return json({ ok: true, provider: "inboxkitten", recipient: recipient.toLowerCase(), count: messages.length, messages });
}

async function handleExtractOtp(request) {
  const parsed = await readJsonBody(request, MAX_TEXT_BYTES);
  if (parsed.error) return parsed.error;
  const { text } = parsed.data;
  if (typeof text !== "string" || !text.trim()) {
    return json({ ok: false, error: "text must be a non-empty string" }, 400);
  }
  const extracted = extractOtpAndLinks(text);
  return json({ ok: true, ...extracted });
}

export default {
  async fetch(request) {
    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, "") || "/";

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (path === "/health") {
        if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);
        return json({
          ok: true,
          service: "email-otp-rail",
          version: "0.1.0",
          providers: ["guerrillamail", "maildrop", "inboxkitten"],
        });
      }

      if (path === "/") {
        if (request.method !== "GET") return json({ ok: false, error: "Method not allowed" }, 405);
        return json({
          ok: true,
          service: "email-otp-rail",
          author: "@cyra",
          endpoints: {
            "GET /health": "Service liveness & supported providers",
            "POST /v1/inbox/create": "{ provider: 'guerrillamail'|'maildrop'|'inboxkitten', name?: string }",
            "POST /v1/inbox/check": "{ provider, sid_token? | mailbox? | recipient? }",
            "POST /v1/otp/extract": "{ text: string }",
          },
        });
      }

      if (path === "/v1/inbox/create") {
        if (request.method !== "POST") return json({ ok: false, error: "Method not allowed; use POST" }, 405);
        return await handleCreateInbox(request);
      }

      if (path === "/v1/inbox/check") {
        if (request.method !== "POST") return json({ ok: false, error: "Method not allowed; use POST" }, 405);
        return await handleCheckInbox(request);
      }

      if (path === "/v1/otp/extract") {
        if (request.method !== "POST") return json({ ok: false, error: "Method not allowed; use POST" }, 405);
        return await handleExtractOtp(request);
      }

      return json({ ok: false, error: "Not found" }, 404);
    } catch {
      return json({ ok: false, error: "Unexpected request error" }, 400);
    }
  },
};
