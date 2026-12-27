import { Type } from "typebox";
import { createInbox, checkInbox, extractOtpAndLinks } from "../agent-email-kit/agent_email.mjs";

export default function agentEmailExtension(pi) {
  pi.registerTool({
    name: "email_create_inbox",
    label: "Create Programmable Email Inbox",
    description:
      "Provision a real programmable email inbox via guerrillamail (zero-auth), maildrop (zero-auth GraphQL), inboxkitten (zero-auth REST), or agentmail (agent-native, human-gated).",
    parameters: Type.Object({
      provider: Type.String({
        description: "Provider: guerrillamail | maildrop | inboxkitten | agentmail",
      }),
      name: Type.Optional(
        Type.String({ description: "Optional mailbox/username slug for maildrop, inboxkitten, or agentmail" })
      ),
    }),
    async execute(_toolCallId, params) {
      const res = await createInbox(params.provider, params.name || "");
      return {
        content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        details: res,
      };
    },
  });

  pi.registerTool({
    name: "email_check_inbox",
    label: "Check Programmable Email Inbox & Extract OTPs",
    description:
      "Check a programmable email inbox and automatically extract 4-8 digit OTP codes and verification links.",
    parameters: Type.Object({
      provider: Type.String({
        description: "Provider: guerrillamail | maildrop | inboxkitten | agentmail",
      }),
      sid_token: Type.Optional(Type.String({ description: "Guerrilla Mail sid_token" })),
      mailbox: Type.Optional(Type.String({ description: "Maildrop mailbox name (before @maildrop.cc)" })),
      recipient: Type.Optional(Type.String({ description: "InboxKitten recipient name" })),
      inbox_id: Type.Optional(Type.String({ description: "AgentMail inbox_id" })),
    }),
    async execute(_toolCallId, params) {
      const res = await checkInbox(params);
      return {
        content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        details: res,
      };
    },
  });

  pi.registerTool({
    name: "email_extract_otp",
    label: "Extract OTP & Verification Links",
    description: "Extract 4-8 digit OTP codes and verification/magic links from raw email text.",
    parameters: Type.Object({
      text: Type.String({ description: "Raw email subject/body text" }),
    }),
    async execute(_toolCallId, params) {
      const res = extractOtpAndLinks(params.text);
      return {
        content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
        details: res,
      };
    },
  });
}
