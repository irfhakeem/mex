import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";

describe("loadConfig", () => {
  test("defaults to local ollama provider when EMBEDDING_PROVIDER is omitted or ollama", () => {
    const cfg = loadConfig({}, "/Users/dev/tiny-route");
    expect(cfg.projectId).toBe("tiny-route");
    expect(cfg.embeddingProvider).toBe("ollama");
    expect(cfg.embeddingMode).toBe("local");
    expect(cfg.embeddingModel).toBe("nomic-embed-text");
    expect(cfg.embeddingDimensions).toBe(768);
    expect(cfg.ollamaBaseUrl).toBe("http://localhost:11434");
    expect(cfg.qdrantUrl).toBe("http://localhost:6333");
    expect(cfg.qdrantCollection).toBe("mex_knowledge");
  });

  test("loads online openai and gemini defaults properly", () => {
    const oai = loadConfig(
      { EMBEDDING_PROVIDER: "openai", EMBEDDING_API_KEY: "sk-test" },
      "/Users/dev/tiny-route"
    );
    expect(oai.embeddingProvider).toBe("openai");
    expect(oai.embeddingMode).toBe("online");
    expect(oai.embeddingModel).toBe("text-embedding-3-small");
    expect(oai.embeddingDimensions).toBe(1536);

    const gem = loadConfig(
      { EMBEDDING_PROVIDER: "gemini", EMBEDDING_API_KEY: "gem-key" },
      "/Users/dev/tiny-route"
    );
    expect(gem.embeddingProvider).toBe("gemini");
    expect(gem.embeddingMode).toBe("online");
    expect(gem.embeddingModel).toBe("text-embedding-004");
    expect(gem.embeddingDimensions).toBe(768);
  });
});
