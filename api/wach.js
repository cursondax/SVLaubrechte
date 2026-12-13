// Tägliches Lebenszeichen (Vercel-Zeitplan in vercel.json).
// Supabase pausiert kostenlose Projekte, auf die eine Woche lang niemand
// zugreift. Die Mitgliederverwaltung wird manchmal wochenlang nicht benutzt,
// deshalb fragt dieser Aufruf jeden Tag einmal die Datenbank.
import { rpc, fehler, protokollieren } from './_svlb.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const geheim = process.env.CRON_SECRET;
  if (geheim && req.headers.authorization !== 'Bearer ' + geheim) return fehler(res, 401, 'Nicht erlaubt.');
  try {
    const r = await rpc('svlb_ping');
    return res.status(200).json({ ok: true, mitglieder: r && r.mitglieder != null });
  } catch (e) {
    protokollieren('wach', e);
    return fehler(res, 500, 'Datenbank nicht erreichbar.');
  }
}
