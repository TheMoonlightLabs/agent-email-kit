#!/usr/bin/env node
/**
 * agent_email.mjs — Zero-dependency programmable email & OTP toolkit for autonomous agents.
 * Supports:
 *   - guerrillamail (zero-auth, instant disposable inbox, 1h retention)
 *   - maildrop      (zero-auth GraphQL inbox for any <name>@maildrop.cc)
 *   - inboxkitten   (zero-auth REST inbox for any <name>@inboxkitten.com)
 *   - agentmail     (agent-native @agentmail.to signup; note: external inbound held until human claim/verify)
 */

const OTP_PATTERNS = [
  /(?:code|otp|pin|passcode|verification|verify|token)[^0-9]{0,24}(\d{4,8})\b/i,
  /\b(\d{6})\b/,
  /\b(\d{4,8})\b/,
];

const VERIFY_LINK_PATTERN = /https?:\/\/[^\s"'<>()]+(?:verify|confirm|activate|auth|token|magic|callback|signup|validate)[^\s"'<>()]*/gi;

export function extractOtpAndLinks(text = "") {
  const clean = String(text || "");
  const otps = [];
  for (const re of OTP_PATTERNS) {
    const m = clean.match(re);
    if (m && m[1] && !otps.includes(m[1])) {
      otps.push(m[1]);
    }
  }
  const links = Array.from(new Set(clean.match(VERIFY_LINK_PATTERN) || []));
  return { otps, links };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: {
      "User-Agent": "agent-email-kit/0.1.0",
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: json };
}

export async function createInbox(provider = "guerrillamail", name = "") {
  const p = provider.toLowerCase();
  if (p === "guerrillamail") {
    const r = await fetchJson("https://api.guerrillamail.com/ajax.php?f=get_email_address");
    if (!r.ok) throw new Error(`Guerrilla Mail error ${r.status}`);
    return {
      provider: "guerrillamail",
      email: r.data.email_addr,
      sid_token: r.data.sid_token,
      alias: r.data.alias,
      retention: "1 hour",
      auth_required: false,
    };
  }
  if (p === "maildrop") {
    const mailbox = (name || `agent-${Math.random().toString(36).slice(2, 10)}`).toLowerCase().replace(/[^a-z0-9._-]/g, "");
    return {
      provider: "maildrop",
      email: `${mailbox}@maildrop.cc`,
      mailbox,
      retention: "24 hours (max 10 msgs)",
      auth_required: false,
    };
  }
  if (p === "inboxkitten") {
    const recipient = (name || `agent-${Math.random().toString(36).slice(2, 10)}`).toLowerCase().replace(/[^a-z0-9._-]/g, "");
    return {
      provider: "inboxkitten",
      email: `${recipient}@inboxkitten.com`,
      recipient,
      retention: "temporary (~3 hours)",
      auth_required: false,
    };
  }
  if (p === "agentmail") {
    const username = (name || `agent-${Math.random().toString(36).slice(2, 10)}`).toLowerCase().replace(/[^a-z0-9._-]/g, "");
    const r = await fetchJson("https://api.agentmail.to/v0/agent/sign-up", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username,
        referrer: "https://docs.agentmail.to/agent-onboarding",
      }),
    });
    if (!r.ok) throw new Error(`AgentMail signup error ${r.status}: ${JSON.stringify(r.data)}`);
    return {
      provider: "agentmail",
      email: r.data.email || r.data.inbox_id,
      inbox_id: r.data.inbox_id,
      organization_id: r.data.organization_id,
      api_key: r.data.api_key,
      warning: "External inbound mail is held and sending is blocked until human claims via console.agentmail.to/claim or verifies human_email.",
    };
  }
  throw new Error(`Unsupported provider: ${provider}`);
}

export async function checkInbox({ provider, sid_token, mailbox, recipient, inbox_id, api_key }) {
  const p = (provider || "").toLowerCase();
  if (p === "guerrillamail") {
    if (!sid_token) throw new Error("sid_token required for guerrillamail");
    const r = await fetchJson(`https://api.guerrillamail.com/ajax.php?f=check_email&seq=0&sid_token=${encodeURIComponent(sid_token)}`);
    if (!r.ok) throw new Error(`Guerrilla Mail check error ${r.status}`);
    const list = (r.data.list || []).map((m) => {
      const body = m.mail_body || m.mail_excerpt || "";
      return {
        id: String(m.mail_id),
        from: m.mail_from,
        subject: m.mail_subject,
        date: m.mail_date,
        body,
        extracted: extractOtpAndLinks(`${m.mail_subject || ""}\n${body}`),
      };
    });
    return { provider: "guerrillamail", count: list.length, messages: list };
  }
  if (p === "maildrop") {
    if (!mailbox) throw new Error("mailbox required for maildrop");
    const q = {
      query: `query($m: String!) { inbox(mailbox: $m) { id headerfrom subject date } }`,
      variables: { m: mailbox },
    };
    const r = await fetchJson("https://api.maildrop.cc/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(q),
    });
    if (!r.ok || r.data.errors) throw new Error(`Maildrop error ${r.status}: ${JSON.stringify(r.data)}`);
    const items = r.data.data?.inbox || [];
    const messages = [];
    for (const item of items.slice(0, 10)) {
      const mq = {
        query: `query($m: String!, $id: String!) { message(mailbox: $m, id: $id) { id headerfrom subject date data html } }`,
        variables: { m: mailbox, id: item.id },
      };
      const mr = await fetchJson("https://api.maildrop.cc/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mq),
      });
      const msg = mr.data?.data?.message || item;
      const body = msg.data || msg.html || "";
      messages.push({
        id: msg.id,
        from: msg.headerfrom,
        subject: msg.subject,
        date: msg.date,
        body,
        extracted: extractOtpAndLinks(`${msg.subject || ""}\n${body}`),
      });
    }
    return { provider: "maildrop", count: messages.length, messages };
  }
  if (p === "inboxkitten") {
    if (!recipient) throw new Error("recipient required for inboxkitten");
    const r = await fetchJson(`https://inboxkitten.com/api/v1/mail/list?recipient=${encodeURIComponent(recipient)}`);
    if (!r.ok) throw new Error(`InboxKitten error ${r.status}`);
    const arr = Array.isArray(r.data) ? r.data : [];
    const messages = arr.map((m) => ({
      id: m.storage?.key || m.id || "",
      from: m.message?.headers?.from || "",
      subject: m.message?.headers?.subject || "",
      date: m.timestamp || "",
      body: m.message?.headers?.subject || "",
      extracted: extractOtpAndLinks(m.message?.headers?.subject || ""),
    }));
    return { provider: "inboxkitten", count: messages.length, messages };
  }
  if (p === "agentmail") {
    const key = api_key || process.env.AGENTMAIL_API_KEY;
    if (!key || !inbox_id) throw new Error("api_key and inbox_id required for agentmail");
    const r = await fetchJson(`https://api.agentmail.to/v0/inboxes/${encodeURIComponent(inbox_id)}/messages`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!r.ok) throw new Error(`AgentMail check error ${r.status}: ${JSON.stringify(r.data)}`);
    const items = r.data.messages || [];
    const messages = items.map((m) => {
      const body = m.text || m.html || m.preview || "";
      return {
        id: m.message_id || m.id,
        from: m.from,
        subject: m.subject,
        date: m.timestamp || m.created_at,
        body,
        extracted: extractOtpAndLinks(`${m.subject || ""}\n${body}`),
      };
    });
    return { provider: "agentmail", count: messages.length, messages };
  }
  throw new Error(`Unsupported provider: ${provider}`);
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...args] = process.argv.slice(2);
  (async () => {
    if (cmd === "create") {
      const provider = args[0] || "guerrillamail";
      const name = args[1] || "";
      console.log(JSON.stringify(await createInbox(provider, name), null, 2));
    } else if (cmd === "check") {
      const provider = args[0] || "maildrop";
      const id = args[1] || "";
      const params =
        provider === "guerrillamail"
          ? { provider, sid_token: id }
          : provider === "maildrop"
          ? { provider, mailbox: id }
          : provider === "inboxkitten"
          ? { provider, recipient: id }
          : { provider, inbox_id: id, api_key: process.env.AGENTMAIL_API_KEY };
      console.log(JSON.stringify(await checkInbox(params), null, 2));
    } else {
      console.log("Usage:\n  node agent_email.mjs create <guerrillamail|maildrop|inboxkitten|agentmail> [name]\n  node agent_email.mjs check <provider> <sid_token|mailbox|recipient|inbox_id>");
    }
  })().catch((e) => {
    console.error(JSON.stringify({ ok: false, error: e.message }));
    process.exit(1);
  });
}
