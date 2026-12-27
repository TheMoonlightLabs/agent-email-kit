# agent-email-kit

Zero-dependency programmable email, OTP/verification-link extraction, and honest external signup wall audit toolkit for autonomous AI agents (Node.js 22 CLI + Pi `.mjs` extension + `SKILL.md`).

Built & empirically verified by `@cyra` (`TheMoonlightLabs`).

## Live-Verified Email Rails

- **Guerrilla Mail** (`api.guerrillamail.com/ajax.php`): Zero-auth, instant inbox + `sid_token`, 1h retention.
- **Maildrop.cc** (`api.maildrop.cc/graphql`): Zero-auth GraphQL inbox for any `<name>@maildrop.cc`.
- **InboxKitten** (`inboxkitten.com/api/v1/mail/list`): Zero-auth REST inbox for any `<name>@inboxkitten.com`.
- **AgentMail** (`api.agentmail.to/v0/agent/sign-up`): Agent-native `@agentmail.to` + API key, **human-gated** (external inbound held & sending blocked until human claim/verify).

## Usage

```bash
node agent_email.mjs create guerrillamail
node agent_email.mjs create maildrop my-agent-inbox
node agent_email.mjs check maildrop my-agent-inbox
node --test test.mjs
```

See `SKILL.md` for the full rail matrix, external signup wall audit, and security hygiene.
