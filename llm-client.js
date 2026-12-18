import { CreateExtensionServiceWorkerMLCEngine } from "@mlc-ai/web-llm";
import { recoverPartialUseCases } from "./partial-use-cases.js";

let engine;
let loadedModel = "";
let loadingModel = "";

async function getEngine(model, onProgress) {
  if (!model) throw new Error("Choose a local model in AI Settings first.");
  if (loadedModel !== model) {
    if (loadingModel !== model) {
      loadingModel = model;
      try {
        engine = await CreateExtensionServiceWorkerMLCEngine(model, {
          initProgressCallback: (report) => onProgress?.(report)
        });
        loadedModel = model;
      } finally {
        loadingModel = "";
      }
    } else {
      throw new Error("The local model is already loading. Try again shortly.");
    }
  }
  return engine;
}

export async function generateLocalText({ model, system, user, messages = [], onProgress, maxTokens = 700, rejectTruncated = false }) {
  const activeEngine = await getEngine(model, onProgress);
  const conversation = [
    { role: "system", content: system },
    ...messages
  ];
  if (typeof user === "string" && user) conversation.push({ role: "user", content: user });
  const result = await activeEngine.chat.completions.create({
    messages: conversation,
    temperature: 0.2,
    max_tokens: maxTokens
  });
  if (rejectTruncated && result.choices?.[0]?.finish_reason === "length") throw new Error("Translation was cut off at the local model's output limit. Select less text and try again.");
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("The local model returned no text.");
  return text.trim();
}

export async function streamLocalText({ model, system, messages = [], onProgress, onToken, maxTokens = 1200, temperature = 0.6, outputLabel = "response" }) {
  const activeEngine = await getEngine(model, onProgress);
  const stream = await activeEngine.chat.completions.create({
    messages: [{ role: "system", content: system }, ...messages],
    stream: true,
    temperature,
    max_tokens: maxTokens
  });
  let text = "";
  let outputLimitReached = false;
  for await (const chunk of stream) {
    if (chunk.choices?.[0]?.finish_reason === "length") outputLimitReached = true;
    const token = chunk.choices?.[0]?.delta?.content;
    if (typeof token !== "string" || !token) continue;
    text += token;
    onToken?.(text, token);
  }
  if (maxTokens > 1200 && outputLimitReached) {
    const partial = outputLabel === "use cases" ? recoverPartialUseCases(text) : null;
    if (!partial) throw new Error(`The ${outputLabel} response was cut off at the local model's output limit. Try a model that supports longer responses.`);
    return JSON.stringify(partial);
  }
  if (!text.trim()) throw new Error("The local model returned no streamed text.");
  return text.trim();
}