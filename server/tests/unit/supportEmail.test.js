import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

/**
 * Where feedback emails go, and what happens when nothing can deliver them.
 * Uses the REAL email module (the global test setup replaces it with a mock) and a fake Resend.
 */

const ENV_KEYS = [
  "RESEND_API_KEY",
  "RESEND_FROM_EMAIL",
  "SMTP_HOST",
  "SMTP_USER",
  "SMTP_PASS",
  "SUPPORT_EMAIL",
  "APP_ENV",
  "NODE_ENV",
];

let saved;
const send = vi.fn();

async function loadEmail(env = {}) {
  vi.resetModules();
  for (const k of ENV_KEYS) delete process.env[k];
  Object.assign(process.env, { NODE_ENV: "test", ...env });
  vi.doMock("resend", () => ({
    Resend: class {
      emails = { send };
    },
  }));
  return vi.importActual("../../email.js");
}

beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  send.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

describe("feedback destination", () => {
  it("defaults to support@stockstay.com", async () => {
    const email = await loadEmail();
    expect(email.getSupportEmail()).toBe("support@stockstay.com");
  });

  it("can be pointed somewhere else with SUPPORT_EMAIL", async () => {
    const email = await loadEmail({ SUPPORT_EMAIL: " david@example.com " });
    expect(email.getSupportEmail()).toBe("david@example.com");
  });

  it("falls back to the default when SUPPORT_EMAIL is blank", async () => {
    const email = await loadEmail({ SUPPORT_EMAIL: "   " });
    expect(email.getSupportEmail()).toBe("support@stockstay.com");
  });
});

describe("sendSupportEmail with Resend", () => {
  it("sends to the support address, replies go to the sender", async () => {
    send.mockResolvedValue({ error: null });
    const email = await loadEmail({ RESEND_API_KEY: "test-key", SUPPORT_EMAIL: "david@example.com" });
    const ok = await email.sendSupportEmail("dana@example.com", "Dana", "Please add dark mode");
    expect(ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    const arg = send.mock.calls[0][0];
    expect(arg.to).toEqual(["david@example.com"]);
    expect(arg.replyTo).toBe("dana@example.com");
    expect(arg.subject).toBe("Support: Dana");
    expect(arg.text).toContain("Please add dark mode");
  });

  it("labels messages from staging so they can be told apart in the one inbox", async () => {
    send.mockResolvedValue({ error: null });
    const email = await loadEmail({ RESEND_API_KEY: "test-key", APP_ENV: "staging" });
    await email.sendSupportEmail("dana@example.com", "Dana", "Hi");
    expect(send.mock.calls[0][0].subject).toBe("[staging] Support: Dana");
  });

  it("escapes what the sender typed in the HTML body", async () => {
    send.mockResolvedValue({ error: null });
    const email = await loadEmail({ RESEND_API_KEY: "test-key" });
    await email.sendSupportEmail("dana@example.com", "<b>Dana</b>", "<script>alert(1)</script>");
    const { html } = send.mock.calls[0][0];
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Dana</b>");
  });

  it("reports failure (so the sender sees an error) when Resend rejects the message", async () => {
    send.mockResolvedValue({ error: { message: "domain not verified" } });
    const email = await loadEmail({ RESEND_API_KEY: "test-key" });
    expect(await email.sendSupportEmail("dana@example.com", "Dana", "Hi")).toBe(false);
  });

  it("reports failure when Resend itself throws", async () => {
    send.mockRejectedValue(new Error("network down"));
    const email = await loadEmail({ RESEND_API_KEY: "test-key" });
    expect(await email.sendSupportEmail("dana@example.com", "Dana", "Hi")).toBe(false);
  });
});

describe("sendSupportEmail with no email provider", () => {
  it("on a deployed server reports failure instead of pretending it was sent", async () => {
    const email = await loadEmail({ NODE_ENV: "production" });
    expect(email.isEmailConfigured()).toBe(false);
    expect(await email.sendSupportEmail("dana@example.com", "Dana", "Hi")).toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("NOT delivered"));
    expect(send).not.toHaveBeenCalled();
  });

  it("on a developer machine just logs it and carries on", async () => {
    const email = await loadEmail({ NODE_ENV: "development" });
    expect(await email.sendSupportEmail("dana@example.com", "Dana", "Hi")).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it("counts Resend or complete SMTP settings as configured, but not a half-filled SMTP", async () => {
    expect((await loadEmail({ RESEND_API_KEY: "k" })).isEmailConfigured()).toBe(true);
    expect(
      (await loadEmail({ SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p" })).isEmailConfigured()
    ).toBe(true);
    expect((await loadEmail({ SMTP_HOST: "h" })).isEmailConfigured()).toBe(false);
  });
});
