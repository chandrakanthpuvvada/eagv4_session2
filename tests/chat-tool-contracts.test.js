import test from "node:test";
import assert from "node:assert/strict";
import { getChatGenerationOptions, getChatToolInstruction, normalizeChatHistory, validateChatToolResult } from "../chat-tool-contracts.js";

test("use cases require every schema field and preserve localized instructions", () => {
  const result = {
    region: "India",
    useCases: [{ title: "Payments", pageConcept: "UPI", application: "Transfer", example: "Example", evidence: "Page evidence" }],
    warnings: []
  };
  assert.equal(validateChatToolResult("use-cases", result), true);
  assert.equal(validateChatToolResult("use-cases", { ...result, warnings: undefined }), false);
  assert.equal(validateChatToolResult("use-cases", { ...result, useCases: [{ title: "Incomplete" }] }), false);
  assert.equal(validateChatToolResult("use-cases", { ...result, useCases: [...result.useCases, ...result.useCases, ...result.useCases, ...result.useCases, ...result.useCases, ...result.useCases] }), false);
  assert.match(getChatToolInstruction("use-cases", "custom", "Bengaluru"), /Bengaluru/u);
  assert.match(getChatToolInstruction("use-cases"), /pageConcept/u);
});

test("structured generation settings do not change unrelated chat", () => {
  assert.deepEqual(getChatGenerationOptions("use-cases"), { maxTokens: 4096, temperature: 0.2, outputLabel: "use cases", detectOutputLimit: true });
  assert.deepEqual(getChatGenerationOptions("hypotheses-json"), { maxTokens: 2048, temperature: 0.2, outputLabel: "hypotheses", detectOutputLimit: true });
  assert.deepEqual(getChatGenerationOptions("slides-json"), { maxTokens: 4096, temperature: 0.2, outputLabel: "presentation", detectOutputLimit: true });
  assert.deepEqual(getChatGenerationOptions("references"), { maxTokens: 2048, temperature: 0.2, outputLabel: "reference extractor", detectOutputLimit: true });
  assert.deepEqual(getChatGenerationOptions(""), { maxTokens: 1200, temperature: 0.6, outputLabel: "response", detectOutputLimit: false });
});

test("structured chat history preserves complete responses within bounded storage", () => {
  const content = JSON.stringify({ region: "India", useCases: [{ title: "x".repeat(3000) }], warnings: [] });
  const history = normalizeChatHistory([{ role: "assistant", tool: "use-cases", content }]);
  assert.equal(history[0].content, content);
  assert.equal(history[0].tool, "use-cases");
  const oversized = normalizeChatHistory([{ role: "assistant", tool: "use-cases", content: "x".repeat(16001) }]);
  assert.match(oversized[0].content, /too large to restore/u);
  assert.equal(oversized[0].tool, undefined);
  const many = normalizeChatHistory(Array.from({ length: 8 }, () => ({ role: "assistant", tool: "use-cases", content: "x".repeat(15000) })));
  assert(many.reduce((total, entry) => total + entry.content.length, 0) <= 32000);
});

test("reference extraction requires complete category, item, entity, and warning fields", () => {
  const result = {
    categories: [{ name: "Sources", items: [{ title: "Source", url: "https://example.com", evidence: "Page text" }, { title: "Unknown link", url: null, evidence: "Citation" }] }],
    namedEntities: [{ name: "Example", type: "Organization" }],
    warnings: []
  };
  assert.equal(validateChatToolResult("references", result), true);
  assert.equal(validateChatToolResult("references", { ...result, warnings: undefined }), false);
  assert.equal(validateChatToolResult("references", { ...result, categories: [{ name: "Sources", items: [{ title: "Incomplete" }] }] }), false);
  assert.equal(validateChatToolResult("references", { ...result, namedEntities: [{ name: "Missing type" }] }), false);
  assert.match(getChatToolInstruction("references"), /namedEntities/u);
  assert.match(getChatToolInstruction("references"), /never invent one/u);
});