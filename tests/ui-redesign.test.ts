import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { runCli } from "../src/cli";
import { MexEngine } from "../src/core/engine";
import { DeterministicMockEmbedder } from "../src/vector/embedder";
import { InMemoryVectorStore } from "../src/vector/qdrant";
import {
  executeInitSteps,
  formatNonInteractiveSummary,
  isUnicodeSupported,
  maskSecret,
  sanitizeCollectionName,
  shortenPath,
  validateApiKey,
  validateCollection,
  validateDimensions,
} from "../src/ui";

describe("UI Redesign & Terminal UX", () => {
  test("isUnicodeSupported returns boolean without crashing", () => {
    expect(typeof isUnicodeSupported()).toBe("boolean");
  });

  test("shortenPath handles path boundaries correctly", () => {
    expect(shortenPath("/Users/dev/project", "/Users/dev")).toBe("~/project");
    expect(shortenPath("/Users/dev", "/Users/dev")).toBe("~");
    expect(shortenPath("/Users/dev-other/project", "/Users/dev")).toBe(
      "/Users/dev-other/project"
    );
  });

  test("maskSecret conceals short keys and masks longer keys", () => {
    expect(maskSecret("short-token")).toBe("********");
    expect(maskSecret("123456789012345")).toBe("********");
    expect(maskSecret("sk-proj-1234567890abcdef")).toBe("sk-proj-****cdef");
    expect(maskSecret("")).toBe("not set");
    expect(maskSecret(undefined)).toBe("not set");
  });

  test("sanitizeCollectionName cleans non-alphanumeric chars", () => {
    expect(sanitizeCollectionName("My-Test-App!")).toBe("my_test_app");
    expect(sanitizeCollectionName("123_456")).toBe("123_456");
    expect(sanitizeCollectionName("___")).toBe("mex_knowledge");
  });

  test("validateDimensions handles happy, edge, and sad paths safely without throwing", () => {
    // Happy path: valid integer string
    expect(validateDimensions("1536", 768)).toBeUndefined();
    expect(validateDimensions("768", 768)).toBeUndefined();

    // Edge path: undefined or empty or whitespace (Enter accepts default)
    expect(validateDimensions(undefined, 768)).toBeUndefined();
    expect(validateDimensions("", 768)).toBeUndefined();
    expect(validateDimensions("   ", 768)).toBeUndefined();

    // Sad path: negative, zero, float, non-numeric strings
    expect(validateDimensions("-5", 768)).toContain("positive integer");
    expect(validateDimensions("0", 768)).toContain("positive integer");
    expect(validateDimensions("abc", 768)).toContain("positive integer");
    expect(validateDimensions("12.5", 768)).toContain("positive integer");
    expect(validateDimensions("768px", 768)).toContain("positive integer");
  });

  test("validateCollection handles happy, edge, and sad paths safely without throwing", () => {
    // Happy path: alphanumeric with underscores
    expect(validateCollection("mex_my_app", "mex_default")).toBeUndefined();
    expect(validateCollection("billing_2026", "mex_default")).toBeUndefined();

    // Edge path: undefined or empty string (Enter accepts default)
    expect(validateCollection(undefined, "mex_default")).toBeUndefined();
    expect(validateCollection("", "mex_default")).toBeUndefined();
    expect(validateCollection("   ", "mex_default")).toBeUndefined();

    // Sad path: spaces, hyphens, special symbols
    expect(validateCollection("my app", "mex_default")).toContain("letters, numbers");
    expect(validateCollection("my-app", "mex_default")).toContain("letters, numbers");
    expect(validateCollection("test@!", "mex_default")).toContain("letters, numbers");
  });

  test("validateApiKey handles happy, edge, and sad paths safely", () => {
    // Happy path: entered key
    expect(validateApiKey("sk-proj-test", "openai", false)).toBeUndefined();

    // Edge path: empty/undefined when global key is configured
    expect(validateApiKey(undefined, "openai", true)).toBeUndefined();
    expect(validateApiKey("", "openai", true)).toBeUndefined();
    expect(validateApiKey("   ", "openai", true)).toBeUndefined();

    // Sad path: empty/undefined when NO global key exists
    expect(validateApiKey(undefined, "openai", false)).toContain("API key is required");
    expect(validateApiKey("", "openai", false)).toContain("API key is required");
    expect(validateApiKey("   ", "openai", false)).toContain("API key is required");
  });

  test("formatNonInteractiveSummary formats aligned summary block with next steps", () => {
    const out = formatNonInteractiveSummary({
      projectId: "my-app",
      vaultPath: "/workspace/my-app/.vault",
      collection: "mex_my_app",
      dimensions: 1536,
      provider: "openai",
      model: "text-embedding-3-small",
      harnesses: ["omp", "claude"],
      homeDir: "/workspace",
    });

    expect(out).toContain("Project Initialized Successfully");
    expect(out).toContain("my-app");
    expect(out).toContain("mex_my_app (1536 dims)");
    expect(out).toContain("openai (text-embedding-3-small)");
    expect(out).toContain("omp, claude");
    expect(out).toContain("mx compact");
  });

  test("executeInitSteps runs steps sequentially and formats message", async () => {
    const executed: string[] = [];
    await executeInitSteps(
      [
        {
          name: "Step One",
          run: async () => {
            executed.push("one");
            return "detail-one";
          },
        },
        {
          name: "Step Two",
          run: async () => {
            executed.push("two");
            return "detail-two";
          },
        },
      ],
      false
    );

    expect(executed).toEqual(["one", "two"]);
  });

  test("executeInitSteps propagates error when a step fails", async () => {
    await expect(
      executeInitSteps(
        [
          {
            name: "Failing Step",
            run: async () => {
              throw new Error("Disk full");
            },
          },
        ],
        false
      )
    ).rejects.toThrow("Disk full");
  });

  test("non-interactive mx init throws helpful error when online provider lacks API key", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-key-err-"));
    const engine = new MexEngine({
      cwd: tmpProject,
      projectId: "key-err-app",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    const origKey = process.env.EMBEDDING_API_KEY;
    const origXdg = process.env.XDG_CONFIG_HOME;
    delete process.env.EMBEDDING_API_KEY;
    process.env.XDG_CONFIG_HOME = tmpProject; // empty config home

    try {
      await expect(
        runCli(["init", "-y", "--provider", "openai"], engine)
      ).rejects.toThrow(/Missing required API key for provider "openai"/);
    } finally {
      if (origKey !== undefined) {
        process.env.EMBEDDING_API_KEY = origKey;
      }
      if (origXdg !== undefined) {
        process.env.XDG_CONFIG_HOME = origXdg;
      } else {
        delete process.env.XDG_CONFIG_HOME;
      }
    }
  });
  test("non-interactive mx init accepts explicit flags for provider, model, dims, collection", async () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-flags-app-"));
    const engine = new MexEngine({
      cwd: tmpProject,
      projectId: "flags-app",
      embedder: new DeterministicMockEmbedder(64),
      vectorStore: new InMemoryVectorStore(),
    });

    await runCli(
      [
        "init",
        "-y",
        "--provider",
        "ollama",
        "--model",
        "custom-embed-model",
        "--dims",
        "512",
        "--collection",
        "custom_flags_coll",
      ],
      engine
    );

    const mexJson = JSON.parse(
      fs.readFileSync(path.join(tmpProject, ".vault", "mex.json"), "utf8")
    );
    expect(mexJson.embeddingProvider).toBe("ollama");
    expect(mexJson.embeddingModel).toBe("custom-embed-model");
    expect(mexJson.embeddingDimensions).toBe(512);
    expect(mexJson.qdrantCollection).toBe("custom_flags_coll");
  });
});
