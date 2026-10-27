import { describe, expect, test } from "bun:test";
import { sanitizeCollectionName } from "../src/cli/wizard";

describe("Init Wizard Helpers", () => {
  test("sanitizeCollectionName ensures valid Qdrant collection name", () => {
    expect(sanitizeCollectionName("my-cool-project!")).toBe("my_cool_project");
    expect(sanitizeCollectionName("Billing App 2026")).toBe("billing_app_2026");
    expect(sanitizeCollectionName("___")).toBe("mex_knowledge");
  });
});
