#!/usr/bin/env node
// Übernahme der Vereinsdaten von raw-bert.de (IONOS) in den neuen Speicher.
//
// Vorher im IONOS-Webspace-Explorer den Ordner svlb/data komplett auf den PC
// laden. Er enthält current.json, snapshots/, daily/ und protokolle/.
//
//   Neuen Zugangsschlüssel erzeugen:
//     node werkzeuge/uebernahme.mjs --schluessel
//
//   Daten übernehmen (fragt nach dem Schlüssel):
//     node werkzeuge/uebernahme.mjs "C:\Pfad\zu\data"
//
//   Optionen:
//     --adresse https://…   andere App-Adresse (Standard https://sv-laubrechte.vercel.app)
//     --ersetzen            vorhandenen aktuellen Stand auf dem Server überschreiben
//     --pruefen             nur vergleichen, nichts hochladen
//
// Bestehende Sicherungsstände werden nie überschrieben. Der aktuelle Stand nur
// mit --ersetzen. Das Werkzeug speichert nichts auf dem PC.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import readline from 'node:readline/promises';

const args = process.argv.slice(2);
if (args.includes('--schluessel')) {
  console.log('\nNeuer Zugangsschlüssel (in den Passwortmanager und in Vercel als SYNC_TOKEN):\n');
  console.log('  ' + randomBytes(32).toString('hex') + '\n');
  process.exit(0);
}

const wert = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const basis = (wert('--adresse') || 'https://sv-laubrechte.vercel.app').replace(/\/+$/, '');
const ersetzen = args.includes('--ersetzen');
const nurPruefen = args.includes('--pruefen');
const ordner = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--adresse');

if (!ordner || !fs.existsSync(ordner)) {
  console.error('Bitte den heruntergeladenen Ordner "data" angeben, z. B.:\n  node werkzeuge/uebernahme.mjs "C:\\Users\\bert\\Downloads\\data"');
  process.exit(1);
}

let token = process.env.SVLB_TOKEN || '';
if (!token) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  token = (await rl.question('Neuer Zugangsschlüssel (SYNC_TOKEN): ')).replace(/\s+/g, '');
  rl.close();
}
if (token.length < 32) { console.error('Schlüssel zu kurz.'); process.exit(1); }

const GRENZE = 4 * 1024 * 1024;
const kopf = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

function lies(datei) {
  const roh = fs.readFileSync(datei, 'utf8').replace(/^\uFEFF/, '');
  return { roh, daten: JSON.parse(roh) };
}
function dateien(unter, muster) {
  const d = path.join(ordner, unter);
  if (!fs.existsSync(d)) return [];
  return fs.readdirSync(d).filter(n => muster.test(n)).sort().map(n => path.join(d, n));
}

async function holen(url) {
  const r = await fetch(url, { headers: kopf });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch { /* */ }
  if (!r.ok) throw new Error(`${r.status} ${(j && j.error) || t.slice(0, 200)}`);
  return j;
}

let hoch = 0, vorhanden = 0, fehler = 0;
async function hochladen(art, typ, datei) {
  const name = path.basename(datei);
  try {
    const { roh, daten } = lies(datei);
    if (Buffer.byteLength(roh) > GRENZE) throw new Error('größer als 4 MB, bitte melden');
    const r = await fetch(basis + '/api/sync?action=import', {
      method: 'POST', headers: kopf,
      body: JSON.stringify({ art, typ, name, daten, ersetzen: typ === 'aktuell' && ersetzen })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${r.status} ${j.error || ''}`);
    if (j.status === 'gespeichert') hoch++; else vorhanden++;
    console.log(`  ${j.status === 'gespeichert' ? '✔' : '·'} ${art}/${name} ${j.status === 'vorhanden' ? '(schon vorhanden)' : ''}`);
  } catch (e) {
    fehler++;
    console.log(`  ✖ ${art}/${name}: ${e.message}`);
  }
}

// Verbindung und Schlüssel prüfen
try { await holen(basis + '/api/sync?action=head'); }
catch (e) { console.error('Keine Verbindung zum neuen Server: ' + e.message); process.exit(1); }

const SNAP = /^snap-\d{8}-\d{6}\.json$/, TAG = /^day-\d{8}\.json$/;
if (!nurPruefen) {
  console.log('\nMitgliederverwaltung:');
  for (const f of dateien('snapshots', SNAP)) await hochladen('mitglieder', 'snap', f);
  for (const f of dateien('daily', TAG)) await hochladen('mitglieder', 'day', f);
  if (fs.existsSync(path.join(ordner, 'current.json'))) await hochladen('mitglieder', 'aktuell', path.join(ordner, 'current.json'));
  else { console.log('  ✖ current.json fehlt im Ordner'); fehler++; }

  console.log('\nSchriftführer (Protokolle):');
  for (const f of dateien('protokolle/snapshots', SNAP)) await hochladen('protokolle', 'snap', f);
  for (const f of dateien('protokolle/daily', TAG)) await hochladen('protokolle', 'day', f);
  if (fs.existsSync(path.join(ordner, 'protokolle', 'protokolle.json'))) await hochladen('protokolle', 'aktuell', path.join(ordner, 'protokolle', 'protokolle.json'));
  else console.log('  · keine protokolle/protokolle.json im Ordner');
}

// Vergleich: stimmt der Server mit den Dateien überein?
console.log('\nVergleich mit den Dateien vom PC:');
let gleich = true;
try {
  const lokal = lies(path.join(ordner, 'current.json')).daten;
  const srv = await holen(basis + '/api/sync?action=head');
  const n = Array.isArray(lokal.members) ? lokal.members.length : null;
  const ok = srv.rev === (Number(lokal.rev) || 0) && srv.count === n;
  gleich = gleich && ok;
  console.log(`  ${ok ? '✔' : '✖'} Mitglieder: Server ${srv.count} Einträge, Version ${srv.rev} · PC ${n} Einträge, Version ${lokal.rev}`);
} catch (e) { gleich = false; console.log('  ✖ Mitglieder: ' + e.message); }
const protDatei = path.join(ordner, 'protokolle', 'protokolle.json');
if (fs.existsSync(protDatei)) {
  try {
    const lokal = lies(protDatei).daten;
    const srv = await holen(basis + '/api/protokolle?action=head');
    const n = lokal.eintraege ? Object.keys(lokal.eintraege).length : 0;
    const ok = srv.rev === (Number(lokal.rev) || 0) && srv.anzahl === n;
    gleich = gleich && ok;
    console.log(`  ${ok ? '✔' : '✖'} Protokolle: Server ${srv.anzahl} Einträge, Version ${srv.rev} · PC ${n} Einträge, Version ${lokal.rev}`);
  } catch (e) { gleich = false; console.log('  ✖ Protokolle: ' + e.message); }
}

if (!nurPruefen) console.log(`\n${hoch} übernommen, ${vorhanden} schon vorhanden, ${fehler} Fehler.`);
if (!gleich && !ersetzen) console.log('Weicht der aktuelle Stand ab (z. B. weil in der Zwischenzeit auf raw-bert.de gespeichert wurde): Ordner neu herunterladen und mit --ersetzen wiederholen.');
console.log(gleich && !fehler ? '\nAlles übernommen.\n' : '\nBitte die Meldungen oben prüfen.\n');
process.exit(gleich && !fehler ? 0 : 1);
