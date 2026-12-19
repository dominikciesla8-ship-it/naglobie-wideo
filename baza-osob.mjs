// node baza-osob.mjs [--tylko "Nazwisko"] → zdjecia/osoby/<slug>.webp + zdjecia/osoby.json
// Własna baza portretów do okładek: zdjęcie z infoboksu Wikipedii (Wikidata P18, Wikimedia Commons),
// tylko wolne licencje (CC BY / CC BY-SA / CC0 / domena publiczna), tło wycięte, kadr popiersia.
// Lista osób: zdjecia/osoby-lista.json — [{ name: "Donald Tusk", en: "Donald Tusk", aliases: ["Tusk"] , file?: "File:…" }]
// "file" pozwala ręcznie wskazać lepsze zdjęcie z Commons zamiast domyślnego z infoboksu.
import fs from "node:fs";
import sharp from "sharp";
const H = { "User-Agent": "NaGlobieBot/1.0 (https://naglobie.pl)" };
const DIR = "zdjecia/osoby", DB = "zdjecia/osoby.json";
fs.mkdirSync(DIR, { recursive: true });
const lista = JSON.parse(fs.readFileSync("zdjecia/osoby-lista.json", "utf8"));
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, "utf8")) : {};
const only = process.argv.includes("--tylko") ? process.argv[process.argv.indexOf("--tylko") + 1] : null;
const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const FREE = /^(cc[ -]by(-sa)?[ -][\d.]+( [a-z]+)?|cc0( 1\.0)?|public domain|pd[- ].*|ogl( v?\d)?|attribution|godl-india)$/i;
const get = async (u) => { for (let i = 0; i < 3; i++) { try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(60000) }); if (r.ok) return r; } catch {} await new Promise((r) => setTimeout(r, 2000)); } throw new Error("pobieranie: " + u.slice(0, 90)); };

async function p18(en) {
  const u = "https://www.wikidata.org/w/api.php?" + new URLSearchParams({ action: "wbgetentities", sites: "enwiki", titles: en, props: "claims", format: "json" });
  const d = await (await get(u)).json();
  const e = Object.values(d.entities ?? {})[0];
  return e?.claims?.P18?.[0]?.mainsnak?.datavalue?.value ?? null;
}
async function info(file) {
  const u = "https://commons.wikimedia.org/w/api.php?" + new URLSearchParams({ action: "query", titles: file.startsWith("File:") ? file : "File:" + file,
    prop: "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: "1400", format: "json" });
  const p = Object.values((await (await get(u)).json()).query.pages)[0];
  const i = p.imageinfo?.[0]; if (!i) return null;
  return { title: p.title, url: i.thumburl, page: i.descriptionurl, lic: strip(i.extmetadata?.LicenseShortName?.value), author: strip(i.extmetadata?.Artist?.value).slice(0, 90) };
}

const { removeBackground } = await import("@imgly/background-removal-node");
for (const o of lista) {
  if (only && o.name !== only) continue;
  const id = slug(o.name);
  if (db[id] && !only) { continue; }
  try {
    const file = o.file ?? (await p18(o.en ?? o.name));
    if (!file) { console.log(`✗ ${o.name}: brak zdjęcia w infoboksie`); continue; }
    const im = await info(file);
    if (!im || !FREE.test(im.lic)) { console.log(`✗ ${o.name}: licencja „${im?.lic}” — pomijam`); continue; }
    const raw = Buffer.from(await (await get(im.url)).arrayBuffer());
    // "jasniej": ciemny garnitur na ciemnym tle — maskę liczymy na rozjaśnionej kopii, kolory bierzemy z oryginału
    const tmp = `${DIR}/.${id}.jpg`;
    fs.writeFileSync(tmp, await (o.jasniej ? sharp(raw).modulate({ brightness: 1.9 }).linear(1.3, 10) : sharp(raw)).jpeg({ quality: 95 }).toBuffer());
    const blob = await removeBackground("file://" + process.cwd() + "/" + tmp, { model: "medium", output: { format: "image/png" } });
    fs.rmSync(tmp);
    let png = Buffer.from(await blob.arrayBuffer());
    if (o.jasniej) {
      const alpha = await sharp(png).extractChannel(3).toBuffer();
      png = await sharp(raw).resize((await sharp(png).metadata()).width).removeAlpha().joinChannel(alpha).png().toBuffer();
    }
    // przycinamy do sylwetki, potem do popiersia (wysokość najwyżej 1,25 × szerokość, od góry)
    const cut = await sharp(png).trim({ threshold: 10 }).png().toBuffer();
    const m = await sharp(cut).metadata();
    const h = Math.min(m.height, Math.round(m.width * 1.25));
    await sharp(cut).extract({ left: 0, top: 0, width: m.width, height: h }).resize({ width: 900, height: 1100, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 88, alphaQuality: 90 }).toFile(`${DIR}/${id}.webp`);
    db[id] = { name: o.name, aliases: [o.name, o.en, ...(o.aliases ?? [])].filter(Boolean), file: `${DIR}/${id}.webp`,
      credit: `${im.author || "autor nieznany"} (Wikimedia Commons, ${im.lic})`, source: im.page };
    fs.writeFileSync(DB, JSON.stringify(db, null, 1));
    console.log(`✓ ${o.name} — ${im.lic}, ${im.author.slice(0, 40)}`);
  } catch (e) { console.log(`✗ ${o.name}: ${e.message}`); }
}
