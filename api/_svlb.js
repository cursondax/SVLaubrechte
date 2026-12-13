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
//   CRON_SECRET            optional, schützt das tägliche Lebenszeichen
import { createClient } from '@supabase/supabase-js';
import { createHash, timingSafeEqual } from 'node:crypto';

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

// Zugangsschlüssel prüfen. Gibt true zurück oder hat bereits geantwortet.
export async function zugang(req, res) {
  const erwartet = process.env.SYNC_TOKEN || '';
  if (erwartet.length < 32) { fehler(res, 500, 'Server-Token nicht gesetzt (SYNC_TOKEN, mindestens 32 Zeichen).'); return false; }
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  const gegeben = m ? m[1].trim() : '';
  if (!gegeben) { fehler(res, 401, 'Authorization-Header fehlt.'); return false; }
  if (!timingSafeEqual(streuwert(gegeben), streuwert(erwartet))) {
    // Kurze Pause bremst Durchprobieren
    await new Promise(r => setTimeout(r, 1000));
    fehler(res, 401, 'Token ungueltig.');
    return false;
  }
  return true;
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
