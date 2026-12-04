// node glosy.mjs -> out/glosy/*.mp3: ta sama wiadomość czytana przez kilka polskich głosów ElevenLabs
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile(".env");
const key = process.env.ELEVENLABS_API_KEY; if (!key) throw new Error("Brak ELEVENLABS_API_KEY w .env");
const H = { "xi-api-key": key, "Content-Type": "application/json" };
// identyfikator modelu bierzemy z konta, nie zgadujemy
const mr = await fetch("https://api.elevenlabs.io/v1/models", { headers: H });
if (!mr.ok) throw new Error(`Modele ${mr.status}: ${(await mr.text()).slice(0, 200)}`);
const models = (await mr.json()).filter((m) => m.can_do_text_to_speech && m.languages?.some((l) => l.language_id === "pl"));
console.log("Modele z polskim:", models.map((m) => `${m.model_id} (${m.name})`).join(", "));
const model = models.find((m) => /v4/i.test(m.model_id + m.name) && !/turbo|flash/i.test(m.model_id + m.name)) ?? models.find((m) => m.model_id === "eleven_v3") ?? models.find((m) => m.model_id === "eleven_multilingual_v2");
if (!model) throw new Error("Brak modelu z polskim"); console.log("Używam:", model.model_id);
const V = { "1-adam": "hIssydxXZ1WuDorjx6Ic", "2-magdalena": "N0GCuK2B0qwWozQNTS8F", "3-pawel": "zzBTsLBFM6AOJtkr1e9b", "4-daniel": "xAVsdcJvD1uegu8lFEE2", "5-rafal": "CLuTGacrAhcIhaJslbXt" };
const text = "Historyczny wynik w skokach. Anna Twardosz zajęła piąte miejsce w konkursie Pucharu Świata w Hinzenbach. Tak wysoko nie była jeszcze żadna polska skoczkini. Rząd zapowiada tymczasem próbę odrzucenia weta prezydenta do zmian w podatkach.";
fs.mkdirSync("out/glosy", { recursive: true });
for (const [n, id] of Object.entries(V)) {
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, { method: "POST", headers: H, body: JSON.stringify({ text, model_id: model.model_id }) });
  if (!r.ok) { console.log("✗", n, r.status, (await r.text()).slice(0, 200)); continue; }
  fs.writeFileSync(`out/glosy/${n}.mp3`, Buffer.from(await r.arrayBuffer())); console.log("✓", n);
}
