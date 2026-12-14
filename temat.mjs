// node temat.mjs temat-NAZWA [--teraz] — publikuje gotowy film tematyczny („Wyjaśniamy”) na Instagram, Facebook, TikTok, YouTube i X.
// Termin bierze z odcinki/NAZWA.json ("publish": "RRRR-MM-DD GG:MM", czas polski): innego dnia nic nie robi, przed godziną czeka.
// Film: out/NAZWA/skrot.mp4; gdy go nie ma — pobiera z adresu "video" albo renderuje (render.mjs --styl=temat).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const TZ = "Europe/Warsaw", name = process.argv[2], now = process.argv.includes("--teraz");
if (!/^temat-[\w-]+$/.test(name ?? "")) throw new Error("Podaj nazwę: node temat.mjs temat-NAZWA");
const ep = JSON.parse(fs.readFileSync(`odcinki/${name}.json`, "utf8"));
const [pday, ptime] = ep.publish.split(" ");
const log = (...a) => console.log(new Date().toLocaleTimeString("pl-PL", { timeZone: TZ }), ...a);
const run = (script, ...args) => execFileSync(process.execPath, [script, ...args], { stdio: "inherit" });
const today = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(Date.now());
const hm = () => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now());
async function notify(subject, text) {
  if (!process.env.RESEND_API_KEY || !process.env.REPORT_EMAIL) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.REPORT_FROM || "Na Globie <onboarding@resend.dev>", to: [process.env.REPORT_EMAIL], subject, text }),
  }).catch(() => {});
}
if (!now && today !== pday) { log(`Termin ${ep.publish}, dziś ${today} — nic nie robię.`); process.exit(0); }
if (fs.existsSync("WSTRZYMAJ")) { log("Automat wstrzymany (plik WSTRZYMAJ)."); process.exit(0); }
const file = `out/${name}/skrot.mp4`;
if (!fs.existsSync(file) && ep.video) {
  log("Pobieram film");
  const r = await fetch(ep.video);
  if (!r.ok) throw new Error(`Film ${r.status}`);
  fs.mkdirSync(`out/${name}`, { recursive: true });
  fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}
if (!fs.existsSync(file)) {
  // film z automatu (wyjasnij.mjs) — renderujemy tutaj; najdłużej 100 minut
  log("Render filmu");
  execFileSync(process.execPath, ["render.mjs", name, "--styl=temat"], { stdio: "inherit", timeout: 100 * 60_000, killSignal: "SIGKILL" });
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", `out/${name}/film-temat.mp4`, "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-c:a", "copy", "-movflags", "+faststart", file], { stdio: "inherit" });
}
if (fs.existsSync(`out/${name}/instagram.json`)) { log("Ten film już jest na Instagramie — nic nie robię."); process.exit(0); }
// spóźniony start (ponad 90 min po terminie) nie publikuje — wysyła tylko maila
{ const [h, m] = ptime.split(":").map(Number), [ch, cm] = hm().split(":").map(Number);
  if (!now && ch * 60 + cm > h * 60 + m + 90) { await notify(`Na Globie: film „${ep.title}” NIE poszedł`, `Automat wystartował dopiero o ${hm()}, a termin był ${ptime}. Nie publikuję z opóźnieniem.`); log("Za późno — nie publikuję."); process.exit(0); } }
if (!now) while (hm() < ptime) await new Promise((r) => setTimeout(r, 15_000));
// drugi przebieg z harmonogramu (zapasowy) nie może wrzucić filmu drugi raz — sprawdzamy ostatnie posty na Instagramie
{
  const head = fs.readFileSync(`odcinki/${name}.opis.txt`, "utf8").split("\n")[0].trim();
  const q = new URLSearchParams({ fields: "caption", limit: "8", access_token: process.env.IG_TOKEN ?? "" });
  const j = await fetch(`https://graph.facebook.com/v24.0/${process.env.IG_USER_ID}/media?${q}`).then((r) => r.json()).catch(() => ({}));
  if ((j.data ?? []).some((m) => (m.caption ?? "").trim().startsWith(head))) { log("Ten film już jest na Instagramie — nic nie robię."); process.exit(0); }
}
log("Okładka");
try { run("okladka-auto.mjs", name); } catch (e) { log("Okładka nie wyszła:", e.message); }
log("Instagram");
try { run("publikuj.mjs", name); }
catch (e) { await notify(`Na Globie: film „${ep.title}” NIE poszedł`, `Instagram odrzucił film, reszty nie wysyłam:\n\n${e.message}`); throw e; }
const fails = [];
for (const [label, script, ...args] of [["Facebook", "facebook.mjs"], ["TikTok", "tiktok.mjs", "--szkic"], ["YouTube", "youtube.mjs"], ["X", "x.mjs"]]) {
  log(label);
  try { run(script, name, ...args); } catch (e) { log(label, "BŁĄD:", e.message); fails.push(`${label}: ${e.message}`); }
}
const ig = JSON.parse(fs.readFileSync(`out/${name}/instagram.json`, "utf8"));
await notify(`Na Globie: film „${ep.title}” opublikowany${fails.length ? " (z błędami)" : ""}`,
  `Instagram: ${ig.permalink}\n${fails.length ? `\nNie poszło:\n${fails.join("\n")}\n` : "\nPoszło też na Facebook, TikTok (szkic), YouTube i X.\n"}`);
log("Gotowe");
