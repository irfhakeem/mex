import { createHash } from "node:crypto";
import type { EmbedderPort, EmbeddingProvider } from "../types";
import { redactSecrets } from "../security/redactor";

export function formatEmbeddingInput(
  provider: EmbeddingProvider,
  model: string,
  text: string,
  purpose: "document" | "query" = "document"
): string {
  if (model.toLowerCase().includes("nomic")) {
    const prefix =
      purpose === "document" ? "search_document: " : "search_query: ";
    if (text.startsWith(prefix)) {
      return text;
    }
    return `${prefix}${text}`;
  }
  return text;
}

export function computeContentHash(
  model: string,
  version: number,
  text: string
): string {
  return createHash("sha256")
    .update(`${model}:v${version}:${text}`)
    .digest("hex");
}

export interface ProviderEmbedderOptions {
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
  apiKey?: string;
  ollamaBaseUrl?: string;
}

export class ProviderEmbedder implements EmbedderPort {
  readonly dimensions: number;
  readonly model: string;
  readonly provider: EmbeddingProvider;
  private readonly apiKey: string;
  private readonly ollamaBaseUrl: string;
  private readonly fetchFn: typeof fetch;

  constructor(
    opts: ProviderEmbedderOptions,
    fetchFn: typeof fetch = globalThis.fetch
  ) {
    this.provider = opts.provider;
    this.model = opts.model;
    this.dimensions = opts.dimensions;
    this.apiKey = opts.apiKey || "";
    this.ollamaBaseUrl = (
      opts.ollamaBaseUrl || "http://localhost:11434"
    ).replace(/\/+$/, "");
    this.fetchFn = fetchFn;
  }

  async embedBatch(
    texts: string[],
    purpose: "document" | "query" = "document"
  ): Promise<number[][]> {
    if (texts.length === 0) return [];

    const sanitized = texts.map((t) => redactSecrets(t).sanitized);
    const formatted = sanitized.map((t) =>
      formatEmbeddingInput(this.provider, this.model, t, purpose)
    );

    if (this.provider === "ollama") {
      return this.embedOllama(formatted);
    }
    if (this.provider === "gemini") {
      return this.embedGemini(formatted);
    }
    return this.embedOpenAI(formatted);
  }

  private async embedOllama(texts: string[]): Promise<number[][]> {
    const res = await this.fetchFn(`${this.ollamaBaseUrl}/api/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        input: texts,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(
        `ollama embedding failed (HTTP ${res.status}): ${errBody}`
      );
    }

    const json = (await res.json()) as { embeddings: number[][] };
    return json.embeddings;
  }

  private async embedOpenAI(texts: string[]): Promise<number[][]> {
    if (!this.apiKey) {
      throw new Error("openai embedding failed: missing EMBEDDING_API_KEY");
    }

    const res = await this.fetchFn("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: texts,
        dimensions: this.dimensions,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(
        `openai embedding failed (HTTP ${res.status}): ${errBody}`
      );
    }

    const json = (await res.json()) as {
      data: Array<{ index: number; embedding: number[] }>;
    };
    return [...json.data]
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
  }

  private async embedGemini(texts: string[]): Promise<number[][]> {
    if (!this.apiKey) {
      throw new Error("gemini embedding failed: missing EMBEDDING_API_KEY");
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:batchEmbedContents?key=${encodeURIComponent(this.apiKey)}`;
    const requests = texts.map((text) => ({
      model: `models/${this.model}`,
      content: { parts: [{ text }] },
      outputDimensionality: this.dimensions,
    }));

    const res = await this.fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests }),
    });

    if (!res.ok) {
      const errBody = await res.text();
      throw new Error(
        `gemini embedding failed (HTTP ${res.status}): ${errBody}`
      );
    }

    const json = (await res.json()) as {
      embeddings: Array<{ values: number[] }>;
    };
    return json.embeddings.map((e) => e.values);
  }
}

export { ProviderEmbedder as CloudEmbedder };

export class DeterministicMockEmbedder implements EmbedderPort {
  readonly dimensions: number;
  readonly model: string;
  callCount = 0;

  constructor(dimensions: number = 64, model: string = "mock-embedder") {
    this.dimensions = dimensions;
    this.model = model;
  }

  async embedBatch(
    texts: string[],
    _purpose: "document" | "query" = "document"
  ): Promise<number[][]> {
    this.callCount += 1;
    return texts.map((t) => this.encodeText(t));
  }

  private encodeText(text: string): number[] {
    const vec = new Array<number>(this.dimensions).fill(0);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1);

    for (const token of tokens) {
      const digest = createHash("sha256").update(token).digest();
      const idx = digest.readUInt16BE(0) % this.dimensions;
      const sign = (digest[2] & 1) === 0 ? 1 : -1;
      vec[idx] += sign;
    }

    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}
