// node tiktok.mjs RRRR-MM-DD [--szkic | --prywatnie | --publicznie] [--sprawdz]
// Wrzuca out/DATA/skrot.mp4 na TikToka Na Globie (Content Posting API, wysyłka z pliku).
//   --szkic (domyślnie): film ląduje w skrzynce TikToka jako szkic — w aplikacji jedno stuknięcie „Opublikuj”.
//                        TikTok nie przyjmuje opisu przy szkicu, więc opis trzeba wkleić (jest w odcinki/DATA.tiktok.txt).
//   --prywatnie:  publikacja bezpośrednio z opisem, widoczna tylko dla właściciela (tak działa aplikacja przed audytem).
//   --publicznie: publikacja bezpośrednio, dla wszystkich (dopiero po zatwierdzeniu aplikacji przez TikToka).
// Token: refresh token zapisany przez naglobie.pl/api/tiktok/login w tabeli tiktok_auth; każde odświeżenie zapisuje nowy.
import fs from "node:fs";
import postgres from "postgres";
import { put, list, del } from "@vercel/blob";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const API = "https://open.tiktokapis.com/v2";
const { TIKTOK_CLIENT_KEY: key, TIKTOK_CLIENT_SECRET: secret, DATABASE_URL } = process.env;
if (!key || !secret) throw new Error("Brak TIKTOK_CLIENT_KEY albo TIKTOK_CLIENT_SECRET.");
const day = process.argv[2];
const has = (f) => process.argv.includes(f);
const mode = has("--publicznie") ? "PUBLIC_TO_EVERYONE" : has("--prywatnie") ? "SELF_ONLY" : "INBOX";

// 1. świeży access token z refresh tokena w bazie
const sql = postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });
let access;
try {
  const [row] = await sql`SELECT refresh_token FROM tiktok_auth WHERE id = 1`;
  if (!row) throw new Error("TikTok nie jest połączony — wejdź na naglobie.pl/api/tiktok/login.");
  const r = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: key, client_secret: secret, grant_type: "refresh_token", refresh_token: row.refresh_token }),
  });
  const t = await r.json();
  if (!t.access_token) throw new Error(`TikTok nie odświeżył tokena: ${t.error_description || t.error || r.status} — połącz konto jeszcze raz.`);
  await sql`UPDATE tiktok_auth SET refresh_token = ${t.refresh_token},
    refresh_expires_at = ${new Date(Date.now() + t.refresh_expires_in * 1000)}, scope = ${t.scope}, updated_at = now() WHERE id = 1`;
  access = t.access_token;
} finally {
  await sql.end();
}

// zapis do panelu redakcji (naglobie.pl/redakcja/tiktok) — stamtąd kopiuje się opis do szkicu
async function savePost(status, publishId) {
  const db = postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await db`CREATE TABLE IF NOT EXISTS tiktok_posts (day text PRIMARY KEY, caption text NOT NULL, mode text NOT NULL,
      status text NOT NULL, publish_id text, created_at timestamptz NOT NULL DEFAULT now())`;
    await db`INSERT INTO tiktok_posts (day, caption, mode, status, publish_id) VALUES (${day}, ${caption}, ${mode}, ${status}, ${publishId})
      ON CONFLICT (day) DO UPDATE SET caption = EXCLUDED.caption, mode = EXCLUDED.mode, status = EXCLUDED.status,
        publish_id = EXCLUDED.publish_id, created_at = now()`;
  } finally {
    await db.end();
  }
}

const call = async (path, body) => {
  const r = await fetch(`${API}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  if (j.error?.code && j.error.code !== "ok") throw new Error(`TikTok: ${j.error.message || j.error.code} (${j.error.code})`);
  return j.data ?? {};
};

const me = await fetch(`${API}/user/info/?fields=display_name,avatar_url`, { headers: { Authorization: `Bearer ${access}` } }).then((r) => r.json());
console.log(`Konto TikTok: ${me.data?.user?.display_name ?? JSON.stringify(me.error)}`);
if (has("--sprawdz")) process.exit(0);

if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node tiktok.mjs RRRR-MM-DD");
const file = `out/${day}/skrot.mp4`;
const done = `out/${day}/tiktok.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na TikToka (${done}).`);
const video = fs.readFileSync(file);
const size = video.length;

// Opis pod TikToka: ten sam co na Instagramie, bez „link w bio” (na TikToku linku może nie być), max 2200 znaków
const caption = fs
  .readFileSync(`odcinki/${day}.opis.txt`, "utf8")
  .replace(/Więcej na naglobie\.pl 👉 link w bio/, "Więcej na naglobie.pl")
  .slice(0, 2200);
fs.writeFileSync(`odcinki/${day}.tiktok.txt`, caption);

// Kopia filmu dla panelu redakcji (naglobie.pl/redakcja/tiktok) — stamtąd publikuje się film ręcznie, z wyborem ustawień.
// Kopie starsze niż 10 dni są kasowane.
try {
  const blob = await put(`tiktok/skrot-${day}.mp4`, video, { access: "public", addRandomSuffix: true, contentType: "video/mp4" });
  const db = postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });
  try {
    await db`CREATE TABLE IF NOT EXISTS tiktok_posts (day text PRIMARY KEY, caption text NOT NULL, mode text NOT NULL,
      status text NOT NULL, publish_id text, created_at timestamptz NOT NULL DEFAULT now())`;
    await db`ALTER TABLE tiktok_posts ADD COLUMN IF NOT EXISTS video_url text`;
    await db`INSERT INTO tiktok_posts (day, caption, mode, status, video_url) VALUES (${day}, ${caption}, 'PANEL', 'READY', ${blob.url})
      ON CONFLICT (day) DO UPDATE SET video_url = EXCLUDED.video_url`;
  } finally {
    await db.end();
  }
  const old = (await list({ prefix: "tiktok/" })).blobs.filter((b) => Date.now() - new Date(b.uploadedAt).getTime() > 10 * 864e5);
  if (old.length) await del(old.map((b) => b.url));
  console.log("Kopia filmu dla panelu zapisana.");
} catch (e) {
  console.log(`Nie zapisano kopii filmu dla panelu: ${e.message}`);
}

// 2–4. wysyłka i czekanie na wynik. Zdarza się, że TikTok utknie w PROCESSING_UPLOAD na zawsze
// (6.12 wisiało ponad 15 minut, a ponowna wysyłka przeszła w 40 s). Film ~50 MB potrafi się przetwarzać 10–15 minut
// (11.12: 15 min), więc czekamy do 20 minut, zanim wyślemy od nowa (najwyżej 2 próby).
const source_info = { source: "FILE_UPLOAD", video_size: size, chunk_size: size, total_chunk_count: 1 };
let init, st;
for (let attempt = 1; ; attempt++) {
  if (mode === "INBOX") init = await call("post/publish/inbox/video/init/", { source_info });
  else {
    const creator = await call("post/publish/creator_info/query/");
    if (!creator.privacy_level_options?.includes(mode))
      throw new Error(`Konto nie pozwala teraz na tryb ${mode} (dostępne: ${creator.privacy_level_options?.join(", ")}).`);
    init = await call("post/publish/video/init/", {
      post_info: { title: caption, privacy_level: mode, disable_comment: false, disable_duet: false, disable_stitch: false, video_cover_timestamp_ms: 1500 },
      source_info,
    });
  }
  console.log(`Start wysyłki (${mode}, próba ${attempt}), id: ${init.publish_id}`);
  const up = await fetch(init.upload_url, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(size), "Content-Range": `bytes 0-${size - 1}/${size}` },
    body: video,
  });
  if (!up.ok) throw new Error(`Wysyłka filmu na TikToka nie powiodła się: ${up.status} ${(await up.text()).slice(0, 300)}`);
  console.log(`Wysłano ${(size / 1e6).toFixed(1)} MB, TikTok przetwarza film…`);
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    st = await call("post/publish/status/fetch/", { publish_id: init.publish_id });
    if (i % 6 === 5) console.log(`  ${(i + 1) * 10} s: ${st.status}${st.uploaded_bytes != null ? ` (${(st.uploaded_bytes / 1e6).toFixed(1)} MB)` : ""}`);
    if (st.status === "SEND_TO_USER_INBOX" || st.status === "PUBLISH_COMPLETE") break;
    if (st.status === "FAILED") throw new Error(`TikTok odrzucił film: ${st.fail_reason}`);
  }
  if (st.status === "SEND_TO_USER_INBOX" || st.status === "PUBLISH_COMPLETE") break;
  if (attempt >= 2) throw new Error(`TikTok przetwarza film zbyt długo (status ${st.status}) — 2 próby bez skutku.`);
  console.log("TikTok utknął na przetwarzaniu, wysyłam od nowa…");
}
fs.writeFileSync(done, JSON.stringify({ publish_id: init.publish_id, mode, status: st.status, ids: st.publicaly_available_post_id ?? null, at: Date.now() }, null, 1));
await savePost(st.status, init.publish_id);
console.log(st.status === "SEND_TO_USER_INBOX" ? "Film czeka w skrzynce TikToka — otwórz powiadomienie i opublikuj." : "Opublikowano na TikToku.");
