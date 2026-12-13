// node x.mjs RRRR-MM-DD [--sprawdz]
// Wrzuca out/DATA/skrot.mp4 na konto Na Globie na X (API v2: wysyłka kawałkami + post z filmem).
// Tekst bez linku (X liczy post z linkiem ~0,20 USD, bez linku ~0,015 USD).
// Token: refresh token z tabeli x_auth (łączy naglobie.pl/redakcja/x). X przy każdym odświeżeniu daje NOWY
// refresh token, a stary przestaje działać — zapisujemy go od razu.
import fs from "node:fs";
import postgres from "postgres";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const API = "https://api.x.com/2";
const { X_CLIENT_ID: id, X_CLIENT_SECRET: secret, DATABASE_URL } = process.env;
if (!id || !secret) throw new Error("Brak X_CLIENT_ID albo X_CLIENT_SECRET.");
const day = process.argv[2];
const db = () => postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => {} });

// 1. świeży access token
let access;
{
  const sql = db();
  try {
    const [row] = await sql`SELECT refresh_token FROM x_auth WHERE id = 1`;
    if (!row) throw new Error("X nie jest połączony — w panelu redakcji kliknij „Połącz konto X”.");
    const r = await fetch(`${API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: row.refresh_token, client_id: id }),
    });
    const t = await r.json().catch(() => ({}));
    if (!t.access_token) throw new Error(`X nie odświeżył dostępu: ${t.error_description || t.error || r.status} — połącz konto jeszcze raz.`);
    if (t.refresh_token) await sql`UPDATE x_auth SET refresh_token = ${t.refresh_token}, updated_at = now() WHERE id = 1`;
    access = t.access_token;
  } finally {
    await sql.end();
  }
}
const auth = { Authorization: `Bearer ${access}` };

const me = await fetch(`${API}/users/me`, { headers: auth }).then((r) => r.json());
console.log(`Konto X: ${me.data ? `@${me.data.username}` : JSON.stringify(me.errors ?? me.detail ?? me)}`);
if (process.argv.includes("--sprawdz")) process.exit(0);

if (!/^\d{4}-\d\d-\d\d$|^temat-[\w-]+$/.test(day ?? "")) throw new Error("Podaj dzień: node x.mjs RRRR-MM-DD");
const done = `out/${day}/x.json`;
if (fs.existsSync(done)) throw new Error(`Ten odcinek już poszedł na X (${done}).`);
const video = fs.readFileSync(`out/${day}/skrot.mp4`);

// Tekst: nagłówek dnia + punkty „Dziś w skrócie”, ile się zmieści w 280 (X liczy znaki spoza podstawowych alfabetów podwójnie)
const len = (t) => [...t].reduce((n, ch) => n + (ch.codePointAt(0) <= 0x10ff ? 1 : 2), 0);
const lines = fs.readFileSync(`odcinki/${day}.opis.txt`, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
const head = lines[0];
const points = lines.filter((l) => /^▪️/.test(l)).map((l) => `- ${l.replace(/^▪️\s*/, "")}`);
const FOOT = day.startsWith("temat-") ? "Na Globie wyjaśnia 🌍" : "Skrót dnia Na Globie 🌍";
const build = (pts) => [head, pts.join("\n"), FOOT].filter(Boolean).join("\n\n");
const used = [];
for (const p of points) if (len(build([...used, p])) <= 280) used.push(p); else break;
let text = build(used);
if (len(text) > 280) text = `${[...head].slice(0, 250).join("")}…\n\n${FOOT}`;

// 2. wysyłka filmu kawałkami po 4 MB
const init = await fetch(`${API}/media/upload/initialize`, {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({ media_type: "video/mp4", total_bytes: video.length, media_category: "tweet_video" }),
}).then((r) => r.json());
const mediaId = init.data?.id;
if (!mediaId) throw new Error(`X nie przyjął filmu: ${JSON.stringify(init.errors ?? init.detail ?? init).slice(0, 300)}`);
const CHUNK = 4 * 1024 * 1024;
for (let i = 0, seg = 0; i < video.length; i += CHUNK, seg++) {
  const form = new FormData();
  form.append("segment_index", String(seg));
  form.append("media", new Blob([video.subarray(i, i + CHUNK)], { type: "video/mp4" }), `kawalek${seg}.mp4`);
  const r = await fetch(`${API}/media/upload/${mediaId}/append`, { method: "POST", headers: auth, body: form });
  if (!r.ok) throw new Error(`Wysyłka kawałka ${seg} na X nie powiodła się: ${r.status} ${(await r.text()).slice(0, 200)}`);
}
console.log(`Wysłano ${(video.length / 1e6).toFixed(1)} MB, X przetwarza film…`);
let fin = await fetch(`${API}/media/upload/${mediaId}/finalize`, { method: "POST", headers: auth }).then((r) => r.json());
if (!fin.data) throw new Error(`X nie zakończył wysyłki: ${JSON.stringify(fin.errors ?? fin.detail ?? fin).slice(0, 300)}`);
for (let i = 0; fin.data.processing_info && i < 60; i++) {
  const p = fin.data.processing_info;
  if (p.state === "succeeded") break;
  if (p.state === "failed") throw new Error(`X odrzucił film: ${JSON.stringify(p.error ?? p)}`);
  await new Promise((r) => setTimeout(r, Math.max(2, p.check_after_secs ?? 5) * 1000));
  fin = await fetch(`${API}/media/upload?command=STATUS&media_id=${mediaId}`, { headers: auth }).then((r) => r.json());
  if (!fin.data) throw new Error(`X: błąd sprawdzania filmu: ${JSON.stringify(fin.errors ?? fin).slice(0, 300)}`);
}
if (fin.data.processing_info && fin.data.processing_info.state !== "succeeded") throw new Error("X przetwarza film zbyt długo.");

// 3. post z filmem
const r = await fetch(`${API}/tweets`, {
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json" },
  body: JSON.stringify({ text, media: { media_ids: [mediaId] } }),
});
const post = await r.json().catch(() => ({}));
if (!post.data?.id) throw new Error(`X nie opublikował posta: ${JSON.stringify(post.detail ?? post.errors ?? post).slice(0, 300)}`);
fs.writeFileSync(done, JSON.stringify({ id: post.data.id, at: Date.now() }, null, 1));

const sql = db();
try {
  await sql`CREATE TABLE IF NOT EXISTS x_posts (day text PRIMARY KEY, post_id text NOT NULL, text text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`;
  await sql`INSERT INTO x_posts (day, post_id, text) VALUES (${day}, ${post.data.id}, ${text})
    ON CONFLICT (day) DO UPDATE SET post_id = EXCLUDED.post_id, text = EXCLUDED.text, created_at = now()`;
} finally {
  await sql.end();
}
console.log(`Na X: https://x.com/i/status/${post.data.id}`);
