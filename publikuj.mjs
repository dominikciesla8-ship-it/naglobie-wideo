// node publikuj.mjs RRRR-MM-DD [--sprawdz] -> wrzuca out/DATA/film-2.mp4 z opisem odcinki/DATA.opis.txt jako Reels na Instagram Na Globie.
// Instagram Graph API (konto firmowe połączone z fanpage'em): kontener REELS z wysyłką „resumable” prosto z pliku —
// bez publicznego adresu filmu. --sprawdz: tylko sprawdza token i konto, nic nie publikuje.
import fs from "node:fs";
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

if (!/^\d{4}-\d\d-\d\d$/.test(day ?? "")) throw new Error("Podaj dzień: node publikuj.mjs RRRR-MM-DD");
const file = `out/${day}/film-2.mp4`;
const caption = fs.readFileSync(`odcinki/${day}.opis.txt`, "utf8");
const done = `out/${day}/instagram.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na Instagram (${done}).`);
const size = fs.statSync(file).size;

// 1. kontener na Reels z wysyłką z pliku
const box = await api(`${ig}/media`, {
  method: "POST",
  params: { media_type: "REELS", upload_type: "resumable", caption, share_to_feed: "true", thumb_offset: "1500" },
});
console.log("Kontener:", box.id);

// 2. wysyłka pliku
const up = await fetch(`https://rupload.facebook.com/ig-api-upload/v24.0/${box.id}`, {
  method: "POST",
  headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(size) },
  body: fs.readFileSync(file),
});
const uj = await up.json().catch(() => ({}));
if (!up.ok || uj.success === false) throw new Error(`Wysyłka filmu nie powiodła się: ${up.status} ${JSON.stringify(uj).slice(0, 300)}`);
console.log(`Wysłano ${(size / 1e6).toFixed(1)} MB, Instagram przetwarza film…`);

// 3. czekamy, aż Instagram przetworzy film (do 10 minut)
for (let i = 0; ; i++) {
  const st = await api(box.id, { params: { fields: "status_code,status" } });
  if (st.status_code === "FINISHED") break;
  if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new Error(`Instagram odrzucił film: ${st.status}`);
  if (i >= 60) throw new Error("Instagram przetwarza film zbyt długo (ponad 10 minut).");
  await new Promise((r) => setTimeout(r, 10_000));
}

// 4. publikacja
const pub = await api(`${ig}/media_publish`, { method: "POST", params: { creation_id: box.id } });
const info = await api(pub.id, { params: { fields: "permalink,timestamp" } });
fs.writeFileSync(done, JSON.stringify({ id: pub.id, ...info, at: Date.now() }, null, 1));
console.log("Opublikowano:", info.permalink);
