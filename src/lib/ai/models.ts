import "server-only";
import { google } from "@ai-sdk/google";
import type { LanguageModelV4, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { EmbeddingModel, LanguageModel } from "ai";

/**
 * Where model calls go.
 * - "google": straight to the Gemini API with GOOGLE_GENERATIVE_AI_API_KEY (has a free tier).
 * - "gateway": Vercel AI Gateway (any provider; needs credits).
 * - "demo": the scripted offline model.
 */
export type AiProvider = "google" | "gateway" | "demo";

/** Gemini models on the free tier, newest first. Each has its own daily quota. */
export const GEMINI_DEFAULT_MODEL = "google/gemini-3.5-flash-lite";
export const GEMINI_FALLBACK_MODEL = "google/gemini-3.1-flash-lite";
const GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
const GATEWAY_FALLBACK_MODEL = "anthropic/claude-sonnet-5";
const GATEWAY_EMBEDDING_MODEL = "openai/text-embedding-3-small";

/** Must match the vector(1536) column in the database. */
export const EMBEDDING_DIMENSIONS = 1536;

export function isGoogleConfigured() {
  return Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export function isGatewayConfigured() {
  return Boolean(
    process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL,
  );
}

export function aiProvider(): AiProvider {
  if (process.env.MOCK_AI === "1") return "demo";
  // A Google key is an explicit choice, so it wins over the gateway that
  // Vercel makes available to every deployment.
  if (isGoogleConfigured()) return "google";
  if (isGatewayConfigured()) return "gateway";
  return process.env.NODE_ENV === "production" ? "gateway" : "demo";
}

function geminiId(model: string) {
  return model.startsWith("google/") ? model.slice("google/".length) : model;
}

/** The model id that will actually answer, given the model picked in settings. */
export function effectiveModelId(settingsModel: string, provider = aiProvider()) {
  if (provider === "google") {
    return settingsModel.startsWith("google/") ? settingsModel : GEMINI_DEFAULT_MODEL;
  }
  return settingsModel;
}

type StreamResult = Awaited<ReturnType<LanguageModelV4["doStream"]>>;
type StreamPart = StreamResult extends { stream: ReadableStream<infer P> } ? P : never;

/** Parts that mean the model has really started answering. */
const STARTED = new Set(["text-delta", "reasoning-delta", "tool-call", "tool-input-delta", "finish"]);

/**
 * Gemini often reports "high demand" (503) or a rate limit inside the stream,
 * after the request itself succeeded. Read ahead until the model actually
 * starts answering; an error before that counts as a refusal, so the caller
 * can try again elsewhere. Nothing reaches the user until then.
 */
async function startedStream(model: LanguageModelV4, options: Parameters<LanguageModelV4["doStream"]>[0]) {
  const result = await model.doStream(options);
  if (!result || typeof result !== "object" || !("stream" in result)) return result;
  const reader = result.stream.getReader();
  const ahead: StreamPart[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.type === "error") {
      reader.cancel().catch(() => undefined);
      throw value.error;
    }
    ahead.push(value);
    if (STARTED.has(value.type)) break;
  }
  const stream = new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of ahead) controller.enqueue(part);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return { ...result, stream };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Tries `primary`, then (if it was refused before any output: busy, rate
 * limit, quota, unavailable) `primary` once more after a short pause, then
 * `fallback`. With free tiers each model has its own quota, so this roughly
 * doubles the free daily allowance and rides out short "high demand" spikes.
 * If everything fails, the primary's error is the one reported.
 */
export function withFallback(primary: LanguageModelV4, fallback: LanguageModelV4, retryDelayMs = 900): LanguageModelV4 {
  const run = async <T>(call: (model: LanguageModelV4) => PromiseLike<T>, signal?: AbortSignal): Promise<T> => {
    let first: unknown;
    const attempts: [LanguageModelV4, number][] = [
      [primary, 0],
      [primary, retryDelayMs],
      [fallback, 0],
    ];
    for (const [model, wait] of attempts) {
      if (signal?.aborted) break;
      if (wait) await pause(wait);
      try {
        return await call(model);
      } catch (err) {
        first ??= err;
        if (signal?.aborted) break;
      }
    }
    throw first;
  };
  return {
    specificationVersion: primary.specificationVersion,
    provider: primary.provider,
    modelId: primary.modelId,
    supportedUrls: primary.supportedUrls,
    doGenerate: (options) => run((model) => model.doGenerate(options), options.abortSignal),
    doStream: (options) => run((model) => startedStream(model, options), options.abortSignal) as ReturnType<LanguageModelV4["doStream"]>,
  };
}

export interface ChatModelChoice {
  model: LanguageModel;
  /** Shown in message metadata. */
  modelId: string;
  providerOptions?: SharedV4ProviderOptions;
}

export function resolveChatModel(settingsModel: string, provider = aiProvider()): ChatModelChoice {
  const modelId = effectiveModelId(settingsModel, provider);
  if (provider === "google") {
    const primary = google(geminiId(modelId));
    const model =
      modelId === GEMINI_FALLBACK_MODEL
        ? primary
        : withFallback(primary, google(geminiId(GEMINI_FALLBACK_MODEL)));
    return { model, modelId };
  }
  return {
    model: modelId,
    modelId,
    providerOptions:
      modelId === GATEWAY_FALLBACK_MODEL
        ? undefined
        : { gateway: { models: [GATEWAY_FALLBACK_MODEL] } },
  };
}

export function resolveEmbeddingModel(provider = aiProvider()): {
  model: EmbeddingModel;
  providerOptions?: SharedV4ProviderOptions;
} {
  if (provider === "google") {
    return {
      model: google.embedding(GEMINI_EMBEDDING_MODEL),
      providerOptions: { google: { outputDimensionality: EMBEDDING_DIMENSIONS } },
    };
  }
  return { model: process.env.EMBEDDING_MODEL ?? GATEWAY_EMBEDDING_MODEL };
}

/** Turns provider errors into a message a person can act on. */
export function friendlyModelError(err: unknown, provider = aiProvider()): string {
  const text = describeError(err);
  if (provider === "google") {
    if (/PerDay|per day|daily/i.test(text)) {
      return "Today's free Gemini limit is used up. It resets at midnight Pacific time (2 AM in Winnipeg). Your memories are safe; try again then.";
    }
    if (/429|RESOURCE_EXHAUSTED|quota|rate limit|too many requests/i.test(text)) {
      return "That's a lot of messages in a short time for Gemini's free plan. Wait about a minute and try again.";
    }
    if (/API key|API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(text)) {
      return "Google rejected the API key. Check GOOGLE_GENERATIVE_AI_API_KEY in your Vercel project settings.";
    }
    if (/not found|404|not supported/i.test(text)) {
      return "That Gemini model isn't available to your key. Pick another model in Settings.";
    }
    if (/503|UNAVAILABLE|high demand|overloaded/i.test(text)) {
      return "Google's free Gemini models are all busy right now (I tried twice, then the backup model). Send it again in a minute.";
    }
    return "Gemini ran into a problem. Please try again.";
  }
  if (/unauthori[sz]ed|authentication|api key|401|403/i.test(text)) {
    return "The AI Gateway rejected the request. Check AI_GATEWAY_API_KEY (or link the project on Vercel).";
  }
  if (/credit|billing|payment|quota/i.test(text)) {
    return "The AI Gateway account needs credits or a payment method. Or add a free Google Gemini key (GOOGLE_GENERATIVE_AI_API_KEY).";
  }
  return "The model ran into a problem. Please try again.";
}

function describeError(err: unknown): string {
  if (!err) return "";
  if (typeof err === "string") return err;
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current && depth < 4; depth++) {
    if (current instanceof Error) parts.push(current.message);
    const record = current as { statusCode?: number; responseBody?: string; cause?: unknown; errors?: unknown[] };
    if (record.statusCode) parts.push(String(record.statusCode));
    if (typeof record.responseBody === "string") parts.push(record.responseBody);
    if (Array.isArray(record.errors)) parts.push(...record.errors.map((e) => describeError(e)));
    current = record.cause;
  }
  return parts.join(" ");
}
