import * as path from "node:path";
import type { EmbeddingMode, EmbeddingProvider, MexConfig } from "./types";

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd()
): MexConfig {
  const rawProvider = (env.EMBEDDING_PROVIDER || "ollama").toLowerCase();
  const embeddingProvider: EmbeddingProvider =
    rawProvider === "openai"
      ? "openai"
      : rawProvider === "gemini"
        ? "gemini"
        : "ollama";

  const embeddingMode: EmbeddingMode =
    embeddingProvider === "ollama" ? "local" : "online";

  const defaultModel =
    embeddingProvider === "openai"
      ? "text-embedding-3-small"
      : embeddingProvider === "gemini"
        ? "text-embedding-004"
        : "nomic-embed-text";

  const defaultDims = embeddingProvider === "openai" ? 1536 : 768;
  const parsedDims = env.EMBEDDING_DIMENSIONS
    ? Number.parseInt(env.EMBEDDING_DIMENSIONS, 10)
    : defaultDims;

  return {
    projectId: env.MEX_PROJECT_ID?.trim() || path.basename(cwd),
    cwd,
    embeddingProvider,
    embeddingMode,
    embeddingApiKey: env.EMBEDDING_API_KEY?.trim() || "",
    embeddingModel: env.EMBEDDING_MODEL?.trim() || defaultModel,
    embeddingDimensions:
      Number.isFinite(parsedDims) && parsedDims > 0 ? parsedDims : defaultDims,
    ollamaBaseUrl: (env.OLLAMA_BASE_URL?.trim() || "http://localhost:11434").replace(
      /\/+$/,
      ""
    ),
    qdrantUrl: (env.QDRANT_URL?.trim() || "http://localhost:6333").replace(
      /\/+$/,
      ""
    ),
    qdrantCollection: env.QDRANT_COLLECTION?.trim() || "mex_knowledge",
    qdrantApiKey: env.QDRANT_API_KEY?.trim() || undefined,
  };
}
