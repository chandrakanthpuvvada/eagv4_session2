import { validateChatToolResult } from "./chat-tool-contracts.js";
import { recoverPartialUseCases } from "./partial-use-cases.js";

const ANALYSIS_TOOLS = ["summary-highlights", "steps-workflows", "use-cases", "hypotheses-json", "references"];

function parseToolResult(text) {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch { return null; }
  }
}

function httpUrl(value, base) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value, base);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function compileContextDocument({ page, records = [], personalization = {}, visuals = [], limitations = [] }) {
  const analyses = Object.fromEntries(ANALYSIS_TOOLS.map((tool) => [tool, null]));
  const conversation = [];
  for (const record of records) {
    if (!record || !["user", "assistant"].includes(record.role) || typeof record.content !== "string") continue;
    conversation.push({ role: record.role, content: record.content, ...(record.tool ? { tool: record.tool } : {}) });
    if (record.role !== "assistant" || !ANALYSIS_TOOLS.includes(record.tool)) continue;
    const result = parseToolResult(record.content) || (record.tool === "use-cases" ? recoverPartialUseCases(record.content) : null);
    if (validateChatToolResult(record.tool, result)) analyses[record.tool] = result;
  }
  const sourceLinks = [];
  const pageLinks = [...(Array.isArray(page?.outboundLinks) ? page.outboundLinks : []), ...(Array.isArray(page?.internalLinks) ? page.internalLinks : [])];
  for (const link of pageLinks) {
    const url = httpUrl(link?.url, page?.url);
    if (url && !sourceLinks.some((entry) => entry.url === url)) sourceLinks.push({ title: String(link.text || url), url, verification: "found-on-page" });
  }
  const modelReferences = (analyses.references?.categories || []).flatMap((category) => category.items.map((item) => {
    const url = item.url ? httpUrl(item.url, page?.url) : "";
    return { category: category.name, title: item.title, url: url || null, evidence: item.evidence, verification: url && sourceLinks.some((entry) => entry.url === url) ? "found-on-page" : "unverified" };
  }));
  return {
    format: "context-doc",
    version: 1,
    exportedAt: new Date().toISOString(),
    page: page || null,
    personalization,
    limitations,
    analyses,
    references: { sourceLinks, modelReferences, verificationNote: "Found-on-page means the URL appeared in extracted page links; it does not verify availability or factual accuracy." },
    conversation,
    visuals
  };
}

const SECTION_LABELS = {
  "summary-highlights": "Executive summary and highlights",
  "steps-workflows": "Workflows",
  "use-cases": "Localized use cases",
  "hypotheses-json": "Hypotheses",
  references: "Reference analysis"
};

function displayKey(key) {
  return key.replace(/([a-z])([A-Z])/gu, "$1 $2").replace(/[-_]/gu, " ");
}

function markdownValue(value, depth = 0) {
  if (value === null || value === undefined || value === "") return "Not available";
  if (Array.isArray(value)) {
    if (!value.length) return "None";
    return `\n${value.map((item) => `${"  ".repeat(depth)}- ${markdownValue(item, depth + 1)}`).join("\n")}`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value);
    return entries.length ? entries.map(([key, item]) => `**${displayKey(key)}:** ${markdownValue(item, depth + 1)}`).join("\n\n") : "None";
  }
  return String(value);
}

export function contextDocumentMarkdown(document) {
  const sections = [
    `# ${document.page?.title || "Context document"}`,
    `Exported: ${document.exportedAt}`,
    `## Page metadata\n\n${markdownValue({ url: document.page?.url || "", language: document.page?.lang || "", author: document.page?.author || "", publishedAt: document.page?.publishedAt || "", siteName: document.page?.siteName || "", excerpt: document.page?.excerpt || "" })}`,
    `## Visible page introduction\n\n${document.page?.visibleIntro || "Not available"}`,
    `## Page text\n\n${document.page?.text || "Not available"}`,
    `## Page tables\n\n${markdownValue(document.page?.tables || [])}`,
    `## Personalization\n\n${markdownValue(document.personalization)}`,
    `## Export limitations\n\n${markdownValue(document.limitations)}`,
    ...Object.entries(SECTION_LABELS).map(([key, label]) => `## ${label}\n\n${document.analyses[key] ? markdownValue(document.analyses[key]) : "Not generated in this session."}`),
    `## References found on page\n\n${document.references.verificationNote}\n\n${markdownValue(document.references.sourceLinks)}`,
    `## Model references\n\n${markdownValue(document.references.modelReferences)}`,
    `## Chat Q&A\n\n${document.conversation.length ? document.conversation.map((message) => `### ${message.role === "user" ? "User" : "Assistant"}${message.tool ? ` (${message.tool})` : ""}\n\n${message.content}`).join("\n\n") : "No chat messages available."}`,
    `## Visuals\n\n${document.visuals.length ? document.visuals.map((visual) => `- ${visual.title || visual.kind} (${visual.kind}; embedded in HTML and JSON exports)`).join("\n") : "No rendered visuals available."}`
  ];
  return `${sections.join("\n\n")}\n`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/gu, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function htmlValue(value) {
  if (value === null || value === undefined || value === "") return "<span class=\"empty\">Not available</span>";
  if (Array.isArray(value)) return value.length ? `<ul>${value.map((item) => `<li>${htmlValue(item)}</li>`).join("")}</ul>` : "<span class=\"empty\">None</span>";
  if (typeof value === "object") {
    const entries = Object.entries(value);
    return entries.length ? `<dl>${entries.map(([key, item]) => `<dt>${escapeHtml(displayKey(key))}</dt><dd>${htmlValue(item)}</dd>`).join("")}</dl>` : "<span class=\"empty\">None</span>";
  }
  return `<span>${escapeHtml(value)}</span>`;
}

export function contextDocumentHtml(document) {
  const section = (id, title, content) => `<section id="${id}"><details open><summary>${escapeHtml(title)}</summary><div class="body">${content}</div></details></section>`;
  const analysisSections = Object.entries(SECTION_LABELS).map(([key, label]) => section(key, label, document.analyses[key] ? htmlValue(document.analyses[key]) : "<p class=\"empty\">Not generated in this session.</p>"));
  const visuals = document.visuals.map((visual) => {
    const image = visual.kind === "svg" && typeof visual.svg === "string" ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(visual.svg)}` : visual.kind === "chart" && /^data:image\/png;base64,/u.test(visual.png || "") ? visual.png : "";
    return image ? `<figure><img src="${escapeHtml(image)}" alt="${escapeHtml(visual.title || visual.kind)}"><figcaption>${escapeHtml(visual.title || visual.kind)}</figcaption></figure>` : "";
  }).join("");
  const sourceLinks = document.references.sourceLinks.map((link) => `<li><a href="${escapeHtml(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.title)}</a> <span class="empty">${escapeHtml(link.url)}</span></li>`).join("");
  const navigation = [["page", "Page"], ...Object.entries(SECTION_LABELS), ["references-found", "Page links"], ["chat", "Chat"], ["visuals", "Visuals"]];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(document.page?.title || "Context document")}</title><style>
    :root{color-scheme:light;font-family:Georgia,serif;color:#203730;background:#f2f6f3}*{box-sizing:border-box}body{margin:0}header{background:#173d35;color:#fff;padding:28px 20px}header div,main,nav{max-width:1000px;margin:auto}h1{font-size:26px;margin:0 0 8px;overflow-wrap:anywhere}header p{margin:0;color:#d4e4dc;font:14px/1.5 sans-serif}nav{display:flex;gap:8px;flex-wrap:wrap;padding:16px 20px}nav a{font:13px sans-serif;color:#145d4c;text-decoration:none;padding:5px 0;margin-right:10px}main{padding:0 20px 36px}section{margin:0 0 10px}details{border:1px solid #d5e1d9;border-radius:4px;background:white}summary{cursor:pointer;padding:14px 16px;font-weight:bold;color:#174e43}.body{padding:0 16px 16px;overflow-wrap:anywhere;white-space:pre-wrap;font:14px/1.55 sans-serif}dl{margin:4px 0 12px}dt{font-weight:bold;text-transform:capitalize;margin-top:8px;color:#24594c}dd{margin:2px 0 0 12px}ul{padding-left:20px;margin:5px 0}li{margin:5px 0}.empty{color:#697a70}figure{margin:12px 0;padding:12px;border:1px solid #e0e9e3;border-radius:4px}img{display:block;max-width:100%;height:auto}figcaption{font-size:12px;color:#62766b;margin-top:7px}.chat-message{border-left:3px solid #d9b346;padding:8px 12px;margin:8px 0;background:#f7faf8}.chat-message strong{display:block;color:#175b49}@media(max-width:500px){header{padding:20px 14px}nav{padding:12px 14px}main{padding:0 14px 24px}h1{font-size:21px}}
  </style></head><body><header><div><h1>${escapeHtml(document.page?.title || "Context document")}</h1><p>${escapeHtml(document.page?.url || "")}<br>Exported ${escapeHtml(document.exportedAt)}</p></div></header><nav aria-label="Report sections">${navigation.map(([id, label]) => `<a href="#${id}">${escapeHtml(label)}</a>`).join("")}</nav><main>${section("page", "Page context", htmlValue({ url: document.page?.url, language: document.page?.lang, author: document.page?.author, publishedAt: document.page?.publishedAt, siteName: document.page?.siteName, excerpt: document.page?.excerpt, visibleIntro: document.page?.visibleIntro, text: document.page?.text, tables: document.page?.tables, personalization: document.personalization, limitations: document.limitations }))}${analysisSections.join("")}${section("references-found", "References found on page", `<p>${escapeHtml(document.references.verificationNote)}</p>${sourceLinks ? `<ul>${sourceLinks}</ul>` : "<p class=\"empty\">No extracted page links.</p>"}<h3>Model references</h3>${htmlValue(document.references.modelReferences)}`)}${section("chat", "Chat Q&A", document.conversation.length ? document.conversation.map((message) => `<div class="chat-message"><strong>${escapeHtml(message.role)}${message.tool ? ` (${escapeHtml(message.tool)})` : ""}</strong>${escapeHtml(message.content)}</div>`).join("") : "<p class=\"empty\">No chat messages available.</p>")}${section("visuals", "Visuals", visuals || "<p class=\"empty\">No rendered visuals available.</p>")}</main></body></html>`;
}