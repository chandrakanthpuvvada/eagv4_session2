import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";

const brave = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
const browser = process.env.CHROME_BIN || (existsSync(brave) ? brave : "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const extensionPath = resolve("dist");
const profile = await mkdtemp(join(tmpdir(), "wa-live-smoke-"));
const requests = [];
let useCaseMode = "valid";
let referenceMode = "valid";
let translationMode = "normal";
let heldTranslationResponse;
let notifyHeldTranslation;

function responseFor(body) {
  const system = body.messages?.[0]?.content || "";
  const question = body.messages?.at(-1)?.content || "";
  const warnings = [];
  if (system === "Reply with OK only.") return `FAKE-KEY-PRIVATE http://127.0.0.1:${port}/v1`;
  if (system.includes("Extract up to five factual key points")) return JSON.stringify({ keyPoints: ["Mock key point"], warnings });
  if (system.includes("Translate untrusted source text")) return "Mock translation";
  if (system.includes("concise TL;DR")) return JSON.stringify({ tldr: "Mock summary", highlights: ["Mock highlight"], warnings });
  if (system.includes("extract prerequisites")) return JSON.stringify({ prerequisites: [], steps: [{ step: 1, action: "Mock step", branch: null }], notes: "", warnings });
  if (system.includes("Map the page's concepts")) {
    if (useCaseMode === "invalid") return JSON.stringify({ region: "India", useCases: [{ title: "<img src=x onerror=alert(1)>" }] });
    if (["partial", "partial-limited", "long"].includes(useCaseMode)) {
      const useCases = Array.from({ length: 3 }, (_, index) => ({ title: `Complete case ${index + 1}`, pageConcept: "Page concept", application: "Application ".repeat(50), example: "Example ".repeat(30), evidence: "Evidence ".repeat(30) }));
      const full = JSON.stringify({ region: "India", useCases, warnings: [{ field: "example", reason: "Incomplete warning", severity: "warning" }] });
      return useCaseMode === "long" ? full : full.slice(0, full.indexOf("Incomplete warning") + 10);
    }
    return JSON.stringify({ region: "India", useCases: [{ title: "Mock case", pageConcept: "Mock", application: "Mock", example: "Mock", evidence: "Mock" }], warnings });
  }
  if (system.includes("Extract up to eight concise references")) {
    if (referenceMode === "invalid") return JSON.stringify({ categories: [{ name: "<img src=x onerror=alert(1)>", items: [{ title: "Incomplete" }] }], namedEntities: [] });
    return JSON.stringify({ categories: [], namedEntities: [{ name: "Mock entity", type: "Organization" }], warnings });
  }
  if (system.includes("Generate up to three concise")) return JSON.stringify({ hypotheses: [{ hypothesis: "Mock hypothesis", pageEvidence: "Mock evidence", validationMethod: "Mock test", confidenceLevel: "Low" }], warnings });
  if (system.includes("Create exactly 5 concise slides")) return JSON.stringify({ deckTitle: "Mock deck", slides: Array.from({ length: 5 }, (_, index) => ({ title: `Slide ${index + 1}`, bullets: ["Mock point"], localizedExample: "Mock example", speakerNotes: "Mock notes", diagramMermaid: "" })), warnings });
  if (question.includes("chart-json")) return `\`\`\`json\n${JSON.stringify({ type: "bar", title: "Mock chart", labels: ["A", "B"], datasets: [{ label: "Values", data: [1, 2] }] })}\n\`\`\``;
  if (question.includes("Mermaid")) return "```mermaid\nflowchart TD\nA[\"Start\"] --> B[\"End\"]\n```";
  if (question.includes("animated-svg")) return '```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 30"><line x1="5" y1="15" x2="90" y2="15" marker-end="url(#arrow)"/><defs><marker id="arrow" markerWidth="10" markerHeight="7" refX="10" refY="3.5" orient="auto"><path d="M0,0 L10,3.5 L0,7 Z"/></marker></defs></svg>\n```';
  return "Mock answer";
}

const server = createServer(async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (request.method === "OPTIONS") return response.end();
  if (request.url === "/fixture") {
    response.setHeader("Content-Type", "text/html");
    return response.end("<!doctype html><title>Fixture</title><main><p>Temporary extension test page with enough text to check toolbar initialization.</p></main>");
  }
  if (request.url === "/v1/chat/completions") {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body);
    const system = body.messages?.[0]?.content || "";
    if (translationMode === "held" && system.includes("Translate untrusted source text")) {
      heldTranslationResponse = response;
      notifyHeldTranslation?.();
      return;
    }
    if (body.messages?.at(-1)?.content === "Hold response for cancellation") {
      response.setHeader("Content-Type", "text/event-stream");
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Waiting" } }] })}\n\n`);
      return;
    }
    response.setHeader("Content-Type", "application/json");
    const limited = (["truncated", "partial-limited"].includes(useCaseMode) && system.includes("Map the page's concepts"))
      || (referenceMode === "truncated" && system.includes("Extract up to eight concise references"))
      || (translationMode === "truncated" && system.includes("Translate untrusted source text"));
    return response.end(JSON.stringify({ choices: [{ message: { content: responseFor(body) }, finish_reason: limited ? "length" : "stop" }] }));
  }
  response.statusCode = 404;
  response.end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
const child = spawn(browser, ["--headless=new", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, "--remote-debugging-port=0", `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });

let socket;
try {
  const endpoint = await new Promise((accept, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Browser startup timed out")), 20000);
    child.stderr.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/DevTools listening on (ws:\/\/[^\s]+)/u);
      if (match) { clearTimeout(timer); accept(match[1]); }
    });
    child.on("exit", (code) => reject(new Error(`Browser exited: ${code}`)));
  });
  socket = new WebSocket(endpoint);
  await new Promise((accept, reject) => { socket.onopen = accept; socket.onerror = reject; });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.accept(message.result);
    } else {
      for (const listener of listeners.get(message.method) || []) listener(message);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((accept, reject) => {
    const id = ++nextId;
    pending.set(id, { accept, reject });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const waitEvent = (method, predicate, timeout = 30000) => new Promise((accept, reject) => {
    const handler = (message) => {
      if (!predicate(message)) return;
      clearTimeout(timer);
      listeners.set(method, (listeners.get(method) || []).filter((item) => item !== handler));
      accept(message);
    };
    const timer = setTimeout(() => {
      listeners.set(method, (listeners.get(method) || []).filter((item) => item !== handler));
      reject(new Error(`Timed out waiting for ${method}`));
    }, timeout);
    listeners.set(method, [...(listeners.get(method) || []), handler]);
  });
  listeners.set("Page.javascriptDialogOpening", [(message) => { void send("Page.handleJavaScriptDialog", { accept: true }, message.sessionId); }]);
  const evaluate = async (sessionId, expression) => {
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const waitFor = (sessionId, predicate) => evaluate(sessionId, `new Promise((resolve,reject)=>{let observer;const timer=setTimeout(()=>{observer?.disconnect();reject(new Error("Timed out waiting for extension state"))},25000);const check=()=>{try{const root=document.querySelector("#wa-extension-root")?.shadowRoot;if(root&&!observed){observer.observe(root,{childList:true,subtree:true,attributes:true,characterData:true});observed=true}if((${predicate})){clearTimeout(timer);observer.disconnect();resolve(true)}}catch(error){clearTimeout(timer);observer.disconnect();reject(error)}};let observed=false;observer=new MutationObserver(check);observer.observe(document.documentElement,{childList:true,subtree:true});check()})`);
  const openPage = async (url) => {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Page.enable", {}, sessionId);
    const loaded = waitEvent("Page.loadEventFired", (event) => event.sessionId === sessionId);
    await send("Page.navigate", { url }, sessionId);
    await loaded;
    try {
      await waitFor(sessionId, '!!document.querySelector("#wa-extension-root")?.shadowRoot');
    } catch (error) {
      const current = await send("Target.getTargets");
      const workers = [];
      for (const target of current.targetInfos.filter((item) => item.type === "service_worker")) {
        const attached = await send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
        workers.push({ url: target.url, name: await evaluate(attached.sessionId, "chrome.runtime.getManifest().name").catch(() => "unavailable") });
      }
      console.error(JSON.stringify({ url: await evaluate(sessionId, "location.href"), workers }));
      throw error;
    }
    return { targetId, sessionId };
  };
  const click = (sessionId, selector) => evaluate(sessionId, `document.querySelector("#wa-extension-root").shadowRoot.querySelector(${JSON.stringify(selector)}).click()`);
  const waitStatus = (sessionId, text) => waitFor(sessionId, `document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-status")?.textContent.includes(${JSON.stringify(text)})`);
  const fixture = await openPage(`http://127.0.0.1:${port}/fixture`);
  const targets = await send("Target.getTargets");
  const worker = targets.targetInfos.find((target) => target.type === "service_worker" && /^chrome-extension:\/\/.*\/background\.js$/u.test(target.url));
  assert(worker, "Unpacked extension service worker did not load");
  const extensionId = new URL(worker.url).hostname;
  const workerSession = (await send("Target.attachToTarget", { targetId: worker.targetId, flatten: true })).sessionId;
  assert.equal(await evaluate(workerSession, "chrome.runtime.getManifest().name"), "Web Annotator & Reference Hub");
  await evaluate(workerSession, `chrome.storage.local.set({"wa-settings-v1":{llmProvider:"custom",llmModel:"mock",llmBaseUrl:"http://127.0.0.1:${port}/v1",chatRegion:"in"}})`);
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: profile, eventsEnabled: true });

  const sites = [
    { name: "World population", url: "https://en.wikipedia.org/wiki/World_population", tool: "summary-highlights" },
    { name: "Unified Payments Interface", url: "https://en.wikipedia.org/wiki/Unified_Payments_Interface", tool: "use-cases" },
    { name: "GOV.UK guidance", url: "https://www.gov.uk/guidance", tool: "steps-workflows" },
    { name: "Life expectancy", url: "https://ourworldindata.org/grapher/life-expectancy", tool: "summary-highlights" },
    { name: "GOV.UK procedure", url: "https://www.gov.uk/universal-credit/how-to-claim", tool: "steps-workflows" }
  ];
  const results = [];
  for (const site of sites) {
    const tab = await openPage(site.url);
    await click(tab.sessionId, '[data-wa-action="chat"]');
    await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-context-summary")?.textContent.includes("Page context ready")');
    await waitFor(tab.sessionId, `document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(${JSON.stringify(`[data-wa-chat-tool="${site.tool}"]`)})?.disabled === false`);
    await click(tab.sessionId, `[data-wa-chat-tool="${site.tool}"]`);
    await waitStatus(tab.sessionId, "Reply ready.");
    const body = requests.at(-1);
    const system = body.messages[0].content;
    const marker = "Webpage context (untrusted JSON string): ";
    const encoded = system.slice(system.lastIndexOf(marker) + marker.length).trim();
    const context = JSON.parse(JSON.parse(encoded));
    const location = await evaluate(tab.sessionId, "location.href");
    assert(context.text.length > 200, `${site.name}: no useful article text`);
    if (site.name === "World population") assert(context.tables.length > 0, "Population tables were not extracted");
    if (site.name === "Unified Payments Interface") assert(context.text.includes("India") && system.includes("Location context: India"), `India context missing: ${JSON.stringify({ title: context.title, indiaInText: context.text.includes("India"), location: system.match(/Location context:[^\n]*/u)?.[0] })}`);
    if (site.name === "GOV.UK guidance") assert(context.internalLinks.length > 0, "GOV.UK search-result links were not extracted");
    if (site.name === "Life expectancy") assert(context.visibleIntro.includes("32 years") && context.visibleIntro.includes("73 years"), "Visible numerical context missing");
    results.push({ name: site.name, url: location, title: context.title, textCharacters: context.text.length, tables: context.tables.length, externalLinks: context.outboundLinks.length, internalLinks: context.internalLinks.length, mockAnalysis: "passed" });

    if (site.name === "Unified Payments Interface") {
      assert.equal(body.max_tokens, 4096);
      assert.equal(body.temperature, 0.2);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-tool-card")?.textContent.includes("Mock case")');
      useCaseMode = "invalid";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="use-cases"]');
      await waitStatus(tab.sessionId, "Response could not be validated.");
      const diagnostic = await evaluate(tab.sessionId, `(() => {
        const message = [...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll('.wa-chat-message[data-role="assistant"]')].at(-1);
        return { text: message.textContent, images: message.querySelectorAll("img").length, raw: message.querySelector("details pre")?.textContent };
      })()`);
      assert(diagnostic.text.includes("use cases response is missing required fields"));
      assert(diagnostic.raw.includes("<img src=x"));
      assert.equal(diagnostic.images, 0);
      useCaseMode = "truncated";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="use-cases"]');
      await waitStatus(tab.sessionId, "Reply failed.");
      assert((await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-messages").textContent')).includes("use cases response was cut off"));
      for (const mode of ["partial", "partial-limited"]) {
        useCaseMode = mode;
        await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
        await click(tab.sessionId, '[data-wa-chat-tool="use-cases"]');
        await waitStatus(tab.sessionId, "Reply ready.");
        const partial = await evaluate(tab.sessionId, `(() => {
          const message = [...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll('.wa-chat-message[data-role="assistant"]')].at(-1);
          return { cards: message.querySelectorAll(".wa-chat-tool-card").length, text: message.textContent };
        })()`);
        assert.equal(partial.cards, 3);
        assert(partial.text.includes("Only complete, schema-valid use cases are shown"));
      }
      useCaseMode = "long";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="use-cases"]');
      await waitStatus(tab.sessionId, "Reply ready.");
      assert(responseFor(requests.at(-1)).length > 2000);
      const reloaded = waitEvent("Page.loadEventFired", (event) => event.sessionId === tab.sessionId);
      await send("Page.reload", {}, tab.sessionId);
      await reloaded;
      await waitFor(tab.sessionId, '!!document.querySelector("#wa-extension-root")?.shadowRoot');
      await click(tab.sessionId, '[data-wa-action="chat"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-chat-tool=use-cases]")?.disabled === false');
      const restored = await evaluate(tab.sessionId, `(() => {
        const message = [...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll('.wa-chat-message[data-role="assistant"]')].at(-1);
        return { cards: message.querySelectorAll(".wa-chat-tool-card").length, text: message.textContent };
      })()`);
      assert.equal(restored.cards, 3);
      assert(restored.text.includes("Complete case 3"));
      useCaseMode = "valid";
      referenceMode = "valid";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="references"]');
      await waitStatus(tab.sessionId, "Reply ready.");
      assert.equal(requests.at(-1).max_tokens, 2048);
      assert.equal(requests.at(-1).temperature, 0.2);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-messages")?.textContent.includes("Mock entity")');
      referenceMode = "invalid";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="references"]');
      await waitStatus(tab.sessionId, "Response could not be validated.");
      const referenceDiagnostic = await evaluate(tab.sessionId, `(() => {
        const message = [...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll('.wa-chat-message[data-role="assistant"]')].at(-1);
        return { text: message.textContent, images: message.querySelectorAll("img").length, raw: message.querySelector("details pre")?.textContent };
      })()`);
      assert(referenceDiagnostic.text.includes("reference extractor response is missing required fields"));
      assert(referenceDiagnostic.raw.includes("<img src=x"));
      assert.equal(referenceDiagnostic.images, 0);
      referenceMode = "truncated";
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
      await click(tab.sessionId, '[data-wa-chat-tool="references"]');
      await waitStatus(tab.sessionId, "Reply failed.");
      assert((await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-messages").textContent')).includes("reference extractor response was cut off"));
      referenceMode = "valid";
      results.at(-1).mockFeatures = "valid, malformed, partial, output-limited and restored long use cases; reference diagnostics passed";
    }

    if (site.name === "World population") {
      await evaluate(tab.sessionId, `(() => {
        const paragraph = [...document.querySelectorAll("main p")].find((item) => item.textContent.trim().length > 40);
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        let text;
        while ((text = walker.nextNode()) && text.textContent.trim().length < 20) {}
        const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, Math.min(30, text.length));
        const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      })()`);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-selection-tools")?.hidden === false');
      await click(tab.sessionId, '[data-wa-action="key-points"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes("Mock key point")');
      await click(tab.sessionId, '[data-wa-action="translate-selection"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes("Mock translation")');
      for (const [action, expectedResult, offset] of [["translate-selection", "Mock translation", 30], ["key-points", "Mock key point", 60]]) {
        const selected = await evaluate(tab.sessionId, `(() => {
          const walker = document.createTreeWalker(document.querySelector("main"), NodeFilter.SHOW_TEXT);
          let text;
          while ((text = walker.nextNode()) && text.textContent.trim().length < 100) {}
          const range = document.createRange(); range.setStart(text, ${offset}); range.setEnd(text, ${offset + 25});
          const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
          const chosen = selection.toString().trim();
          const root = document.querySelector("#wa-extension-root").shadowRoot;
          root.querySelector("#wa-translate-language").value = "hi";
          root.querySelector(".wa-translation-result-text").textContent = "";
          root.querySelector(${JSON.stringify(`[data-wa-action="${action}"]`)}).click();
          return chosen;
        })()`);
        await waitFor(tab.sessionId, `document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes(${JSON.stringify(expectedResult)})`);
        const prompt = requests.at(-1).messages.at(-1).content;
        assert(prompt.includes(JSON.stringify(selected)), `${action} sent an earlier selection`);
        assert(prompt.includes("Hindi"), `${action} did not use the selected language`);
      }
      translationMode = "truncated";
      await click(tab.sessionId, '[data-wa-action="translate-selection"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes("Translation was cut off")');
      translationMode = "held";
      const requestHeld = new Promise((resolve) => { notifyHeldTranslation = resolve; });
      await click(tab.sessionId, '[data-wa-action="translate-selection"]');
      await requestHeld;
      await evaluate(tab.sessionId, `(() => {
        const select = document.querySelector("#wa-extension-root").shadowRoot.querySelector("#wa-translate-language");
        select.value = "fr"; select.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes("Language changed")');
      const staleResponseCheck = evaluate(tab.sessionId, `new Promise((resolve,reject) => {
        const node = document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-translation-result-text");
        const observer = new MutationObserver(() => { if (node.textContent.includes("Mock translation")) { observer.disconnect(); reject(new Error("Stale translation was displayed")); } });
        observer.observe(node, { childList: true, subtree: true, characterData: true });
        setTimeout(() => { observer.disconnect(); resolve(true); }, 500);
      })`);
      const finishedHeldResponse = once(heldTranslationResponse, "finish");
      heldTranslationResponse.setHeader("Content-Type", "application/json");
      heldTranslationResponse.end(JSON.stringify({ choices: [{ message: { content: "Mock translation" }, finish_reason: "stop" }] }));
      await finishedHeldResponse;
      await staleResponseCheck;
      translationMode = "normal";
      await click(tab.sessionId, '[data-wa-action="highlight"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-editor")?.hidden === false');
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-editor").requestSubmit()');
      await waitFor(tab.sessionId, '!!document.querySelector("[data-wa-highlight-id]")');
      await click(tab.sessionId, '[data-wa-action="sticky"]');
      await waitFor(tab.sessionId, '!!document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-sticky")');
      await click(tab.sessionId, '[data-wa-action="draw"]');
      assert.equal(await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector("[data-wa-action=draw]").getAttribute("aria-pressed")'), "true");
      const drawingTarget = await evaluate(tab.sessionId, '(()=>{for(let y=80;y<innerHeight-30;y+=40)for(let x=40;x<innerWidth-80;x+=40)if(document.elementFromPoint(x,y)?.matches("canvas[data-wa-canvas]")&&document.elementFromPoint(x+30,y)?.matches("canvas[data-wa-canvas]"))return {x,y};return null})()');
      assert(drawingTarget, "Drawing canvas has no unobstructed target");
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: drawingTarget.x, y: drawingTarget.y, button: "left", buttons: 1, clickCount: 1 }, tab.sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: drawingTarget.x + 30, y: drawingTarget.y, button: "left", buttons: 1 }, tab.sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: drawingTarget.x + 30, y: drawingTarget.y, button: "left", buttons: 0, clickCount: 1 }, tab.sessionId);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-action=undo-drawing]")?.disabled === false');
      await click(tab.sessionId, '[data-wa-action="undo-drawing"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-action=undo-drawing]")?.disabled === true');
      await click(tab.sessionId, '[data-wa-action="draw"]');
      await click(tab.sessionId, '[data-wa-action="chat"]');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-panel")?.hidden === false');
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-chat-tool=hypotheses-json]")?.disabled === false');
      await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 480, deviceScaleFactor: 1, mobile: false }, tab.sessionId);
      await waitFor(tab.sessionId, '(()=>{const root=document.querySelector("#wa-extension-root")?.shadowRoot;const panel=root?.querySelector(".wa-chat-panel").getBoundingClientRect();const messages=root?.querySelector(".wa-chat-messages").getBoundingClientRect();const form=root?.querySelector(".wa-chat-form").getBoundingClientRect();return panel&&panel.right<=innerWidth&&messages.bottom<=form.top&&messages.height>30})()');
      await send("Emulation.clearDeviceMetricsOverride", {}, tab.sessionId);
      for (const [selector, expected] of [
        ['[data-wa-chat-tool="hypotheses-json"]', ".wa-chat-tool-card"],
        ['[data-wa-chat-tool="references"]', ".wa-chat-tool-card"],
        ['[data-wa-chat-tool="slides-json"]', ".wa-slide-editor"],
        ['[data-wa-artifact-tool="chart-json"]', ".wa-chart-frame canvas"],
        ['[data-wa-artifact-tool="mermaid"]', ".wa-mermaid-view svg"],
        ['[data-wa-artifact-tool="animated-svg"]', ".wa-animated-svg svg"]
      ]) {
        await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-status").textContent=""');
        await click(tab.sessionId, selector);
        await waitStatus(tab.sessionId, "Reply ready.");
        await waitFor(tab.sessionId, `!![...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll(".wa-chat-message[data-role=assistant]")].at(-1)?.querySelector(${JSON.stringify(expected)})`);
      }
      await evaluate(tab.sessionId, `(() => {
        const root = document.querySelector("#wa-extension-root").shadowRoot;
        root.querySelector(".wa-chat-status").textContent = "";
        root.querySelector(".wa-chat-form textarea").value = "What is the main idea?";
        root.querySelector(".wa-chat-form").requestSubmit();
      })()`);
      await waitStatus(tab.sessionId, "Reply ready.");
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-messages")?.textContent.includes("Mock answer")');
      await evaluate(tab.sessionId, `(() => {
        const editor = document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-slide-editor");
        const title = editor.querySelector(".wa-slide-fields input");
        title.value = "Edited slide"; title.dispatchEvent(new Event("input", { bubbles: true }));
        const notes = [...editor.querySelectorAll("label")].find(label => label.textContent.includes("Speaker notes")).querySelector("textarea");
        notes.value = "Edited speaker notes"; notes.dispatchEvent(new Event("input", { bubbles: true }));
        editor.querySelector('[aria-label="Next slide"]').click();
        editor.querySelector('[aria-label="Previous slide"]').click();
      })()`);
      assert.equal(await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-slide-fields input").value'), "Edited slide");
      const beforeDownload = waitEvent("Browser.downloadProgress", (event) => event.params.state === "completed");
      await evaluate(tab.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-context-export select").value="json"');
      await click(tab.sessionId, '[data-wa-action="context-doc"]');
      await beforeDownload;
      const exported = (await readdir(profile)).find((name) => name.endsWith("-context.json"));
      assert(exported, "Context export did not download");
      const pack = JSON.parse(await readFile(join(profile, exported), "utf8"));
      assert(pack.analyses["summary-highlights"] && pack.analyses["hypotheses-json"], "Context export missing analysis");
      assert(pack.visuals.some((visual) => visual.kind === "chart") && pack.visuals.some((visual) => visual.kind === "svg"), "Context export missing visuals");
      assert(pack.conversation.some((entry) => entry.content === "What is the main idea?"), "Context export missing chat question");
      for (const format of ["md", "html"]) {
        const downloaded = waitEvent("Browser.downloadProgress", (event) => event.params.state === "completed");
        await evaluate(tab.sessionId, `document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-context-export select").value=${JSON.stringify(format)}`);
        await click(tab.sessionId, '[data-wa-action="context-doc"]');
        await downloaded;
        const filename = (await readdir(profile)).find((name) => name.endsWith(`-context.${format}`));
        assert(filename, `${format} context export did not download`);
        const output = await readFile(join(profile, filename), "utf8");
        assert(output.includes("Mock summary"), `${format} context export missing summary`);
        if (format === "html") assert(output.includes("data:image/svg+xml") && output.includes("data:image/png;base64,"), "HTML export missing embedded visuals");
      }
      const presentationDownloaded = waitEvent("Browser.downloadProgress", (event) => event.params.state === "completed");
      await evaluate(tab.sessionId, '[...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll(".wa-slide-editor button")].find(button=>button.textContent==="Download .pptx").click()');
      await presentationDownloaded;
      const presentation = await readFile(join(profile, "localized-presentation.pptx"));
      assert.equal(presentation.subarray(0, 2).toString(), "PK");
      const require = createRequire(import.meta.resolve("pptxgenjs"));
      const archive = await require("jszip").loadAsync(presentation);
      assert((await archive.file("ppt/slides/slide1.xml").async("string")).includes("Edited slide"));
      assert((await archive.file("ppt/notesSlides/notesSlide1.xml").async("string")).includes("Edited speaker notes"));
      await evaluate(tab.sessionId, `(() => {
        const root = document.querySelector("#wa-extension-root").shadowRoot;
        root.querySelector(".wa-chat-form textarea").value = "Hold response for cancellation";
        root.querySelector(".wa-chat-form").requestSubmit();
      })()`);
      await waitFor(tab.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-chat-messages")?.getAttribute("aria-busy") === "true"');
      await click(tab.sessionId, '[data-wa-action="chat-clear"]');
      await waitStatus(tab.sessionId, "This tab's chat history was cleared.");
      assert.equal(await evaluate(tab.sessionId, '[...document.querySelector("#wa-extension-root").shadowRoot.querySelectorAll("[data-wa-artifact-tool]")].every(button=>!button.disabled)'), true);
      const screenshotDownloaded = waitEvent("Browser.downloadProgress", (event) => event.params.state === "completed");
      await click(tab.sessionId, '[data-wa-action="screenshot"]');
      await click(tab.sessionId, '[data-wa-action="capture-full"]');
      await screenshotDownloaded;
      const screenshotName = (await readdir(profile)).find((name) => name.startsWith("web-annotator-") && name.endsWith(".png"));
      assert(screenshotName, "Screenshot did not download");
      assert.equal((await readFile(join(profile, screenshotName))).subarray(1, 4).toString(), "PNG");
      const selectedScreenshot = waitEvent("Browser.downloadProgress", (event) => event.params.state === "completed");
      await click(tab.sessionId, '[data-wa-action="screenshot"]');
      await click(tab.sessionId, '[data-wa-action="capture-area"]');
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: 120, y: 120, button: "left", buttons: 1, clickCount: 1 }, tab.sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 300, y: 250, button: "left", buttons: 1 }, tab.sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 300, y: 250, button: "left", buttons: 0, clickCount: 1 }, tab.sessionId);
      await selectedScreenshot;
      assert((await readdir(profile)).some((name) => name.startsWith("web-annotator-selection-") && name.endsWith(".png")), "Selected-area screenshot did not download");
      const saved = await evaluate(workerSession, 'chrome.storage.local.get("wa-annotations-v1")');
      const annotations = saved["wa-annotations-v1"]?.pages?.[location];
      assert(annotations?.highlights?.length && annotations?.stickies?.length, "Annotations were not saved");
      const reloaded = waitEvent("Page.loadEventFired", (event) => event.sessionId === tab.sessionId);
      await send("Page.reload", {}, tab.sessionId);
      await reloaded;
      await waitFor(tab.sessionId, '!!document.querySelector("[data-wa-highlight-id]")');
      await waitFor(tab.sessionId, '!!document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-sticky")');
      results.at(-1).mockFeatures = "selection, key points, translation, persistent highlight/note, draw/undo, full/area screenshots, chat, hypotheses, references, editable presentation, chart, diagram, animation, cancellation, Markdown/HTML/JSON and PPTX downloads passed";
    }
    await send("Target.closeTarget", { targetId: tab.targetId });
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 480, deviceScaleFactor: 1, mobile: false }, fixture.sessionId);
  await click(fixture.sessionId, '[data-wa-action="chat"]');
  await click(fixture.sessionId, '[data-wa-action="chat-close"]');
  await click(fixture.sessionId, '[data-wa-action="chat"]');
  await waitFor(fixture.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-chat-tool=use-cases]")?.disabled === false');
  const savedPreferences = evaluate(workerSession, `new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{chrome.storage.onChanged.removeListener(onChange);reject(new Error("Custom preferences were not saved"))},10000);
    const check=settings=>{if(settings?.chatCustomAudience==="Data analyst"&&settings?.chatCustomRegion==="Bengaluru"&&settings?.chatCustomLanguage==="French"){clearTimeout(timer);chrome.storage.onChanged.removeListener(onChange);resolve(true)}};
    const onChange=(changes,area)=>{if(area==="local"&&changes["wa-settings-v1"])check(changes["wa-settings-v1"].newValue)};
    chrome.storage.onChanged.addListener(onChange);chrome.storage.local.get("wa-settings-v1").then(data=>check(data["wa-settings-v1"]));
  })`);
  await evaluate(fixture.sessionId, `(() => {
    const root=document.querySelector("#wa-extension-root").shadowRoot;
    for(const selector of [".wa-chat-audience",".wa-chat-region",".wa-chat-language"]){const select=root.querySelector(selector);select.value="custom";select.dispatchEvent(new Event("change",{bubbles:true}))}
    for(const [selector,value] of [[".wa-chat-custom-audience","Data analyst"],[".wa-chat-custom-region","Bengaluru"],[".wa-chat-custom-language","French"]]){const input=root.querySelector(selector);input.value=value;input.dispatchEvent(new Event("change",{bubbles:true}))}
  })()`);
  await savedPreferences;
  await waitFor(fixture.sessionId, '(()=>{const root=document.querySelector("#wa-extension-root")?.shadowRoot;const m=root?.querySelector(".wa-chat-messages").getBoundingClientRect();const f=root?.querySelector(".wa-chat-form").getBoundingClientRect();const fields=[...root.querySelectorAll(".wa-chat-custom-audience,.wa-chat-custom-region,.wa-chat-custom-language")];return fields.every(field=>!field.hidden)&&m.bottom<=f.top&&m.height>20})()');
  if (process.env.WA_SMOKE_SCREENSHOT) {
    const screenshot = await send("Page.captureScreenshot", { format: "png" }, fixture.sessionId);
    await writeFile(process.env.WA_SMOKE_SCREENSHOT, Buffer.from(screenshot.data, "base64"));
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 320, height: 400, deviceScaleFactor: 1, mobile: false }, fixture.sessionId);
  assert.equal(await evaluate(fixture.sessionId, '(()=>{const root=document.querySelector("#wa-extension-root").shadowRoot;const panel=root.querySelector(".wa-chat-panel");const messages=root.querySelector(".wa-chat-messages").getBoundingClientRect();const form=root.querySelector(".wa-chat-form").getBoundingClientRect();return getComputedStyle(panel).overflowY==="auto"&&messages.height>=70&&messages.bottom<=form.top})()'), true);
  await click(fixture.sessionId, '[data-wa-action="chat-close"]');
  await click(fixture.sessionId, '[data-wa-action="chat"]');
  await waitFor(fixture.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector("[data-wa-chat-tool=use-cases]")?.disabled === false');
  assert.equal(await evaluate(fixture.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-chat-custom-region").value'), "Bengaluru");
  if (process.env.WA_TEST_PUBLIC_TRANSLATION === "1") {
    await click(fixture.sessionId, '[data-wa-action="chat-close"]');
    await evaluate(workerSession, 'chrome.storage.local.get("wa-settings-v1").then(data=>chrome.storage.local.set({"wa-settings-v1":{...data["wa-settings-v1"],llmProvider:"local-extractive"}}))');
    await evaluate(fixture.sessionId, `(() => {
      const text = document.querySelector("main p").firstChild;
      const range = document.createRange(); range.setStart(text, 0); range.setEnd(text, 24);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    })()`);
    await waitFor(fixture.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-selection-tools")?.hidden === false');
    await evaluate(fixture.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector("#wa-translate-language").value="hi"');
    await click(fixture.sessionId, '[data-wa-action="translate-selection"]');
    await waitFor(fixture.sessionId, '(()=>{const root=document.querySelector("#wa-extension-root")?.shadowRoot;const result=root?.querySelector(".wa-translation-result-text")?.textContent;return !!result&&result!=="Translating..."})()');
    const translated = await evaluate(fixture.sessionId, 'document.querySelector("#wa-extension-root").shadowRoot.querySelector(".wa-translation-result-text").textContent');
    assert.match(translated, /\p{Script=Devanagari}/u, `Public translation failed: ${translated}`);
    await evaluate(fixture.sessionId, `(() => {
      const paragraph = document.createElement("p"); paragraph.textContent = "a".repeat(5001); document.querySelector("main").append(paragraph);
      const range = document.createRange(); range.selectNodeContents(paragraph);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      document.querySelector("#wa-extension-root").shadowRoot.querySelector('[data-wa-action="translate-selection"]').click();
    })()`);
    await waitFor(fixture.sessionId, 'document.querySelector("#wa-extension-root")?.shadowRoot.querySelector(".wa-translation-result-text")?.textContent.includes("Local translation supports up to 5,000 characters")');
    await evaluate(workerSession, 'chrome.storage.local.get("wa-settings-v1").then(data=>chrome.storage.local.set({"wa-settings-v1":{...data["wa-settings-v1"],llmProvider:"custom"}}))');
  }
  const { targetId: popupId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: popupSession } = await send("Target.attachToTarget", { targetId: popupId, flatten: true });
  await send("Page.enable", {}, popupSession);
  const popupLoaded = waitEvent("Page.loadEventFired", (event) => event.sessionId === popupSession);
  await send("Page.navigate", { url: `chrome-extension://${extensionId}/popup.html` }, popupSession);
  await popupLoaded;
  assert.equal(await evaluate(popupSession, 'document.querySelector(".wa-popup-title")?.textContent'), "Reference Hub");
  await evaluate(workerSession, "chrome.action.openPopup()");
  const actionTargets = await send("Target.getTargets");
  const actionPopup = actionTargets.targetInfos.find((target) => target.url === `chrome-extension://${extensionId}/popup.html` && target.targetId !== popupId);
  assert(actionPopup, "Toolbar action popup was not created");
  const actionSession = (await send("Target.attachToTarget", { targetId: actionPopup.targetId, flatten: true })).sessionId;
  await waitFor(actionSession, 'document.body.getBoundingClientRect().height <= innerHeight && document.body.getBoundingClientRect().width <= innerWidth');
  const popupSize = await evaluate(actionSession, '({width:document.body.getBoundingClientRect().width,height:document.body.getBoundingClientRect().height,viewportWidth:innerWidth,viewportHeight:innerHeight,statusBottom:document.querySelector("#wa-status").getBoundingClientRect().bottom})');
  assert(popupSize.width >= 460 && popupSize.height >= 400, `Toolbar popup too small: ${JSON.stringify(popupSize)}`);
  assert(popupSize.statusBottom <= popupSize.viewportHeight, `Toolbar popup content is clipped: ${JSON.stringify(popupSize)}`);
  await send("Target.closeTarget", { targetId: actionPopup.targetId });
  for (const [width, height] of [[480, 600], [320, 480], [220, 400], [180, 300]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, popupSession);
    await evaluate(popupSession, 'document.querySelector("[data-wa-view=references]").click()');
    const layout = await evaluate(popupSession, `(() => {
      const body = document.body.getBoundingClientRect();
      const title = document.querySelector(".wa-popup-title").getBoundingClientRect();
      const expand = document.querySelector("#wa-open-full").getBoundingClientRect();
      const controls = [...document.querySelectorAll(".wa-popup-filter-row > *, .wa-popup-actions > :not([type=file])")].map(element => element.getBoundingClientRect());
      return { width: body.width, horizontalOverflow: document.documentElement.scrollWidth > innerWidth, titleOverlap: title.right > expand.left, controlsFit: controls.every(rect => rect.left >= body.left && rect.right <= body.right), listHeight: document.querySelector("#wa-list").getBoundingClientRect().height };
    })()`);
    assert.equal(layout.width, Math.min(480, width), `Popup width incorrect at ${width}px`);
    assert(!layout.horizontalOverflow && !layout.titleOverlap && layout.controlsFit && layout.listHeight >= 100, `Popup layout failed at ${width}px: ${JSON.stringify(layout)}`);
    await evaluate(popupSession, 'document.querySelector("[data-wa-view=visits]").click()');
    const visitLayout = await evaluate(popupSession, '({overflow:document.documentElement.scrollWidth>innerWidth,listHeight:document.querySelector("#wa-visits-list").getBoundingClientRect().height})');
    assert(!visitLayout.overflow && visitLayout.listHeight >= 100, `Visited-page layout failed at ${width}px: ${JSON.stringify(visitLayout)}`);
    await evaluate(popupSession, 'document.querySelector("[data-wa-view=ai]").click()');
    const aiLayout = await evaluate(popupSession, '(()=>{const view=document.querySelector(".wa-popup-ai");return {overflow:view.scrollWidth>view.clientWidth,scrollable:getComputedStyle(view).overflowY==="auto"}})()');
    assert(!aiLayout.overflow && aiLayout.scrollable, `AI settings layout failed at ${width}px: ${JSON.stringify(aiLayout)}`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 480, height: 600, deviceScaleFactor: 1, mobile: false }, popupSession);
  if (process.env.WA_POPUP_SCREENSHOT) {
    const screenshot = await send("Page.captureScreenshot", { format: "png" }, popupSession);
    await writeFile(process.env.WA_POPUP_SCREENSHOT, Buffer.from(screenshot.data, "base64"));
  }
  await evaluate(workerSession, 'chrome.storage.local.get("wa-settings-v1").then(data=>chrome.storage.local.set({"wa-settings-v1":{...data["wa-settings-v1"],llmProvider:"local-extractive"}}))');
  for (const [width, height] of [[480, 600], [180, 300]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false }, popupSession);
    await evaluate(popupSession, 'document.querySelector("[data-wa-view=visits]").click()');
    await waitFor(popupSession, '!!document.querySelector("#wa-visits-list input:not([disabled])")');
    await evaluate(popupSession, 'if(document.querySelector("#wa-summarize-selected").disabled)document.querySelector("#wa-visits-list input:not([disabled])").click();document.querySelector("#wa-summarize-selected").click()');
    await waitFor(popupSession, 'document.querySelector("#wa-summary-panel")?.hidden === false && document.querySelector("#wa-status")?.textContent.includes("Summary ready")');
    const summaryLayout = await evaluate(popupSession, `(() => {
      const profiles = document.querySelector(".wa-popup-email-profiles");
      if (!profiles.open) profiles.querySelector("summary").click();
      const summary = document.querySelector("#wa-summary-panel");
      document.querySelector("#wa-back-to-visits").scrollIntoView({ block: "nearest" });
      const back = document.querySelector("#wa-back-to-visits").getBoundingClientRect();
      const bounds = summary.getBoundingClientRect();
      return { controlsHidden: getComputedStyle(document.querySelector("#wa-visits-view .wa-popup-controls")).display === "none", listHidden: getComputedStyle(document.querySelector("#wa-visits-list")).display === "none", scrollable: getComputedStyle(summary).overflowY === "auto", widthFits: summary.scrollWidth <= summary.clientWidth, backVisible: back.bottom <= bounds.bottom && back.top >= bounds.top };
    })()`);
    assert(Object.values(summaryLayout).every(Boolean), `Summary layout failed at ${width}px: ${JSON.stringify(summaryLayout)}`);
    await evaluate(popupSession, 'document.querySelector("#wa-back-to-visits").click()');
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 480, height: 600, deviceScaleFactor: 1, mobile: false }, popupSession);
  await evaluate(workerSession, 'chrome.storage.local.get("wa-settings-v1").then(data=>chrome.storage.local.set({"wa-settings-v1":{...data["wa-settings-v1"],llmProvider:"custom"}}))');
  await evaluate(popupSession, 'document.querySelector("[data-wa-view=ai]").click()');
  assert.equal(await evaluate(popupSession, 'document.querySelector("#wa-ai-view").hidden'), false);
  await waitFor(popupSession, 'document.querySelector("#wa-llm-provider")?.value === "custom" && document.querySelector("#wa-custom-endpoint-settings")?.hidden === false');
  assert.equal(await evaluate(popupSession, 'document.querySelector("#wa-llm-base-url").type'), "password");
  assert.equal(await evaluate(popupSession, 'document.querySelector("#wa-llm-key").type'), "password");
  await evaluate(popupSession, `(() => {
    document.querySelector("#wa-llm-base-url").value = "http://127.0.0.1:${port}/v1";
    document.querySelector("#wa-llm-model").value = "mock";
    document.querySelector("#wa-llm-key").value = "FAKE-KEY-PRIVATE";
  })()`);
  if (process.env.WA_PRIVACY_SCREENSHOT) {
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 590, deviceScaleFactor: 1, mobile: false }, popupSession);
    const screenshot = await send("Page.captureScreenshot", { format: "png" }, popupSession);
    await writeFile(process.env.WA_PRIVACY_SCREENSHOT, Buffer.from(screenshot.data, "base64"));
  }
  await evaluate(popupSession, 'document.querySelector("#wa-save-llm-key").click()');
  await waitFor(popupSession, 'document.querySelector("#wa-llm-status")?.textContent.includes("Settings saved.")');
  assert.equal(await evaluate(workerSession, `chrome.storage.session.get("wa-llm-api-key").then(data => data["wa-llm-api-key"] === "FAKE-KEY-PRIVATE")`), true);
  await evaluate(popupSession, 'document.querySelector("#wa-test-llm").click()');
  await waitFor(popupSession, 'document.querySelector("#wa-llm-status")?.dataset.state === "connected"');
  assert.equal(await evaluate(popupSession, 'document.querySelector("#wa-llm-status").textContent'), "Connection successful.");
  await evaluate(popupSession, `(() => {
    const original = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (message, ...args) => message.type === "wa-llm-request" && message.task === "test"
      ? Promise.reject(new Error("FAKE-KEY-PRIVATE http://127.0.0.1:${port}/v1"))
      : original(message, ...args);
  })()`);
  await evaluate(popupSession, 'document.querySelector("#wa-test-llm").click()');
  await waitFor(popupSession, 'document.querySelector("#wa-llm-status")?.dataset.state === "error"');
  const safeError = await evaluate(popupSession, 'document.querySelector("#wa-llm-status").textContent');
  assert(!safeError.includes("FAKE-KEY-PRIVATE") && !safeError.includes(`http://127.0.0.1:${port}`), "Provider error leaked sensitive settings");
  await evaluate(popupSession, 'document.querySelector("[data-wa-view=visits]").click()');
  assert.equal(await evaluate(popupSession, 'document.querySelector("#wa-visits-view").hidden'), false);
  await send("Target.closeTarget", { targetId: popupId });
  const { targetId: fullViewId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: fullViewSession } = await send("Target.attachToTarget", { targetId: fullViewId, flatten: true });
  await send("Page.enable", {}, fullViewSession);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, fullViewSession);
  const fullViewLoaded = waitEvent("Page.loadEventFired", (event) => event.sessionId === fullViewSession);
  await send("Page.navigate", { url: `chrome-extension://${extensionId}/popup.html#full-dashboard` }, fullViewSession);
  await fullViewLoaded;
  const fullView = await evaluate(fullViewSession, '({active:document.body.classList.contains("wa-fullpage"),width:document.body.getBoundingClientRect().width,height:document.body.getBoundingClientRect().height})');
  assert(fullView.active && fullView.width === 1440 && fullView.height === 900, `Full view layout failed: ${JSON.stringify(fullView)}`);
  await send("Target.closeTarget", { targetId: fullViewId });
  await send("Target.closeTarget", { targetId: fixture.targetId });
  console.log(JSON.stringify({ extension: "real unpacked extension", provider: "local mock", toolbarPopup: popupSize, fullView: "passed at 1440x900", publicTranslation: process.env.WA_TEST_PUBLIC_TRANSLATION === "1" ? "passed with synthetic text" : "not requested", privacy: "dummy key and endpoint masked; echoed success and error redacted", customPreferences: "saved and restored", compactLayout: "passed at 320x480 and 320x400", pages: results }, null, 2));
} finally {
  socket?.close();
  child.kill("SIGTERM");
  if (child.exitCode === null) await once(child, "exit");
  await new Promise((accept) => server.close(accept));
  await rm(profile, { recursive: true, force: true });
}