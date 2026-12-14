// node dzien.mjs [--teraz | --o-20] [--bez-publikacji] — cały dzień automatu: scenariusz → film (styl 3: globus i mapa satelitarna; awaryjnie styl 2) → o 20:00 Instagram, Facebook, TikTok, YouTube, X.
// Uruchamiane ok. 19:00. --teraz: publikuje od razu po zrobieniu filmu. --bez-publikacji: tylko scenariusz i film.
// Wyłącznik: plik WSTRZYMAJ w folderze projektu — automat nic nie robi, dopóki go nie usuniesz.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
if (fs.existsSync(".env")) process.loadEnvFile(".env");

const TZ = "Europe/Warsaw";
const day = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(Date.now());
const now = process.argv.includes("--teraz"), dry = process.argv.includes("--bez-publikacji");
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

// GitHub uruchamia o stałej godzinie UTC (dwa wpisy: czas zimowy i letni) — działa tylko ten, który wypada ok. 19:00 w Polsce
const hour = +new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(Date.now());
// --o-19: start z harmonogramu. GitHub potrafi spóźnić się z uruchomieniem nawet o godzinę, więc
// przyjmujemy start między 19:00 a 22:59; spóźniony przebieg publikuje od razu po zrobieniu filmu.
if (process.argv.includes("--o-19") && (hour < 19 || hour > 22)) {
  log(`Teraz w Polsce jest ${hour}:xx — to nie pora na film, pomijam.`);
  process.exit(0);
}
// Czy dzisiejszy skrót już jest na Instagramie? (chroni przed podwójnym postem, gdy oba wpisy harmonogramu trafią w okno)
async function postedToday() {
  const { IG_USER_ID: ig, IG_TOKEN: token } = process.env;
  if (!ig || !token) return false;
  const q = new URLSearchParams({ fields: "timestamp,caption", limit: "8", access_token: token });
  const j = await (await fetch(`https://graph.facebook.com/v24.0/${ig}/media?${q}`)).json();
  if (j.error) throw new Error(`Instagram: ${j.error.message}`);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ });
  // liczy się tylko skrót dnia (jego opis ma „Dziś w skrócie”), nie film tematyczny „Wyjaśniamy” z tego samego dnia
  return (j.data ?? []).some((m) => fmt.format(new Date(m.timestamp)) === day && (m.caption ?? "").includes("Dziś w skrócie"));
}
if (!dry && (await postedToday())) {
  log("Dzisiejszy skrót już jest na Instagramie — nic nie robię.");
  process.exit(0);
}
if (fs.existsSync("WSTRZYMAJ")) {
  log("Automat wstrzymany (plik WSTRZYMAJ) — dziś nic nie robię.");
  process.exit(0);
}
try {
  log(`Odcinek ${day}: scenariusz`);
  if (!fs.existsSync(`odcinki/${day}.json`)) run("generuj.mjs", day);
  log("Film");
  // Gotowy film do publikacji: out/DZIEŃ/skrot.mp4 (zmniejszony, żeby wysyłka szła szybko)
  const final = `out/${day}/skrot.mp4`;
  if (!fs.existsSync(final)) {
    // Styl 3 (mapa) na serwerze GitHuba renderuje się za wolno — na razie tylko gdy STYL=3
    let src = `out/${day}/film-3.mp4`;
    try {
      if (process.env.STYL !== "3") throw Object.assign(new Error("styl 2"), { cichy: true });
      // termin: film z mapą musi być gotowy do 19:35, inaczej robimy szybki styl 2 (ok. 10 min) i zdążamy na 20:00
      const pl = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now()).split(":").map(Number);
      const left = Math.max(20, 19 * 60 + 35 - (pl[0] * 60 + pl[1])) * 60_000;
      if (!fs.existsSync(src)) {
        try { execFileSync(process.execPath, ["render.mjs", day, "--styl=3"], { stdio: "inherit", timeout: left, killSignal: "SIGKILL" }); }
        catch (e) {
          // zabity render zostawia przeglądarki i ffmpeg, które zjadałyby procesor stylowi 2
          for (const p of ["chrome", "ffmpeg"]) try { execFileSync("pkill", ["-9", "-f", p]); } catch {}
          throw new Error(e.signal === "SIGKILL" ? `render mapy nie zdążył w ${Math.round(left / 60000)} min` : e.message);
        }
      }
    } catch (e) {
      if (!e.cichy) log("Styl 3 (mapa) się nie udał, robię film w stylu 2:", e.message);
      if (!e.cichy) await notify(`Na Globie: film w stylu mapy nie wyszedł (${day})`, `Automat zrobi dziś film w starym stylu.\n\n${e.message}`);
      src = `out/${day}/film-2.mp4`;
      if (!fs.existsSync(src)) run("render.mjs", day, "--styl=2");
    }
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", src, "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-c:a", "copy", "-movflags", "+faststart", final], { stdio: "inherit" });
  }
  if (dry) process.exit(0);
  // Instagram nie ma planowania przez API — czekamy do 20:00 czasu polskiego
  const hm = () => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(Date.now());
  if (!now) while (hm() < "20:00") await new Promise((r) => setTimeout(r, 20_000));
  // po 22:00 (godziny ciszy) automat nie publikuje — chyba że ktoś kliknął ręcznie (--teraz, przycisk w aplikacji)
  if (!now && hm() >= "22:00") throw new Error(`Film gotowy dopiero o ${hm()} — po 22:00 nie publikuję.`);
  if (fs.existsSync("WSTRZYMAJ")) throw new Error("Wstrzymano przed publikacją (plik WSTRZYMAJ).");
  log("Okładka");
  try { run("okladka-auto.mjs", day); } catch (e) { log("Okładka nie wyszła:", e.message); }
  log("Instagram");
  run("publikuj.mjs", day);
  const info = JSON.parse(fs.readFileSync(`out/${day}/instagram.json`, "utf8"));
  await notify(`Na Globie: skrót dnia na Instagramie`, `Film z ${day} opublikowany: ${info.permalink}\n\nOpis:\n${fs.readFileSync(`odcinki/${day}.opis.txt`, "utf8")}`);
  // Facebook (rolka na fanpage'u) — jego błąd nie psuje Instagrama, tylko trafia do raportu
  log("Facebook");
  try {
    run("facebook.mjs", day);
  } catch (e) {
    log("Facebook BŁĄD:", e.message);
    await notify(`Na Globie: Facebook NIE dostał rolki (${day})`, `Instagram poszedł, ale rolka na Facebooka się nie udała:\n\n${e.message}`);
  }
  // TikTok (szkic w skrzynce) — jego błąd nie psuje Instagrama, tylko trafia do raportu
  if (process.env.TIKTOK_CLIENT_KEY) {
    log("TikTok");
    try {
      run("tiktok.mjs", day, "--szkic");
    } catch (e) {
      log("TikTok BŁĄD:", e.message);
      await notify(`Na Globie: TikTok NIE dostał filmu (${day})`, `Instagram poszedł, ale wysyłka na TikToka się nie udała:\n\n${e.message}`);
    }
  }
  // YouTube Shorts — jego błąd nie psuje reszty, tylko trafia do raportu
  if (process.env.YOUTUBE_CLIENT_ID) {
    log("YouTube");
    try {
      run("youtube.mjs", day);
    } catch (e) {
      log("YouTube BŁĄD:", e.message);
      await notify(`Na Globie: YouTube NIE dostał filmu (${day})`, `Instagram poszedł, ale wysyłka na YouTube się nie udała:\n\n${e.message}`);
    }
  }
  // X — jego błąd nie psuje reszty, tylko trafia do raportu
  if (process.env.X_CLIENT_ID) {
    log("X");
    try {
      run("x.mjs", day);
    } catch (e) {
      log("X BŁĄD:", e.message);
      await notify(`Na Globie: X NIE dostał filmu (${day})`, `Instagram poszedł, ale wysyłka na X się nie udała:\n\n${e.message}`);
    }
  }
  log("Gotowe");
} catch (e) {
  log("BŁĄD:", e.message);
  await notify(`Na Globie: skrót dnia NIE poszedł (${day})`, `Automat filmu zatrzymał się z błędem:\n\n${e.message}\n\nFilm i opis (jeśli powstały) są w folderze naglobie-wideo.`);
  process.exit(1);
}
