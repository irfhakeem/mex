import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
  EmbeddingMode,
  EmbeddingProvider,
  MexConfig,
  MexConfigFile,
} from "./types";

export function getGlobalConfigPath(
  env: Record<string, string | undefined> = process.env,
  homeDir: string = os.homedir()
): string {
  const configHome =
    env.XDG_CONFIG_HOME?.trim() || path.join(homeDir, ".config");
  const mexPath = path.join(configHome, "mex", "config.json");
  const mxPath = path.join(configHome, "mx", "config.json");
  if (fs.existsSync(mexPath)) {
    return mexPath;
  }
  if (fs.existsSync(mxPath)) {
    return mxPath;
  }
  return mexPath;
}

export function getProjectConfigPath(cwd: string = process.cwd()): string {
  const mexPath = path.join(cwd, ".vault", "mex.json");
  const mxPath = path.join(cwd, ".vault", "mx.json");
  if (fs.existsSync(mexPath)) {
    return mexPath;
  }
  if (fs.existsSync(mxPath)) {
    return mxPath;
  }
  return mexPath;
}

export function readConfigFile(
  filePath: string
): Partial<MexConfigFile> | null {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Partial<MexConfigFile>;
  } catch (err) {
    console.warn(
      `[mex] Warning: Failed to parse config file at ${filePath}:`,
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

function pickString(...values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

function pickNumber(...values: unknown[]): number | undefined {
  for (const v of values) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) {
      return v;
    }
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed.length > 0) {
        const parsed = Number.parseInt(trimmed, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
  }
  return undefined;
}

export interface LoadConfigOptions {
  globalConfigPath?: string;
  projectConfigPath?: string;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd(),
  opts?: LoadConfigOptions
): MexConfig {
  const globalConfig = readConfigFile(
    opts?.globalConfigPath ?? getGlobalConfigPath(env)
  );
  const projectConfig = readConfigFile(
    opts?.projectConfigPath ?? getProjectConfigPath(cwd)
  );

  const rawProvider = (
    pickString(
      env.EMBEDDING_PROVIDER,
      projectConfig?.embeddingProvider,
      globalConfig?.embeddingProvider
    ) || "ollama"
  ).toLowerCase();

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

  const projectModel =
    !projectConfig?.embeddingProvider ||
    projectConfig.embeddingProvider === embeddingProvider
      ? projectConfig?.embeddingModel
      : undefined;

  const globalModel =
    !globalConfig?.embeddingProvider ||
    globalConfig.embeddingProvider === embeddingProvider
      ? globalConfig?.embeddingModel
      : undefined;

  const projectDims =
    !projectConfig?.embeddingProvider ||
    projectConfig.embeddingProvider === embeddingProvider
      ? projectConfig?.embeddingDimensions
      : undefined;

  const globalDims =
    !globalConfig?.embeddingProvider ||
    globalConfig.embeddingProvider === embeddingProvider
      ? globalConfig?.embeddingDimensions
      : undefined;

  const resolvedDims =
    pickNumber(env.EMBEDDING_DIMENSIONS, projectDims, globalDims) ??
    defaultDims;

  const rawOllamaUrl =
    pickString(
      env.OLLAMA_BASE_URL,
      projectConfig?.ollamaBaseUrl,
      globalConfig?.ollamaBaseUrl
    ) || "http://localhost:11434";

  const rawQdrantUrl =
    pickString(
      env.QDRANT_URL,
      projectConfig?.qdrantUrl,
      globalConfig?.qdrantUrl
    ) || "http://localhost:6333";

  return {
    projectId:
      pickString(
        env.MX_PROJECT_ID,
        env.MEX_PROJECT_ID,
        projectConfig?.projectId
      ) || path.basename(cwd),
    cwd,
    embeddingProvider,
    embeddingMode,
    embeddingApiKey:
      pickString(
        env.EMBEDDING_API_KEY,
        projectConfig?.embeddingApiKey,
        globalConfig?.embeddingApiKey
      ) || "",
    embeddingModel:
      pickString(env.EMBEDDING_MODEL, projectModel, globalModel) || defaultModel,
    embeddingDimensions: resolvedDims,
    ollamaBaseUrl: rawOllamaUrl.replace(/\/+$/, ""),
    qdrantUrl: rawQdrantUrl.replace(/\/+$/, ""),
    qdrantCollection:
      pickString(
        env.QDRANT_COLLECTION,
        projectConfig?.qdrantCollection,
        globalConfig?.qdrantCollection
      ) || "mex_knowledge",
    qdrantApiKey: pickString(
      env.QDRANT_API_KEY,
      projectConfig?.qdrantApiKey,
      globalConfig?.qdrantApiKey
    ),
    vectorBackend:
      (pickString(
        env.VECTOR_BACKEND,
        env.VECTOR_STORE,
        projectConfig?.vectorBackend,
        globalConfig?.vectorBackend
      ) as "sqlite" | "qdrant" | undefined) || "sqlite",
  };
}
