import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  getGlobalConfigPath,
  getProjectConfigPath,
  loadConfig,
  readConfigFile,
} from "../src/config";
describe("loadConfig", () => {
  test("defaults to local ollama provider when EMBEDDING_PROVIDER is omitted or ollama", () => {
    const cfg = loadConfig({}, "/Users/dev/tiny-route", {
      globalConfigPath: "/non-existent/config.json",
    });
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
      "/Users/dev/tiny-route",
      { globalConfigPath: "/non-existent/config.json" }
    );
    expect(oai.embeddingProvider).toBe("openai");
    expect(oai.embeddingMode).toBe("online");
    expect(oai.embeddingModel).toBe("text-embedding-3-small");
    expect(oai.embeddingDimensions).toBe(1536);

    const gem = loadConfig(
      { EMBEDDING_PROVIDER: "gemini", EMBEDDING_API_KEY: "gem-key" },
      "/Users/dev/tiny-route",
      { globalConfigPath: "/non-existent/config.json" }
    );
    expect(gem.embeddingProvider).toBe("gemini");
    expect(gem.embeddingMode).toBe("online");
    expect(gem.embeddingModel).toBe("text-embedding-004");
    expect(gem.embeddingDimensions).toBe(768);
  });
});

describe("Cascading Configuration Loader", () => {
  test("getGlobalConfigPath respects XDG_CONFIG_HOME or defaults to ~/.config/mex/config.json", () => {
    const customXdg = "/tmp/custom-config-home";
    expect(getGlobalConfigPath({ XDG_CONFIG_HOME: customXdg })).toBe(
      path.join(customXdg, "mex", "config.json")
    );
    const defaultPath = getGlobalConfigPath({}, "/tmp/clean-home");
    expect(defaultPath).toBe(path.join("/tmp/clean-home", ".config", "mex", "config.json"));
  });

  test("getGlobalConfigPath prefers ~/.config/mex/config.json over mx path", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-global-"));
    const mxPath = path.join(tmpDir, "mx", "config.json");
    const mexPath = path.join(tmpDir, "mex", "config.json");
    fs.mkdirSync(path.dirname(mxPath), { recursive: true });
    fs.mkdirSync(path.dirname(mexPath), { recursive: true });
    fs.writeFileSync(mxPath, JSON.stringify({ embeddingProvider: "openai" }));
    fs.writeFileSync(mexPath, JSON.stringify({ embeddingProvider: "ollama" }));

    expect(getGlobalConfigPath({ XDG_CONFIG_HOME: tmpDir })).toBe(mexPath);
  });

  test("getGlobalConfigPath falls back to mx path when mex config is absent", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mx-cfg-fallback-"));
    const mxPath = path.join(tmpDir, "mx", "config.json");
    fs.mkdirSync(path.dirname(mxPath), { recursive: true });
    fs.writeFileSync(mxPath, JSON.stringify({ embeddingProvider: "ollama" }));

    expect(getGlobalConfigPath({ XDG_CONFIG_HOME: tmpDir })).toBe(mxPath);
  });

  test("getProjectConfigPath points to <cwd>/.vault/mex.json by default", () => {
    expect(getProjectConfigPath("/workspace/my-app")).toBe(
      path.join("/workspace/my-app", ".vault", "mex.json")
    );
  });

  test("getProjectConfigPath prefers .vault/mex.json over .vault/mx.json", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mex-proj-"));
    const vaultDir = path.join(tmpProject, ".vault");
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.writeFileSync(path.join(vaultDir, "mx.json"), "{}");
    fs.writeFileSync(path.join(vaultDir, "mex.json"), "{}");

    expect(getProjectConfigPath(tmpProject)).toBe(path.join(vaultDir, "mex.json"));
  });

  test("getProjectConfigPath falls back to .vault/mx.json when mex.json is absent", () => {
    const tmpProject = fs.mkdtempSync(path.join(os.tmpdir(), "mx-fallback-proj-"));
    const vaultDir = path.join(tmpProject, ".vault");
    fs.mkdirSync(vaultDir, { recursive: true });
    fs.writeFileSync(path.join(vaultDir, "mx.json"), "{}");

    expect(getProjectConfigPath(tmpProject)).toBe(path.join(vaultDir, "mx.json"));
  });

  test("loads settings from global config file when env is empty", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-global-"));
    const globalPath = path.join(tmpDir, "config.json");
    fs.writeFileSync(
      globalPath,
      JSON.stringify({
        embeddingProvider: "gemini",
        embeddingApiKey: "global-gemini-key",
        embeddingModel: "text-embedding-004",
      }),
      "utf8"
    );

    const cfg = loadConfig({}, "/tmp/project", { globalConfigPath: globalPath });
    expect(cfg.embeddingProvider).toBe("gemini");
    expect(cfg.embeddingMode).toBe("online");
    expect(cfg.embeddingApiKey).toBe("global-gemini-key");
    expect(cfg.embeddingModel).toBe("text-embedding-004");
  });

  test("project config (.vault/mex.json) overrides global config", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-hier-"));
    const globalPath = path.join(tmpDir, "global.json");
    const projectPath = path.join(tmpDir, "project.json");

    fs.writeFileSync(
      globalPath,
      JSON.stringify({
        embeddingProvider: "ollama",
        qdrantCollection: "global_collection",
      }),
      "utf8"
    );

    fs.writeFileSync(
      projectPath,
      JSON.stringify({
        embeddingProvider: "openai",
        embeddingApiKey: "sk-proj-key",
        qdrantCollection: "project_collection",
      }),
      "utf8"
    );

    const cfg = loadConfig({}, "/tmp/project", {
      globalConfigPath: globalPath,
      projectConfigPath: projectPath,
    });
    expect(cfg.embeddingProvider).toBe("openai");
    expect(cfg.embeddingApiKey).toBe("sk-proj-key");
    expect(cfg.qdrantCollection).toBe("project_collection");
  });

  test("environment variables take highest precedence over project and global config", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-env-"));
    const globalPath = path.join(tmpDir, "global.json");
    const projectPath = path.join(tmpDir, "project.json");

    fs.writeFileSync(globalPath, JSON.stringify({ embeddingProvider: "ollama" }), "utf8");
    fs.writeFileSync(projectPath, JSON.stringify({ embeddingProvider: "gemini" }), "utf8");

    const cfg = loadConfig(
      { EMBEDDING_PROVIDER: "openai", EMBEDDING_API_KEY: "sk-env-key" },
      "/tmp/project",
      { globalConfigPath: globalPath, projectConfigPath: projectPath }
    );
    expect(cfg.embeddingProvider).toBe("openai");
    expect(cfg.embeddingApiKey).toBe("sk-env-key");
  });

  test("corrupted JSON in config file fails soft and falls back safely to defaults", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-corrupt-"));
    const corruptPath = path.join(tmpDir, "corrupted.json");
    fs.writeFileSync(corruptPath, "{ invalid json content ...", "utf8");

    const parsed = readConfigFile(corruptPath);
    expect(parsed).toBeNull();

    const cfg = loadConfig({}, "/tmp/project", { globalConfigPath: corruptPath });
    expect(cfg.embeddingProvider).toBe("ollama");
    expect(cfg.embeddingMode).toBe("local");
  });

  test("when provider is switched at higher tier without explicit model, defaults apply instead of mismatched lower-tier model", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-provider-switch-"));
    const globalPath = path.join(tmpDir, "global.json");
    fs.writeFileSync(
      globalPath,
      JSON.stringify({
        embeddingProvider: "ollama",
        embeddingModel: "nomic-embed-text",
        embeddingDimensions: 768,
      }),
      "utf8"
    );

    const cfg = loadConfig(
      { EMBEDDING_PROVIDER: "openai", EMBEDDING_API_KEY: "sk-test" },
      "/tmp/project",
      { globalConfigPath: globalPath }
    );
    expect(cfg.embeddingProvider).toBe("openai");
    expect(cfg.embeddingModel).toBe("text-embedding-3-small");
    expect(cfg.embeddingDimensions).toBe(1536);
  });

  test("whitespace or empty EMBEDDING_DIMENSIONS in env falls back to project/global dimensions", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mex-cfg-dims-fallback-"));
    const globalPath = path.join(tmpDir, "global.json");
    fs.writeFileSync(
      globalPath,
      JSON.stringify({
        embeddingProvider: "ollama",
        embeddingDimensions: 1024,
      }),
      "utf8"
    );

    const cfg = loadConfig(
      { EMBEDDING_DIMENSIONS: "   " },
      "/tmp/project",
      { globalConfigPath: globalPath }
    );
    expect(cfg.embeddingDimensions).toBe(1024);
  });
});
