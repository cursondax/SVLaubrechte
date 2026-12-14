// Einrichtung und Stand der wöchentlichen OneDrive-Sicherung
//
//   GET  /api/onedrive                    Seite mit Formular (Zugangsschlüssel nötig)
//   POST /api/onedrive  aktion=stand      Stand und Dateien im OneDrive anzeigen
//                       aktion=verbinden  zur Microsoft-Anmeldung (Vereinskonto)
//                       aktion=sichern    jetzt sichern
//                       aktion=bestaetigen  Rückgang der Mitgliederzahl als gewollt bestätigen
//                       aktion=testmail   Testmail an den Empfänger der Warnungen
//                       aktion=trennen    Verbindung zum OneDrive löschen
//   GET  /api/onedrive?code=…&state=…     Rückkehr von Microsoft
//
// Jede Aktion verlangt den Zugangsschlüssel der Apps (SYNC_TOKEN). Die Rückkehr
// von Microsoft prüft stattdessen ein kurzlebiges, signiertes Cookie, das nur
// nach richtigem Schlüssel ausgestellt wird.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { koerper, tokenEingerichtet, tokenRichtig, signieren, protokollieren } from './_svlb.js';
import {
  msEingerichtet, anmeldeAdresse, rueckrufAdresse, codeEinloesen, sichern, trennen,
  uebersicht, rueckgangBestaetigen, testmail, BEHALTEN_TAGE, BEHALTEN_MONATE
} from './_sicherung.js';

const COOKIE = 'svlb_od';
const GUELTIG_MS = 10 * 60 * 1000;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function zeit(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (isNaN(d)) return esc(iso);
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' }).format(d) + ' Uhr';
}
function groesse(b) {
  if (b == null) return '';
  return b < 1024 * 1024 ? (b / 1024).toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' KB'
    : (b / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB';
}

function seite(res, status, inhalt) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://login.microsoftonline.com https://login.live.com https://*.live.com https://*.microsoft.com https://*.microsoftonline.com; frame-ancestors 'none'; base-uri 'none'");
  res.status(status).send(`<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sicherung auf OneDrive · SV Lau-Brechte</title>
<style>
 body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:720px;margin:0 auto;padding:24px 16px 48px;color:#1d2a24;background:#f4f7f5;line-height:1.5}
 h1{font-size:1.4rem;margin:0 0 4px} h2{font-size:1.1rem;margin:28px 0 8px}
 .karte{background:#fff;border:1px solid #d5e0da;border-radius:12px;padding:16px 18px;margin:14px 0}
 .ok{border-left:5px solid #2f8f5b} .warn{border-left:5px solid #c98a12} .fehler{border-left:5px solid #c0392b}
 label{display:block;font-weight:600;margin-bottom:4px} input[type=password]{width:100%;box-sizing:border-box;padding:10px;font-size:1rem;border:1px solid #b9c8bf;border-radius:8px}
 .knoepfe{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
 button{font:inherit;padding:10px 14px;border-radius:8px;border:1px solid #2f6f4f;background:#2f6f4f;color:#fff;cursor:pointer}
 button.zweit{background:#fff;color:#2f6f4f} button.gefahr{background:#fff;color:#a33;border-color:#a33}
 table{border-collapse:collapse;width:100%;font-size:.95rem} td,th{text-align:left;padding:4px 6px;border-bottom:1px solid #e3ebe6} th{color:#55665d;font-weight:600}
 .klein{color:#55665d;font-size:.9rem} code{background:#eef3f0;padding:1px 4px;border-radius:4px}
</style></head><body>
<h1>Sicherung auf den Vereins-OneDrive</h1>
<p class="klein">Mitgliederverwaltung und Schriftführer · einmal pro Woche · ${BEHALTEN_TAGE} neueste Stände plus je Monat einer (${BEHALTEN_MONATE} Monate)</p>
${inhalt}
</body></html>`);
}

function formular(hinweis) {
  const knopf = (aktion, text, klasse) => `<button name="aktion" value="${aktion}"${klasse ? ` class="${klasse}"` : ''}>${text}</button>`;
  return `<form method="post" action="/api/onedrive" class="karte" autocomplete="off">
 <label for="token">Zugangsschlüssel der Apps</label>
 <input type="password" id="token" name="token" required autocomplete="current-password">
 <p class="klein">Derselbe Schlüssel wie in der Mitgliederverwaltung (Passwortmanager, „SYNC_TOKEN“).</p>
 <div class="knoepfe">
  ${knopf('stand', 'Stand anzeigen')}
  ${knopf('sichern', 'Jetzt sichern', 'zweit')}
  ${knopf('verbinden', 'Mit OneDrive verbinden', 'zweit')}
  ${hinweis && hinweis.bestaetigen ? knopf('bestaetigen', 'Rückgang bestätigen', 'zweit') : ''}
  ${knopf('testmail', 'Testmail senden', 'zweit')}
  ${knopf('trennen', 'Verbindung trennen', 'gefahr')}
 </div>
</form>`;
}

function meldung(text, art) {
  return `<div class="karte ${art || 'ok'}">${text}</div>`;
}

function standHtml(u) {
  const s = u.stand || {};
  let h = '';
  if (!msEingerichtet()) h += meldung('Die App-Registrierung fehlt noch: <code>MS_CLIENT_ID</code> und <code>MS_CLIENT_SECRET</code> in Vercel eintragen, dann neu bereitstellen.', 'warn');
  if (u.verbunden) h += meldung(`Verbunden mit <b>${esc(u.verbunden.konto || 'Microsoft-Konto')}</b> seit ${zeit(u.verbunden.seit)}.`, 'ok');
  else if (msEingerichtet()) h += meldung('Noch nicht mit dem Vereins-OneDrive verbunden. Schlüssel eingeben und „Mit OneDrive verbinden“ wählen, dann mit dem <b>Vereinskonto</b> anmelden.', 'warn');
  if (u.fehler) h += meldung(esc(u.fehler), 'fehler');
  if (s.fehler) h += meldung(`<b>Letzter Fehler</b> (${zeit(s.fehler.zeit)}): ${esc(s.fehler.text)}`, 'fehler');
  if (s.pruefen) h += meldung(`<b>Bitte prüfen:</b> ${esc(s.pruefen.text)}. Solange nicht bestätigt, löscht die Sicherung keine alten Dateien.`, 'warn');
  if (s.letzte) {
    h += `<div class="karte"><b>Letzte Sicherung:</b> ${zeit(s.letzte.zeit)}<br>
      ${esc(s.letzte.meldung || '')}<br>
      <span class="klein">${esc(s.letzte.mitglieder)} Mitglieder (Version ${esc(s.letzte.rev)}), ${esc(s.letzte.protokolle)} Protokolle · Anlass: ${esc(s.letzte.anlass === 'zeitplan' ? 'wöchentlich' : 'von Hand')}</span></div>`;
  }
  if (s.warnung) h += `<p class="klein">Letzte Warnmail: ${zeit(s.warnung.zeit)} · ${esc(s.warnung.betreff)} · ${esc(s.warnung.mail)}</p>`;
  if (s.testmail) h += `<p class="klein">Letzte Testmail: ${zeit(s.testmail.zeit)} · ${esc(s.testmail.mail)}</p>`;
  if (u.dateien) {
    h += `<h2>Dateien im OneDrive (Ordner Apps)</h2>`;
    if (!u.dateien.length) h += '<p class="klein">Noch keine Dateien.</p>';
    else h += '<table><tr><th>Datei</th><th>Größe</th><th>Geändert</th></tr>' +
      u.dateien.map(d => `<tr><td>${esc(d.name)}</td><td>${groesse(d.size)}</td><td>${zeit(d.geaendert)}</td></tr>`).join('') + '</table>';
  }
  return h;
}

function cookieLesen(req) {
  const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)').exec(req.headers.cookie || '');
  return m ? decodeURIComponent(m[1]) : '';
}
function gleich(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
function cookieSetzen(res, wert, maxAlter) {
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(wert)}; Path=/api/onedrive; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAlter}`);
}

function formularWerte(req) {
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return b;
  const t = Buffer.isBuffer(b) ? b.toString('utf8') : (typeof b === 'string' ? b : '');
  if (t.trim().startsWith('{')) return koerper({ body: t }) || {};
  return Object.fromEntries(new URLSearchParams(t));
}

export default async function handler(req, res) {
  try {
    if (!tokenEingerichtet()) return seite(res, 500, meldung('Server nicht eingerichtet: SYNC_TOKEN fehlt in Vercel.', 'fehler'));

    // Rückkehr von Microsoft
    if (req.method === 'GET' && (req.query.code || req.query.error)) {
      const [state, ablauf, sig] = cookieLesen(req).split('.');
      cookieSetzen(res, '', 0);
      const echt = state && ablauf && sig && gleich(sig, signieren(state + '.' + ablauf)) && Number(ablauf) > Date.now();
      if (!echt || !gleich(state, String(req.query.state || ''))) {
        return seite(res, 400, meldung('Die Anmeldung ließ sich nicht zuordnen oder ist abgelaufen (10 Minuten). Bitte noch einmal von vorn beginnen.', 'fehler') + formular());
      }
      if (req.query.error) {
        const text = req.query.error === 'access_denied' ? 'Die Anmeldung wurde abgebrochen oder die Zustimmung verweigert.'
          : 'Microsoft meldet: ' + esc(String(req.query.error_description || req.query.error).slice(0, 300));
        return seite(res, 400, meldung(text, 'fehler') + formular());
      }
      const { konto } = await codeEinloesen(String(req.query.code));
      const r = await sichern('einrichtung');
      const u = await uebersicht();
      return seite(res, 200,
        meldung(`Verbunden mit <b>${esc(konto || 'dem Microsoft-Konto')}</b>.`, 'ok') +
        meldung(esc(r.meldung), r.ok ? (r.pruefen ? 'warn' : 'ok') : 'fehler') +
        standHtml(u) + formular({ bestaetigen: u.stand && u.stand.pruefen }));
    }

    if (req.method === 'GET') return seite(res, 200, formular());
    if (req.method !== 'POST') return seite(res, 405, meldung('Methode nicht erlaubt.', 'fehler'));

    const f = formularWerte(req);
    if (!(await tokenRichtig(f.token))) return seite(res, 401, meldung('Zugangsschlüssel falsch.', 'fehler') + formular());

    const aktion = String(f.aktion || 'stand');
    if (aktion === 'verbinden') {
      if (!msEingerichtet()) return seite(res, 500, meldung('In Vercel fehlen noch <code>MS_CLIENT_ID</code> und <code>MS_CLIENT_SECRET</code>.', 'fehler') + formular());
      const state = randomBytes(24).toString('base64url');
      const ablauf = String(Date.now() + GUELTIG_MS);
      cookieSetzen(res, `${state}.${ablauf}.${signieren(state + '.' + ablauf)}`, GUELTIG_MS / 1000);
      res.setHeader('Location', anmeldeAdresse(state));
      return res.status(303).end();
    }
    let vorweg = '';
    if (aktion === 'sichern') {
      const r = await sichern('hand');
      vorweg = meldung(esc(r.meldung), r.ok ? (r.pruefen ? 'warn' : 'ok') : 'fehler');
    } else if (aktion === 'bestaetigen') {
      const ref = await rueckgangBestaetigen();
      vorweg = meldung(`Bestätigt. Neue Vergleichsgröße: ${esc(ref.mitglieder)} Mitglieder, ${esc(ref.protokolle)} Protokolle. Ab der nächsten Sicherung wird wieder aufgeräumt.`, 'ok');
    } else if (aktion === 'testmail') {
      const r = await testmail();
      vorweg = meldung(esc(r.meldung) + (r.ok ? '. Bitte im Postfach nachsehen, auch im Spam-Ordner.' : ''), r.ok ? 'ok' : 'fehler');
    } else if (aktion === 'trennen') {
      await trennen();
      vorweg = meldung('Verbindung getrennt. Die Dateien im OneDrive bleiben erhalten. Den Zugriff der App kann das Vereinskonto zusätzlich unter account.live.com/consent/Manage entziehen.', 'ok');
    } else if (aktion !== 'stand') {
      return seite(res, 400, meldung('Unbekannte Aktion.', 'fehler') + formular());
    }
    const u = await uebersicht();
    return seite(res, 200, vorweg + standHtml(u) + formular({ bestaetigen: u.stand && u.stand.pruefen }) +
      `<p class="klein">Rückleitungsadresse für die App-Registrierung: <code>${esc(rueckrufAdresse())}</code></p>`);
  } catch (e) {
    protokollieren('onedrive', e);
    return seite(res, e.status || 500, meldung(esc(e.art ? e.message : 'Fehler: ' + (e.message || 'unbekannt')), 'fehler') + formular());
  }
}
