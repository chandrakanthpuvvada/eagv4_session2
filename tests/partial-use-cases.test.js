import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { recoverPartialUseCases } from "../partial-use-cases.js";
import { compileContextDocument } from "../context-document.js";

const useCase = { title: 'Case with "quotes" and {braces}', pageConcept: "Concept", application: "Application", example: "Example", evidence: "Evidence" };

test("recovers complete cases and preserves an explicit incomplete-response warning", () => {
  const prefix = JSON.stringify({ region: "India", useCases: [useCase, { ...useCase, title: "Second" }], warnings: [] });
  const truncated = `${prefix.slice(0, -2)}{"field":"example","reason":"unfinished`;
  const result = recoverPartialUseCases(truncated);
  assert.deepEqual(result.useCases.map((item) => item.title), [useCase.title, "Second"]);
  assert.match(result.warnings.at(-1).reason, /Only complete, schema-valid use cases/u);
  assert.equal(recoverPartialUseCases(`\`\`\`json\n${truncated}\n\`\`\``).useCases.length, 2);
  const bundle = compileContextDocument({ page: { url: "https://example.com" }, records: [{ role: "assistant", tool: "use-cases", content: truncated }] });
  assert.equal(bundle.analyses["use-cases"].useCases.length, 2);
  assert.match(bundle.analyses["use-cases"].warnings.at(-1).reason, /incomplete/u);
});

test("does not invent incomplete cases or accept malformed complete JSON", () => {
  const full = JSON.stringify({ region: "India", useCases: [useCase], warnings: [] });
  const partialItem = `{"region":"India","useCases":[${JSON.stringify(useCase)},{"title":"unfinished`;
  assert.equal(recoverPartialUseCases(full), null);
  assert.equal(recoverPartialUseCases(partialItem).useCases.length, 1);
  assert.equal(recoverPartialUseCases(`{"region":"India","useCases":[${JSON.stringify(useCase)},?`), null);
  assert.equal(recoverPartialUseCases(`{"useCases":[${JSON.stringify(useCase)}],"warnings":[`), null);
  assert.equal(recoverPartialUseCases("x".repeat(100001)), null);
});

test("cloud providers preserve complete entries when they report an output limit", async () => {
  const previousChrome = globalThis.chrome;
  const previousFetch = globalThis.fetch;
  globalThis.chrome = {
    runtime: { onConnect: { addListener() {} }, onMessage: { addListener() {} } },
    tabs: { onRemoved: { addListener() {} } },
    storage: { local: { get: async () => ({ "wa-settings-v1": { llmBaseUrl: "https://mock.example/v1" } }) } }
  };
  try {
    const result = await build({
      entryPoints: ["background.js"], bundle: true, format: "esm", platform: "browser", write: false,
      plugins: [{ name: "mock-webllm", setup(builder) {
        builder.onResolve({ filter: /^@mlc-ai\/web-llm$/ }, () => ({ path: "mock", namespace: "partial-test" }));
        builder.onLoad({ filter: /.*/, namespace: "partial-test" }, () => ({ contents: "export class ExtensionServiceWorkerMLCEngineHandler {}", loader: "js" }));
        builder.onLoad({ filter: /background\.js$/ }, async (args) => ({ contents: `${await readFile(args.path, "utf8")}\nexport { streamCloudChat };`, loader: "js", resolveDir: process.cwd() }));
      } }]
    });
    const { streamCloudChat } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
    const partial = `{"region":"India","useCases":[${JSON.stringify(useCase)}],"warnings":[{"reason":"unfinished`;
    for (const provider of ["openai", "custom", "anthropic", "google"]) {
      for (const streamed of [false, true]) {
        globalThis.fetch = async () => {
          const full = provider === "anthropic"
            ? { content: [{ type: "text", text: partial }], stop_reason: "max_tokens" }
            : provider === "google"
              ? { candidates: [{ content: { parts: [{ text: partial }] }, finishReason: "MAX_TOKENS" }] }
              : { choices: [{ message: { content: partial }, finish_reason: "length" }] };
          const delta = provider === "anthropic"
            ? { type: "content_block_delta", delta: { type: "text_delta", text: partial } }
            : provider === "google"
              ? { candidates: [{ content: { parts: [{ text: partial }] } }] }
              : { choices: [{ delta: { content: partial } }] };
          const finish = provider === "anthropic"
            ? { type: "message_delta", delta: { stop_reason: "max_tokens" } }
            : provider === "google"
              ? { candidates: [{ finishReason: "MAX_TOKENS" }] }
              : { choices: [{ delta: {}, finish_reason: "length" }] };
          return streamed
            ? new Response(`data: ${JSON.stringify(delta)}\n\ndata: ${JSON.stringify(finish)}\n\n`, { headers: { "content-type": "text/event-stream" } })
            : new Response(JSON.stringify(full), { headers: { "content-type": "application/json" } });
        };
        const answer = JSON.parse(await streamCloudChat({ provider, model: "mock", apiKey: "dummy", messages: [{ role: "system", content: "system" }, { role: "user", content: "question" }], tool: "use-cases", onDelta() {} }));
        assert.equal(answer.useCases[0].title, useCase.title);
        assert.match(answer.warnings.at(-1).reason, /incomplete/u);
      }
    }
  } finally {
    globalThis.chrome = previousChrome;
    globalThis.fetch = previousFetch;
  }
});

test("local model preserves complete entries when it reports an output limit", async () => {
  const partial = `{"region":"India","useCases":[${JSON.stringify(useCase)}],"warnings":[{"reason":"unfinished`;
  globalThis.partialTestEngine = { chat: { completions: { create: async () => (async function* () {
    yield { choices: [{ delta: { content: partial } }] };
    yield { choices: [{ delta: {}, finish_reason: "length" }] };
  })() } } };
  try {
    const result = await build({
      entryPoints: ["llm-client.js"], bundle: true, format: "esm", platform: "browser", write: false,
      plugins: [{ name: "mock-webllm", setup(builder) {
        builder.onResolve({ filter: /^@mlc-ai\/web-llm$/ }, () => ({ path: "mock", namespace: "partial-test" }));
        builder.onLoad({ filter: /.*/, namespace: "partial-test" }, () => ({ contents: "export async function CreateExtensionServiceWorkerMLCEngine() { return globalThis.partialTestEngine; }", loader: "js" }));
      } }]
    });
    const { streamLocalText } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
    const answer = JSON.parse(await streamLocalText({ model: "mock", system: "system", maxTokens: 4096, outputLabel: "use cases" }));
    assert.equal(answer.useCases[0].title, useCase.title);
    assert.match(answer.warnings.at(-1).reason, /incomplete/u);
  } finally {
    delete globalThis.partialTestEngine;
  }
});