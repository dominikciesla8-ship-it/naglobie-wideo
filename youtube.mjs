// node youtube.mjs RRRR-MM-DD [--sprawdz]
// Wrzuca out/DATA/skrot.mp4 na kanał YouTube Na Globie jako Short (YouTube Data API v3, wysyłka wznawialna).
// Widoczność: YOUTUBE_PRIVACY (public | unlisted | private, domyślnie public). Dopóki Google nie zatwierdzi projektu
// (formularz audytu YouTube API), YouTube i tak blokuje filmy wysłane przez API jako prywatne.
// Token: refresh token zapisany przez naglobie.pl/api/youtube/login w tabeli youtube_auth.
import fs from "node:fs";
import postgres from "postgres";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const { YOUTUBE_CLIENT_ID: id, YOUTUBE_CLIENT_SECRET: secret, DATABASE_URL } = process.env;
if (!id || !secret) throw new Error("Brak YOUTUBE_CLIENT_ID albo YOUTUBE_CLIENT_SECRET.");
const privacy = ["public", "unlisted", "private"].includes(process.env.YOUTUBE_PRIVACY) ? process.env.YOUTUBE_PRIVACY : "public";
const day = process.argv[2];
const db = () => postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });

// 1. świeży access token z refresh tokena w bazie
let access;
{
  const sql = db();
  try {
    const [row] = await sql`SELECT refresh_token FROM youtube_auth WHERE id = 1`;
    if (!row) throw new Error("YouTube nie jest połączony — w panelu redakcji kliknij „Połącz YouTube”.");
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "refresh_token", refresh_token: row.refresh_token }),
    });
    const t = await r.json();
    if (!t.access_token) throw new Error(`Google nie odświeżył dostępu: ${t.error_description || t.error || r.status} — połącz YouTube jeszcze raz.`);
    await sql`UPDATE youtube_auth SET updated_at = now() WHERE id = 1`;
    access = t.access_token;
  } finally {
    await sql.end();
  }
}
const auth = { Authorization: `Bearer ${access}` };

const ch = await fetch("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: auth }).then((r) => r.json());
console.log(`Kanał YouTube: ${ch.items?.[0]?.snippet?.title ?? JSON.stringify(ch.error?.message ?? ch)}`);
if (process.argv.includes("--sprawdz")) process.exit(0);

if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node youtube.mjs RRRR-MM-DD");
const done = `out/${day}/youtube.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na YouTube (${done}).`);
const video = fs.readFileSync(`out/${day}/skrot.mp4`);

// Tytuł: nagłówek z opisu (max 100 znaków). Opis: ten sam co na Instagramie, z prawdziwym linkiem i #Shorts.
const opis = fs.readFileSync(`odcinki/${day}.opis.txt`, "utf8");
const head = opis.split("\n").find((l) => l.trim())?.trim() ?? "Skrót dnia";
const title = (head.length > 100 ? `${head.slice(0, 98).trimEnd()}…` : head).replace(/[<>]/g, "");
const description = `${opis.replace(/Więcej na naglobie\.pl 👉 link w bio/, "Więcej na https://naglobie.pl").replace(/[<>]/g, "").trim()}\n\n#Shorts`.slice(0, 4900);
const tags = ["Na Globie", "wiadomości", "skrót dnia", "newsy", "Polska", "świat"];

// 2. wysyłka wznawialna: najpierw metadane, potem plik w jednym kawałku
const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(video.length) },
  body: JSON.stringify({
    snippet: { title, description, tags, categoryId: "25", defaultLanguage: "pl", defaultAudioLanguage: "pl" },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
  }),
});
if (!init.ok) throw new Error(`YouTube nie przyjął metadanych: ${init.status} ${(await init.text()).slice(0, 400)}`);
const uploadUrl = init.headers.get("location");
console.log(`Wysyłam ${(video.length / 1e6).toFixed(1)} MB na YouTube (${privacy})…`);
const up = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Length": String(video.length) }, body: video });
const res = await up.json().catch(() => ({}));
if (!up.ok || !res.id) throw new Error(`Wysyłka na YouTube nie powiodła się: ${up.status} ${JSON.stringify(res.error?.message ?? res).slice(0, 400)}`);

// okładka (YouTube wymaga zweryfikowanego kanału; błąd tylko w logu)
if (fs.existsSync(`out/${day}/okladka-mala.jpg`)) {
  const t = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${res.id}`, { method: "POST", headers: { ...auth, "Content-Type": "image/jpeg" }, body: fs.readFileSync(`out/${day}/okladka-mala.jpg`) }).catch((e) => ({ ok: false, text: async () => e.message }));
  console.log(t.ok ? "Okładka ustawiona" : `Okładka nie weszła: ${(await t.text()).slice(0, 200)}`);
}
const url = `https://youtube.com/shorts/${res.id}`;
fs.writeFileSync(done, JSON.stringify({ id: res.id, url, privacy: res.status?.privacyStatus, at: Date.now() }, null, 1));

// 3. zapis dla panelu i aplikacji na telefon
const sql = db();
try {
  await sql`CREATE TABLE IF NOT EXISTS youtube_posts (day text PRIMARY KEY, video_id text NOT NULL, title text NOT NULL,
    privacy text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`;
  await sql`INSERT INTO youtube_posts (day, video_id, title, privacy) VALUES (${day}, ${res.id}, ${title}, ${res.status?.privacyStatus ?? privacy})
    ON CONFLICT (day) DO UPDATE SET video_id = EXCLUDED.video_id, title = EXCLUDED.title, privacy = EXCLUDED.privacy, created_at = now()`;
} finally {
  await sql.end();
}
console.log(`Na YouTube: ${url} (${res.status?.privacyStatus})`);
