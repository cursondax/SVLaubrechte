// Wöchentliche Sicherung der Vereinsdaten auf den OneDrive des Vereinskontos.
//
// Seit 14.12.2026. Läuft über api/wach.js (täglicher Vercel-Zeitplan, sichert
// alle 7 Tage) und von Hand über /api/onedrive.
//
// Ablage: App-Ordner des Vereinskontos (OneDrive → Apps → <Name der
// App-Registrierung>). Die App darf nur diesen einen Ordner sehen, nicht den
// übrigen OneDrive (Berechtigung Files.ReadWrite.AppFolder).
//
// Dateien:   Mitglieder JJJJ-MM-TT.json   Protokolle JJJJ-MM-TT.json
// Behalten:  die 5 neuesten Stände, dazu je Monat der erste Stand (12 Monate).
// Schutz:    Fehlen plötzlich viele Mitglieder (weniger als 90 % des letzten
//            geprüften Stands) oder sind es 0, wird die Datei mit dem Zusatz
//            „pruefen“ abgelegt, nichts gelöscht und eine Warnmail geschickt.
//            Dateien mit „pruefen“ löscht die Sicherung nie selbst.
//
// Vercel-Umgebungsvariablen:
//   MS_CLIENT_ID, MS_CLIENT_SECRET   App-Registrierung (Plan-B-Entra, für
//                                    persönliche Microsoft-Konten)
//   RESEND_API_KEY                   für die Warnmail (wie im Presse-Projekt)
//   SICHERUNG_WARNUNG_AN             Empfänger der Warnmail (Standard info@ der Vereinsdomain)
import { rpc, verschluesseln, entschluesseln, protokollieren } from './_svlb.js';

const LOGIN = process.env.SVLB_TEST_LOGIN || 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const GRAPH = process.env.SVLB_TEST_GRAPH || 'https://graph.microsoft.com/v1.0';
const RESEND = process.env.SVLB_TEST_RESEND || 'https://api.resend.com/emails';
const SCOPES = 'offline_access User.Read Files.ReadWrite.AppFolder';
const ABSENDER = 'Sicherung SV Lau-Brechte <info@schuetzenverein-lau-brechte.de>';
const WARNUNG_STANDARD = 'info@schuetzenverein-lau-brechte.de';

export const BEHALTEN_TAGE = 5;
export const BEHALTEN_MONATE = 12;
const ABSTAND_MS = 6.5 * 24 * 3600 * 1000;   // „wöchentlich“ mit etwas Spiel für den Zeitplan
const UEBERFAELLIG_MS = 9 * 24 * 3600 * 1000;
const EINFACH_GRENZE = 4 * 1024 * 1024;       // darüber Hochladen in Stücken

const DATEI = /^(Mitglieder|Protokolle) (\d{4})-(\d{2})-(\d{2})\.json$/;

export function msEingerichtet() {
  return !!(process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET);
}

export function rueckrufAdresse() {
  const p = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return 'https://' + (p || 'sv-laubrechte.vercel.app') + '/api/onedrive';
}

export function anmeldeAdresse(state) {
  const q = new URLSearchParams({
    client_id: process.env.MS_CLIENT_ID || '',
    response_type: 'code',
    redirect_uri: rueckrufAdresse(),
    response_mode: 'query',
    scope: SCOPES,
    state,
    prompt: 'select_account'
  });
  return LOGIN + '/authorize?' + q.toString();
}

function heute(d) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(d || new Date());
}

// ---------------------------------------------------------------------
// Gespeicherter Zugang und Stand
// ---------------------------------------------------------------------
async function zugangLesen() {
  const w = await rpc('svlb_zugang_lesen', { p_name: 'onedrive' });
  if (!w) return null;
  try { return JSON.parse(entschluesseln(w)); }
  catch { return { kaputt: true }; }
}
async function zugangSchreiben(z) {
  await rpc('svlb_zugang_setzen', { p_name: 'onedrive', p_wert: z ? verschluesseln(JSON.stringify(z)) : '' });
}
export async function standLesen() {
  const w = await rpc('svlb_zugang_lesen', { p_name: 'sicherung' });
  try { return w ? JSON.parse(w) : null; } catch { return null; }
}
async function standSchreiben(s) {
  await rpc('svlb_zugang_setzen', { p_name: 'sicherung', p_wert: s ? JSON.stringify(s) : '' });
}

function msFehler(text, art) { const e = new Error(text); e.art = art; return e; }

async function tokenAnfrage(felder) {
  const r = await fetch(LOGIN + '/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(Object.assign({
      client_id: process.env.MS_CLIENT_ID || '',
      client_secret: process.env.MS_CLIENT_SECRET || '',
      scope: SCOPES
    }, felder)).toString()
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok && j.access_token) return j;
  const code = j.error || ('http_' + r.status);
  const besch = String(j.error_description || '');
  if (code === 'invalid_client' || /AADSTS7000215|AADSTS7000222/.test(besch))
    throw msFehler('Der geheime Schlüssel der App-Registrierung ist ungültig oder abgelaufen. In Entra einen neuen anlegen und in Vercel als MS_CLIENT_SECRET eintragen.', 'schluessel');
  if (code === 'invalid_grant' || code === 'interaction_required')
    throw msFehler('Die OneDrive-Anmeldung ist abgelaufen oder wurde entzogen. Bitte unter /api/onedrive neu verbinden.', 'anmeldung');
  throw msFehler('Microsoft-Anmeldung fehlgeschlagen (' + code + ').', 'microsoft');
}

// Nach der Anmeldung bei Microsoft: Code gegen Schlüssel tauschen und speichern
export async function codeEinloesen(code) {
  const t = await tokenAnfrage({ grant_type: 'authorization_code', code, redirect_uri: rueckrufAdresse() });
  if (!t.refresh_token) throw msFehler('Microsoft hat keinen dauerhaften Zugang erteilt (offline_access fehlt).', 'microsoft');
  let konto = '';
  try {
    const me = await graph(t.access_token, 'GET', '/me?$select=userPrincipalName,mail,displayName');
    konto = me.mail || me.userPrincipalName || me.displayName || '';
  } catch { /* nur zur Anzeige */ }
  await zugangSchreiben({ refresh_token: t.refresh_token, konto, verbunden: new Date().toISOString() });
  return { konto };
}

async function zugriffstoken() {
  const z = await zugangLesen();
  if (!z) throw msFehler('Der Vereins-OneDrive ist nicht verbunden. Bitte unter /api/onedrive verbinden.', 'nicht_verbunden');
  if (z.kaputt || !z.refresh_token) throw msFehler('Der gespeicherte OneDrive-Zugang ist unlesbar (wurde CRON_SECRET geändert?). Bitte unter /api/onedrive neu verbinden.', 'anmeldung');
  const t = await tokenAnfrage({ grant_type: 'refresh_token', refresh_token: z.refresh_token });
  // Microsoft gibt bei jedem Abruf einen neuen Erneuerungsschlüssel aus
  if (t.refresh_token && t.refresh_token !== z.refresh_token) {
    try { await zugangSchreiben(Object.assign({}, z, { refresh_token: t.refresh_token })); }
    catch (e) { protokollieren('sicherung zugang', e); }
  }
  return { token: t.access_token, konto: z.konto, verbunden: z.verbunden };
}

export async function trennen() {
  await zugangSchreiben(null);
  await standSchreiben(null);
}

// ---------------------------------------------------------------------
// OneDrive (Microsoft Graph)
// ---------------------------------------------------------------------
async function graph(token, methode, pfad, body, kopf) {
  const r = await fetch(pfad.startsWith('http') ? pfad : GRAPH + pfad, {
    method: methode,
    headers: Object.assign({ Authorization: 'Bearer ' + token }, kopf || {}),
    body
  });
  if (r.status === 204) return null;
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch { /* */ }
  if (!r.ok) {
    const msg = (j && j.error && (j.error.message || j.error.code)) || t.slice(0, 200);
    if (r.status === 507 || (j && j.error && j.error.code === 'quotaLimitReached'))
      throw msFehler('Der OneDrive des Vereinskontos ist voll.', 'voll');
    throw msFehler('OneDrive: ' + r.status + ' ' + msg, 'onedrive');
  }
  return j;
}

const ordner = '/me/drive/special/approot';

// Beim privaten OneDrive antwortet createUploadSession über den Pfad des
// App-Ordners (special/approot:/…) mit 404 „Item not found“. Deshalb wird der
// Ordner einmal über seine ID angesprochen (/me/drive/items/{id}:/…).
async function ordnerId(token) {
  const j = await graph(token, 'GET', ordner + '?$select=id');
  if (!j || !j.id) throw msFehler('OneDrive: App-Ordner nicht gefunden.', 'onedrive');
  return j.id;
}

async function hochladen(token, name, inhalt, idCache) {
  const daten = Buffer.from(inhalt, 'utf8');
  if (!idCache.id) idCache.id = await ordnerId(token);
  const pfad = '/me/drive/items/' + encodeURIComponent(idCache.id) + ':/' + encodeURIComponent(name) + ':';
  if (daten.length <= EINFACH_GRENZE) {
    return graph(token, 'PUT', pfad + '/content', daten, { 'Content-Type': 'application/json' });
  }
  const s = await graph(token, 'POST', pfad + '/createUploadSession',
    JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }), { 'Content-Type': 'application/json' });
  if (!s || !s.uploadUrl) throw msFehler('OneDrive: Hochladen ließ sich nicht starten.', 'onedrive');
  const STUECK = 320 * 1024 * 10;   // Vielfaches von 320 KiB
  let ergebnis = null;
  for (let von = 0; von < daten.length; von += STUECK) {
    const teil = daten.subarray(von, Math.min(von + STUECK, daten.length));
    const r = await fetch(s.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Length': String(teil.length), 'Content-Range': `bytes ${von}-${von + teil.length - 1}/${daten.length}` },
      body: teil
    });
    if (!r.ok) throw msFehler('OneDrive: Hochladen abgebrochen (' + r.status + ').', 'onedrive');
    if (r.status === 200 || r.status === 201) ergebnis = await r.json().catch(() => null);
  }
  return ergebnis;
}

async function dateiliste(token) {
  const liste = [];
  let url = ordner + '/children?$select=id,name,size,lastModifiedDateTime&$top=200';
  while (url) {
    const j = await graph(token, 'GET', url);
    for (const d of (j && j.value) || []) liste.push({ id: d.id, name: d.name, size: d.size, geaendert: d.lastModifiedDateTime });
    url = j && j['@odata.nextLink'];
  }
  return liste.sort((a, b) => a.name.localeCompare(b.name));
}

// Welche Dateien weg dürfen: je Art die 5 neuesten Tage behalten und für die
// 12 neuesten Monate jeweils den ersten Stand. Nur Dateien, die genau dem
// Namensmuster entsprechen, kommen überhaupt in Frage.
export function zuLoeschen(namen) {
  const weg = [];
  for (const art of ['Mitglieder', 'Protokolle']) {
    const tage = namen.map(n => DATEI.exec(n)).filter(m => m && m[1] === art)
      .map(m => ({ name: m[0], tag: `${m[2]}-${m[3]}-${m[4]}`, monat: `${m[2]}-${m[3]}` }))
      .sort((a, b) => b.tag.localeCompare(a.tag));
    const behalten = new Set(tage.slice(0, BEHALTEN_TAGE).map(t => t.name));
    const monate = [...new Set(tage.map(t => t.monat))].slice(0, BEHALTEN_MONATE);
    for (const m of monate) {
      const ersterImMonat = tage.filter(t => t.monat === m).pop();
      behalten.add(ersterImMonat.name);
    }
    for (const t of tage) if (!behalten.has(t.name)) weg.push(t.name);
  }
  return weg;
}

// Ist ein Rückgang verdächtig? (ref = Anzahl beim letzten geprüften Stand)
export function verdaechtig(n, ref, mindestens) {
  if (!ref) return false;
  if (n === 0) return true;
  return ref >= (mindestens || 1) && n < ref * 0.9;
}

function anzahlMitglieder(d) { return d && Array.isArray(d.members) ? d.members.length : 0; }
function anzahlProtokolle(d) { return d && d.eintraege && typeof d.eintraege === 'object' ? Object.keys(d.eintraege).length : 0; }

// ---------------------------------------------------------------------
// Warnmail
// ---------------------------------------------------------------------
async function warnmail(betreff, text) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return 'keine Mail (RESEND_API_KEY fehlt)';
  const an = (process.env.SICHERUNG_WARNUNG_AN || WARNUNG_STANDARD).split(/[,;\s]+/).filter(Boolean);
  const r = await fetch(RESEND, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: ABSENDER, to: an, subject: betreff,
      text: text + '\n\nStand und Dateien: https://sv-laubrechte.vercel.app/api/onedrive\n\nDiese Nachricht kommt automatisch von der Mitgliederverwaltung.'
    })
  });
  if (r.ok) return 'Mail an ' + an.join(', ');
  const j = await r.json().catch(() => ({}));
  const grund = String(j.message || j.name || '').replace(/\s+/g, ' ').slice(0, 200);
  return 'Mail fehlgeschlagen (' + r.status + (grund ? ': ' + grund : '') + ')';
}

// Testmail von Hand (Statusseite), höchstens einmal pro Minute
export async function testmail() {
  const stand = (await standLesen()) || {};
  const z = stand.testmail && Date.parse(stand.testmail.zeit);
  if (z && Date.now() - z < 60 * 1000) return { ok: false, meldung: 'Bitte eine Minute warten, bevor du die nächste Testmail schickst.' };
  let erg;
  try {
    erg = await warnmail('Mitgliederverwaltung: Testmail der Sicherung',
      'Dies ist eine Testmail. Kommt sie an, erreichen dich auch die Warnungen der wöchentlichen Sicherung auf den Vereins-OneDrive.');
  } catch (e) { erg = 'Mail fehlgeschlagen'; protokollieren('sicherung testmail', e); }
  stand.testmail = { zeit: new Date().toISOString(), mail: erg };
  await standSchreiben(stand);
  return { ok: erg.startsWith('Mail an'), meldung: erg };
}

// Höchstens eine Warnmail am Tag (außer wenn erzwungen)
async function warnen(stand, betreff, text) {
  const tag = heute();
  if (stand.warnungTag === tag) return 'heute schon gewarnt';
  let erg;
  try { erg = await warnmail(betreff, text); }
  catch (e) { erg = 'Mail fehlgeschlagen'; protokollieren('sicherung mail', e); }
  stand.warnungTag = tag;
  stand.warnung = { zeit: new Date().toISOString(), betreff, mail: erg };
  return erg;
}

// ---------------------------------------------------------------------
// Sicherung ausführen
// ---------------------------------------------------------------------
export function faellig(stand, jetzt) {
  const z = stand && stand.letzte && Date.parse(stand.letzte.zeit);
  return !z || (jetzt || Date.now()) - z >= ABSTAND_MS;
}

export async function sichern(anlass) {
  const stand = (await standLesen()) || {};
  const jetzt = new Date();
  try {
    const { token, konto } = await zugriffstoken();
    const [mit, prot] = await Promise.all([
      rpc('svlb_lesen', { p_art: 'mitglieder' }),
      rpc('svlb_lesen', { p_art: 'protokolle' })
    ]);
    const nM = anzahlMitglieder(mit), nP = anzahlProtokolle(prot);
    const ref = stand.referenz || {};
    const warnM = verdaechtig(nM, ref.mitglieder, 1);
    const warnP = verdaechtig(nP, ref.protokolle, 10);
    const pruefen = warnM || warnP;
    const tag = heute(jetzt);
    const zusatz = pruefen ? ' pruefen' : '';

    const hoch = [], idCache = {};
    if (mit) { await hochladen(token, `Mitglieder ${tag}${zusatz}.json`, JSON.stringify(mit), idCache); hoch.push(`Mitglieder ${tag}${zusatz}.json`); }
    if (prot) { await hochladen(token, `Protokolle ${tag}${zusatz}.json`, JSON.stringify(prot), idCache); hoch.push(`Protokolle ${tag}${zusatz}.json`); }

    let geloescht = [];
    if (!pruefen) {
      const liste = await dateiliste(token);
      const weg = zuLoeschen(liste.map(d => d.name));
      for (const name of weg) {
        const d = liste.find(x => x.name === name);
        try { await graph(token, 'DELETE', '/me/drive/items/' + encodeURIComponent(d.id)); geloescht.push(name); }
        catch (e) { protokollieren('sicherung löschen ' + name, e); }
      }
    }

    stand.letzte = { zeit: jetzt.toISOString(), tag, anlass, mitglieder: nM, protokolle: nP, rev: mit ? Number(mit.rev) || 0 : 0, dateien: hoch, geloescht, konto };
    stand.fehler = null;
    let meldung;
    if (pruefen) {
      const teile = [];
      if (warnM) teile.push(`Mitglieder: jetzt ${nM}, beim letzten geprüften Stand ${ref.mitglieder}`);
      if (warnP) teile.push(`Protokolle: jetzt ${nP}, beim letzten geprüften Stand ${ref.protokolle}`);
      stand.pruefen = { zeit: jetzt.toISOString(), mitglieder: nM, protokolle: nP, text: teile.join('; ') };
      const mail = await warnen(stand, 'Mitgliederverwaltung: auffälliger Rückgang, bitte prüfen',
        'Die wöchentliche Sicherung hat einen auffälligen Rückgang festgestellt:\n\n' + teile.join('\n') +
        '\n\nDie Sicherung wurde trotzdem abgelegt (Dateiname mit „pruefen“). Ältere Sicherungen werden so lange NICHT gelöscht, bis der Rückgang bestätigt ist.' +
        '\n\nWar das gewollt (z. B. Austritte bereinigt), auf der Seite unten „Rückgang bestätigen“ wählen. Falls nicht: In der Mitgliederverwaltung unter Einstellungen einen älteren Server-Snapshot wiederherstellen.');
      meldung = 'Gesichert, aber Rückgang festgestellt. Nichts gelöscht. ' + mail;
    } else {
      stand.referenz = { mitglieder: Math.max(nM, 0), protokolle: Math.max(nP, 0), zeit: jetzt.toISOString() };
      stand.pruefen = null;
      meldung = `Gesichert: ${nM} Mitglieder, ${nP} Protokolle` + (geloescht.length ? `, ${geloescht.length} alte Datei(en) gelöscht.` : '.');
    }
    stand.letzte.meldung = meldung;
    await standSchreiben(stand);
    return { ok: true, pruefen, meldung, letzte: stand.letzte };
  } catch (e) {
    protokollieren('sicherung', e);
    const text = e.art ? e.message : 'Sicherung fehlgeschlagen: ' + (e.message || 'unbekannter Fehler');
    stand.fehler = { zeit: jetzt.toISOString(), text, anlass };
    if (anlass === 'zeitplan') await warnen(stand, 'Mitgliederverwaltung: Sicherung auf den OneDrive fehlgeschlagen', text);
    try { await standSchreiben(stand); } catch (e2) { protokollieren('sicherung stand', e2); }
    return { ok: false, meldung: text, art: e.art || 'fehler' };
  }
}

// Täglicher Aufruf: sichern, wenn fällig; warnen, wenn lange nichts klappte.
export async function taeglich() {
  if (!msEingerichtet()) return { sicherung: 'nicht eingerichtet' };
  const stand = await standLesen();
  const z = await rpc('svlb_zugang_lesen', { p_name: 'onedrive' });
  if (!z) return { sicherung: 'nicht verbunden' };
  if (!faellig(stand)) return { sicherung: 'nicht fällig' };
  const r = await sichern('zeitplan');
  // Schlägt es immer wieder fehl, bleibt der Stand alt: nach 9 Tagen eigens warnen
  if (!r.ok) {
    const s = (await standLesen()) || {};
    const z0 = s.letzte && Date.parse(s.letzte.zeit);
    if (z0 && Date.now() - z0 > UEBERFAELLIG_MS) {
      await warnen(s, 'Mitgliederverwaltung: seit über einer Woche keine Sicherung', r.meldung);
      await standSchreiben(s);
    }
  }
  return { sicherung: r.ok ? (r.pruefen ? 'pruefen' : 'gesichert') : 'fehler' };
}

// Rückgang als gewollt bestätigen: aktueller Stand wird neue Vergleichsgröße
export async function rueckgangBestaetigen() {
  const stand = (await standLesen()) || {};
  const [mit, prot] = await Promise.all([
    rpc('svlb_lesen', { p_art: 'mitglieder' }),
    rpc('svlb_lesen', { p_art: 'protokolle' })
  ]);
  stand.referenz = { mitglieder: anzahlMitglieder(mit), protokolle: anzahlProtokolle(prot), zeit: new Date().toISOString(), bestaetigt: true };
  stand.pruefen = null;
  await standSchreiben(stand);
  return stand.referenz;
}

// Für die Statusseite
export async function uebersicht() {
  const stand = await standLesen();
  let verbunden = null, dateien = null, fehler = null;
  const z = await zugangLesen();
  if (z && !z.kaputt) {
    verbunden = { konto: z.konto, seit: z.verbunden };
    try {
      const { token } = await zugriffstoken();
      dateien = await dateiliste(token);
    } catch (e) { fehler = e.message; }
  } else if (z && z.kaputt) fehler = 'Gespeicherter Zugang unlesbar. Bitte neu verbinden.';
  return { stand, verbunden, dateien, fehler };
}

// Kurzer Stand für die App (Statuszeile und Warnhinweis), fragt nicht bei Microsoft an
export async function kurzstand() {
  const s = (await standLesen()) || {};
  const eingerichtet = msEingerichtet();
  const verbunden = eingerichtet ? !!(await rpc('svlb_zugang_lesen', { p_name: 'onedrive' })) : false;
  const l = s.letzte || null;
  const lz = l ? Date.parse(l.zeit) : NaN;
  const fz = s.fehler ? Date.parse(s.fehler.zeit) : NaN;
  return {
    eingerichtet,
    verbunden,
    letzte: l ? { zeit: l.zeit, mitglieder: l.mitglieder, protokolle: l.protokolle, anlass: l.anlass } : null,
    fehler: s.fehler && !(fz <= lz) ? { zeit: s.fehler.zeit, text: s.fehler.text } : null,
    pruefen: s.pruefen ? { zeit: s.pruefen.zeit, text: s.pruefen.text } : null,
    ueberfaellig: !(Date.now() - lz <= UEBERFAELLIG_MS)
  };
}
