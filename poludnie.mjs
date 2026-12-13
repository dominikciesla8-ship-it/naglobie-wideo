// node poludnie.mjs [--teraz] — „Na Globie wyjaśnia” na dziś: film o najważniejszej sprawie z wczoraj, publikacja o 12:00.
// Jeśli na dziś jest ręcznie przygotowany film tematyczny (odcinki/temat-*.json z dzisiejszym terminem), idzie on zamiast automatycznego.
// --teraz (przycisk w aplikacji): robi film i publikuje od razu po zrobieniu.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const TZ = "Europe/Warsaw", now = process.argv.includes("--teraz");
const day = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(Date.now());
const log = (...a) => console.log(new Date().toLocaleTimeString("pl-PL", { timeZone: TZ }), ...a);
const run = (script, ...args) => execFileSync(process.execPath, [script, ...args], { stdio: "inherit" });
async function notify(subject, text) {
  if (!process.env.RESEND_API_KEY || !process.env.REPORT_EMAIL) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.REPORT_FROM || "Na Globie <onboarding@resend.dev>", to: [process.env.REPORT_EMAIL], subject, text }),
  }).catch(() => {});
}
if (fs.existsSync("WSTRZYMAJ")) { log("Automat wstrzymany (plik WSTRZYMAJ)."); process.exit(0); }

// czy dzisiejszy „Wyjaśniamy” już jest na Instagramie?
const q = new URLSearchParams({ fields: "timestamp,caption", limit: "8", access_token: process.env.IG_TOKEN ?? "" });
const ig = await fetch(`https://graph.facebook.com/v24.0/${process.env.IG_USER_ID}/media?${q}`).then((r) => r.json()).catch(() => ({}));
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
if ((ig.data ?? []).some((m) => fmt.format(new Date(m.timestamp)) === day && (m.caption ?? "").includes("Wyjaśniamy w minutę"))) {
  log("Dzisiejszy „Wyjaśniamy” już jest na Instagramie — nic nie robię.");
  process.exit(0);
}
const manual = fs.readdirSync("odcinki").filter((f) => /^temat-(?!auto-).+\.json$/.test(f)).map((f) => f.slice(0, -5))
  .filter((n) => JSON.parse(fs.readFileSync(`odcinki/${n}.json`, "utf8")).publish?.startsWith(day));
let name = manual[0];
try {
  if (!name) {
    name = `temat-auto-${day}`;
    if (!fs.existsSync(`odcinki/${name}.json`)) { log("Scenariusz (najważniejsza sprawa z wczoraj)"); run("wyjasnij.mjs", day); }
  }
  log(`Film: ${name}`);
  run("temat.mjs", name, ...(now ? ["--teraz"] : []));
} catch (e) {
  log("BŁĄD:", e.message);
  await notify(`Na Globie: „Wyjaśniamy” NIE poszedł (${day})`, `Automat filmu w południe zatrzymał się z błędem:\n\n${e.message}`);
  process.exit(1);
}
