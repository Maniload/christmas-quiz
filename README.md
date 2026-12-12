# 🎄 Weihnachtsquiz

Party-Quiz: Fragen laufen auf dem TV, Spieler antworten am Handy, die Hosts steuern alles über ein eigenes Panel.

| URL       | Wer                    | Zweck                                                        |
|-----------|------------------------|--------------------------------------------------------------|
| `/screen` | Laptop am TV           | Fragen, Bilder, Audio/Video, Auflösung, Rangliste            |
| `/play`   | Spieler (QR-Code auf TV) | Beitreten, antworten                                       |
| `/host`   | Hosts (PIN)            | Weiter, Antworten schließen / wieder öffnen, Freitext bewerten, Punkte korrigieren, Runden springen |

## Ablauf

Lobby → Rundenintro → Beispielfrage → Frage → **Antworten schließen & zeigen** (Host) → **Lösung zeigen** (Host) → … → Zwischenstand → … → letzte Runde → Endergebnis (ohne Zwischenstand davor)

- **Beispielfrage**: Die erste Frage jeder Runde dient zur Veranschaulichung und gibt keine Punkte.
- **Erst Antworten, dann Lösung**: Nach dem Schließen zeigt der TV, was die Spieler geantwortet haben. Die Lösung erscheint erst, wenn der Host sie aufdeckt.
- **Multiple Choice** wird automatisch bewertet. Die Hosts können das trotzdem umschalten.
- **Kein Zeitlimit**: Eine Frage bleibt offen, bis der Host sie schließt. Bei Bedarf lässt sie sich wieder öffnen.
- **Audio & Video** starten erst, wenn der Host **▶ Abspielen** drückt. Danach gibt es „Stopp“, „Weiter“ und „Von vorn“. Der Ton wird weich ein- und ausgeblendet.
- **Freitext**: Während die Antworten auf dem TV stehen, tippen die Hosts an, wer richtig liegt. Die Bewertung ist erst nach dem Aufdecken auf dem TV zu sehen.
- **Buzzer-Runde** (`buzzer: true`, z. B. Filmdialoge): Das Handy ist ein Buzzer, eingegeben wird nichts. Die Buzzer werden frei, sobald der Host den Ausschnitt startet. Wer zuerst drückt, ist dran: Der Ton stoppt, der TV zeigt den Namen, und das Team sagt die Antwort laut. Der Host tippt **✓ Richtig** (gibt Punkte und zeigt die Lösung) oder **✗ Falsch** (das Team ist bei dieser Frage raus, der Ausschnitt läuft weiter und die anderen dürfen buzzern). Weiß es niemand, deckt **Lösung zeigen** auf.
- **Hintergrundmusik**: In Runden ohne eigenes Audio oder Video läuft leise die Rätselmusik (`music:` in der YAML), vom Rundenintro bis zur letzten Auflösung. Mit `music: true` an einer Runde läuft sie auch dort und pausiert nur bei Fragen mit eigenem Audio oder Video (so in den Expertenrunden). Sie loopt nahtlos und lässt sich im Host-Panel ausschalten.
- Spieler können ihre Antwort ändern, solange die Frage offen ist.
- Feste Punkte, die sich pro Frage über `points` einstellen lassen.
- Ein Handy-Reload oder ein Server-Neustart ist kein Problem: Spieler und Spielstand bleiben erhalten.

## Inhalte pflegen

Alles steht in **`content/quiz.yaml`**, die Medien liegen in **`content/media/`**. Das Format ist oben in der Datei erklärt.

```bash
npm run check-content   # prüft die Datei und zeigt eine Übersicht
```

Auf dem Server: Datei ändern, dann im Host-Panel **„Inhalte neu laden“** drücken. Ein Neustart ist nicht nötig.

Tipps:
- Audio und Video: mp3, m4a, mp4 oder webm. Mit `start`/`end` (Sekunden) spielt ihr nur einen Ausschnitt ab.
- Dateinamen dürfen die Lösung verraten, denn Spieler sehen nur gehashte URLs.
- Mit `reveal:` bekommt eine Frage ein eigenes Bild, Audio oder Video für die Auflösung, z. B. das Musikvideo zum Song: `reveal: { video: "runde-2/song.mp4", start: 30, end: 45 }`. Es ersetzt dann das Medium der Frage und startet automatisch.
- Buzzer-Runde: `buzzer: true` an der Runde. Die Fragen darin haben keine `options`.
- Expertenrunde: Jeder Durchgang ist eine eigene Runde in der YAML, mit `example: false` ohne Beispielfrage. Erst „Thema erraten“, danach die Fragen zum Thema.

## Lokal entwickeln

```bash
npm install
npm run dev          # Server :3000 + Vite :5173  → http://localhost:5173/screen
npm run bots -- http://localhost:5173 3   # 3 Test-Spieler, die zufällig antworten
npm run simulate -- http://localhost:3000 <PIN>   # automatischer Komplett-Durchlauf
npm run typecheck
```

Ohne `HOST_PIN` ist der Host-Login lokal ohne PIN möglich.

## Deployment (Docker + vorhandener nginx)

```bash
cp .env.example .env         # HOST_PIN + Name des nginx-Netzwerks eintragen
docker compose up -d --build
```

- Der Container hängt im externen Netzwerk `PROXY_NETWORK`. Euer nginx erreicht ihn dort unter `christmas-quiz:3000`.
- Die nginx-Vorlage liegt in `deploy/nginx-quiz.conf`. **WebSocket-Upgrade-Header nicht vergessen.**
- `content/` ist read-only eingebunden, der Spielstand liegt im Volume `quiz-data`.

## Checkliste für den Abend

- [ ] TV-Laptop: `/screen` öffnen und einmal **klicken** (das schaltet Ton und Vollbild frei)
- [ ] Ton am TV testen (Host: „▶ Audio abspielen“)
- [ ] Hosts: `/host` auf dem Handy öffnen
- [ ] Spieler scannen den QR-Code. Das WLAN-Passwort bereithalten, mobile Daten gehen aber auch.
- [ ] Vorher einmal **Spiel zurücksetzen** (löscht Punkte, Spieler bleiben)
