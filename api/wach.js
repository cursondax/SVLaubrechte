// Täglicher Aufruf durch den Vercel-Zeitplan (vercel.json).
// 1. Lebenszeichen: Supabase pausiert kostenlose Projekte, auf die eine Woche
//    lang niemand zugreift. Die Mitgliederverwaltung wird manchmal wochenlang
//    nicht benutzt, deshalb fragt dieser Aufruf jeden Tag die Datenbank.
// 2. Wöchentliche Sicherung auf den Vereins-OneDrive (api/_sicherung.js),
//    sobald die letzte Sicherung 6,5 Tage oder älter ist.
import { rpc, fehler, protokollieren } from './_svlb.js';
import { taeglich } from './_sicherung.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const geheim = process.env.CRON_SECRET;
  if (geheim && req.headers.authorization !== 'Bearer ' + geheim) return fehler(res, 401, 'Nicht erlaubt.');
  let r;
  try {
    r = await rpc('svlb_ping');
  } catch (e) {
    protokollieren('wach', e);
    return fehler(res, 500, 'Datenbank nicht erreichbar.');
  }
  let sicherung = 'fehler';
  try { sicherung = (await taeglich()).sicherung; }
  catch (e) { protokollieren('wach sicherung', e); }
  return res.status(200).json({ ok: true, mitglieder: r && r.mitglieder != null, sicherung });
}
