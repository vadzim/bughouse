# Шведскія шахматы (bughouse)

A small web game for 4 players on 2 boards: what you capture goes to your partner, who may drop it on their board.
Belarusian UI, phone-first, no accounts (a name in a cookie), state in one JSON file.

Built in one evening (2026-12-25) by Claude agents, from voice messages, while people were already playing it.

Run: `docker compose up` (the app listens on $PORT, default 8080). Plain Node + `ws`, no build step.
