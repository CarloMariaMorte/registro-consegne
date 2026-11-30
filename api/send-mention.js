import nodemailer from "nodemailer";

const APP_URL = "https://registro-consegne.vercel.app";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Metodo non consentito" });
  }

  const { names, text, reparto, kind } = req.body || {};
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";

  if (!token) return res.status(401).json({ ok: false, error: "Non autenticato" });
  if (!Array.isArray(names) || names.length === 0 || !text) {
    return res.status(400).json({ ok: false, error: "Dati mancanti nella richiesta" });
  }

  const gUser = process.env.GMAIL_USER;
  const gPass = process.env.GMAIL_APP_PASSWORD;
  const sbUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const sbKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

  if (!gUser || !gPass || !sbUrl || !sbKey) {
    return res.status(500).json({ ok: false, error: "Configurazione mancante sul server (variabili d'ambiente)" });
  }

  const headers = { apikey: sbKey, Authorization: `Bearer ${token}` };

  try {
    // 1) verifica della sessione di chi chiama
    const uRes = await fetch(`${sbUrl}/auth/v1/user`, { headers });
    if (!uRes.ok) return res.status(401).json({ ok: false, error: "Sessione non valida" });
    const caller = await uRes.json();

    // 2) profili (leggibili dagli utenti loggati)
    const pRes = await fetch(`${sbUrl}/rest/v1/profiles?select=id,display_name,email`, { headers });
    if (!pRes.ok) return res.status(500).json({ ok: false, error: "Lettura profili non riuscita" });
    const profiles = await pRes.json();

    const me = profiles.find((p) => p.id === caller.id);
    const operator = me?.display_name || "Un collega";

    const wanted = [...new Set(names.map((n) => String(n)))].slice(0, 10);
    const targets = profiles.filter(
      (p) => p.email && p.id !== caller.id && wanted.includes(p.display_name)
    );
    if (targets.length === 0) {
      return res.status(200).json({ ok: true, sent: 0, failed: 0 });
    }

    const cleanText = String(text).slice(0, 2000);
    const settore = reparto || "—";
    const tipo = kind === "risposta" ? "una risposta" : "una nota";

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: gUser, pass: gPass },
    });

    const results = await Promise.allSettled(
      targets.map((t) =>
        transporter.sendMail({
          from: `"Comunicazione Interna - Patologia Clinica" <${gUser}>`,
          to: t.email,
          subject: `Sei stato citato nel Registro – ${settore}`,
          text:
            `Ciao ${t.display_name},\n` +
            `${operator} ti ha citato in ${tipo}.\n\n` +
            `Settore: ${settore}\n\n` +
            `"${cleanText}"\n\n` +
            `Apri il registro per rispondere:\n${APP_URL}\n\n` +
            `— Registro Consegne, Laboratorio di Patologia Clinica`,
        })
      )
    );

    const sent = results.filter((r) => r.status === "fulfilled").length;
    return res.status(200).json({ ok: sent > 0, sent, failed: results.length - sent });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err?.message || "Errore invio" });
  }
}
