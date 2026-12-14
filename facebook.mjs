// node facebook.mjs RRRR-MM-DD -> wrzuca out/DATA/skrot.mp4 jako rolkę (Reels) na fanpage Na Globie.
// Używa tego samego bezterminowego tokena strony co Instagram (IG_TOKEN, uprawnienie pages_manage_posts).
// Opis: ten sam co na Instagramie, ale zamiast „link w bio” pełny adres strony.
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const GRAPH = "https://graph.facebook.com/v24.0";
const token = process.env.IG_TOKEN;
if (!token) throw new Error("Brak IG_TOKEN (token strony Na Globie).");
const day = process.argv[2];
if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node facebook.mjs RRRR-MM-DD");
const done = `out/${day}/facebook.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na Facebooka (${done}).`);

const api = async (path, { method = "GET", params = {} } = {}) => {
  const q = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(method === "GET" ? `${GRAPH}/${path}?${q}` : `${GRAPH}/${path}`, method === "GET" ? {} : { method, body: q });
  const j = await res.json();
  if (j.error) throw new Error(`Facebook: ${j.error.message} (kod ${j.error.code})`);
  return j;
};

const page = await api("me", { params: { fields: "id,name" } });
console.log(`Strona: ${page.name}`);

const video = fs.readFileSync(`out/${day}/skrot.mp4`);
const description = fs
  .readFileSync(`odcinki/${day}.opis.txt`, "utf8")
  .replace(/Więcej na naglobie\.pl 👉 link w bio/, "Wszystkie tematy dnia czytaj na 👉 https://naglobie.pl");

// 1. start, 2. wysyłka pliku, 3. publikacja
const start = await api(`${page.id}/video_reels`, { method: "POST", params: { upload_phase: "start" } });
const up = await fetch(`https://rupload.facebook.com/video-upload/v24.0/${start.video_id}`, {
  method: "POST",
  headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(video.length) },
  body: video,
});
const uj = await up.json().catch(() => ({}));
if (!up.ok || !uj.success) throw new Error(`Wysyłka rolki na Facebooka nie powiodła się: ${up.status} ${JSON.stringify(uj).slice(0, 300)}`);
console.log(`Wysłano ${(video.length / 1e6).toFixed(1)} MB, Facebook przetwarza rolkę…`);
await api(`${page.id}/video_reels`, {
  method: "POST",
  params: { upload_phase: "finish", video_id: start.video_id, video_state: "PUBLISHED", description },
});

// 4. czekamy na publikację (do 10 minut)
for (let i = 0; ; i++) {
  await new Promise((r) => setTimeout(r, 10_000));
  const { status } = await api(start.video_id, { params: { fields: "status" } });
  const pub = status?.publishing_phase?.status;
  console.log(`  ${(i + 1) * 10} s: ${status?.video_status} / publikacja: ${pub}`);
  if (status?.video_status === "error" || pub === "error") throw new Error(`Facebook odrzucił rolkę: ${JSON.stringify(status).slice(0, 300)}`);
  if (pub === "complete") break;
  if (i >= 60) throw new Error("Facebook przetwarza rolkę zbyt długo (ponad 10 minut).");
}
// okładka rolki — błąd tylko w logu
if (fs.existsSync(`out/${day}/okladka.jpg`)) {
  try {
    const fd = new FormData();
    fd.append("access_token", token); fd.append("is_preferred", "true");
    fd.append("source", new Blob([fs.readFileSync(`out/${day}/okladka.jpg`)], { type: "image/jpeg" }), "okladka.jpg");
    const t = await (await fetch(`${GRAPH}/${start.video_id}/thumbnails`, { method: "POST", body: fd })).json();
    console.log(t.error ? `Okładka nie weszła: ${t.error.message}` : "Okładka ustawiona");
  } catch (e) { console.log("Okładka nie weszła:", e.message); }
}
const url = `https://www.facebook.com/reel/${start.video_id}`;
fs.writeFileSync(done, JSON.stringify({ video_id: start.video_id, url, at: Date.now() }, null, 1));
console.log("Opublikowano:", url);
