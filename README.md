# VokabelTrainer

Quizlet-ähnliche Desktop-App für Windows zum Vokabellernen – gebaut mit Electron, HTML, CSS, Vanilla JavaScript und pdf.js.

## Funktionen

- Lernsets mehrere Sets anlegen, bearbeiten und löschen (Speicherung als JSON)
- PDF-Import Vokabelkarten aus PDF-Dateien einlesen, Paare automatisch erkennen, vor dem Speichern prüfen und korrigieren
- Karteikarten Karte umdrehen, gewusst  nicht gewusst
- Quiz Multiple Choice mit 4 Antworten, Punkte und Fortschritt (z. B. 723 Wörter)
- Lernen Antwort tippen; schwere Wörter erscheinen häufiger (Spaced-Repetition-ähnlich, 6 Lernstufen)
- Statistik Wörter gesamt, bekannte Wörter, schwierige Wörter, Erfolgsquote – pro Set und gesamt
- Richtung wählbar A → B, B → A oder gemischt

## Voraussetzungen

- Windows 10 oder 11 (64 Bit)
- Node.js 18 oder neuer (empfohlen aktuelle LTS-Version) inklusive npm

## Installation und Start

    npm install
    npm start

## Windows-Installer bauen

    npm run build

Ergebnis

    distVokabelTrainer Setup.exe

Das Icon (`assetsicon.png`) wird beim ersten StartBuild automatisch erzeugt. Wer ein eigenes Icon möchte, legt vorher eine `assetsicon.png` (mindestens 256 x 256 Pixel) ab – dann wird nichts überschrieben.

## PDF-Import

PDF-Datei über PDF importieren auswählen oder per Drag & Drop in das Fenster ziehen. Die App erkennt automatisch eines dieser Layouts

 Modus  Layout 
 ---  --- 
 Spalten  Trennzeichen  `der Keller   la cave` oder `der Keller - la cave` in einer Zeile 
 Seiten abwechselnd  Seite 1 = Deutsch, Seite 2 = Französisch, Seite 3 = Deutsch, ... 
 Erste  zweite Hälfte  erst alle deutschen Wörter, danach alle französischen (gleiche Reihenfolge) 
 Zeilen abwechselnd  Zeile 1 = Deutsch, Zeile 2 = Französisch, ... 

Im Editor lässt sich der Modus jederzeit umschalten, die Seiten lassen sich tauschen, und jede Vokabel kann bearbeitet oder gelöscht werden. Überschriften wie Deutsch, Französisch oder Seitenzahlen werden ignoriert. Gescannte PDFs ohne Textebene (reine Bilder) enthalten keinen auslesbaren Text und können nicht importiert werden.

## Datenspeicherung

Alle Lernsets und der Lernfortschritt liegen in einer JSON-Datei im Benutzerverzeichnis

    %APPDATA%VokabelTrainersets.json

Beim ersten Start wird `datasets.json` (Beispiel-Set) dorthin kopiert. Daten bleiben bei Neustarts und App-Updates erhalten. Eine defekte Datei wird als `sets.json.defekt-Zeitstempel` gesichert.

## Lernlogik

- Richtig beantwortet Stufe +1 (max. 5). Falsch Stufe −2 (min. 0).
- Bekannt = Stufe 3 oder höher.
- Schwierig = noch nicht bekannt und mindestens so oft falsch wie richtig beantwortet.
- Im Lernen-Modus steigt die Auswahlwahrscheinlichkeit einer Karte bei niedriger Stufe, hoher Fehlerquote, noch nie gesehenen Karten und lange nicht gesehenen Karten. Dieselbe Karte erscheint nie zweimal direkt hintereinander.

## Tastenkürzel

- Karteikarten Leertaste = umdrehen, ← nicht gewusst, → gewusst
- Quiz Tasten 1–4 = Antwort, Enter = weiter
- Lernen Enter = prüfen  weiter

## Projektstruktur

    package.json     Projekt- und electron-builder-Konfiguration
    main.js          Electron-Hauptprozess (Fenster, JSON-Speicherung)
    preload.js       sichere Brücke zwischen Hauptprozess und Oberfläche
    index.html       Oberfläche
    style.css        Design
    app.js           App-Logik (Lernsets, Modi, Statistik)
    pdf-import.js    PDF-Auslese und Erkennung der Vokabelpaare
    scripts         Icon-Generator
    datasets.json   Beispiel-Lernset
    assets          Icon

## Fehlerbehebung

- Build bricht mit Cannot create symbolic link ab Das passiert, wenn electron-builder seine Signatur-Werkzeuge entpackt. Entweder in Windows den Entwicklermodus aktivieren (Einstellungen → Datenschutz und Sicherheit → Für Entwickler) oder die Eingabeaufforderung einmal als Administrator starten und `npm run build` erneut ausführen.
- Windows SmartScreen warnt vor dem Installer Die EXE ist nicht code-signiert. Mit Weitere Informationen → Trotzdem ausführen lässt sie sich installieren.
- PDF liefert falsche Paare Im Editor einen anderen Erkennungsmodus wählen oder Seiten tauschen nutzen.