import { afterEach, describe, expect, it, vi } from "vitest";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import {
  GEMINI_DEFAULT_MODEL,
  aiProvider,
  effectiveModelId,
  friendlyModelError,
  withFallback,
} from "@/lib/ai/models";

function fakeModel(id: string, impl: () => Promise<unknown>): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "fake",
    modelId: id,
    supportedUrls: {},
    doGenerate: vi.fn(impl) as unknown as LanguageModelV4["doGenerate"],
    doStream: vi.fn(impl) as unknown as LanguageModelV4["doStream"],
  };
}

const options = {} as Parameters<LanguageModelV4["doStream"]>[0];

describe("aiProvider", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses demo mode when MOCK_AI=1, even with a Google key", () => {
    vi.stubEnv("MOCK_AI", "1");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "k");
    expect(aiProvider()).toBe("demo");
  });

  it("prefers a Google key over the Vercel gateway", () => {
    vi.stubEnv("MOCK_AI", "");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "k");
    expect(aiProvider()).toBe("google");
  });

  it("uses the gateway on Vercel without a Google key", () => {
    vi.stubEnv("MOCK_AI", "");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "");
    expect(aiProvider()).toBe("gateway");
  });
});

describe("effectiveModelId", () => {
  it("maps non-Gemini models to the default Gemini model on Google", () => {
    expect(effectiveModelId("anthropic/claude-sonnet-5.5", "google")).toBe(GEMINI_DEFAULT_MODEL);
    expect(effectiveModelId("google/gemini-3.8-flash", "google")).toBe("google/gemini-3.8-flash");
  });

  it("leaves gateway models alone", () => {
    expect(effectiveModelId("anthropic/claude-sonnet-5.5", "gateway")).toBe("anthropic/claude-sonnet-5.5");
  });
});

describe("withFallback", () => {
  it("uses the primary when it works", async () => {
    const primary = fakeModel("a", async () => "from a");
    const fallback = fakeModel("b", async () => "from b");
    await expect(withFallback(primary, fallback).doStream(options)).resolves.toBe("from a");
    expect(fallback.doStream).not.toHaveBeenCalled();
  });

  it("falls back when the primary is refused", async () => {
    const primary = fakeModel("a", async () => {
      throw new Error("429 RESOURCE_EXHAUSTED");
    });
    const fallback = fakeModel("b", async () => "from b");
    await expect(withFallback(primary, fallback, 1).doStream(options)).resolves.toBe("from b");
  });

  it("falls back when the primary's stream fails before any output", async () => {
    const busy = { type: "UNAVAILABLE", statusCode: 503, message: "This model is currently experiencing high demand." };
    const erroring = () =>
      Promise.resolve({
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "error", error: busy });
            c.close();
          },
        }),
      });
    const primary = fakeModel("a", erroring);
    const fallback = fakeModel("b", async () => ({
      stream: new ReadableStream({
        start(c) {
          c.enqueue({ type: "stream-start", warnings: [] });
          c.enqueue({ type: "text-delta", id: "1", delta: "hi" });
          c.enqueue({ type: "finish" });
          c.close();
        },
      }),
    }));
    const result = (await withFallback(primary, fallback, 1).doStream(options)) as unknown as { stream: ReadableStream<{ type: string }> };
    const types: string[] = [];
    const reader = result.stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      types.push(value.type);
    }
    expect(primary.doStream).toHaveBeenCalledTimes(2);
    expect(types).toEqual(["stream-start", "text-delta", "finish"]);
  });

  it("reports the primary's error when both fail", async () => {
    const primary = fakeModel("a", async () => {
      throw new Error("primary quota");
    });
    const fallback = fakeModel("b", async () => {
      throw new Error("fallback missing");
    });
    await expect(withFallback(primary, fallback, 1).doGenerate(options)).rejects.toThrow("primary quota");
  });
});

describe("friendlyModelError", () => {
  it("explains the Gemini daily limit", () => {
    const err = Object.assign(new Error("Quota exceeded"), {
      statusCode: 429,
      responseBody: '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}',
    });
    expect(friendlyModelError(err, "google")).toMatch(/Today's free Gemini limit/);
  });

  it("explains the per-minute limit", () => {
    const err = Object.assign(new Error("Too Many Requests"), { statusCode: 429 });
    expect(friendlyModelError(err, "google")).toMatch(/Wait about a minute/);
  });

  it("finds the cause of wrapped errors", () => {
    const err = new Error("Failed after 3 attempts", {
      cause: Object.assign(new Error("API key not valid"), { statusCode: 400 }),
    });
    expect(friendlyModelError(err, "google")).toMatch(/rejected the API key/);
  });

  it("points gateway billing errors at the free option", () => {
    expect(friendlyModelError(new Error("insufficient credits"), "gateway")).toMatch(/GOOGLE_GENERATIVE_AI_API_KEY/);
  });
});
