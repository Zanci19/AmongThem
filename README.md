# AmongThem

Lightweight browser-hosted social deception prototype inspired by Among Us. Host runs a Node server, friends connect via browser, and you get roles, tasks, and eliminations in a top-down canvas map.

## Running locally (Windows-friendly)

1. Install Node.js 18 or newer.
2. Clone the repo and in the project folder run:
   ```bash
   node server.js
   ```
3. Open `http://localhost:3000` in your browser. Share your LAN IP with friends on the same network for multiplayer.

## Playing

- Enter a name and click **Join**. The first player to join becomes host.
- Host can **Start** and **Reset** games.
- Move with **WASD / Arrow keys**.
- Crewmates: click near task beacons to open a mini-task, then complete it to fill the global bar.
- Impostor: click on a nearby crewmate to eliminate them (cooldown enforced).
- Win conditions: crewmates finish all tasks or impostor eliminates all crew.
