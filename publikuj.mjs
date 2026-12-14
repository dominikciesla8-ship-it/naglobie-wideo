// node publikuj.mjs RRRR-MM-DD [--sprawdz] -> wrzuca out/DATA/skrot.mp4 z opisem odcinki/DATA.opis.txt jako Reels na Instagram Na Globie.
// Instagram Graph API (konto firmowe połączone z fanpage'em): film trafia na chwilę do Vercel Blob (projekt naglobie),
// Instagram pobiera go z tego linku, a po publikacji plik jest kasowany. (Wysyłka „resumable” prosto z pliku
// odrzuca nasze konto błędem ProcessingFailedError.) --sprawdz: tylko sprawdza token i konto, nic nie publikuje.
import fs from "node:fs";
import { put, del } from "@vercel/blob";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const GRAPH = "https://graph.facebook.com/v24.0";
const { IG_USER_ID: ig, IG_TOKEN: token } = process.env;
if (!ig || !token) throw new Error("Brak IG_USER_ID albo IG_TOKEN w .env — Instagram nie jest jeszcze podłączony.");
const day = process.argv[2];
const check = process.argv.includes("--sprawdz");

const api = async (path, { method = "GET", params = {} } = {}) => {
  const q = new URLSearchParams({ ...params, access_token: token });
  const res = await fetch(method === "GET" ? `${GRAPH}/${path}?${q}` : `${GRAPH}/${path}`, method === "GET" ? {} : { method, body: q });
  const j = await res.json();
  if (j.error) throw new Error(`Instagram: ${j.error.message} (kod ${j.error.code}${j.error.error_subcode ? "/" + j.error.error_subcode : ""})`);
  return j;
};

const me = await api(ig, { params: { fields: "username,followers_count" } });
console.log(`Konto: @${me.username} (${me.followers_count} obserwujących)`);
const limit = await api(`${ig}/content_publishing_limit`, { params: { fields: "quota_usage,config" } });
const used = limit.data?.[0];
console.log(`Limit publikacji: ${used?.quota_usage ?? "?"}/${used?.config?.quota_total ?? "?"} w ciągu doby`);
if (check) process.exit(0);

if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node publikuj.mjs RRRR-MM-DD");
const file = `out/${day}/skrot.mp4`;
const caption = fs.readFileSync(`odcinki/${day}.opis.txt`, "utf8");
const done = `out/${day}/instagram.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na Instagram (${done}).`);
const size = fs.statSync(file).size;

if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error("Brak BLOB_READ_WRITE_TOKEN — nie mam gdzie wystawić filmu dla Instagrama.");

// 1. film na chwilę pod publicznym (nieodgadywalnym) linkiem
const blob = await put(`skrot-${day}.mp4`, fs.readFileSync(file), { access: "public", addRandomSuffix: true, contentType: "video/mp4" });
console.log(`Wysłano ${(size / 1e6).toFixed(1)} MB do schowka, Instagram pobiera film…`);
// okładka (out/DZIEŃ/okladka.jpg z okladka-auto.mjs) — gdy jej nie ma, klatka z 1,5 s filmu
const coverFile = `out/${day}/okladka.jpg`;
const cover = fs.existsSync(coverFile) ? await put(`okladka-${day}.jpg`, fs.readFileSync(coverFile), { access: "public", addRandomSuffix: true, contentType: "image/jpeg" }) : null;
const cleanup = () => Promise.all([del(blob.url), cover && del(cover.url)]).catch(() => {});

try {
  // 2. kontener na Reels — Instagram sam pobiera film z linku
  const box = await api(`${ig}/media`, {
    method: "POST",
    params: { media_type: "REELS", video_url: blob.url, caption, share_to_feed: "true", ...(cover ? { cover_url: cover.url } : { thumb_offset: "1500" }) },
  });
  console.log("Kontener:", box.id);

  // 3. czekamy, aż Instagram przetworzy film (do 10 minut)
  for (let i = 0; ; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    const st = await api(box.id, { params: { fields: "status_code,status" } });
    if (st.status_code === "FINISHED") break;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error(`Instagram odrzucił film: ${st.status}`);
    if (i >= 60) throw new Error("Instagram przetwarza film zbyt długo (ponad 10 minut).");
  }
  var creation = box.id;
} catch (e) {
  await cleanup();
  throw e;
}

// 4. publikacja
const pub = await api(`${ig}/media_publish`, { method: "POST", params: { creation_id: creation } }).finally(cleanup);
const info = await api(pub.id, { params: { fields: "permalink,timestamp" } });
fs.writeFileSync(done, JSON.stringify({ id: pub.id, ...info, at: Date.now() }, null, 1));
console.log("Opublikowano:", info.permalink);
