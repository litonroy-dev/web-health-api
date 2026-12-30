import { afterEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/config/env.js";
import { generateAiAnalysis } from "../src/modules/ai/ai.client.js";

env.GEMINI_API_KEY = "test-key";
const busy = () => new Response("busy", { status: 503 });
const answer = () =>
  Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "ok", severity: "info" }) }] } }] });
const run = () => generateAiAnalysis("hello", { retryDelayMs: 0 });

afterEach(() => vi.unstubAllGlobals());

describe("gemini client", () => {
  it("falls back to the second model while the first is busy", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValueOnce(answer());
    vi.stubGlobal("fetch", fetch);
    expect((await run()).summary).toBe("ok");
    expect(String(fetch.mock.calls[2]![0])).toContain("gemini-3.5-flash-lite");
  });
  it("gives a readable message when every attempt is busy", async () => {
    const fetch = vi.fn(async () => busy());
    vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toThrow("busy right now");
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it("switches model straight away when the first one times out", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new DOMException("aborted", "TimeoutError")).mockResolvedValueOnce(answer());
    vi.stubGlobal("fetch", fetch);
    expect((await run()).summary).toBe("ok");
    expect(String(fetch.mock.calls[1]![0])).toContain("gemini-3.5-flash-lite");
  });
  it("does not retry other errors", async () => {
    const fetch = vi.fn(async () => new Response("bad key", { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(run()).rejects.toThrow("400");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
