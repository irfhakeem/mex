import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { sanitizeCollectionName } from "../src/cli/wizard";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";

describe("Init Wizard Helpers", () => {
  test("sanitizeCollectionName ensures valid Qdrant collection name", () => {
    expect(sanitizeCollectionName("my-cool-project!")).toBe("my_cool_project");
    expect(sanitizeCollectionName("Billing App 2026")).toBe("billing_app_2026");
    expect(sanitizeCollectionName("___")).toBe("mex_knowledge");
  });

  test("engine.init persists provider, model, dimensions, and apiKey into .vault/mex.json", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-engine-init-opts-"));
    const embedder = new DeterministicMockEmbedder(64);
    const store = new InMemoryVectorStore();
    const engine = new MexEngine({
      cwd: tmpProject,
      projectId: "full-init-app",
      embedder,
      vectorStore: store,
    });

    await engine.init("Full App", undefined, {
      collection: "custom_app_123",
      provider: "openai",
      model: "text-embedding-3-large",
      dimensions: 3072,
      apiKey: "sk-proj-my-key",
    });

    const mexJson = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".vault", "mex.json"), "utf8")
    );
    expect(mexJson.qdrantCollection).toBe("custom_app_123");
    expect(mexJson.embeddingProvider).toBe("openai");
    expect(mexJson.embeddingModel).toBe("text-embedding-3-large");
    expect(mexJson.embeddingDimensions).toBe(3072);
    expect(mexJson.embeddingApiKey).toBe("sk-proj-my-key");
  });
});
