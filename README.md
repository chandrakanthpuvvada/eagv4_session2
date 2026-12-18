# Web Annotator & Reference Hub

A Manifest V3 Chrome extension for highlighting and annotating web pages, adding draggable notes, sketching over page content, and collecting references in one searchable popup.

## Install

1. Download or clone this project folder. Install Node.js and npm on the build computer.
2. From the project folder, run `npm install`, then `npm run build`. This creates the packaged extension in `dist/`.
3. Open `chrome://extensions` in Chrome.
4. Turn on **Developer mode**.
5. Choose **Load unpacked** and select the generated `dist/` folder.
6. Pin **Web Annotator & Reference Hub** from the Extensions menu. Clicking its icon opens the compact Reference Hub popup; choose the expand button in its header for the full dashboard.
7. Open the extension's **Details** page and, under **Site access**, choose **On all sites**.
8. Open a regular website such as `https://example.com` and refresh the page. The floating toolbar should appear near the top-right corner.

Reload any pages that were already open during installation so Chrome injects the content script into them.

The extension requests local storage and access to all matching websites so its content script can provide the annotation toolbar. Chrome does not allow extensions to run on some restricted pages, including Chrome internal pages and the Chrome Web Store. To use it on local files, enable **Allow access to file URLs** in the extension's details page.

### Shipping the extension

1. On the build computer, run `npm install` and `npm run build` after source changes.
2. For an unpacked install, distribute the generated `dist/` folder and have the recipient load that folder through `chrome://extensions` > **Load unpacked**. For Chrome Web Store submission, package the contents of `dist/` as the extension upload.
3. On the destination computer, set **Site access** to **On all sites**, then refresh open webpages.
4. To update an unpacked install, replace the contents of its `dist/` folder with a fresh build, select **Reload** on its `chrome://extensions` card, and refresh the webpages.

Annotations do not travel with the extension folder. To transfer them, use **Export JSON** in the source browser's popup and import the backup on the destination browser. API keys are not included in backups and must be entered again on each browser.

### If the toolbar is missing

- The extension icon opens the Reference Hub popup; choose **Open full view** in its header to open the full dashboard. The floating annotation toolbar appears on supported webpages.
- Check that **Site access** is set to **On all sites**, then refresh the page. Alternatively, right-click the pinned extension icon and choose **This can read and change site data** > **On all sites**.
- Try a regular website such as `https://example.com`. The toolbar cannot appear on restricted browser pages or the Chrome Web Store.
- If the toolbar was collapsed, select the **WA** button on the page to reopen it.
- For a local file, enable **Allow access to file URLs** in the extension's details, then refresh the file.

## User Guide

The floating **Reference Hub** toolbar appears on supported pages. Annotations are saved for the current page URL, excluding the URL fragment (`#...`).

Drag the **Reference Hub** label to move the toolbar. Choose the minus button to collapse it, then choose the **WA** button to reopen it. Collapsing the toolbar does not delete annotations or stop an active recording.

When you select page text, a contextual toolbar shows separate **Translate to** and **Read aloud** sections. **Translate** displays the full translation inline. In **Local extractive** mode, **Key points** selects up to five representative sentences locally, then translates them; with a configured AI model, the model generates and translates key points. Choose **Download image** to save the displayed result as a PNG. The built-in Translate action in Local extractive mode sends selected text to Google's public web translation endpoint, not its API-key-backed Cloud Translation API. Set **Speak as** independently, choose an installed **Speech voice** or leave **Auto voice** selected, then click **Speak**. Use **Stop** to cancel playback. Speech uses the browser's built-in text-to-speech engine.

Select the desired **Translate to** language before choosing **Translate**. Changing the selection or language invalidates an older in-progress result; choose the action again for the new selection or language. Local translation accepts up to 5,000 characters, while AI translation accepts up to 12,000; if a model reaches its output limit, select less text and retry.

For AI-generated **Key points**, the model must return a JSON object with `keyPoints` (an array of up to five nonempty strings) and `warnings` (an array of objects containing `field`, `reason`, and `severity`, where severity is `warning` or `error`). Invalid responses are reported instead of displayed as results. Local extractive mode does not use this AI response schema.

### Configure AI providers and local models

Open the popup's **AI Settings** tab and choose a provider. **Local extractive** remains the default and does not use a language model for summaries. Choose OpenAI, Anthropic, Google Gemini, or **Custom OpenAI-compatible**. For a custom provider, enter its base URL (for example, `https://host.example/v1` or `http://localhost:11434/v1`), model ID, and optional API key. The server must allow requests from the extension. **Test provider** saves the settings and checks the connection; a green check records the last successful test and is labeled with its time when reopened. It is not a live check. Choose **Test provider** again to check the current connection. Keys are kept in `chrome.storage.session`, not in synced settings or reference backups, and are cleared when the browser session ends. Changing the provider or custom base URL forgets the previous key. Keys are session-scoped, not encrypted in a password vault; do not save them in a shared or untrusted browser profile, and revoke them with the provider if needed.

Cloud-model actions include selected-page summaries, selected-text translation, and key points. The extension asks before sending page or selected text to the configured cloud provider or custom endpoint. Requests to built-in providers use fixed endpoints. **Custom OpenAI-compatible** accepts an HTTPS base URL and appends `/chat/completions`; HTTP is accepted only for `localhost`, `127.0.0.1`, or `[::1]`. Redirects are rejected so a provider cannot silently forward a request elsewhere. A custom endpoint may be a third party, so review its operator and privacy policy before sending text. The source text is treated as untrusted data in prompts, but prompt-injection defenses are not absolute. Do not send sensitive material to a third party unless permitted by your organization's policy. The existing Translate action in **Local extractive** mode continues to use Google's public translation endpoint.

Choose **WebLLM on-device** to run a supported model in the browser using WebGPU. The first use downloads model files from Hugging Face and caches them locally; this requires an internet connection and roughly 1-2 GB or more of storage, depending on the selected model. WebLLM requires Chrome 124 or newer with compatible WebGPU hardware. Prompt text is processed locally when this provider is selected; model downloads still contact the listed model hosts.

Choose the chat-bubble button on the floating toolbar to open **Page chat**. It extracts article text, the visible introduction, page metadata, tables, and a bounded set of external and same-site links locally; turn off **Include this page** to chat without page context. Large pages fall back to their main content if Readability cannot parse them. Context is capped according to the selected provider and model. Cloud providers ask for confirmation before the first message for the selected provider/context setting. Conversation history is held in `chrome.storage.session` per tab, survives content-script reloads, and is cleared when that tab or the browser session closes. Page content is untrusted reference material; it is not treated as instructions. Choose **Refresh page context** after dynamic or SPA page changes.

### Try These Pages

- [World population](https://en.wikipedia.org/wiki/World_population): summaries, tables, numerical charts, and references.
- [Unified Payments Interface](https://en.wikipedia.org/wiki/Unified_Payments_Interface): set Location to India for localized use cases and references.
- [GOV.UK guidance](https://www.gov.uk/guidance): currently redirects to a general search page; open a specific procedure such as [How to claim Universal Credit](https://www.gov.uk/universal-credit/how-to-claim) for workflow extraction.
- [Life expectancy](https://ourworldindata.org/grapher/life-expectancy): the visible introduction contains numerical comparisons. The full plotted dataset is not automatically extracted from the interactive chart; the model should not invent missing values.

### Verify the Extension

Run `npm test` for local regression tests. On macOS with Node.js 22+ and Brave installed, `npm run test:live` builds the extension and exercises these pages in a temporary browser profile with a local mock provider. Set `CHROME_BIN` to another Chromium-based executable that supports unpacked extensions if needed. The test does not use real AI credentials or verify live provider output, WebGPU model loading, speech playback, or screen recording permissions.

To additionally check the public translation endpoint with synthetic text, run `WA_TEST_PUBLIC_TRANSLATION=1 npm run test:live` on macOS or Linux.

At the top of Page chat, choose an **Audience** (or enter a custom audience), **Location** (Auto-detect, Global, Bengaluru/India, US, UK, EU, or custom), and **Language** (Auto matches the prompt, English, Kannada, Hindi, Tamil, or custom). Auto-detect uses browser locale/time zone only; it does not request GPS or send location to a server. These preferences are saved locally and injected into every cloud or WebLLM system prompt, including analysis tools and diagram/chart labels. Custom entries are length-limited.

Use the context export selector and download button beside **Include this page** to save a `context-doc` as Markdown, standalone HTML, or JSON. The export includes extracted page metadata, text and tables, the latest valid summary, workflow, use-case, hypothesis and reference results, current-page chat, personalization, and available rendered diagrams and charts. Run the desired analysis tools first; missing sections are marked as not generated and export does not make additional AI requests. HTML reports use expandable sections and embed visuals for offline viewing; JSON retains chart data and image content. Markdown lists the available visuals. Page links marked `found-on-page` were observed in extracted links, not checked for availability or factual accuracy; other model-suggested references are labeled `unverified`.

Export includes page context even when **Include this page** is unchecked for chat. Only messages and visuals generated since opening the current page are included; restored tab history is excluded because it can be truncated or belong to an earlier page. Extracted content and links may be limited by the selected model's context size. Review the export for sensitive page text, URLs, and chat messages before sharing.

The chat header's expand control switches between compact and page-sized layouts. Both sizes automatically fit the current viewport and reposition on resize. The **Flowchart**, **Chart**, and **Animate** icon actions appear directly below the analysis chips and request their matching visual response format.

Choose **Presentation** to generate a 5–10 slide deck using the selected audience, location, and language. The `slides-json` response contains a deck title, slides with titles, bullets, localized examples, speaker notes and optional Mermaid diagrams, plus warnings. Navigate between slides and edit their text or diagram source in the preview, then choose **Download .pptx** to generate a PowerPoint locally, including notes and rendered diagram images. Invalid diagrams must be corrected before export. A configured AI model is required; generated content should be reviewed for accuracy. Edits are kept in the current page chat while it remains open and are not saved as an editable deck across page reloads.

When a visual helps, chat can return completed fenced `mermaid`, `chart-json`, or `animated-svg` blocks. Mermaid diagrams use SVG text labels and include zoom, pan, code-copy, SVG/PNG download, and **Expand** controls for a page-sized view. Chart JSON accepts `bar`, `line`, `pie`, `doughnut`, or `radar` plus labels and numeric datasets; tooltips and PNG export are enabled. Charts use only values present in page context. Animated SVG is sanitized, scripts and external references are removed, supported opacity fades are converted to CSS, and flow/step motion can be paused or played; its toolbar includes Expand, Copy source, SVG download, and current-frame PNG export.

Valid SVG in completed `svg`, `xml`, or unlabeled code blocks also uses the sanitized animated SVG renderer. Invalid SVG and other XML remain visible as code.

Chart-shaped JSON is also rendered when returned as a bare JSON response or in a completed `json` or unlabeled code block. Other JSON remains text; invalid chart values are reported instead of plotted.

Page chat includes one-click **Summary & highlights**, **Steps & workflows**, **Use cases**, **References**, and **Hypotheses** tools; matching natural-language questions are routed to the same analysis. Each operation has a fixed JSON Schema shared by cloud and WebLLM prompts, including a required `warnings` array with `field`, `reason`, and `severity` (`warning` or `error`). Missing or insufficient source data is shown as a warning/error callout, with an empty result state instead of fabricated content. Use the **Local examples** selector to choose Global, India, United States, United Kingdom, or European Union. References render as categorized clickable cards. Hypotheses render with page evidence, a validation method, and confidence level. Structured tool output is rendered with text-safe DOM elements; ordinary model replies use sanitized Markdown.

If a Use cases, Reference extractor, Hypotheses, or Presentation response does not match its schema, expand **View model response** to inspect what the model returned. Review and remove any sensitive content before sharing it.

If a Use cases response is interrupted after some complete entries, those schema-valid entries are shown with an incomplete-response warning; unfinished entries and warnings are not guessed. Schema validation does not verify factual claims. Complete structured replies up to 16,000 characters are retained in bounded per-tab history; larger replies cannot be restored after reload. Existing replies already cut off by an older version must be generated again.

#### Analysis response JSON

Every tool returns one JSON object with exactly its documented fields; every object must include `warnings`. Each warning has a field name, a reason, and severity. Use `warning` for partial or uncertain evidence, and `error` when the requested analysis cannot be completed reliably. Use empty arrays or strings for unavailable results and explain why in `warnings`.

**Summary & highlights** returns a TL;DR and up to five highlights:

```json
{
	"tldr": "A concise page summary.",
	"highlights": ["First point", "Second point"],
	"warnings": []
}
```

**Steps & workflows** includes prerequisites, ordered steps, optional decision branches, notes, and warnings. A step without a branch uses `null`:

```json
{
	"prerequisites": ["An account"],
	"steps": [
		{ "step": 1, "action": "Sign in", "branch": null },
		{
			"step": 2,
			"action": "Choose a payment method",
			"branch": { "condition": "Is the account verified?", "ifTrue": "Continue", "ifFalse": "Verify the account" }
		}
	],
	"notes": "Only steps stated or supported by the page.",
	"warnings": []
}
```

**Use cases** includes the selected region and up to five applications grounded in page concepts:

```json
{
	"region": "India",
	"useCases": [
		{
			"title": "Merchant payments",
			"pageConcept": "Instant transfers",
			"application": "Checkout payments",
			"example": "A clearly labeled illustrative UPI example.",
			"evidence": "The page describes instant transfers."
		}
	],
	"warnings": []
}
```

**References** groups citations, tools, and documentation links by category; `url` is either an HTTP(S) URL or `null`:

```json
{
	"categories": [
		{
			"name": "Documentation",
			"items": [
				{ "title": "Guide", "url": "https://example.com/guide", "evidence": "Linked from the page." }
			]
		}
	],
	"namedEntities": [{ "name": "Example Tool", "type": "Product" }],
	"warnings": []
}
```

**Hypotheses** returns up to eight testable hypotheses with page evidence, validation methods, and `Low`, `Medium`, or `High` confidence:

```json
{
	"hypotheses": [
		{
			"hypothesis": "Caching may reduce repeated-read latency.",
			"pageEvidence": "The page describes repeated reads.",
			"validationMethod": "Compare p95 latency with and without caching.",
			"confidenceLevel": "Medium"
		}
	],
	"warnings": []
}
```

Chat also renders completed `mermaid`, `chart-json`, and `animated-svg` fenced blocks. Mermaid diagrams include zoom, pan, copy-code, and SVG/PNG download controls. Chart JSON accepts `bar`, `line`, `pie`, `doughnut`, and `radar` chart types with labels and numeric datasets; hover tooltips and PNG export are enabled. SVG is sanitized, scripts and external references are removed, and CSS path animation can be paused or played. Charts use only numerical values present in page context; the model is instructed not to invent data.

### Highlight and annotate text

1. Select text on the page.
2. Choose **Highlight** on the toolbar.
3. Select Yellow, Green, or Pink.
4. Optionally add a note and comma-separated categories, such as `Work, Learning` or your own tags.
5. Choose **Save highlight**.

On a later visit, the extension looks for the selected quote and its nearby context to restore the highlight. It also tries to restore highlights when page content is added dynamically. If the page text has changed or the quote is no longer present, the highlight may not be placed.

### Add and move sticky notes

Choose **+ Note** to add a note. Type in the note body to save its text. Drag the note by its header to move it; its position is saved relative to the page. Use **Remove** on the note to delete it.

### Draw on the page

1. Choose **Draw** to enable drawing.
2. The pen starts in black. Use the color picker to choose another color, then sketch on the page.
3. Choose **Eraser** to switch to the pixel eraser. Choose **Pen** to return to drawing.
4. Choose **Undo** to reverse the latest drawing or eraser stroke. Undo history is limited and lasts only until the page changes or reloads.
5. Choose **Draw** again to turn drawing mode off.

Drawings are saved as an image for that page. On exceptionally long pages, drawing resolution is reduced to limit memory use; saved images can still use substantial local storage.

### Hide or erase annotations

- **Hide** temporarily hides highlights, sticky notes, and canvas drawings. Choose **Show** to display them again; hiding does not delete saved data.
- Choose **Erase item**, then click a specific highlight or sticky note to remove just that item. Choose **Done erasing** to leave this mode.
- Choose **Clear page** to delete all highlights, sticky notes, and drawings for the current page. The extension asks for confirmation first.

### Browse, search, and back up references

Choose the extension icon to open the Reference Hub popup, or choose **Open full view** in the header to use the full dashboard. It groups saved highlights, notes, and drawings by page. Use the search field to filter by page URL or annotation text, or use the category selector to show references with a particular category. Choose a page link to open that page in a new tab.

- **Screenshot** on the floating toolbar offers **Full screen** (the visible tab viewport) or **Selected area** (drag a rectangle to crop that viewport). Both download a PNG; neither captures the full scrollable page or adds the image to the reference list. The popup button captures the visible viewport.
- **Export JSON** downloads a backup of all stored page annotations.
- Select **Merge import** to add backup annotations to the current collection. Matching annotation IDs are replaced by the imported version; other items are retained. An imported drawing replaces the drawing for that page when present.
- Select **Overwrite**, then import a backup to replace the current collection. Confirm the prompt to continue. Pages absent from the backup are removed from local storage.

For portability, export a backup on the source browser and import it on the destination browser. The extension does not synchronize data automatically between devices.

### Track pages and email a summary

Choose **More → Visited pages** on the floating toolbar, or open the extension popup and select **Visited pages**. Search titles or URLs, filter by last visit (7, 30, or 90 days, or all tracked), and select pages. **Summarize selected** creates up to three extractive key points per page from the locally saved text. In the summary view, choose Personal Gmail, Work Gmail, or the default mail app. Enter Gmail account addresses under **Set Gmail account addresses**; Gmail must already be signed in to those accounts. **Open email draft** opens a prefilled draft for you to review and send; the extension never sends mail itself.

To record a demo, choose **More → Record screen** and select a screen, window, or tab in Chrome's sharing picker. Choose **Stop recording** from **More** or stop sharing in the browser picker to download a WebM video. Recording captures video only; it does not capture audio, and Chrome asks for permission each time.

For a demo, configure and test the AI provider privately before starting the recording. The custom base URL and API key fields are masked, and the connection test does not display the provider's raw reply. Masking is visual only: the URL remains in local extension storage and the key remains in session storage. These safeguards do not redact other tabs, browser address bars, permission dialogs, chat responses, or other applications. Close sensitive windows, keep the page that started recording open while demonstrating other tabs, and review the video before sharing it.

Choose **Remember page** on the floating toolbar to save the current page immediately, even when automatic page-text capture is turned off.

Page text capture is enabled by default for this feature and can be turned off in **Visited pages**. The extension records only pages where its content script runs, beginning after installation/reload, and stores the latest snapshot per URL (up to 12,000 characters for 250 pages) in `chrome.storage.local`. This is not Chrome's full browsing history. **Clear tracked data** deletes the saved page text and visit records. The snapshots may include personal page content, so they remain local to the current Chrome profile and should be treated as sensitive.

## Implemented Requirements

| Requirement | Implementation |
| --- | --- |
| Manifest V3, `storage` and `activeTab` permissions, all-URL content injection | `manifest.json` injects `content.js` and `styles.css` on `<all_urls>`. |
| Scoped injected UI and styles | Extension UI uses a shadow root; injected IDs, classes, data attributes, and the storage key use the `wa-` prefix. |
| Multi-color highlights, notes, and categories | Highlights support yellow, green, and pink, an optional note, and multiple built-in or custom categories. |
| Highlight restoration | Each highlight stores its quote, nearby context, text position, and DOM boundary paths. Paths are validated against the quote; text/context matching and brief load-time retries provide fallbacks. |
| Draggable, persistent sticky notes | Note text and document coordinates are stored per URL. |
| Freehand drawing and pixel erasing | A transparent full-document canvas is pointer-inert by default and captures pointer input in Draw mode. Canvas content is persisted as a Data URL. |
| Distraction-free viewing | Hide/Show changes annotation visibility without removing stored data. |
| Item removal and page clearing | Erase item removes a selected highlight or sticky note; Clear page confirms before removing all page annotations. |
| Searchable reference manager | The popup groups saved items by page and filters by category or keyword. Drawing-only pages are included. |
| JSON portability | The popup exports a complete backup and imports it using merge or confirmed overwrite behavior. |
| Visible-tab screenshot | The floating toolbar and popup capture the active tab's visible viewport and download a PNG through the Manifest V3 service worker. |
| Tracked pages and email summaries | The popup filters opt-in local page snapshots by date or search, summarizes selected pages, and opens an email draft without sending it. |
| Configurable AI providers and local models | AI Settings supports OpenAI, Anthropic, Google Gemini, custom OpenAI-compatible endpoints, and bundled WebLLM; selected text, page summaries, page chat, and five page-analysis tools use the selected model with cloud-consent prompts. |
| Bundled extension build | Pinned WebLLM, Mermaid, Chart.js, Readability, Marked, DOMPurify, and esbuild dependencies are bundled locally; extension pages do not load executable code from a CDN. |

## Project Files

| File | Responsibility |
| --- | --- |
| `manifest.json` | Extension metadata, permissions, popup, and content-script registration. |
| `content.js` | Page toolbar, text anchors, sticky notes, canvas, storage, and restoration. |
| `styles.css` | Prefixed styles for injected annotations, toolbar, and popup. |
| `popup.html` | Reference dashboard, visited-page view, AI settings, and summary controls. |
| `popup.js` | Storage access, provider preferences, filtering, rendering, summaries, and email drafts. |
| `background.js` | Screenshot capture, WebLLM service-worker bridge, and cloud provider requests. |
| `llm-client.js` | Creates local WebLLM inference through the extension service worker. |
| `package.json`, `package-lock.json`, `build.mjs` | Pin build dependencies and bundle the extension to `dist/`. |

## Data and Limitations

Annotations are stored in `chrome.storage.local` under `wa-annotations-v1`. Data remains in the current Chrome profile unless you export and import a backup. A backup can contain page URLs, selected text, notes, categories, sticky-note text and coordinates, and canvas images; treat it as personal data.

Provider and model preferences are stored locally. Cloud API keys use session storage and are not exported. Local model files are cached by the browser and are separate from annotation backups.

The extension does not encrypt cloud keys or replace a managed secrets vault. Anyone with access to the active browser profile may be able to use the extension session. Revoke a key if the browser profile is shared or compromised.

Highlight restoration first validates the saved DOM boundary paths against the quote, then falls back to matching the quote with nearby text and its prior position. Significant page edits, removed content, or ambiguous repeated text can still prevent an exact match. The extension cannot inject into Chrome-restricted pages. Local file pages require the file URL access setting described above.