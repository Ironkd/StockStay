import { afterEach, describe, expect, it, vi } from "vitest";
import { sendContactMessage } from "./contactApi";

const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("sendContactMessage (feedback form)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the trimmed name, email and message to /contact", async () => {
    const fetchMock = reply(200, { message: "Message sent." });
    vi.stubGlobal("fetch", fetchMock);

    await sendContactMessage({ name: "  Dana ", email: " dana@example.com ", message: " Hello \n" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/contact$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      name: "Dana",
      email: "dana@example.com",
      message: "Hello",
    });
  });

  it("passes on the server's plain reason when the message wasn't sent", async () => {
    vi.stubGlobal(
      "fetch",
      reply(503, { message: "We couldn't send your message right now. Please try again in a little while." })
    );
    await expect(
      sendContactMessage({ name: "", email: "dana@example.com", message: "Hi" })
    ).rejects.toThrow("We couldn't send your message right now. Please try again in a little while.");
  });

  it("explains a lost connection in plain words, without URLs or settings", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
    const err = await sendContactMessage({ name: "", email: "dana@example.com", message: "Hi" }).catch(
      (e: Error) => e
    );
    expect(err).toBeInstanceOf(Error);
    const text = (err as Error).message;
    expect(text).toMatch(/check your internet connection/i);
    expect(text).not.toMatch(/VITE_|CORS|Request URL|Failed to fetch/i);
  });
});
