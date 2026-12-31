// Builds the self-contained static site in bangla/dist: this page, the engine workers taken from web/index.html,
// the WebAssembly builds and only the models Bangla needs. No dependencies: node bangla/build.mjs
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, ".."), dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "models"), { recursive: true });
cpSync(join(here, "src"), dist, { recursive: true });
cpSync(join(here, "vercel.json"), join(dist, "vercel.json"));

const demo = readFileSync(join(root, "web/index.html"), "utf8");
const script = id => {
  const m = demo.match(new RegExp(`<script id="${id}" type="text/plain">([\\s\\S]*?)</script>`));
  if (!m) throw new Error(`web/index.html has no <script id="${id}">`);
  return m[1];
};
writeFileSync(join(dist, "engine.js"), script("threads-src") + script("worker-src"));
writeFileSync(join(dist, "helper.js"), script("helper-src"));

for (const f of ["tinyasr", "tinyasr-relaxed", "tinyasr-mt", "tinyasr-mt-relaxed"])
  cpSync(join(root, `web/${f}.wasm`), join(dist, `${f}.wasm`));
for (const f of ["bn.tzf", "gu-bn-pa-si-or-as.tzf", "silero_vad.onnx", "tinypar.tpar"])
  cpSync(join(root, `models/${f}.gz`), join(dist, `models/${f}.gz`));
console.log("built", dist);
