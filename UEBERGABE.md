# Übergabe: Mitgliederverwaltung und Schriftführer weg von IONOS

Stand 14.12.2026. Für Bert und für jede neue Claude-Sitzung (PC oder iPad).
Antworten auf Deutsch, keine Gedankenstriche, Bedien-Änderungen erst als
nummerierte Vorschläge. Auf `main` nur auf Berts ausdrückliches Wort pushen,
denn `main` geht sofort live (https://sv-laubrechte.vercel.app).
Keine Mitgliederdaten und keine Schlüssel ins Repo oder in den Chat: Das Repo
ist **öffentlich**.

Erinnerung auf GitHub: https://github.com/cursondax/SVLaubrechte/issues/7

## Ziel

Bert kündigt das IONOS-Hosting-Paket (20 €/Monat). Domains bleiben bei IONOS.
Die Daten der Mitgliederverwaltung dürfen auf keinen Fall verloren gehen.

## Erledigt

- Neuer Vereinsserver: Vercel-Funktionen in `api/` + Supabase-Projekt
  `svlb-verein` (Frankfurt). Einrichtung: `server/ANLEITUNG.md`.
- Stufe 1 und 2 live (Commits 04cbbc7, 9457fcc): 223 Mitglieder und
  3 Protokolle übernommen, PC und Schriftführer verbunden.
- OneDrive-Sicherung gebaut und mit Attrappen getestet, seit 14.12.2026 auf
  `main` (Commit a313439):
  `api/onedrive.js`, `api/_sicherung.js`, Tabelle `svlb.zugang`.

## Offen, in dieser Reihenfolge

1. [x] **Claude:** Zweig `claude/epic-cori-4hjhhs` nach `main` übernommen
       (14.12.2026, auf Berts Wort). Danach Vercel-Deployment prüfen
       (`gh api repos/cursondax/SVLaubrechte/commits/<sha>/status`) und
       `/api/onedrive` aufrufen (muss die Seite „Sicherung auf OneDrive“ zeigen).
2. [x] **Bert:** OneDrive-Sicherung einrichten nach
       **`server/ONEDRIVE-SICHERUNG.md`** (App-Registrierung im Plan-B-Entra,
       Resend-Schlüssel, Vercel-Variablen, SQL erneut ausführen, verbinden).
       **Stand 14.12.2026:** Schritt 1 (Entra) erledigt: App „SV Lau-Brechte
       Sicherung“, Anwendungs-ID `6b469cbc-f84e-4232-a935-6d2b690239c0`,
       Kontotyp „Alle Microsoft-Kontobenutzer“, Web-URI gesetzt, Geheimnis
       angelegt (Wert im Passwortmanager), Berechtigungen Files.ReadWrite.AppFolder,
       offline_access, User.Read delegiert, ohne Admin-Zustimmung.
       Schritt 2 bis 4 ebenfalls erledigt (Resend-Schlüssel „SVLB Sicherung“,
       Vercel-Variablen MS_CLIENT_ID, MS_CLIENT_SECRET, RESEND_API_KEY,
       SICHERUNG_WARNUNG_AN, SQL ausgeführt). **Schritt 5 erledigt:** am
       14.12.2026 um 20:24 Uhr mit info@schuetzenverein-lau-brechte.de verbunden.
       Dabei behoben und live: CSP `form-action` für login.live.com (9958b17),
       Tippfehler in der Umleitungs-URI in Entra (Bert), Hochladen über die
       ID des App-Ordners statt über den Pfad (a43373e).
       **Bestätigt 14.12.2026 (Bert):** „Jetzt sichern“ legt die JSON-Dateien
       im Vereins-OneDrive ab: Mitglieder 95 KB, Protokolle 173 KB.
       Der Upload in Stücken (erst ab 4 MB je Datei) wurde dabei nicht
       gebraucht und ist nur mit Attrappen geprüft. Optional noch: alten
       Entra-Schlüssel löschen.
3. [ ] **Bert:** Empfänger der Warnmails klären. Standard ist
       info@schuetzenverein-lau-brechte.de, das Postfach liegt bei IONOS.
       Bleibt es nach der Kündigung nicht, `SICHERUNG_WARNUNG_AN` setzen.
       **Stand 14.12.2026:** Bert geht davon aus, dass das Postfach bleibt.
       Vor der Kündigung bei IONOS bestätigen lassen; sonst Variable setzen,
       neu bereitstellen und die Testmail wiederholen.
4. [x] **Bert:** Handy und iPad umstellen (Mitgliederverwaltung und
       Schriftführer, Schritt 5 bis 7 in `server/ANLEITUNG.md`, Stufe 2).
       **Erledigt 14.12.2026 (Bert):** neuer Schlüssel auf iPhone und iPad
       eingegeben.
5. [ ] **Bert:** Erste Sicherung im Vereins-OneDrive prüfen
       (Apps → SV Lau-Brechte Sicherung). Die erste geplante Sicherung
       kommt etwa 6,5 Tage nach der ersten von Hand.
   - Stand in der App (live seit 14.12.2026, Commit dbb0c1f):
     Zeile „OneDrive: zuletzt gesichert am …“ in der Karte Cloud-Sync
     (Reiter „Import und Speichern“), orangefarbener Hinweis unter den
     Reitern bei Fehler, Rückgang, nicht verbunden oder älter als 9 Tage.
     Quelle `GET /api/sync?action=sicherung` (nur Zeiten und Zahlen, fragt
     nicht bei Microsoft an). Knopf „Testmail senden“ auf `/api/onedrive`
     prüft, ob die Warnmails über Resend ankommen. **Bestätigt 14.12.2026
     (Bert): Testmail an info@ angekommen.**
6. [x] **Bert:** Im IONOS-Webspace den Ordner `svlb` löschen (damit wird der
       alte Schlüssel aus dem Git-Verlauf wertlos). MedienKiosk (`galerie/`)
       wird nicht mehr genutzt und kann mit weg.
       **Erledigt 14.12.2026 (Bert):** Ordner `svlb` gelöscht. `galerie/`
       ungeklärt.
7. [ ] **Bert:** Vor der Kündigung prüfen, was sonst am Paket hängt
       (Website des Vereins, Mailpostfächer). Dann kündigen.
       **Stand 14.12.2026:** Kündigung zurückgestellt, Bert klärt vorher
       noch weitere Dinge.
8. [ ] Ungenutzte Vercel-Projekte (u. a. MedienKiosk) aufräumen.

## Wichtig zur Sicherung

- Gespeichert wird im **kostenlosen OneDrive des Vereinskontos** (privates
  Microsoft-Konto, 5 GB), nicht bei Plan B. Im Plan-B-Mandanten liegt nur die
  App-Registrierung (der „Ausweis“), dort liegen keine Daten. Grund: Die
  Mitgliederdaten gehören dem Verein (DSGVO).
- Behalten: 5 neueste Wochen + je Monat ein Stand für 12 Monate. Bei mehr als
  10 % weniger Mitgliedern wird nichts gelöscht, Datei mit Zusatz „pruefen“,
  Warnmail. Warnmail auch nach 9 Tagen ohne Erfolg.
- Tests liefen mit PGlite und nachgebauten Diensten (Microsoft, Graph, Resend).
  Gegen das echte Microsoft ist die Sicherung erst beim Verbinden geprüft.
