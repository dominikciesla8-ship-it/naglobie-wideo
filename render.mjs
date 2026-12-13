// node render.mjs 2026-11-28 -> out/2026-11-28/film.mp4 (9:16, Reels)
import fs from "node:fs"; import path from "node:path"; import { execFileSync, spawn } from "node:child_process"; import puppeteer from "puppeteer-core";
if (fs.existsSync(".env")) process.loadEnvFile(".env");
const day = process.argv[2], stills = process.argv.includes("--stills"), styl = process.argv.find((a) => a.startsWith("--styl="))?.slice(7) ?? "1", suf = styl === "1" ? "" : `-${styl}`;
// dzień (RRRR-MM-DD) albo nazwa odcinka tematycznego (np. temat-kijow, z --styl=temat)
if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node render.mjs RRRR-MM-DD");
const ep = JSON.parse(fs.readFileSync(`odcinki/${day}.json`)), dir = `out/${day}`, FPS = 30, GAP = 0.4;
fs.mkdirSync(dir, { recursive: true });
const ff = (...a) => execFileSync("ffmpeg", ["-y", "-v", "error", ...a]);
const dur = (f) => +execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]);
const key = process.env.ELEVENLABS_API_KEY, voice = process.env.ELEVENLABS_VOICE_ID;
// <napis|wymowa> — na ekranie cyfry, lektor czyta odmienione słowa
const parse = (t) => { const toks = []; let say = "", last = 0;
  const add = (show, spoken) => { toks.push({ show, spoken }); };
  for (const m of t.matchAll(/<([^|>]+)\|([^>]+)>/g)) { add(t.slice(last, m.index), null); add(m[1], m[2]); last = m.index + m[0].length; } add(t.slice(last), null);
  const words = []; let glue = false;
  for (const k of toks) { const spoken = k.spoken ?? k.show; const s0 = say.length; say += spoken;
    if (k.spoken !== null) { const w = { w: k.show, a: s0, b: say.length }; const p = words.at(-1); if (p && s0 && !/\s/.test(say[s0 - 1])) { p.w += w.w; p.b = w.b; } else words.push(w); glue = true; }
    else { for (const m of k.show.matchAll(/\S+/g)) { if (glue && m.index === 0) { words.at(-1).w += m[0]; words.at(-1).b += m[0].length; } else words.push({ w: m[0], a: s0 + m.index, b: s0 + m.index + m[0].length }); } if (k.show) glue = false; } }
  return { say, words }; };
// Pobieranie z limitem 60 s i 3 próbami — jedno zawieszone połączenie nie może zepsuć filmu
async function get(url, opt = {}) {
  for (let n = 1; ; n++) {
    try { return await fetch(url, { ...opt, signal: AbortSignal.timeout(60_000) }); }
    catch (e) { if (n >= 3) throw e; console.log(`Ponawiam (${n}/3): ${url.split("?")[0]}`); await new Promise((r) => setTimeout(r, 3000 * n)); }
  }
}
let at = 0;
for (const [i, s] of ep.scenes.entries()) {
  const { say, words } = parse(s.text), stem = `${dir}/glos-${i}`, stamp = JSON.stringify([say, !!key, voice, "eleven_v4"]);
  if (!fs.existsSync(stem + ".key") || fs.readFileSync(stem + ".key", "utf8") !== stamp) {
    if (key) { if (!voice) throw new Error("Brak ELEVENLABS_VOICE_ID");
      const r = await get(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`, { method: "POST", headers: { "xi-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify({ text: say, model_id: "eleven_v4" }) });
      if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const j = await r.json(); fs.writeFileSync(stem + ".raw.mp3", Buffer.from(j.audio_base64, "base64")); fs.writeFileSync(stem + ".json", JSON.stringify(j.alignment));
      ff("-i", stem + ".raw.mp3", "-ar", "44100", "-ac", "1", stem + ".wav");
    } else { fs.rmSync(stem + ".json", { force: true }); execFileSync("say", ["-v", "Zosia", "-r", "185", "-o", stem + ".aiff", say]);
      ff("-i", stem + ".aiff", "-af", "areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse", "-ar", "44100", "-ac", "1", stem + ".wav"); }
    fs.writeFileSync(stem + ".key", stamp);
  }
  s.len = dur(stem + ".wav"); s.start = at; s.end = at + s.len + GAP + (i === ep.scenes.length - 1 ? 1.2 : 0);
  const al = fs.existsSync(stem + ".json") ? JSON.parse(fs.readFileSync(stem + ".json")) : null;
  // bez znaczników czasu: rozkład po znakach, z pauzą po zdaniu i przecinku
  let cum = [0]; for (const c of say) cum.push(cum.at(-1) + (/[.!?]/.test(c) ? 7 : /,/.test(c) ? 3 : 1));
  const time = (n) => al ? (al.character_start_times_seconds[n] ?? s.len) : (cum[n] / cum.at(-1)) * s.len;
  // podział na wersy: koniec zdania zawsze zamyka, a spójnik/przyimek/liczba nie zostaje na końcu
  const groups = [], all = words.map((w) => ({ w: w.w, t: at + time(w.a), e: at + time(Math.min(w.b, say.length) - 1) }));
  const hang = (w) => /^(a|i|o|u|w|z|ze|we|do|na|po|od|dla|przy|za|nie|że|ale|co|jest|był|była|być|oraz|jak|się|\d[\d,.]*)$/i.test(w);
  const len = (g) => g.map((x) => x.w).join(" ").length;
  for (const sent of all.reduce((r, w) => { r.at(-1).push(w); if (/[.!?]$/.test(w.w)) r.push([]); return r; }, [[]]).filter((x) => x.length)) {
    const n = sent.length, best = Array(n + 1).fill(Infinity), prev = []; best[0] = 0;
    for (let j = 1; j <= n; j++) for (let i = Math.max(0, j - 7); i < j; i++) { const g = sent.slice(i, j), L = len(g); if (L > 40 && g.length > 1) continue;
      const name = j < n && /^\p{Lu}/u.test(sent[j].w) && /^\p{Lu}/u.test(sent[j - 1].w) && !/,$/.test(sent[j - 1].w);
      const c = ((L - 28) / 8) ** 2 + (j < n && hang(sent[j - 1].w) ? 12 : 0) + (name ? 8 : 0) - (/,$/.test(sent[j - 1].w) ? 2 : 0) + (g.length === 1 ? 4 : 0);
      if (best[i] + c < best[j]) { best[j] = best[i] + c; prev[j] = i; } }
    const cut = []; for (let j = n; j > 0; j = prev[j]) cut.unshift(sent.slice(prev[j], j)); groups.push(...cut);
  }
  s.groups = groups;
  if (s.slug) { const f = `${dir}/foto-${i}.jpg`; if (!fs.existsSync(f)) { const r = await get(`https://naglobie.pl/zdjecie/${s.slug}/4x3.jpg`); if (!r.ok) throw new Error(`Zdjęcie ${s.slug}: ${r.status}`); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); }
    s.img = "data:image/jpeg;base64," + fs.readFileSync(f).toString("base64"); }
  if (s.geo?.cc) { const fl = `node_modules/flag-icons/flags/4x3/${s.geo.cc.toLowerCase()}.svg`; if (fs.existsSync(fl)) s.flag = "data:image/svg+xml;base64," + fs.readFileSync(fl).toString("base64"); }
  // flagi przy pinezkach i punktach trasy (odcinki tematyczne)
  for (const o of [...(s.pins ?? []), ...(s.route ?? [])]) if (o.cc) { const fl = `node_modules/flag-icons/flags/4x3/${o.cc}.svg`; if (fs.existsSync(fl)) o.flag = "data:image/svg+xml;base64," + fs.readFileSync(fl).toString("base64"); }
  at = s.end;
}
const total = at; console.log(`Długość: ${total.toFixed(1)} s`);
// dźwięk: sam lektor, bez podkładu
{ const ins = ep.scenes.flatMap((_, i) => ["-i", `${dir}/glos-${i}.wav`]), n = ep.scenes.length;
  const v = ep.scenes.map((s, i) => `[${i}]adelay=${Math.round(s.start * 1000)}:all=1[v${i}]`).join(";");
  ff(...ins, "-filter_complex", `${v};${ep.scenes.map((_, i) => `[v${i}]`).join("")}amix=${n}:normalize=0,apad=whole_dur=${total},loudnorm=I=-15:TP=-1.5,aresample=44100[o]`, "-map", "[o]", "-t", `${total}`, "-ar", "44100", `${dir}/audio.wav`); }
const b64 = (f) => fs.readFileSync(f).toString("base64");
const font = (w, n) => `@font-face{font-family:Fira;font-weight:${w};src:url(data:font/woff2;base64,${b64(`assets/FiraSans-${n}.woff2`)})}`;
const html = fs.readFileSync(`scena${suf}.html`, "utf8").replace("/*FONTS*/", font(500, "Medium") + font(700, "Bold") + font(900, "Black")).replace("LOGODARK", () => "data:image/png;base64," + b64("assets/logo.png")).replace("LOGO", () => "data:image/png;base64," + b64("assets/logo-light.png")).replace("/*MAPLIBRE*/", () => fs.readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.js", "utf8")).replace("/*MAPCSS*/", () => fs.readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8")).replace("/*KRAJE*/", () => fs.readFileSync("assets/geo/kraje.geojson", "utf8")).replace("/*DATA*/", () => `const EP=${JSON.stringify(ep).replace(/</g, "\\u003c")},TOTAL=${total};`);
// Mapa (styl 3) bez karty graficznej liczy procesor — dlatego: mapa w niższej rozdzielczości (MAPPR, napisy zostają ostre)
// i kilka przeglądarek naraz, każda robi swój kawałek filmu (RENDER_WORKERS); na końcu kawałki łączymy bez ponownego kodowania.
const MAPPR = +(process.env.MAPPR || (styl === "3" || styl === "temat" ? 0.5 : 1));
const WORKERS = Math.max(1, +(process.env.RENDER_WORKERS || (styl === "3" || styl === "temat" ? Math.min(4, (await import("node:os")).availableParallelism()) : 1)));
const page = async () => {
  const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, protocolTimeout: 180000, args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const pg = await br.newPage(); await pg.setViewport({ width: 1080, height: 1920 });
  pg.on("pageerror", (e) => console.error("STRONA:", e.message));
  await pg.evaluateOnNewDocument((r) => { window.MAPPR = r; }, MAPPR);
  await pg.setContent(html); await pg.evaluate(() => window.READY); await pg.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].filter((i) => i.src).map((i) => i.decode()))));
  const shot = async (t) => { await pg.evaluate((x) => draw(x), t); return Buffer.from(await pg.screenshot({ type: "jpeg", quality: 92, optimizeForSpeed: true })); };
  return { br, shot };
};
if (stills) { const { br, shot } = await page(); let n = 0; for (const s of ep.scenes) for (const k of (process.argv.includes("--gesto") ? [0.02, 0.1, 0.25, 0.4, 0.6, 0.8, 0.97] : [0.1, 0.4, 0.8])) fs.writeFileSync(`${dir}/klatka${suf}-${n++}.jpg`, await shot(s.start + s.len * k)); await br.close(); }
else {
  const N = Math.round(total * FPS), per = Math.ceil(N / WORKERS), t0 = Date.now();
  console.log(`Klatek: ${N}, przeglądarek: ${WORKERS}, mapa ×${MAPPR}`);
  let doneFrames = 0, nextLog = 300;
  const part = async (k) => {
    const from = k * per, to = Math.min(N, from + per), out = `${dir}/czesc${suf}-${k}.mp4`;
    const p = spawn("ffmpeg", ["-y", "-v", "error", "-f", "image2pipe", "-framerate", `${FPS}`, "-c:v", "mjpeg", "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-vf", "scale=out_range=tv,format=yuv420p", "-r", `${FPS}`, out], { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((ok, no) => p.on("close", (c) => c ? no(new Error("ffmpeg " + c)) : ok()));
    const { br, shot } = await page();
    try {
      for (let f = from; f < to; f++) { if (!p.stdin.write(await shot(f / FPS))) await new Promise((r) => p.stdin.once("drain", r));
        if (++doneFrames >= nextLog) { nextLog += 300; console.log(doneFrames, "/", N, `(${Math.round((Date.now() - t0) / 1000)} s)`); } }
    } finally { p.stdin.end(); await br.close(); }
    await done; return out;
  };
  const parts = await Promise.all(Array.from({ length: Math.ceil(N / per) }, (_, k) => part(k)));
  const list = `${dir}/czesci${suf}.txt`; fs.writeFileSync(list, parts.map((f) => `file '${path.resolve(f)}'`).join("\n"));
  ff("-f", "concat", "-safe", "0", "-i", list, "-i", `${dir}/audio.wav`, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-shortest", `${dir}/film${suf}.mp4`);
  for (const f of [...parts, list]) fs.rmSync(f, { force: true });
  console.log(`Render: ${Math.round((Date.now() - t0) / 1000)} s`); console.log(path.resolve(dir, `film${suf}.mp4`)); }
process.exit(0); // przeglądarki potrafią trzymać proces jeszcze kilka minut po zamknięciu
