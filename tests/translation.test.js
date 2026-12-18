import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { getTranslationMaxTokens } from "../chat-tool-contracts.js";

test("translation output budget scales within bounds", () => {
  assert.equal(getTranslationMaxTokens("Short text"), 700);
  assert.equal(getTranslationMaxTokens("a".repeat(2000)), 3000);
  assert.equal(getTranslationMaxTokens("a".repeat(12000)), 4096);
});

test("cloud translation detects provider output limits", async () => {
  const previousChrome = globalThis.chrome;
  const previousFetch = globalThis.fetch;
  let provider = "";
  let truncated = false;
  let requestBody;
  globalThis.chrome = {
    runtime: { onConnect: { addListener() {} }, onMessage: { addListener() {} } },
    tabs: { onRemoved: { addListener() {} } },
    storage: {
      local: { get: async () => ({ "wa-settings-v1": { llmProvider: provider, llmModel: "mock", llmBaseUrl: "https://mock.example/v1" } }) },
      session: { get: async () => ({ "wa-llm-api-key": "dummy" }) }
    }
  };
  try {
    const result = await build({
      entryPoints: ["background.js"], bundle: true, format: "esm", platform: "browser", write: false,
      plugins: [{ name: "mock-webllm", setup(builder) {
        builder.onResolve({ filter: /^@mlc-ai\/web-llm$/ }, () => ({ path: "mock", namespace: "translation-test" }));
        builder.onLoad({ filter: /.*/, namespace: "translation-test" }, () => ({ contents: "export class ExtensionServiceWorkerMLCEngineHandler {}", loader: "js" }));
        builder.onLoad({ filter: /background\.js$/ }, async (args) => ({ contents: `${await readFile(args.path, "utf8")}\nexport { requestCloudLlm };`, loader: "js", resolveDir: process.cwd() }));
      } }]
    });
    const { requestCloudLlm } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
    for (provider of ["openai", "custom", "anthropic", "google"]) {
      globalThis.fetch = async (_url, options) => {
        requestBody = JSON.parse(options.body);
        const payload = provider === "anthropic"
          ? { content: [{ type: "text", text: "Translated" }], stop_reason: truncated ? "max_tokens" : "end_turn" }
          : provider === "google"
            ? { candidates: [{ content: { parts: [{ text: "Translated" }] }, finishReason: truncated ? "MAX_TOKENS" : "STOP" }] }
            : { choices: [{ message: { content: "Translated" }, finish_reason: truncated ? "length" : "stop" }] };
        return new Response(JSON.stringify(payload), { headers: { "content-type": "application/json" } });
      };
      truncated = false;
      assert.equal(await requestCloudLlm({ task: "translate", text: "a".repeat(2000), targetLanguage: "hi" }), "Translated");
      assert.equal(provider === "google" ? requestBody.generationConfig.maxOutputTokens : requestBody.max_tokens, 3000);
      truncated = true;
      await assert.rejects(requestCloudLlm({ task: "translate", text: "a".repeat(2000), targetLanguage: "hi" }), /Translation was cut off/u);
    }
  } finally {
    globalThis.chrome = previousChrome;
    globalThis.fetch = previousFetch;
  }
});

test("local translation rejects truncated output", async () => {
  let maxTokens;
  let truncated = false;
  globalThis.translationTestEngine = { chat: { completions: { create: async (options) => {
    maxTokens = options.max_tokens;
    return { choices: [{ message: { content: "Translated" }, finish_reason: truncated ? "length" : "stop" }] };
  } } } };
  try {
    const result = await build({
      entryPoints: ["llm-client.js"], bundle: true, format: "esm", platform: "browser", write: false,
      plugins: [{ name: "mock-webllm", setup(builder) {
        builder.onResolve({ filter: /^@mlc-ai\/web-llm$/ }, () => ({ path: "mock", namespace: "translation-test" }));
        builder.onLoad({ filter: /.*/, namespace: "translation-test" }, () => ({ contents: "export async function CreateExtensionServiceWorkerMLCEngine() { return globalThis.translationTestEngine; }", loader: "js" }));
      } }]
    });
    const { generateLocalText } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
    const options = { model: "mock", system: "Translate", user: "Sample", maxTokens: 3000, rejectTruncated: true };
    assert.equal(await generateLocalText(options), "Translated");
    assert.equal(maxTokens, 3000);
    truncated = true;
    await assert.rejects(generateLocalText(options), /Translation was cut off/u);
  } finally {
    delete globalThis.translationTestEngine;
  }
});