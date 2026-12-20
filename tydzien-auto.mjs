// node tydzien-auto.mjs — niedziela: robi „7 wydarzeń tygodnia” i publikuje o 22:00 na Facebooku i Instagramie (GitHub Actions).
import fs from "node:fs"; import { spawnSync } from "node:child_process"; if (fs.existsSync(".env")) process.loadEnvFile(".env");
if (fs.existsSync("WSTRZYMAJ")) { console.log("Automat wstrzymany (plik WSTRZYMAJ)."); process.exit(0); }
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }), day = fmt.format(Date.now()), dir = `out/tydzien-${day}`;
const strefa = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Warsaw", timeZoneName: "longOffset" }).formatToParts(Date.parse(`${day}T20:00:00Z`)).find((p) => p.type === "timeZoneName").value.slice(3), kiedy = `${day}T22:00:00${strefa}`;
const run = (...a) => spawnSync(process.execPath, a, { stdio: "inherit" }).status === 0, proby = (n, ...a) => { for (let i = 0; i < n; i++) if (run(...a)) return true; return false; };
if (process.argv.includes("--sprawdz")) { console.log(kiedy, dir); process.exit(0); }
const q = new URLSearchParams({ fields: "timestamp,caption", limit: "10", access_token: process.env.IG_TOKEN }), ig = await (await fetch(`https://graph.facebook.com/v24.0/${process.env.IG_USER_ID}/media?${q}`)).json();
if (ig.error) throw new Error("Instagram: " + ig.error.message);
if (ig.data.some((m) => fmt.format(new Date(m.timestamp)) === day && m.caption?.startsWith("7 wydarzeń tygodnia"))) { console.log("Dzisiejsza karuzela już jest na Instagramie."); process.exit(0); }
if (!proby(2, "tydzien.mjs", day)) throw new Error("Karuzela nie powstała");
const komplet = proby(3, "karuzela-post.mjs", "przygotuj", dir, kiedy), insta = run("karuzela-post.mjs", "publikuj", dir); // jeden kanał nie blokuje drugiego
if (!komplet || !insta) process.exit(1);
