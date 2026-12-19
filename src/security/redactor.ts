/**
 * Secret Redaction Engine
 *
 * Detects and masks credentials (API keys, private keys, tokens,
 * bearer tokens, .env values) before chunks are stored or embedded.
 */

export interface RedactionResult {
  sanitized: string;
  redactedCount: number;
  secretTypes: string[];
}

interface RedactionRule {
  type: string;
  placeholder: string;
  execute: (
    input: string,
    ignorePatterns: RegExp[] | undefined,
    onRedact: (type: string) => void
  ) => string;
}

function matchesIgnore(target: string, ignorePatterns?: RegExp[]): boolean {
  if (!ignorePatterns || ignorePatterns.length === 0) return false;
  for (const p of ignorePatterns) {
    p.lastIndex = 0;
    if (p.test(target)) return true;
  }
  return false;
}

const REDACTION_RULES: RedactionRule[] = [
  // 1. Private keys (PEM blocks)
  {
    type: "private_key",
    placeholder: "[REDACTED_PRIVATE_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex =
        /-----BEGIN [A-Z0-9_\s]*(?:PRIVATE KEY|PRIVATE KEY BLOCK)[A-Z0-9_\s]*-----[\s\S]*?-----END [A-Z0-9_\s]*(?:PRIVATE KEY|PRIVATE KEY BLOCK)[A-Z0-9_\s]*-----/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("private_key");
        return "[REDACTED_PRIVATE_KEY]";
      });
    },
  },

  // 2. Anthropic API Keys (sk-ant-...)
  {
    type: "anthropic_api_key",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex = /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,}\b/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("anthropic_api_key");
        return "[REDACTED_API_KEY]";
      });
    },
  },

  // 3. OpenAI API Keys (sk-... but not sk-ant-)
  {
    type: "openai_api_key",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex = /\bsk-(?!ant-)(?:proj-|admin-)?[A-Za-z0-9_-]{20,}\b/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("openai_api_key");
        return "[REDACTED_API_KEY]";
      });
    },
  },

  // 4. Gemini / Google API Keys (AIza...)
  {
    type: "gemini_api_key",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex = /\bAIza[0-9A-Za-z-_]{30,45}\b/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("gemini_api_key");
        return "[REDACTED_API_KEY]";
      });
    },
  },

  // 5. GitHub Tokens (ghp_, github_pat_, gho_, ghu_, ghs_, ghr_)
  {
    type: "github_token",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex =
        /\b(?:gh[pours]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("github_token");
        return "[REDACTED_API_KEY]";
      });
    },
  },

  // 6. AWS Access Key IDs (AKIA..., ASIA..., etc.)
  {
    type: "aws_access_key",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex = /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g;
      return input.replace(regex, (match) => {
        if (matchesIgnore(match, ignorePatterns)) return match;
        onRedact("aws_access_key");
        return "[REDACTED_API_KEY]";
      });
    },
  },

  // 7. Generic Bearer Tokens
  {
    type: "bearer_token",
    placeholder: "[REDACTED_API_KEY]",
    execute: (input, ignorePatterns, onRedact) => {
      const regex = /\b(Bearer\s+)(?!\[REDACTED)([\w\-.~+/]{16,}=*)/gi;
      return input.replace(regex, (match, prefix, token) => {
        if (matchesIgnore(token, ignorePatterns) || matchesIgnore(match, ignorePatterns)) {
          return match;
        }
        onRedact("bearer_token");
        return `${prefix}[REDACTED_API_KEY]`;
      });
    },
  },

  // 8. .env Key-Value Credentials (e.g. DB_PASSWORD=..., API_SECRET=...)
  {
    type: "env_credential",
    placeholder: "[REDACTED_SECRET]",
    execute: (input, ignorePatterns, onRedact) => {
      // 1. Quoted values: KEY="secret"
      const quotedRegex =
        /\b([A-Za-z_][A-Za-z0-9_]*(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD|PWD|AUTH|CREDENTIAL|PRIVATE)[A-Za-z0-9_]*\s*=\s*)(["'])(?!\s*\[REDACTED)(.*?)\2/gi;
      let res = input.replace(quotedRegex, (match, prefix, quote, val) => {
        if (!val.trim() || matchesIgnore(val, ignorePatterns) || matchesIgnore(match, ignorePatterns)) {
          return match;
        }
        onRedact("env_credential");
        return `${prefix}${quote}[REDACTED_SECRET]${quote}`;
      });

      // 2. Unquoted values: KEY=secret_value
      const unquotedRegex =
        /\b([A-Za-z_][A-Za-z0-9_]*(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD|PWD|AUTH|CREDENTIAL|PRIVATE)[A-Za-z0-9_]*\s*=\s*)(?!\s*\[REDACTED)([^"'\s\r\n]+)/gi;
      res = res.replace(unquotedRegex, (match, prefix, val) => {
        if (!val.trim() || matchesIgnore(val, ignorePatterns) || matchesIgnore(match, ignorePatterns)) {
          return match;
        }
        onRedact("env_credential");
        return `${prefix}[REDACTED_SECRET]`;
      });

      return res;
    },
  },
];

/**
 * Redacts secrets from text before storing, embedding, or logging.
 */
export function redactSecrets(
  text: string,
  ignorePatterns?: RegExp[]
): RedactionResult {
  if (typeof text !== "string" || text.length === 0) {
    return {
      sanitized: text || "",
      redactedCount: 0,
      secretTypes: [],
    };
  }

  let sanitized = text;
  let redactedCount = 0;
  const secretTypes: string[] = [];

  const onRedact = (type: string) => {
    redactedCount++;
    if (!secretTypes.includes(type)) {
      secretTypes.push(type);
    }
  };

  for (const rule of REDACTION_RULES) {
    sanitized = rule.execute(sanitized, ignorePatterns, onRedact);
  }

  return {
    sanitized,
    redactedCount,
    secretTypes,
  };
}
