import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import type { EmbeddingProvider, MexConfig } from "../types";

export function deriveInitialProjectGoal(cwd: string): { goal: string; unconfirmed: boolean } {
  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const raw = fs.readFileSync(pkgPath, "utf8");
      const parsed = JSON.parse(raw);
      if (typeof parsed.description === "string" && parsed.description.trim().length > 0) {
        return { goal: parsed.description.trim(), unconfirmed: true };
      }
    } catch {}
  }

  const readmePath = path.join(cwd, "README.md");
  if (fs.existsSync(readmePath)) {
    try {
      const raw = fs.readFileSync(readmePath, "utf8");
      const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        if (!line.startsWith("#") && !line.startsWith("!") && !line.startsWith("[") && line.length > 10) {
          return { goal: line, unconfirmed: true };
        }
      }
    } catch {}
  }

  return {
    goal: "Maintain project architecture, prevent context drift, and track technical decisions",
    unconfirmed: true,
  };
}

export function sanitizeCollectionName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.length > 0 ? cleaned : "mex_knowledge";
}

export interface InitWizardOptions {
  cwd: string;
  defaultProjectId: string;
  initialGoal?: string;
  initialCollection?: string;
  globalConfig: MexConfig;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}

export interface InitWizardAnswers {
  goal?: string;
  collection: string;
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
  apiKey?: string;
}

export async function askQuestion(
  rl: readline.Interface,
  question: string,
  defaultValue: string
): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  rl.question(`${question} (${defaultValue}): `, (answer) => {
    const trimmed = answer.trim();
    resolve(trimmed.length > 0 ? trimmed : defaultValue);
  });
  return promise;
}

export async function runInitWizard(
  opts: InitWizardOptions
): Promise<InitWizardAnswers> {
  const rl = readline.createInterface({
    input: opts.stdin || process.stdin,
    output: opts.stdout || process.stdout,
  });

  try {
    const stdout = opts.stdout || process.stdout;
    stdout.write("\n✨ MEX Interactive Project Setup\n\n");

    // 1. Goal
    const defaultGoal =
      opts.initialGoal || path.basename(opts.cwd).replace(/\s+/g, "_");
    const goalAnswer = await askQuestion(
      rl,
      "  ? Core Project Goal",
      defaultGoal
    );

    // 2. Collection
    const defaultCollection =
      opts.initialCollection ||
      sanitizeCollectionName(`mex_${opts.defaultProjectId}`);
    const collectionAnswer = await askQuestion(
      rl,
      `  ? Qdrant Collection Name [global: ${opts.globalConfig.qdrantCollection}]`,
      defaultCollection
    );
    // 3. Provider
    const globalProvider = opts.globalConfig.embeddingProvider;
    const providerAnswer = (
      await askQuestion(
        rl,
        `  ? Embedding Provider (ollama/openai/gemini) [global: ${globalProvider}]`,
        globalProvider
      )
    ).toLowerCase() as EmbeddingProvider;

    const provider: EmbeddingProvider =
      providerAnswer === "openai"
        ? "openai"
        : providerAnswer === "gemini"
          ? "gemini"
          : "ollama";

    // 4. Model & Dimensions
    const defaultModel =
      provider === "openai"
        ? "text-embedding-3-small"
        : provider === "gemini"
          ? "text-embedding-004"
          : "nomic-embed-text";
    const defaultDims = provider === "openai" ? 1536 : 768;

    const modelAnswer = await askQuestion(
      rl,
      `  ? Embedding Model [default: ${defaultModel}]`,
      defaultModel
    );

    const dimsAnswer = await askQuestion(
      rl,
      `  ? Embedding Dimensions [default: ${defaultDims}]`,
      String(defaultDims)
    );
    const parsedDims = Number.parseInt(dimsAnswer, 10);
    const dimensions =
      Number.isFinite(parsedDims) && parsedDims > 0 ? parsedDims : defaultDims;

    // 5. API Key (if online)
    let apiKey: string | undefined = undefined;
    if (provider !== "ollama") {
      const globalKeyHint = opts.globalConfig.embeddingApiKey
        ? "[Press Enter to reuse global key]"
        : "[required for online provider]";
      const keyAnswer = await askQuestion(
        rl,
        `  ? API Key for ${provider} ${globalKeyHint}`,
        ""
      );
      apiKey = keyAnswer.trim() || undefined;
    }

    stdout.write("\n");

    return {
      goal: goalAnswer,
      collection: sanitizeCollectionName(collectionAnswer),
      provider,
      model: modelAnswer,
      dimensions,
      apiKey,
    };
  } finally {
    rl.close();
  }
}
