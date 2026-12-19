import { describe, expect, test } from "bun:test";
import { redactSecrets } from "../src/security/redactor";
import { chunkSessionMarkdown, chunkDecisionRecord } from "../src/vault/chunker";
import { ProviderEmbedder } from "../src/vector/embedder";
import type { SessionFrontmatter } from "../src/types";
import type { DecisionRecord } from "../src/vault/decisions";

describe("Secret Redaction Engine", () => {
  test("redacts API keys and private tokens before embedding or logging", () => {
    const secretText = `
      OpenAI: sk-proj-1234567890abcdef1234567890abcdef
      Anthropic: sk-ant-api03-abcdef1234567890-abcdef1234567890
      GitHub: ghp_1234567890abcdef1234567890abcdef
    `;
    const res = redactSecrets(secretText);
    expect(res.sanitized).not.toContain("sk-proj-");
    expect(res.sanitized).not.toContain("sk-ant-");
    expect(res.sanitized).not.toContain("ghp_");
    expect(res.sanitized).toContain("[REDACTED_API_KEY]");
    expect(res.redactedCount).toBe(3);
  });

  test("redacts Gemini API keys", () => {
    const text = "Gemini key: AIzaSyD-1234567890abcdefGHIJKLMN12345";
    const res = redactSecrets(text);
    expect(res.sanitized).not.toContain("AIzaSyD-");
    expect(res.sanitized).toContain("[REDACTED_API_KEY]");
    expect(res.redactedCount).toBe(1);
    expect(res.secretTypes.some((t) => t.includes("gemini"))).toBe(true);
  });

  test("redacts GitHub fine-grained PAT and other token formats", () => {
    const text = "Token: github_pat_11AAAAAAA01234567890abcdef1234567890abcdef1234567890";
    const res = redactSecrets(text);
    expect(res.sanitized).not.toContain("github_pat_");
    expect(res.sanitized).toContain("[REDACTED_API_KEY]");
    expect(res.redactedCount).toBe(1);
    expect(res.secretTypes.some((t) => t.includes("github"))).toBe(true);
  });

  test("redacts AWS access keys", () => {
    const text = "AWS Key: AKIAIOSFODNN7EXAMPLE and session ASIAIOSFODNN7EXAMPLE";
    const res = redactSecrets(text);
    expect(res.sanitized).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(res.sanitized).not.toContain("ASIAIOSFODNN7EXAMPLE");
    expect(res.sanitized).toContain("[REDACTED_API_KEY]");
    expect(res.redactedCount).toBe(2);
    expect(res.secretTypes.some((t) => t.includes("aws"))).toBe(true);
  });

  test("redacts RSA / EC / OpenSSH private keys", () => {
    const rsaKey = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEowIBAAKCAQEA0Y1...",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const opensshKey = [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAABlwAAAAdzc2gtcn",
      "-----END OPENSSH PRIVATE KEY-----",
    ].join("\n");

    const res = redactSecrets(`Keys:\n${rsaKey}\n${opensshKey}`);
    expect(res.sanitized).not.toContain("MIIEow");
    expect(res.sanitized).not.toContain("b3BlbnNzaC");
    expect(res.sanitized).toContain("[REDACTED_PRIVATE_KEY]");
    expect(res.redactedCount).toBe(2);
    expect(res.secretTypes.some((t) => t.includes("private_key"))).toBe(true);
  });

  test("redacts Bearer tokens", () => {
    const text = "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0";
    const res = redactSecrets(text);
    expect(res.sanitized).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(res.sanitized).toContain("Authorization: Bearer [REDACTED_API_KEY]");
    expect(res.redactedCount).toBe(1);
    expect(res.secretTypes.some((t) => t.includes("bearer"))).toBe(true);
  });

  test("redacts .env credential values while preserving variable names", () => {
    const envText = [
      "NODE_ENV=production",
      "PORT=3000",
      "DB_PASSWORD=super_secret_db_pass_999",
      "API_SECRET=\"top_secret_token_12345\"",
      "export AUTH_TOKEN='jwt_secret_token_abcdef'",
    ].join("\n");

    const res = redactSecrets(envText);
    expect(res.sanitized).toContain("NODE_ENV=production");
    expect(res.sanitized).toContain("PORT=3000");
    expect(res.sanitized).not.toContain("super_secret_db_pass_999");
    expect(res.sanitized).not.toContain("top_secret_token_12345");
    expect(res.sanitized).not.toContain("jwt_secret_token_abcdef");
    expect(res.sanitized).toContain("DB_PASSWORD=[REDACTED_SECRET]");
    expect(res.sanitized).toContain("API_SECRET=\"[REDACTED_SECRET]\"");
    expect(res.sanitized).toContain("AUTH_TOKEN='[REDACTED_SECRET]'");
    expect(res.redactedCount).toBe(3);
    expect(res.secretTypes.some((t) => t.includes("env"))).toBe(true);
  });

  test("respects ignorePatterns to allow whitelisted fixtures or placeholders", () => {
    const text = "Sample: sk-proj-placeholder-not-a-real-secret-1234 and sk-proj-1234567890abcdef1234567890abcdef";
    const res = redactSecrets(text, [/sk-proj-placeholder/]);
    expect(res.sanitized).toContain("sk-proj-placeholder-not-a-real-secret-1234");
    expect(res.sanitized).not.toContain("sk-proj-1234567890abcdef1234567890abcdef");
    expect(res.redactedCount).toBe(1);
  });

  test("chunkSessionMarkdown sanitizes secrets from chunk content and embedText", () => {
    const meta: SessionFrontmatter = {
      project: "mex",
      session_id: "2026-11-08-s10",
      date: "2026-11-08",
      title: "Debug Session",
      tags: ["security"],
      hub: "[[00-INDEX]]",
      prev_session: "none",
    };
    const body = [
      "## Summary",
      "Found leaked credentials in logs:",
      "OpenAI: sk-proj-1234567890abcdef1234567890abcdef",
      "",
      "## Gotchas & Invariants",
      "Database password was DB_PASSWORD=my_prod_password_xyz",
    ].join("\n");

    const chunks = chunkSessionMarkdown(meta, body, ".vault/sessions/s10.md");
    expect(chunks.length).toBeGreaterThan(0);
    for (const chunk of chunks) {
      expect(chunk.content).not.toContain("sk-proj-");
      expect(chunk.content).not.toContain("my_prod_password_xyz");
      expect(chunk.embedText).not.toContain("sk-proj-");
      expect(chunk.embedText).not.toContain("my_prod_password_xyz");
    }
  });

  test("chunkDecisionRecord sanitizes secrets in context, decision, and rationale", () => {
    const decision: DecisionRecord = {
      schema: 1,
      decisionId: "D-999",
      date: "2026-11-08",
      title: "Store credentials",
      sessionId: "2026-11-08-s10",
      status: "active",
      context: "Using API key sk-ant-api03-abcdef1234567890-abcdef1234567890 for auth",
      decision: "Rotate AWS key AKIAIOSFODNN7EXAMPLE",
      rationale: "Password was DB_PASSWORD=leaked_secret_val",
      origin: "agent",
      confidence: 1.0,
      tags: ["security"],
    };

    const chunk = chunkDecisionRecord(decision, {
      model: "nomic-embed-text",
      dimensions: 768,
      projectId: "mex",
    });

    expect(chunk.content).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(chunk.contextualText).not.toContain("sk-ant-");
    expect(chunk.contextualText).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(chunk.contextualText).not.toContain("leaked_secret_val");
    expect(chunk.embedText).not.toContain("sk-ant-");
    expect(chunk.embedText).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(chunk.embedText).not.toContain("leaked_secret_val");
  });

  test("ProviderEmbedder.embedBatch sanitizes secrets before calling embedding API", async () => {
    let capturedBody = "";
    const fakeFetch: typeof fetch = async (_url, init) => {
      capturedBody = (init?.body as string) || "";
      return new Response(
        JSON.stringify({
          data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const embedder = new ProviderEmbedder(
      {
        provider: "openai",
        model: "text-embedding-3-small",
        dimensions: 3,
        apiKey: "sk-mock-embedder-key",
      },
      fakeFetch
    );

    const inputs = [
      "Query with secret: sk-proj-1234567890abcdef1234567890abcdef and DB_PASSWORD=supersecretpass",
    ];

    await embedder.embedBatch(inputs);

    expect(capturedBody).not.toContain("sk-proj-");
    expect(capturedBody).not.toContain("supersecretpass");
    expect(capturedBody).toContain("[REDACTED_API_KEY]");
    expect(capturedBody).toContain("DB_PASSWORD=[REDACTED_SECRET]");
  });
});
