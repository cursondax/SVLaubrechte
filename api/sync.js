// Abgleich der Mitgliederverwaltung (Nachfolger von raw-bert.de/svlb/api.php)
//
//   GET  /api/sync                       aktueller Stand
//   GET  /api/sync?action=head           nur rev, server_ts, count
//   GET  /api/sync?action=list_snapshots Sicherungsstände und Tagesstände
//   GET  /api/sync?action=snapshot&name= einen Stand laden
//   GET  /api/sync?action=vorstand       nur Vorstand und Festvorstand (Schriftführer)
//   GET  /api/sync?action=sicherung      Stand der OneDrive-Sicherung (Statuszeile der App)
//   POST /api/sync                       speichern (409 bei veraltetem base_rev)
//   POST /api/sync?action=import         einmalige Übernahme von raw-bert.de
import { rpc, cors, fehler, zugang, koerper, protokollieren } from './_svlb.js';
import { kurzstand } from './_sicherung.js';

const NAME = /^(snap-\d{8}-\d{6}|day-\d{8})\.json$/;

function snapZeit(name) {
  const m = /^snap-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.json$/.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

export default async function handler(req, res) {
  cors(req, res, false);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!(await zugang(req, res))) return;

  const action = String(req.query.action || '');
  try {
    if (req.method === 'GET') {
      if (action === 'head') {
        const d = await rpc('svlb_lesen', { p_art: 'mitglieder' });
        if (!d) return res.status(200).json({ empty: true, rev: 0 });
        return res.status(200).json({
          rev: Number(d.rev) || 0,
          server_ts: d.server_ts ?? null,
          count: Array.isArray(d.members) ? d.members.length : (d.count ?? null)
        });
      }
      if (action === 'list_snapshots') {
        const liste = (await rpc('svlb_sicherungen', { p_art: 'mitglieder' })) || [];
        const snapshots = liste.filter(s => s.typ === 'snap')
          .map(s => ({ name: s.name, ts: snapZeit(s.name), size: s.size, count: s.count }));
        const daily = liste.filter(s => s.typ === 'day').map(s => ({
          name: s.name, day: s.name.slice(4, 8) + '-' + s.name.slice(8, 10) + '-' + s.name.slice(10, 12),
          ts: s.server_ts, size: s.size, count: s.count
        }));
        return res.status(200).json({ snapshots, daily });
      }
      if (action === 'snapshot') {
        const name = String(req.query.name || '');
        if (!NAME.test(name)) return fehler(res, 400, 'Ungueltiger Snapshot-Name.');
        const d = await rpc('svlb_sicherung_lesen', { p_art: 'mitglieder', p_name: name });
        if (!d) return fehler(res, 404, 'Snapshot nicht gefunden.');
        return res.status(200).json(d);
      }
      if (action === 'sicherung') {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json(await kurzstand());
      }
      if (action === 'vorstand') {
        // Bewusst KEINE Mitgliederliste, nur die beiden Ämter-Tabellen
        const d = (await rpc('svlb_lesen', { p_art: 'mitglieder' })) || {};
        return res.status(200).json({
          rev: Number(d.rev) || 0,
          server_ts: d.server_ts ?? null,
          vorstand: Array.isArray(d.vorstand) ? d.vorstand : [],
          festvorstand: Array.isArray(d.festvorstand) ? d.festvorstand : []
        });
      }
      const d = await rpc('svlb_lesen', { p_art: 'mitglieder' });
      if (!d) return res.status(200).json({ empty: true, ts: null });
      return res.status(200).json(d);
    }

    if (req.method === 'POST') {
      const p = koerper(req);
      if (!p) return fehler(res, 400, 'Ungueltiges JSON.');

      if (action === 'import') {
        const art = p.art === 'protokolle' ? 'protokolle' : 'mitglieder';
        const status = await rpc('svlb_import', {
          p_art: art, p_typ: String(p.typ || ''), p_name: String(p.name || ''),
          p_daten: p.daten, p_ersetzen: p.ersetzen === true
        });
        return res.status(200).json({ ok: true, status });
      }

      if (!Array.isArray(p.members)) return fehler(res, 400, 'Feld "members" fehlt oder ist kein Array.');
      const r = await rpc('svlb_mitglieder_speichern', { p });
      if (r && r.conflict) return res.status(409).json(r);
      return res.status(200).json(r);
    }

    return fehler(res, 405, 'Methode nicht erlaubt.');
  } catch (e) {
    protokollieren('sync', e);
    return fehler(res, e.status || 500, e.message || 'Serverfehler.');
  }
}
