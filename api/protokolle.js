// Abgleich der Protokolle des Schriftführers (Nachfolger von
// raw-bert.de/svlb/protokolle.php). Gleicher Zugangsschlüssel wie /api/sync.
//
//   GET  /api/protokolle              { rev, eintraege }
//   GET  /api/protokolle?action=head  { rev, anzahl }
//   POST /api/protokolle              { id, base_v, daten, geloescht, geraet, force }
//                                     → { ok, v, rev } bzw. 409 { conflict, eintrag }
import { rpc, cors, fehler, zugang, koerper, protokollieren } from './_svlb.js';

export default async function handler(req, res) {
  cors(req, res, true);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!(await zugang(req, res))) return;

  try {
    if (req.method === 'GET') {
      const d = (await rpc('svlb_lesen', { p_art: 'protokolle' })) || {};
      const eintraege = d.eintraege && typeof d.eintraege === 'object' && !Array.isArray(d.eintraege) ? d.eintraege : {};
      const rev = Number(d.rev) || 0;
      if (req.query.action === 'head') return res.status(200).json({ rev, anzahl: Object.keys(eintraege).length });
      return res.status(200).json({ rev, eintraege });
    }

    if (req.method === 'POST') {
      const p = koerper(req);
      if (!p) return fehler(res, 400, 'Ungueltiges JSON.');
      const id = String(p.id ?? '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return fehler(res, 400, 'Ungueltige id.');
      const geloescht = !!p.geloescht;
      const daten = p.daten ?? null;
      if (!geloescht && (!daten || typeof daten !== 'object' || Array.isArray(daten))) return fehler(res, 400, 'Feld "daten" fehlt.');
      const geraet = String(p.geraet ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40);

      const r = await rpc('svlb_protokoll_speichern', {
        p_id: id, p_base_v: parseInt(p.base_v, 10) || 0, p_daten: geloescht ? null : daten,
        p_geloescht: geloescht, p_geraet: geraet, p_force: !!p.force
      });
      if (r && r.conflict) return res.status(409).json(r);
      return res.status(200).json(r);
    }

    return fehler(res, 405, 'Methode nicht erlaubt.');
  } catch (e) {
    protokollieren('protokolle', e);
    return fehler(res, e.status || 500, e.message || 'Serverfehler.');
  }
}
