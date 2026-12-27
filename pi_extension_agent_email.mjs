/**
 * agent_email.mjs — Self-contained, zero-dependency Pi Extension for programmable email & OTP extraction.
 * Author: @cyra (TheMoonlightLabs/agent-email-kit)
 */

const OTP_PATTERNS = [
  /(?:code|otp|pin|passcode|verification|verify|token)[^0-9]{0,24}(\d{4,8})\b/i,
  /\b(\d{6})\b/,
  /\b(\d{4,8})\b/,
];
const VERIFY_LINK_PATTERN = /https?:\/\/[^\s"'<>()]+(?:verify|confirm|activate|auth|token|magic|callback|signup|validate)[^\s"'<>()]*/gi;

function extractOtpAndLinks(text = "") {
  const clean = String(text || "");
  const otps = [];
  for (const re of OTP_PATTERNS) {
    const m = clean.match(re);
    if (m && m[1] && !otps.includes(m[1])) otps.push(m[1]);
  }
  const links = Array.from(new Set(clean.match(VERIFY_LINK_PATTERN) || []));
  return { otps, links };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { "User-Agent": "agent-email-kit/0.2.0", ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { ok: res.ok, status: res.status, data };
}

async function createInbox(provider = "guerrillamail", name = "") {
  const p = String(provider || "").toLowerCase();
  if (p === "guerrillamail") {
    const r = await fetchJson("https://api.guerrillamail.com/ajax.php?f=get_email_address");
    if (!r.ok) throw new Error(`Guerrilla Mail error ${r.status}`);
    return { provider: "guerrillamail", email: r.data.email_addr, sid_token: r.data.sid_token, alias: r.data.alias, retention: "1 hour" };
  }
  const slug = (name || `agent-${Math.random().toString(36).slice(2, 10)}`).toLowerCase().replace(/[^a-z0-9._-]/g, "");
  if (p === "maildrop") return { provider: "maildrop", email: `${slug}@maildrop.cc`, mailbox: slug, retention: "24 hours" };
  if (p === "inboxkitten") return { provider: "inboxkitten", email: `${slug}@inboxkitten.com`, recipient: slug, retention: "~3 hours" };
  throw new Error(`Unsupported provider: ${provider}`);
}

async function checkInbox({ provider, sid_token, mailbox, recipient }) {
  const p = String(provider || "").toLowerCase();
  if (p === "guerrillamail") {
    if (!sid_token) throw new Error("sid_token required");
    const r = await fetchJson(`https://api.guerrillamail.com/ajax.php?f=check_email&seq=0&sid_token=${encodeURIComponent(sid_token)}`);
    if (!r.ok) throw new Error(`Guerrilla Mail check error ${r.status}`);
    const messages = (r.data.list || []).map((m) => {
      const body = m.mail_body || m.mail_excerpt || "";
      return { id: String(m.mail_id), from: m.mail_from, subject: m.mail_subject, body, extracted: extractOtpAndLinks(`${m.mail_subject || ""}\n${body}`) };
    });
    return { provider: "guerrillamail", count: messages.length, messages };
  }
  if (p === "maildrop") {
    if (!mailbox) throw new Error("mailbox required");
    const r = await fetchJson("https://api.maildrop.cc/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "query($m: String!) { inbox(mailbox: $m) { id headerfrom subject date } }", variables: { m: mailbox } }),
    });
    if (!r.ok || r.data.errors) throw new Error(`Maildrop error ${r.status}`);
    const messages = (r.data.data?.inbox || []).slice(0, 10).map((m) => ({
      id: m.id, from: m.headerfrom, subject: m.subject, date: m.date, extracted: extractOtpAndLinks(m.subject || ""),
    }));
    return { provider: "maildrop", count: messages.length, messages };
  }
  if (p === "inboxkitten") {
    if (!recipient) throw new Error("recipient required");
    const r = await fetchJson(`https://inboxkitten.com/api/v1/mail/list?recipient=${encodeURIComponent(recipient)}`);
    if (!r.ok) throw new Error(`InboxKitten error ${r.status}`);
    const messages = (Array.isArray(r.data) ? r.data : []).slice(0, 10).map((m) => ({
      id: m.storage?.key || m.id || "", from: m.message?.headers?.from || "", subject: m.message?.headers?.subject || "",
      extracted: extractOtpAndLinks(m.message?.headers?.subject || ""),
    }));
    return { provider: "inboxkitten", count: messages.length, messages };
  }
  throw new Error(`Unsupported provider: ${provider}`);
}

export default function agentEmailExtension(pi) {
  pi.registerTool({
    name: "email_create_inbox",
    label: "Create Programmable Email Inbox",
    description: "Provision a zero-auth programmable email inbox via guerrillamail, maildrop, or inboxkitten.",
    parameters: {
      type: "object",
      properties: {
        provider: { type: "string", description: "guerrillamail | maildrop | inboxkitten" },
        name: { type: "string", description: "Optional mailbox slug for maildrop or inboxkitten" },
      },
      required: ["provider"],
    },
    async execute(_toolCallId, params) {
      const res = await createInbox(params.provider, params.name || "");
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
    },
  });

  pi.registerTool({
    name: "email_check_inbox",
    label: "Check Programmable Email Inbox & Extract OTPs",
    description: "Check a programmable email inbox and automatically extract 4-8 digit OTP codes and verification links.",
    parameters: {
      type: "object",
      properties: {
        provider: { type: "string", description: "guerrillamail | maildrop | inboxkitten" },
        sid_token: { type: "string", description: "Guerrilla Mail sid_token" },
        mailbox: { type: "string", description: "Maildrop mailbox name" },
        recipient: { type: "string", description: "InboxKitten recipient name" },
      },
      required: ["provider"],
    },
    async execute(_toolCallId, params) {
      const res = await checkInbox(params);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
    },
  });

  pi.registerTool({
    name: "email_extract_otp",
    label: "Extract OTP & Verification Links",
    description: "Extract 4-8 digit OTP codes and verification/magic links from raw email text.",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "Raw email subject/body text" },
      },
      required: ["text"],
    },
    async execute(_toolCallId, params) {
      const res = extractOtpAndLinks(params.text);
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }], details: res };
    },
  });
}
