# Wöchentliche Sicherung auf das Vereins-OneDrive einrichten

Schritt für Schritt, etwa 20 Minuten. Am besten am PC (Entra lässt sich auf dem
iPad bedienen, ist aber eng). Kosten: keine.

## Worum es geht

| | Wo | Kosten | Was dort liegt |
|---|---|---|---|
| App-Registrierung (der „Ausweis“ der Vercel-App bei Microsoft) | Plan-B-Mandant, Entra | 0 € | keine Daten, nur Anwendungs-ID und Schlüssel |
| Sicherungsdateien | kostenloses OneDrive des **Vereinskontos** (5 GB) | 0 € | Mitglieder und Protokolle |

Einen Ausweis kann man nur in einem Geschäftsmandanten ausstellen, deshalb
Plan B. Gespeichert wird aber im privaten Vereins-OneDrive, Plan B sieht die
Daten nie. Platzbedarf: höchstens 17 Stände mit je 2 Dateien zu etwa 100 KB,
also rund 4 MB.

Nach der Einrichtung liegen die Dateien im OneDrive des Vereinskontos unter
**Eigene Dateien → Apps → SV Lau-Brechte Sicherung**, zum Beispiel
`Mitglieder 2026-12-21.json` und `Protokolle 2026-12-21.json`.

Bereitlegen: Passwortmanager, Zugang Plan-B-Administrator, Zugang
Vereins-Microsoft-Konto, Zugang Vercel, Zugang Supabase, Zugang resend.com,
den App-Zugangsschlüssel (`SYNC_TOKEN`, steht im Passwortmanager).

---

## Schritt 0: Neue Fassung live stellen (macht Claude)

Die Sicherung liegt im Zweig `claude/epic-cori-4hjhhs` (Commit „Wöchentliche
Sicherung auf das Vereins-OneDrive“) und ist erst nach der Übernahme auf `main`
live. Prüfen: https://sv-laubrechte.vercel.app/api/onedrive zeigt eine Seite
„Sicherung auf OneDrive“. Kommt „Nicht gefunden“, ist sie noch nicht live.
Die Schritte 1 bis 3 gehen auch vorher.

## Schritt 1: App-Registrierung im Plan-B-Entra

1. https://entra.microsoft.com öffnen und mit dem **Plan-B-Administratorkonto**
   anmelden. Oben rechts prüfen, dass der Plan-B-Mandant gewählt ist (nicht F&E).
2. Links **Entra ID** (in älteren Ansichten „Identität“) → **App-Registrierungen**
   → oben **Neue Registrierung**.
3. **Name:** `SV Lau-Brechte Sicherung`
   (so heißt später auch der Ordner im OneDrive, deshalb genau so).
4. **Unterstützte Kontotypen:** die Option
   **„Konten in einem beliebigen Organisationsverzeichnis … und persönliche
   Microsoft-Konten (z. B. Skype, Xbox)“**.
   Bietet die Seite „Nur persönliche Microsoft-Konten“ an, geht auch diese.
   **Nicht** „Nur Konten in diesem Organisationsverzeichnis“ wählen, sonst kann
   sich das Vereinskonto nicht anmelden.
5. **Umleitungs-URI:** Plattform **Web** auswählen, Adresse genau so eintragen:
   `https://sv-laubrechte.vercel.app/api/onedrive`
6. **Registrieren** drücken.
7. Auf der Übersichtsseite steht **Anwendungs-ID (Client-ID)**, eine lange
   Zeichenfolge mit Bindestrichen. Kopieren und im Passwortmanager als
   „SVLB OneDrive Client-ID“ ablegen.
   (Die „Verzeichnis-ID (Mandant)“ wird nicht gebraucht.)
8. Links **Zertifikate & Geheimnisse** → Reiter **Geheime Clientschlüssel** →
   **Neuer geheimer Clientschlüssel**.
   - Beschreibung: `Vercel`
   - Gültig bis: **24 Monate** (längste Stufe)
   - **Hinzufügen**
9. In der Liste erscheint der Schlüssel. Aus der Spalte **Wert** kopieren
   (nicht „Geheimnis-ID“!) und sofort im Passwortmanager als
   „SVLB OneDrive Client-Secret“ ablegen. Der Wert ist nur jetzt sichtbar.
   Das Ablaufdatum dazuschreiben.
10. Links **API-Berechtigungen** → **Berechtigung hinzufügen** → **Microsoft Graph**
    → **Delegierte Berechtigungen**. Im Suchfeld nacheinander suchen und anhaken:
    - `Files.ReadWrite.AppFolder`
    - `User.Read` (ist meist schon da)
    - `offline_access`
    
    → **Berechtigungen hinzufügen**. Eine „Administratorzustimmung“ ist
    **nicht** nötig, der Knopf kann ignoriert werden.

Die App darf damit nur ihren eigenen Ordner im OneDrive lesen und schreiben,
keine anderen Dateien.

## Schritt 2: Resend-Schlüssel besorgen (für Warnmails)

1. https://resend.com anmelden (dasselbe Konto wie bei der Presse-App).
2. **API Keys** → **Create API Key**, Name `sv-laubrechte`, Berechtigung
   **Sending access**, Domain `schuetzenverein-lau-brechte.de` → **Add**.
3. Schlüssel (beginnt mit `re_`) kopieren und im Passwortmanager ablegen.

## Schritt 3: In Vercel eintragen

1. https://vercel.com → Projekt **sv-laubrechte** → **Settings** →
   **Environment Variables**.
2. Nacheinander anlegen, jeweils Umgebung **Production**, Haken
   **Sensitive** setzen:

   | Key | Value |
   |---|---|
   | `MS_CLIENT_ID` | Client-ID aus Schritt 1.7 |
   | `MS_CLIENT_SECRET` | Wert aus Schritt 1.9 |
   | `RESEND_API_KEY` | Schlüssel aus Schritt 2.3 |
   | `SICHERUNG_WARNUNG_AN` | nur wenn die Warnmails nicht an info@schuetzenverein-lau-brechte.de gehen sollen (siehe unten) |

   Beim Einfügen darauf achten, dass kein Leerzeichen oder Zeilenumbruch
   mitkommt (beim Namen am besten abtippen).
3. **Deployments** → beim obersten Eintrag die drei Punkte → **Redeploy**.
   Ohne Redeploy kennt die App die neuen Werte nicht.

**Warnmail-Empfänger:** Das Postfach info@schuetzenverein-lau-brechte.de liegt
bei IONOS. Fällt es mit der Kündigung des Hosting-Pakets weg, kommen die
Warnungen nicht mehr an. Dann bei `SICHERUNG_WARNUNG_AN` eine Adresse
eintragen, die sicher bleibt (mehrere mit Komma getrennt).

## Schritt 4: Datenbank ergänzen (Supabase)

1. https://supabase.com → Projekt **svlb-verein** → links **SQL Editor** →
   **New query**.
2. Den kompletten Inhalt von `server/supabase.sql` aus diesem Repo hineinkopieren
   (auf GitHub: Datei öffnen → Knopf „Raw“ → alles markieren und kopieren).
3. **Run**. Erwartet: „Success. No rows returned“. Vorhandene Mitglieder und
   Protokolle bleiben unverändert, es kommt nur die Tabelle `zugang` dazu.

## Schritt 5: Mit dem Vereins-OneDrive verbinden

1. https://sv-laubrechte.vercel.app/api/onedrive öffnen.
   Unten auf der Seite steht die Rückleitungsadresse, sie muss genau der
   Umleitungs-URI aus Schritt 1.5 entsprechen.
2. Im Feld den **App-Zugangsschlüssel** (`SYNC_TOKEN`) einfügen →
   **Mit OneDrive verbinden**.
3. Microsoft fragt nach dem Konto: mit dem **Vereinskonto** anmelden
   (nicht mit Plan B, nicht privat).
4. Zustimmungsseite: Dort kann „nicht verifiziert“ stehen, das ist bei
   selbst registrierten Apps normal. Es werden nur „Zugriff auf den eigenen
   App-Ordner“ und „Profil lesen“ angefragt → **Annehmen**.
5. Zurück auf der Seite muss stehen: **„Gesichert: … Mitglieder, … Protokolle“**,
   darunter die Liste der Dateien.
6. Gegenprobe: https://onedrive.live.com mit dem Vereinskonto öffnen →
   **Apps → SV Lau-Brechte Sicherung**: dort liegen die zwei Dateien.

Fertig. Ab jetzt sichert Vercel jede Woche von selbst: Vercel prüft täglich
um 4:17 Uhr (Sommerzeit 5:17 Uhr) und sichert, sobald seit der letzten
Sicherung 6,5 Tage vergangen sind.

Danach einmal **„Testmail senden“** drücken und im Postfach (auch im
Spam-Ordner) nachsehen. Kommt keine Mail, nennt die Seite den Grund von
Resend. Ohne funktionierende Warnmail bemerkt niemand, wenn die Sicherung
ausfällt.

## Später

- **Stand in der App:** Im Reiter „Import und Speichern“ steht in der Karte
  Cloud-Sync die Zeile „OneDrive: zuletzt gesichert am …“. Läuft etwas
  schief (Fehler, Rückgang, nicht verbunden, älter als 9 Tage), erscheint
  zusätzlich ein orangefarbener Hinweis oben unter den Reitern. Ausblenden
  gilt nur, bis die App geschlossen wird oder sich die Meldung ändert.
- **Stand ansehen / von Hand sichern / trennen / Testmail:** dieselbe Seite
  `/api/onedrive`, Schlüssel eingeben, gewünschten Knopf drücken.
- **Warnmail „Rückgang“:** Es fehlen mehr als 10 % der Mitglieder. Prüfen, ob
  das stimmt (z. B. viele Austritte zum Jahresende). Wenn ja, auf der Seite
  **„Rückgang bestätigen“** drücken. Bis dahin löscht die Sicherung nichts.
- **Warnmail „neu verbinden“:** Der Microsoft-Zugang ist abgelaufen oder
  `CRON_SECRET` wurde geändert. Schritt 5 wiederholen.
- **Client-Secret läuft ab** (nach 24 Monaten, Datum im Passwortmanager):
  vorher Schritt 1.8 bis 1.9 wiederholen, `MS_CLIENT_SECRET` in Vercel
  ersetzen, Redeploy. Neu verbinden ist dann nicht nötig.
- **Ordner nicht umbenennen oder verschieben.** Sonst legt Microsoft einen neuen
  an, und die alten Stände werden nicht mehr aufgeräumt. Eigene Dateien dort
  ablegen ist unschädlich, gelöscht werden nur Sicherungsdateien.

## Notfall: Sicherung zurückspielen

1. Am PC einen leeren Ordner anlegen, z. B. `C:\svlb-rueck`, darin einen
   Unterordner `protokolle`.
2. Aus dem OneDrive die gewünschte `Mitglieder JJJJ-MM-TT.json` als
   `C:\svlb-rueck\current.json` speichern, die `Protokolle JJJJ-MM-TT.json`
   als `C:\svlb-rueck\protokolle\protokolle.json`.
3. Im Repo-Ordner: `node werkzeuge/uebernahme.mjs C:\svlb-rueck --ersetzen`
   (fragt nach dem Zugangsschlüssel, wie bei der Übernahme in Stufe 2 von
   `server/ANLEITUNG.md`).
