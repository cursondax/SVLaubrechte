// Gemeinsames für die Schnittstellen der Mitgliederverwaltung und des
// Schriftführers: Zugang zu Supabase, Prüfung des Zugangsschlüssels, CORS.
//
// Ersetzt seit Dezember 2026 api.php und protokolle.php auf raw-bert.de
// (IONOS-Webspace). Verhalten und Antworten sind bewusst dieselben, damit die
// Apps nur die Adresse wechseln müssen.
//
// Vercel-Umgebungsvariablen:
//   SVLB_SUPABASE_URL      Adresse des Supabase-Projekts des Vereins
//   SVLB_SUPABASE_SECRET   geheimer Schlüssel (sb_secret_…) dieses Projekts
//   SYNC_TOKEN             Zugangsschlüssel der Apps (mindestens 32 Zeichen)
//   CRON_SECRET            schützt den täglichen Aufruf; daraus wird auch der
//                          Schlüssel für die gespeicherte OneDrive-Anmeldung abgeleitet
import { createClient } from '@supabase/supabase-js';
import { createHash, createHmac, timingSafeEqual, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

let db = null;
export function datenbank() {
  const url = process.env.SVLB_SUPABASE_URL;
  const key = process.env.SVLB_SUPABASE_SECRET;
  if (!url || !key) {
    const e = new Error('Server nicht eingerichtet: SVLB_SUPABASE_URL oder SVLB_SUPABASE_SECRET fehlt in Vercel.');
    e.status = 500;
    throw e;
  }
  if (!db) db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return db;
}

// Eine Funktion in der Datenbank aufrufen. Fehler kommen als Ausnahme mit Status.
export async function rpc(name, args) {
  const { data, error } = await datenbank().rpc(name, args || {});
  if (error) {
    const e = new Error(error.code === '22023' ? error.message : 'Datenbankfehler.');
    e.status = error.code === '22023' ? 400 : 500;
    e.intern = error;
    throw e;
  }
  return data;
}

// Erlaubte Herkunft für Anfragen aus dem Browser. Die Mitgliederverwaltung
// selbst fragt von derselben Adresse und braucht kein CORS.
const ERLAUBT = [
  'https://sv-laubrechte.vercel.app',
  'https://svlaubrechte-protokoll.vercel.app',
  'http://localhost:8765', 'http://127.0.0.1:8765',
  'http://localhost:8774', 'http://127.0.0.1:8774'
];
// Vorschau-Adressen der beiden Vercel-Projekte im eigenen Team
const VORSCHAU = /^https:\/\/(sv-laubrechte|svlaubrechte-protokoll)-[a-z0-9-]+-cursondaxs-projects\.vercel\.app$/;

export function cors(req, res, nurProtokoll) {
  const o = req.headers.origin || '';
  const ok = nurProtokoll
    ? (/svlaubrechte-protokoll/.test(o) || /:8774$/.test(o)) && (ERLAUBT.includes(o) || VORSCHAU.test(o))
    : ERLAUBT.includes(o) || VORSCHAU.test(o);
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Max-Age', '3600');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export function fehler(res, status, text, extra) {
  res.status(status).json(Object.assign({ error: text }, extra || {}));
}

function streuwert(s) { return createHash('sha256').update(String(s)).digest(); }

export function tokenEingerichtet() { return (process.env.SYNC_TOKEN || '').length >= 32; }

// Einen übergebenen Schlüssel prüfen (zeitkonstant). Bei falschem Schlüssel
// eine Sekunde Pause, das bremst Durchprobieren.
export async function tokenRichtig(gegeben) {
  const erwartet = process.env.SYNC_TOKEN || '';
  const g = String(gegeben || '').replace(/\s+/g, '');
  if (erwartet.length < 32 || !g) return false;
  if (timingSafeEqual(streuwert(g), streuwert(erwartet))) return true;
  await new Promise(r => setTimeout(r, 1000));
  return false;
}

// Zugangsschlüssel aus dem Authorization-Kopf prüfen. Gibt true zurück oder hat bereits geantwortet.
export async function zugang(req, res) {
  if (!tokenEingerichtet()) { fehler(res, 500, 'Server-Token nicht gesetzt (SYNC_TOKEN, mindestens 32 Zeichen).'); return false; }
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  const gegeben = m ? m[1].trim() : '';
  if (!gegeben) { fehler(res, 401, 'Authorization-Header fehlt.'); return false; }
  if (!(await tokenRichtig(gegeben))) { fehler(res, 401, 'Token ungueltig.'); return false; }
  return true;
}

// Verschlüsselung für gespeicherte Zugänge (AES-256-GCM). Der Schlüssel liegt
// nicht in der Datenbank, sondern wird aus CRON_SECRET in Vercel abgeleitet.
// Wird CRON_SECRET geändert, muss der OneDrive neu verbunden werden.
function geheimSchluessel() {
  const g = process.env.CRON_SECRET || '';
  if (g.length < 16) { const e = new Error('CRON_SECRET fehlt in Vercel (mindestens 16 Zeichen).'); e.status = 500; throw e; }
  return createHash('sha256').update('svlb-zugang:' + g).digest();
}
export function verschluesseln(text) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', geheimSchluessel(), iv);
  const daten = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), daten.toString('base64')].join('.');
}
export function entschluesseln(wert) {
  const [v, iv, tag, daten] = String(wert || '').split('.');
  if (v !== 'v1' || !daten) throw new Error('Gespeicherter Zugang unlesbar.');
  const d = createDecipheriv('aes-256-gcm', geheimSchluessel(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(daten, 'base64')), d.final()]).toString('utf8');
}

export function signieren(text) {
  return createHmac('sha256', 'svlb-signatur:' + (process.env.SYNC_TOKEN || '')).update(String(text)).digest('base64url');
}

// Request-Body als Objekt (Vercel liefert JSON meist schon geparst)
export function koerper(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { return null; } }
  if (b && typeof b === 'object' && !Array.isArray(b)) return b;
  return null;
}

export function protokollieren(wo, e) {
  console.error('svlb ' + wo + ':', e && (e.intern || e.message || e));
}
