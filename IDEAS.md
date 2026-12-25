# Ideas (not tasks)

## Serverless: WebRTC + GitHub Pages (owner, 2026-12-26, "just to think about")
- Static app on GitHub Pages; peers find each other through public relays (e.g. the Trystero library:
  WebRTC matchmaking over BitTorrent trackers / Nostr / MQTT), STUN only.
- State: every participant keeps the full move log (moves are deterministic, each browser validates them),
  saved in localStorage; anyone who has the log can resume the game, bots run in one player's browser.
- Weak spot: on mobile networks some peers can't connect without a TURN relay (a server again), and
  reconnecting on a train is worse than WebSocket to one server. Possible hybrid: Pages + P2P, our server only as fallback.
