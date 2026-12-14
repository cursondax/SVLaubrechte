# Vereinsserver einrichten (Supabase + Vercel)

Seit Dezember 2026 liegen die Daten der Mitgliederverwaltung und des
Schriftführers nicht mehr auf dem IONOS-Webspace (raw-bert.de), sondern:

- **Datenbank:** eigenes Supabase-Projekt des Vereins, Rechenzentrum Frankfurt
- **Schnittstelle:** Vercel-Funktionen in diesem Projekt (`api/sync.js`,
  `api/protokolle.js`), Region Frankfurt
- **Sicherung:** wöchentlich auf den OneDrive des Vereinskontos (folgt)

Verhalten wie vorher auf raw-bert.de: Konfliktschutz zwischen Geräten, die
letzten 10 Stände vor jeder Änderung und 30 Tagesstände (Protokolle: 20 und 60).

> **Kein Schlüssel gehört in dieses Repo.** Es ist öffentlich. Schlüssel nur in
> Vercel und im Passwortmanager.

---

## Stufe 1: Server einrichten (die Apps merken davon noch nichts)

### 1. Supabase-Projekt anlegen

1. https://supabase.com/dashboard → **New project**
2. Name: `svlb-verein`, Region: **Central EU (Frankfurt)**
3. Datenbank-Passwort mit „Generate a password“ erzeugen und **in den
   Passwortmanager** legen (wird für die Apps nicht gebraucht, aber für Notfälle)
4. Warten, bis das Projekt bereit ist (1–2 Minuten)

### 2. Datenbank einrichten

1. Links **SQL Editor** → **New query**
2. Den kompletten Inhalt von `server/supabase.sql` einfügen → **Run**
3. Erwartet: „Success. No rows returned“

Die Datei darf später erneut laufen (z. B. nach einer Aktualisierung), sie
löscht keine Daten.

### 3. Zugangsdaten für Vercel holen

1. **Project Settings → API Keys** (bzw. „Data API“)
2. Notieren:
   - **Project URL** (`https://xxxx.supabase.co`)
   - einen **Secret key** (`sb_secret_…`). Am besten einen eigenen anlegen,
     Name `vercel-mitgliederverwaltung`.
3. Den **Publishable key** brauchen wir nicht. Er hätte auch keinen Zugriff.

### 4. Zugangsschlüssel für die Apps erzeugen

Im Ordner dieses Repos auf dem PC:

```
node werkzeuge/uebernahme.mjs --schluessel
```

Die 64 Zeichen in den Passwortmanager legen (Eintrag „SV Lau-Brechte Sync-Token“).
Den Befehl ein zweites Mal ausführen und den Wert als `CRON_SECRET` verwenden.

### 5. In Vercel eintragen

Projekt **sv-laubrechte** → Settings → Environment Variables, Umgebung
**Production**, jeweils als „Sensitive“:

| Name | Wert |
|---|---|
| `SVLB_SUPABASE_URL` | Project URL aus Schritt 3 |
| `SVLB_SUPABASE_SECRET` | Secret key aus Schritt 3 |
| `SYNC_TOKEN` | Zugangsschlüssel aus Schritt 4 |
| `CRON_SECRET` | zweiter Wert aus Schritt 4 |

Danach neu bereitstellen (Deployments → beim neuesten „Redeploy“).

### 6. Prüfen

Im Browser `https://sv-laubrechte.vercel.app/api/sync` öffnen.
Erwartet: `{"error":"Authorization-Header fehlt."}`. Das ist richtig, ohne
Schlüssel kommt niemand an die Daten.

---

## Stufe 2: Umzug (etwa 15 Minuten, währenddessen nichts in den Apps ändern)

1. Auf allen Geräten die Mitgliederverwaltung und den Schriftführer schließen.
2. Die neue App-Fassung wird bereitgestellt (Claude führt `main` zusammen).
3. **Daten von raw-bert.de holen:** IONOS-Webspace-Explorer → `svlb/data` →
   den ganzen Ordner herunterladen (mit `snapshots`, `daily`, `protokolle`).
   Zusätzlich eine Kopie davon an einem sicheren Ort aufbewahren.
4. **Übernehmen:**
   ```
   node werkzeuge/uebernahme.mjs "C:\Pfad\zum\Ordner\data"
   ```
   Den Zugangsschlüssel einfügen. Am Ende muss stehen:
   „✔ Mitglieder: Server … Einträge, Version … · PC … Einträge, Version …“ und
   „Alles übernommen.“
5. **Geräte umstellen:** Mitgliederverwaltung öffnen. Oben steht
   „Token ungültig“. Auf das Symbol klicken, die Server-Adresse ist schon
   richtig, den neuen Schlüssel einfügen → „Verbinden und testen“.
   Erwartet: „Daten sind bereits auf dem gleichen Stand“.
6. **Schriftführer:** Einstellungen → Token einfügen → Speichern und verbinden.
7. Auf jedem weiteren Gerät (Handy, iPad) Schritt 5 und 6 wiederholen.

Kommt beim Verbinden die Frage „Server hat bereits … Einträge“, hat ein Gerät
nach dem Herunterladen noch auf raw-bert.de gespeichert. Dann **Abbrechen**
wählen (lädt den Stand dieses Geräts hoch, der Server-Stand bleibt als
Sicherung erhalten), oder Schritt 3 und 4 mit `--ersetzen` wiederholen.

## Stufe 2b: Wöchentliche Sicherung auf das Vereins-OneDrive

Vercel legt jede Woche je eine Datei für Mitglieder und Protokolle im
OneDrive des Vereinskontos ab, im Ordner **Apps → SV Lau-Brechte Sicherung**.
Behalten werden die 5 neuesten Wochen und zusätzlich je Monat ein Stand für
12 Monate. Schrumpft die Mitgliederzahl um mehr als 10 % oder ist sie 0, wird
nichts gelöscht, die Datei bekommt den Zusatz „pruefen“ und es kommt eine
Warnmail. Ebenso, wenn 9 Tage lang keine Sicherung geklappt hat.

### 1. App-Registrierung im Plan-B-Mandanten (einmalig, am PC)

1. https://entra.microsoft.com mit dem Plan-B-Administratorkonto öffnen.
2. Links **Identität → Anwendungen → App-Registrierungen → Neue Registrierung**.
3. Name: `SV Lau-Brechte Sicherung`.
4. Unterstützte Kontotypen: **Konten in einem beliebigen Organisationsverzeichnis
   und persönliche Microsoft-Konten**. Nur damit klappt die Anmeldung mit dem
   privaten Vereinskonto.
5. Umleitungs-URI: Plattform **Web**, Adresse
   `https://sv-laubrechte.vercel.app/api/onedrive` → **Registrieren**.
6. Auf der Übersichtsseite die **Anwendungs-ID (Client-ID)** in den
   Passwortmanager kopieren.
7. **Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel**, Ablauf
   24 Monate. Den **Wert** (nicht die Geheimnis-ID) sofort in den
   Passwortmanager kopieren, er ist nur einmal sichtbar. Ablaufdatum notieren.
8. **API-Berechtigungen → Berechtigung hinzufügen → Microsoft Graph →
   Delegierte Berechtigungen**: `Files.ReadWrite.AppFolder`, `User.Read`,
   `offline_access`. Eine Administratorzustimmung ist nicht nötig.

Die App sieht im OneDrive nur ihren eigenen Ordner, keine anderen Dateien.

### 2. In Vercel eintragen

Projekt **sv-laubrechte** → Settings → Environment Variables (Production):

| Name | Wert |
|---|---|
| `MS_CLIENT_ID` | Anwendungs-ID aus Schritt 1.6 |
| `MS_CLIENT_SECRET` | Geheimer Wert aus Schritt 1.7 |
| `RESEND_API_KEY` | Schlüssel von resend.com (derselbe wie bei der Presse-App) |
| `SICHERUNG_WARNUNG_AN` | optional: Adresse für Warnmails, sonst info@schuetzenverein-lau-brechte.de |

Danach **Deployments → … → Redeploy**.

### 3. Datenbank ergänzen

`server/supabase.sql` noch einmal komplett im Supabase SQL Editor ausführen
(legt die Tabelle `zugang` an, vorhandene Daten bleiben).

### 4. Verbinden

1. https://sv-laubrechte.vercel.app/api/onedrive öffnen.
2. Den Zugangsschlüssel der Apps (`SYNC_TOKEN`) eingeben → **Mit OneDrive verbinden**.
3. Mit dem **Vereinskonto** anmelden und zustimmen.
4. Zurück auf der Seite steht „Gesichert: … Mitglieder, … Protokolle“.
   Im OneDrive des Vereinskontos liegt jetzt der Ordner Apps → SV Lau-Brechte Sicherung.

Ab jetzt läuft alles von selbst. Auf derselben Seite lässt sich jederzeit
der Stand ansehen, von Hand sichern, ein gemeldeter Rückgang bestätigen
oder die Verbindung trennen.

**Wichtig:** Wird `CRON_SECRET` in Vercel geändert oder läuft der geheime
Clientschlüssel ab, kommt eine Warnmail. Dann neuen Schlüssel erzeugen bzw.
eintragen, Redeploy und unter `/api/onedrive` neu verbinden.

---

## Stufe 3: raw-bert.de abschalten

Erst wenn alle Geräte verbunden sind und die erste OneDrive-Sicherung da ist:
im IONOS-Webspace-Explorer den Ordner `svlb` löschen. Damit ist auch der alte
Schlüssel wertlos, der früher in dieser Anleitung stand.

---

## Notfall: einen alten Stand zurückholen

- In der App: Einstellungen → „Server-Snapshots wiederherstellen“
  (Stände vor jeder Änderung und Tagesstände).
- Im Supabase-Dashboard: Table Editor → Schema `svlb` → Tabelle `sicherung`.
- Wöchentliche Sicherung auf dem Vereins-OneDrive (Dateien lassen sich mit
  jedem Editor öffnen). Zurückspielen am PC: die Datei `Mitglieder JJJJ-MM-TT.json`
  als `current.json`, die Datei `Protokolle JJJJ-MM-TT.json` als
  `protokolle/protokolle.json` in einen leeren Ordner legen und
  `node werkzeuge/uebernahme.mjs ORDNER --ersetzen` ausführen (wie in Stufe 2).

## Technik in Kürze

- `server/supabase.sql`: Tabellen im Schema `svlb` (nicht über die
  Supabase-Schnittstelle freigegeben), Funktionen `svlb_*` nur für den
  Secret key aufrufbar. Konfliktschutz und Sicherungsstände laufen in einer
  Transaktion mit Sperre.
- `api/_svlb.js`: Schlüsselprüfung (zeitkonstant, 1 s Pause bei falschem
  Schlüssel), CORS nur für die beiden Vereins-Apps.
- `api/wach.js`: täglicher Aufruf durch Vercel (`vercel.json`), damit Supabase
  das kostenlose Projekt nicht wegen Inaktivität pausiert.
- `api/onedrive.js`, `api/_sicherung.js`: Sicherung in den App-Ordner des
  Vereins-OneDrive (Microsoft Graph, Anmeldung über `consumers`). Der
  Microsoft-Zugang liegt mit AES-256-GCM verschlüsselt in `svlb.zugang`
  (Schlüssel aus `CRON_SECRET`), `api/wach.js` sichert, wenn 6,5 Tage um sind.
- `werkzeuge/uebernahme.mjs`: einmalige Übernahme von raw-bert.de.
- `api.php` und `.htaccess` in diesem Ordner sind die alte Fassung für
  raw-bert.de und entfallen nach Stufe 3.
