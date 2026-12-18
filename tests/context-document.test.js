import test from "node:test";
import assert from "node:assert/strict";
import { compileContextDocument, contextDocumentHtml, contextDocumentMarkdown } from "../context-document.js";

const page = {
  title: "Example page",
  url: "https://example.com/article",
  lang: "en",
  author: "Example Author",
  visibleIntro: "A visible introductory fact.",
  text: "Source text",
  outboundLinks: [
    { text: "Observed source", url: "https://source.example/reference" },
    { text: "Unsafe link", url: "javascript:alert(1)" }
  ],
  internalLinks: [{ text: "Related page", url: "https://example.com/related" }]
};

test("compiles valid analyses and distinguishes source links from model claims", () => {
  const summary = { tldr: "Executive summary", highlights: ["Important highlight"], warnings: [] };
  const references = {
    categories: [{ name: "Sources", items: [
      { title: "Observed", url: "https://source.example/reference", evidence: "On the page" },
      { title: "Suggested", url: "https://other.example/reference", evidence: "Model claim" },
      { title: "Related", url: "https://example.com/related", evidence: "On the page" }
    ] }],
    namedEntities: [],
    warnings: []
  };
  const bundle = compileContextDocument({ page, records: [
    { role: "user", content: "Question?" },
    { role: "assistant", tool: "summary-highlights", content: JSON.stringify(summary) },
    { role: "assistant", tool: "references", content: JSON.stringify(references) },
    { role: "assistant", tool: "hypotheses-json", content: '{"hypotheses":[]}' }
  ] });
  assert.equal(bundle.analyses["summary-highlights"].tldr, "Executive summary");
  assert.equal(bundle.analyses["hypotheses-json"], null);
  assert.equal(bundle.references.sourceLinks.length, 2);
  assert.deepEqual(bundle.references.modelReferences.map((item) => item.verification), ["found-on-page", "unverified", "found-on-page"]);
  assert.match(bundle.references.verificationNote, /does not verify availability or factual accuracy/u);
  assert.equal(JSON.parse(JSON.stringify(bundle)).conversation[0].content, "Question?");
});

test("exports readable Markdown and escaped offline HTML with embedded visuals", () => {
  const bundle = compileContextDocument({
    page: { ...page, title: '<img src=x onerror="alert(1)">' },
    records: [{ role: "user", content: "Question?" }, { role: "assistant", content: "Answer." }],
    limitations: ["Some data was unavailable."],
    visuals: [
      { kind: "svg", title: "Diagram", svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
      { kind: "chart", title: "Chart", png: "data:image/png;base64,AAAA" }
    ]
  });
  const markdown = contextDocumentMarkdown(bundle);
  const html = contextDocumentHtml(bundle);
  assert.match(markdown, /## Executive summary and highlights/u);
  assert.match(markdown, /Not generated in this session/u);
  assert.match(markdown, /Example Author/u);
  assert.match(markdown, /A visible introductory fact/u);
  assert.match(markdown, /Question\?/u);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/u);
  assert.doesNotMatch(html, /<img src=x/u);
  assert.doesNotMatch(html, /<script/u);
  assert.match(html, /data:image\/svg\+xml/u);
  assert.match(html, /data:image\/png;base64,AAAA/u);
  assert.match(html, /<details open>/u);
  assert.match(html, /Some data was unavailable/u);
  assert.match(html, /A visible introductory fact/u);
});