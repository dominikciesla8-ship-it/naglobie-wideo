// node okladka.mjs plik.json [wyjście.jpg] → okładka 1080×1920 w stylu „data + twarz + globus + nagłówek”
// JSON: { date: "14.12" | "WYJAŚNIAMY" | "CZY WIESZ, ŻE…", head: "Rosja ogłasza *świąteczny* rozejm", person: "ścieżka.png" | null, place, lon, lat, zoom }
import fs from "node:fs"; import puppeteer from "puppeteer-core";
const [inp, out = inp.replace(/\.json$/, ".jpg")] = process.argv.slice(2);
const C = JSON.parse(fs.readFileSync(inp, "utf8")), b64 = (f) => fs.readFileSync(f).toString("base64");
if (C.person) C.person = `data:image/${C.person.endsWith(".webp") ? "webp" : "png"};base64,` + b64(C.person);
if (C.flag) C.flag = "data:image/svg+xml;base64," + b64(C.flag);
const font = (w, n) => `@font-face{font-family:Fira;font-weight:${w};src:url(data:font/woff2;base64,${b64(`assets/FiraSans-${n}.woff2`)})}`;
const html = fs.readFileSync("okladka.html", "utf8").replace("/*FONTS*/", font(700, "Bold") + font(900, "Black"))
  .replace("LOGO", () => "data:image/png;base64," + b64("assets/logo-light.png"))
  .replace("/*MAPLIBRE*/", () => fs.readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.js", "utf8"))
  .replace("/*MAPCSS*/", () => fs.readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8"))
  .replace("/*DATA*/", () => `const C=${JSON.stringify(C).replace(/</g, "\\u003c")};`);
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const pg = await br.newPage(); await pg.setViewport({ width: 1080, height: 1920 });
pg.on("pageerror", (e) => console.error("STRONA:", e.message));
await pg.setContent(html); await pg.evaluate(() => Promise.race([window.READY, new Promise((r) => setTimeout(r, 30000))])); await pg.evaluate(() => document.fonts.ready);
fs.writeFileSync(out, Buffer.from(await pg.screenshot({ type: "jpeg", quality: 92 }))); console.log(out);
await br.close(); process.exit(0);
