# Ideas (not tasks)

## Serverless: WebRTC + GitHub Pages (owner, 2026-12-26, "just to think about")
- Static app on GitHub Pages; peers find each other through public relays (e.g. the Trystero library:
  WebRTC matchmaking over BitTorrent trackers / Nostr / MQTT), STUN only.
- State: every participant keeps the full move log (moves are deterministic, each browser validates them),
  saved in localStorage; anyone who has the log can resume the game, bots run in one player's browser.
- Weak spot: on mobile networks some peers can't connect without a TURN relay (a server again), and
  reconnecting on a train is worse than WebSocket to one server. Possible hybrid: Pages + P2P, our server only as fallback.
- Free TURN exists and chess traffic is tiny (kilobytes per game): Cloudflare Realtime TURN (1000 GB/month free tier,
  stun.cloudflare.com free), Metered Open Relay (20 GB/month, free account + API key). So the weak spot is solvable for free;
  the TURN credentials would have to be fetched or embedded in the static page.
