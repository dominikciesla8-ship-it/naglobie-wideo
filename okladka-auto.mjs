// node okladka-auto.mjs DZIEŃ  → out/DZIEŃ/okladka.jpg (miniaturka 1080×1920) + out/DZIEŃ/okladka-mala.jpg (do YouTube, < 2 MB)
// AI wybiera z opisu: krótki nagłówek z wyróżnionym słowem, miejsce na mapie i (jeśli pasuje) osobę.
// Zdjęcie osoby: Wikimedia Commons, tylko wolne licencje; tło wycinane lokalnie. Autor zdjęcia trafia na koniec opisu posta.
// Każdy błąd = okładka bez osoby albo brak okładki; publikacja filmu nigdy na tym nie cierpi.
import fs from "node:fs"; import { execFileSync } from "node:child_process"; import Anthropic from "@anthropic-ai/sdk";
if (fs.existsSync(".env")) process.loadEnvFile(".env");
const day = process.argv[2], dir = `out/${day}`, out = `${dir}/okladka.jpg`;
if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node okladka-auto.mjs RRRR-MM-DD");
if (fs.existsSync(out)) { console.log("Okładka już jest:", out); process.exit(0); }
fs.mkdirSync(dir, { recursive: true });
const opisFile = `odcinki/${day}.opis.txt`, opis = fs.readFileSync(opisFile, "utf8");
const cfgFile = `odcinki/${day}.okladka.json`;
let C = fs.existsSync(cfgFile) ? JSON.parse(fs.readFileSync(cfgFile, "utf8")) : null;

if (!C) {
  const schema = { type: "object", additionalProperties: false, required: ["head", "person", "country", "place", "lon", "lat", "zoom"], properties: {
    head: { type: "string" }, person: { type: ["string", "null"] }, country: { type: ["string", "null"] }, place: { type: "string" }, lon: { type: "number" }, lat: { type: "number" }, zoom: { type: "number" } } };
  const ai = new Anthropic();
  const res = await ai.beta.messages.create({ model: process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5", max_tokens: 2000,
    system: `Projektujesz miniaturkę filmu newsowego Na Globie. Z opisu filmu wybierz NAJWAŻNIEJSZY temat (zwykle pierwsza linia) i zwróć:
- head: nagłówek po polsku, 3–6 słów, najwyżej 34 znaki, jedno zdanie bez kropek (także w środku) i bez dwukropków; dokładnie jedno kluczowe słowo otocz gwiazdkami, np. "Rosja ogłasza *świąteczny* rozejm". Tylko fakty z opisu, bez przesady i bez cudzysłowów.
- person: imię i nazwisko jednej znanej osoby publicznej, która jest bohaterem tego tematu (polityk, sportowiec itp.), w formie używanej na Wikipedii po angielsku (np. "Volodymyr Zelenskyy"); null, jeśli temat nie ma takiej osoby albo dotyczy ofiar, osób prywatnych lub przestępców.
- country: dwuliterowy kod ISO 3166-1 kraju, którego dotyczy temat (np. "ua", "pl", "us"); dla Unii Europejskiej "eu"; null, jeśli nie ma jednego kraju.
- place: krótka polska nazwa miejsca tematu (miasto albo kraj), lon/lat jego współrzędne, zoom 4–7 (kraj 4.5, miasto 6).`,
    messages: [{ role: "user", content: opis }], output_config: { effort: "low", format: { type: "json_schema", schema } } });
  C = JSON.parse(res.content.find((b) => b.type === "text").text);
  if (!/\*[^*]+\*/.test(C.head)) C.head = C.head.replace(/^(\S+)/, "*$1*");
}
C.date ??= day.startsWith("temat-") ? "WYJAŚNIAMY" : `${day.slice(8)}.${day.slice(5, 7)}`;

// zdjęcie osoby z Wikimedia Commons
async function photo(name) {
  const u = "https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({ action: "query", generator: "search", gsrnamespace: "6", gsrlimit: "20",
    gsrsearch: `${name} filetype:bitmap`, prop: "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: "1400", format: "json" });
  const H = { "User-Agent": "NaGlobieBot/1.0 (https://naglobie.pl)" };
  const d = await (await fetch(u, { headers: H })).json();
  const last = name.split(" ").at(-1).toLowerCase().slice(0, 6);
  const free = /^(cc by(-sa)? [\d.]+( [a-z]+)?|cc0|public domain)$/i;
  const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const c = Object.values(d.query?.pages ?? {}).map((p) => ({ p, i: p.imageinfo?.[0] })).filter(({ p, i }) => i && i.width >= 600 && i.height >= 500
      && p.title.toLowerCase().includes(last) && free.test(strip(i.extmetadata?.LicenseShortName?.value)) && !/signature|podpis|logo|flag|map/i.test(p.title))
    .map(({ p, i }) => ({ title: p.title, url: i.thumburl, year: +(p.title.match(/20[12]\d/)?.[0] ?? 0), lic: strip(i.extmetadata.LicenseShortName.value), author: strip(i.extmetadata?.Artist?.value).slice(0, 80) }))
    .sort((a, b) => b.year - a.year || (/crop/i.test(b.title) - /crop/i.test(a.title)));
  if (!c[0]) return null;
  const img = Buffer.from(await (await fetch(c[0].url, { headers: H })).arrayBuffer());
  fs.writeFileSync(`${dir}/osoba.jpg`, img);
  const { removeBackground } = await import("@imgly/background-removal-node");
  const blob = await removeBackground("file://" + process.cwd() + `/${dir}/osoba.jpg`, { model: "medium", output: { format: "image/png" } });
  const sharp = (await import("sharp")).default;
  const cut = await sharp(Buffer.from(await blob.arrayBuffer())).trim({ threshold: 10 }).png().toBuffer();
  const m = await sharp(cut).metadata();
  await sharp(cut).extract({ left: 0, top: 0, width: m.width, height: Math.min(m.height, Math.round(m.width * 1.25)) }).png().toFile(`${dir}/osoba.png`);
  return { file: `${dir}/osoba.png`, credit: `Fot. na okładce: ${c[0].author || "Wikimedia Commons"} (Wikimedia Commons, ${c[0].lic})` };
}
// 1) własna baza portretów (zdjecia/osoby.json), 2) Wikimedia Commons, 3) flaga kraju
function fromDb(name) {
  if (!fs.existsSync("zdjecia/osoby.json")) return null;
  const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/gi, "l").toLowerCase().trim();
  const n = norm(name), last = n.split(" ").at(-1);
  const db = Object.values(JSON.parse(fs.readFileSync("zdjecia/osoby.json", "utf8")));
  const hit = db.find((o) => o.aliases.some((a) => norm(a) === n)) ?? db.find((o) => o.aliases.some((a) => norm(a).split(" ").at(-1) === last && last.length > 3));
  return hit && fs.existsSync(hit.file) ? { file: hit.file, credit: `Fot. na okładce: ${hit.credit}` } : null;
}
let credit = null;
if (C.person && !C.photo) {
  const ph = fromDb(C.person);
  if (ph) { C.photo = ph.file; credit = ph.credit; console.log("Zdjęcie z bazy:", C.person); }
}
if (C.person && !C.photo) {
  try { const ph = await photo(C.person); if (ph) { C.photo = ph.file; credit = ph.credit; console.log("Zdjęcie:", C.person, "—", credit); } else console.log("Brak wolnego zdjęcia:", C.person); }
  catch (e) { console.log("Zdjęcie nie wyszło:", e.message); }
}
const flagFile = C.country && `node_modules/flag-icons/flags/4x3/${String(C.country).toLowerCase()}.svg`;
const flag = !C.photo && flagFile && fs.existsSync(flagFile) ? flagFile : null;
if (flag) console.log("Bez zdjęcia osoby — flaga:", C.country);
fs.writeFileSync(`${dir}/okladka.json`, JSON.stringify({ ...C, person: C.photo ?? null, flag, name: C.person }, null, 1));
execFileSync(process.execPath, ["okladka.mjs", `${dir}/okladka.json`, out], { stdio: "inherit" });
execFileSync("ffmpeg", ["-y", "-v", "error", "-i", out, "-q:v", "4", `${dir}/okladka-mala.jpg`]);
if (credit && !opis.includes("Fot. na okładce")) fs.writeFileSync(opisFile, opis.trimEnd() + `\n\n${credit}\n`);
console.log("Okładka:", out);
