# 🎄 Weihnachtsquiz

Party-Quiz: Fragen laufen auf dem TV, Spieler antworten am Handy, die Hosts steuern alles über ein eigenes Panel.

| URL       | Wer                    | Zweck                                                        |
|-----------|------------------------|--------------------------------------------------------------|
| `/screen` | Laptop am TV           | Fragen, Bilder, Audio/Video, Auflösung, Rangliste            |
| `/play`   | Spieler (QR-Code auf TV) | Beitreten, antworten                                       |
| `/host`   | Hosts (PIN)            | Weiter, Antworten schließen / wieder öffnen, Freitext bewerten, Punkte korrigieren, Runden springen |

## Ablauf

Lobby → Rundenintro → Frage → **Antworten schließen** (Host) → **Auflösung** → … → Zwischenstand → … → Endergebnis

- **Multiple Choice** wird automatisch bewertet. Die Hosts können das trotzdem umschalten.
- **Kein Zeitlimit**: Eine Frage bleibt offen, bis der Host sie schließt. Bei Bedarf lässt sie sich wieder öffnen.
- **Freitext**: Nach dem Schließen sehen die Hosts alle Antworten und tippen an, wer richtig liegt. Erst danach wird aufgelöst.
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
- Expertenrunde: Jeder Durchgang ist eine eigene Runde in der YAML. Die erste Frage ist „Thema erraten“, danach kommen `label: "Stufe 1"` usw. mit steigenden `points`.

## Lokal entwickeln

```bash
npm install
npm run dev          # Server :3000 + Vite :5173  → http://localhost:5173/screen
npm run bots -- http://localhost:5173 6   # 6 Test-Spieler, die zufällig antworten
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
- [ ] Ton am TV testen (Host: „Audio neu starten“)
- [ ] Hosts: `/host` auf dem Handy öffnen
- [ ] Spieler scannen den QR-Code. Das WLAN-Passwort bereithalten, mobile Daten gehen aber auch.
- [ ] Vorher einmal **Spiel zurücksetzen** (löscht Punkte, Spieler bleiben)
