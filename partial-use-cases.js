import { JSONParser } from "@streamparser/json";
import { validateChatToolResult } from "./chat-tool-contracts.js";

export function recoverPartialUseCases(text) {
  if (typeof text !== "string" || text.length > 100000) return null;
  const source = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  const start = source.indexOf("{");
  if (start < 0) return null;
  const parser = new JSONParser();
  let region;
  const useCases = [];
  const warnings = [];
  parser.onValue = ({ value, key, stack }) => {
    if (stack.length === 1 && key === "region" && typeof value === "string") region = value;
    if (stack.length !== 2 || !Number.isInteger(key)) return;
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return;
    if (stack[1].key === "useCases" && useCases.length < 5
      && validateChatToolResult("use-cases", { region: "", useCases: [value], warnings: [] })) useCases.push(value);
    if (stack[1].key === "warnings" && warnings.length < 20
      && validateChatToolResult("use-cases", { region: "", useCases: [], warnings: [value] })) warnings.push(value);
  };
  try {
    parser.write(source.slice(start));
  } catch {
    return null;
  }
  if (parser.isEnded) return null;
  try {
    parser.end();
    return null;
  } catch {
    if (typeof region !== "string" || !useCases.length) return null;
    warnings.push({ field: "response", reason: "The response was incomplete. Only complete, schema-valid use cases are shown; additional use cases or warnings may be missing. Retry to request the full result.", severity: "warning" });
    return { region, useCases, warnings };
  }
}