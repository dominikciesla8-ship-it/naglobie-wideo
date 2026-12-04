// node podlacz-instagram.mjs — wklejasz token z Graph API Explorera (niewidoczny na ekranie), skrypt sam znajduje
// fanpage z podłączonym Instagramem, zapisuje IG_USER_ID i IG_TOKEN (bezterminowy token strony) do .env
// i do sejfu GitHuba, a na koniec sprawdza połączenie. Token nigdzie się nie wyświetla.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const GRAPH = "https://graph.facebook.com/v24.0";
const hidden = (q) =>
  new Promise((done) => {
    process.stdout.write(q);
    const { stdin } = process;
    stdin.setRawMode(true);
    stdin.resume();
    let s = "";
    stdin.on("data", function on(b) {
      for (const ch of b.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", on);
          process.stdout.write(` (${s.length} znaków)\n`);
          return done(s.trim());
        }
        if (ch === "\u0003") process.exit(1);
        if (ch === "\u007f") s = s.slice(0, -1);
        else s += ch;
      }
    });
  });
const get = async (path, token, params = {}) => {
  const j = await (await fetch(`${GRAPH}/${path}?${new URLSearchParams({ ...params, access_token: token })}`)).json();
  if (j.error) throw new Error(`Facebook: ${j.error.message}`);
  return j;
};

// --schowek: token brany prosto ze schowka (skopiuj go w przeglądarce, potem uruchom skrypt)
const user = process.argv.includes("--schowek")
  ? execFileSync("pbpaste", { encoding: "utf8" }).trim()
  : await hidden("Wklej token z Graph API Explorera i naciśnij Enter: ");
if (process.argv.includes("--schowek")) console.log(`Token ze schowka (${user.length} znaków).`);
if (user.length < 50) throw new Error("To nie wygląda na token — skopiuj całe pole „Access Token”.");

const who = await get("me", user, { fields: "name" });
console.log(`Konto Facebook: ${who.name}`);
const pages = (await get("me/accounts", user, { fields: "name,access_token,instagram_business_account{id,username}" })).data ?? [];
const withIg = pages.filter((p) => p.instagram_business_account);
if (!withIg.length)
  throw new Error(
    `Żaden fanpage nie ma widocznego Instagrama. Fanpage'e: ${pages.map((p) => p.name).join(", ") || "brak"}.\n` +
      "Sprawdź, czy przy generowaniu tokena zaznaczyłeś fanpage Na Globie i konto Instagram, oraz uprawnienia instagram_basic i instagram_content_publish.",
  );
const page = withIg.find((p) => /globie/i.test(p.name)) ?? withIg[0];
const ig = page.instagram_business_account;
console.log(`Fanpage: ${page.name} → Instagram @${ig.username}`);

const dbg = (await get("debug_token", page.access_token, { input_token: page.access_token })).data;
const scopes = dbg.scopes ?? [];
for (const need of ["instagram_basic", "instagram_content_publish"])
  if (!scopes.includes(need)) throw new Error(`Token nie ma uprawnienia ${need} — wygeneruj go jeszcze raz z tym uprawnieniem.`);
if (dbg.expires_at) {
  const h = Math.round((dbg.expires_at * 1000 - Date.now()) / 3600_000);
  throw new Error(
    `Ten token strony wygaśnie za ok. ${h} h. Najpierw przedłuż token w Access Token Debuggerze („Extend Access Token”) i wklej przedłużony.`,
  );
}

const env = fs.existsSync(".env") ? fs.readFileSync(".env", "utf8").split("\n").filter((l) => l && !/^IG_(USER_ID|TOKEN)=/.test(l)) : [];
env.push(`IG_USER_ID=${ig.id}`, `IG_TOKEN=${page.access_token}`);
fs.writeFileSync(".env", env.join("\n") + "\n");
console.log("Zapisano w .env (token strony bezterminowy).");

for (const [name, value] of [["IG_USER_ID", ig.id], ["IG_TOKEN", page.access_token]])
  execFileSync("gh", ["secret", "set", name], { input: value, stdio: ["pipe", "inherit", "inherit"] });

execFileSync(process.execPath, ["publikuj.mjs", "--sprawdz"], { stdio: "inherit" });
console.log("\nInstagram podłączony. Możesz zamknąć to okno.");
