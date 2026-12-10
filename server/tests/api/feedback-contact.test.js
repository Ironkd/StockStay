import { beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { sendSupportEmail } from "../../email.js";

/**
 * "Send feedback" (footer), Settings -> Contact support and the landing contact form all post here.
 * The sender must always be told plainly whether the message went out. (The email module is mocked
 * for API tests; the real delivery rules are in tests/unit/supportEmail.test.js.)
 */

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(() => {
  vi.mocked(sendSupportEmail).mockClear();
  vi.mocked(sendSupportEmail).mockResolvedValue(true);
});

const post = (body) => request(app).post("/api/contact").send(body);

describe("POST /api/contact (feedback)", () => {
  it("passes the sender, name and message to the support email and confirms", async () => {
    const res = await post({ name: "Dana", email: "dana@example.com", message: "Love it" });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Message sent.");
    expect(sendSupportEmail).toHaveBeenCalledWith("dana@example.com", "Dana", "Love it");
  });

  it("asks in plain words when the email or message is missing", async () => {
    const res = await post({ name: "Dana", email: "", message: "Hi" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Please add your email and a message.");
    expect(sendSupportEmail).not.toHaveBeenCalled();
  });

  it("rejects an enormous message with a friendly note instead of sending it", async () => {
    const res = await post({ email: "dana@example.com", message: "x".repeat(5001) });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/a bit long/i);
    expect(sendSupportEmail).not.toHaveBeenCalled();
  });

  it("tells the sender it did NOT go through when email delivery fails (never a false 'sent')", async () => {
    vi.mocked(sendSupportEmail).mockResolvedValue(false);
    const res = await post({ name: "Dana", email: "dana@example.com", message: "Hello" });
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/couldn't send your message/i);
    expect(res.body.message).toMatch(/support@stockstay\.com/);
    expect(res.body.message).not.toMatch(/resend|smtp|api key|env/i);
  });

  it("answers with a friendly error if sending throws", async () => {
    vi.mocked(sendSupportEmail).mockRejectedValue(new Error("boom"));
    const res = await post({ name: "Dana", email: "dana@example.com", message: "Hello" });
    expect(res.status).toBe(500);
    expect(res.body.message).toMatch(/couldn't send your message/i);
    expect(res.body.message).not.toMatch(/boom/);
  });
});
