import * as p from "@clack/prompts";
import pc from "picocolors";
import type { EmbeddingProvider, MexConfig } from "../types";

export interface InteractiveInitOptions {
  cwd: string;
  defaultProjectId: string;
  initialGoal?: string;
  initialCollection?: string;
  initialProvider?: EmbeddingProvider;
  initialModel?: string;
  initialDimensions?: number;
  initialApiKey?: string;
  globalConfig: MexConfig;
  version?: string;
}

export interface InteractiveInitAnswers {
  goal: string;
  collection: string;
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
  apiKey?: string;
}

function handleCancel(value: unknown): void {
  if (p.isCancel(value)) {
    p.cancel(pc.dim("Setup cancelled."));
    process.exit(1);
  }
}

export function sanitizeCollectionName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "mex_knowledge";
}

export function validateCollection(
  val: string | undefined,
  defaultCollection: string
): string | undefined {
  if (val === undefined) return undefined;
  const trimmed = val.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^[a-zA-Z0-9_]+$/.test(trimmed)) {
    return "Collection name can only contain letters, numbers, and underscores (a-z, 0-9, _)";
  }
  return undefined;
}

export function validateDimensions(
  val: string | undefined,
  defaultDims: number
): string | undefined {
  if (val === undefined) return undefined;
  const trimmed = val.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    return "Dimensions must be a positive integer (e.g. 768, 1536)";
  }
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(n) || n <= 0) {
    return "Dimensions must be a positive integer (e.g. 768, 1536)";
  }
  return undefined;
}

export function validateApiKey(
  val: string | undefined,
  provider: string,
  hasGlobalKey: boolean
): string | undefined {
  const hasValue = typeof val === "string" && val.trim().length > 0;
  if (!hasValue && !hasGlobalKey) {
    return `API key is required for ${provider} unless configured in global config`;
  }
  return undefined;
}
export async function promptInteractiveInit(
  opts: InteractiveInitOptions
): Promise<InteractiveInitAnswers> {
  const version = opts.version || "1.0.0";
  p.intro(
    `${pc.inverse(pc.bold(" mex "))} ${pc.dim(`v${version}`)}\n${pc.dim("│  Local GraphRAG Memory & Context Engine")}`
  );

  // 1. Goal
  let goal = opts.initialGoal;
  if (!goal) {
    const defaultGoal =
      opts.defaultProjectId.replace(/\s+/g, "_") || "Build intelligent application";
    const goalAnswer = await p.text({
      message: "Project goal",
      placeholder: defaultGoal,
      defaultValue: defaultGoal,
    });
    handleCancel(goalAnswer);
    goal = String(goalAnswer).trim() || defaultGoal;
  }

  // 2. Collection
  let collection = opts.initialCollection;
  if (!collection) {
    const defaultCollection = sanitizeCollectionName(`mex_${opts.defaultProjectId}`);
    const collectionAnswer = await p.text({
      message: "Qdrant collection name",
      placeholder: defaultCollection,
      defaultValue: defaultCollection,
      validate(val) {
        return validateCollection(val, defaultCollection);
      },
    });
    handleCancel(collectionAnswer);
    collection = sanitizeCollectionName(String(collectionAnswer).trim() || defaultCollection);
  } else {
    collection = sanitizeCollectionName(collection);
  }

  // 3. Provider
  let provider = opts.initialProvider;
  if (!provider) {
    const globalProvider = opts.globalConfig.embeddingProvider || "ollama";
    const providerAnswer = await p.select({
      message: "Embedding provider",
      initialValue: globalProvider,
      options: [
        {
          value: "ollama",
          label: "ollama",
          hint:
            "Local / 100% offline & free (768 dims)" +
            (globalProvider === "ollama" ? " — active in global config" : ""),
        },
        {
          value: "openai",
          label: "openai",
          hint:
            "Cloud API (recommended - 1536 dims)" +
            (globalProvider === "openai" ? " — active in global config" : ""),
        },
        {
          value: "gemini",
          label: "gemini",
          hint:
            "Cloud API (low-cost cloud - 768 dims)" +
            (globalProvider === "gemini" ? " — active in global config" : ""),
        },
      ],
    });
    handleCancel(providerAnswer);
    provider = providerAnswer as EmbeddingProvider;
  }

  // Compute provider-dependent defaults
  const defaultModel =
    provider === "openai"
      ? "text-embedding-3-small"
      : provider === "gemini"
        ? "text-embedding-004"
        : "nomic-embed-text";
  const defaultDims = provider === "openai" ? 1536 : 768;

  // 4. Model
  let model = opts.initialModel;
  if (!model) {
    const modelAnswer = await p.text({
      message: "Embedding model",
      placeholder: defaultModel,
      defaultValue: defaultModel,
    });
    handleCancel(modelAnswer);
    model = String(modelAnswer).trim() || defaultModel;
  }

  // 5. Dimensions
  let dimensions = opts.initialDimensions;
  if (!dimensions) {
    const dimsAnswer = await p.text({
      message: "Embedding dimensions",
      placeholder: String(defaultDims),
      defaultValue: String(defaultDims),
      validate(val) {
        return validateDimensions(val, defaultDims);
      },
    });
    handleCancel(dimsAnswer);
    const parsed = Number.parseInt(String(dimsAnswer).trim() || String(defaultDims), 10);
    dimensions = Number.isFinite(parsed) && parsed > 0 ? parsed : defaultDims;
  }

  // 6. API Key (if online provider)
  let apiKey = opts.initialApiKey;
  if (provider !== "ollama" && !apiKey) {
    const hasGlobalKey = Boolean(opts.globalConfig.embeddingApiKey?.trim());
    const hint = hasGlobalKey ? pc.dim("(Enter to reuse global key)") : "";
    const keyAnswer = await p.password({
      message: `API key for ${provider} ${hint}`.trim(),
      mask: "•",
      validate(val) {
        return validateApiKey(val, provider, hasGlobalKey);
      },
    });
    handleCancel(keyAnswer);
    const entered = String(keyAnswer || "").trim();
    apiKey = entered || (hasGlobalKey ? opts.globalConfig.embeddingApiKey : undefined);
  }

  return {
    goal,
    collection,
    provider,
    model,
    dimensions,
    apiKey,
  };
}
