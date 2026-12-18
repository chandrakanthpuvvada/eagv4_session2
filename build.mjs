import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

const outputDirectory = new URL("./dist/", import.meta.url);
await mkdir(outputDirectory, { recursive: true });

for (const file of ["manifest.json", "popup.html", "styles.css"]) {
  await copyFile(new URL(`./${file}`, import.meta.url), new URL(`./dist/${file}`, import.meta.url));
}

await Promise.all([
  build({ entryPoints: ["background.js"], bundle: true, format: "esm", platform: "browser", target: "chrome120", outfile: "dist/background.js" }),
  build({ entryPoints: ["popup.js"], bundle: true, format: "esm", platform: "browser", target: "chrome120", outfile: "dist/popup.js" }),
  build({ entryPoints: ["content.js"], bundle: true, format: "iife", platform: "browser", target: "chrome120", outfile: "dist/content.js" }),
  build({ entryPoints: ["llm-client.js"], bundle: true, format: "esm", platform: "browser", target: "chrome120", outfile: "dist/llm-client.js" })
]);