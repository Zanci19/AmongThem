const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const MAP_WIDTH = 1200;
const MAP_HEIGHT = 720;
const TASK_POSITIONS = [
  { id: "wiring", name: "Fix Wiring", x: 200, y: 180 },
  { id: "download", name: "Download Data", x: 520, y: 120 },
  { id: "engines", name: "Calibrate Engine", x: 900, y: 260 },
  { id: "oxygen", name: "Clear O2 Filter", x: 240, y: 540 },
  { id: "shields", name: "Prime Shields", x: 760, y: 540 },
];

const COLORS = [
  "#d32f2f",
  "#1976d2",
  "#388e3c",
  "#fbc02d",
  "#7b1fa2",
  "#f57c00",
  "#0097a7",
  "#c2185b",
  "#512da8",
  "#455a64",
];

const state = {
  sockets: new Map(),
  players: new Map(),
  hostId: null,
  phase: "lobby", // lobby | playing | ended
  gameId: crypto.randomUUID(),
};

function serveStatic(req, res) {
  const urlPath = req.url === "/" ? "/index.html" : req.url;
  const filePath = path.join(__dirname, "public", urlPath.split("?")[0]);
  if (!filePath.startsWith(path.join(__dirname, "public"))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const types = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".png": "image/png",
      ".svg": "image/svg+xml",
    };
    res.writeHead(200, { "Content-Type": types[ext] || "text/plain" });
    res.end(data);
  });
}

const server = http.createServer(serveStatic);

server.on("upgrade", (req, socket) => {
  const upgradeHeader = (req.headers.upgrade || "").toLowerCase();
  if (upgradeHeader !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request");
    return;
  }

  const acceptKey = generateAcceptValue(req.headers["sec-websocket-key"]);
  socket.write(
    [
      "HTTP/1.1 101 Web Socket Protocol Handshake",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${acceptKey}`,
      "\r\n",
    ].join("\r\n")
  );

  socket.on("data", (buffer) => handleSocketData(socket, buffer));
  socket.on("close", () => handleDisconnect(socket));
  socket.on("error", () => handleDisconnect(socket));
});

function generateAcceptValue(key) {
  return crypto
    .createHash("sha1")
    .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11", "binary")
    .digest("base64");
}

function decodeMessage(buffer) {
  const firstByte = buffer[0];
  const opCode = firstByte & 0x0f;
  if (opCode === 0x8) return null; // connection close frame
  const secondByte = buffer[1];
  const isMasked = (secondByte & 0x80) === 0x80;
  let payloadLength = secondByte & 0x7f;
  let offset = 2;

  if (payloadLength === 126) {
    payloadLength = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (payloadLength === 127) {
    // Note: this game does not expect >2^32 payloads
    payloadLength = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }

  const mask = isMasked ? buffer.slice(offset, offset + 4) : null;
  offset += isMasked ? 4 : 0;
  const data = buffer.slice(offset, offset + payloadLength);

  if (isMasked && mask) {
    for (let i = 0; i < data.length; i++) {
      data[i] ^= mask[i % 4];
    }
  }

  return data.toString("utf8");
}

function encodeMessage(message) {
  const json = typeof message === "string" ? message : JSON.stringify(message);
  const jsonByteLength = Buffer.byteLength(json);
  let lengthByteCount;
  let payloadLength;

  if (jsonByteLength < 126) {
    lengthByteCount = 0;
    payloadLength = jsonByteLength;
  } else if (jsonByteLength < 65536) {
    lengthByteCount = 2;
    payloadLength = 126;
  } else {
    lengthByteCount = 8;
    payloadLength = 127;
  }

  const buffer = Buffer.alloc(2 + lengthByteCount + jsonByteLength);
  buffer[0] = 0x81; // text frame
  buffer[1] = payloadLength;

  let payloadOffset = 2;
  if (lengthByteCount === 2) {
    buffer.writeUInt16BE(jsonByteLength, payloadOffset);
    payloadOffset += 2;
  } else if (lengthByteCount === 8) {
    buffer.writeBigUInt64BE(BigInt(jsonByteLength), payloadOffset);
    payloadOffset += 8;
  }

  buffer.write(json, payloadOffset);
  return buffer;
}

function send(socket, payload) {
  const message = encodeMessage(payload);
  socket.write(message);
}

function broadcast(payload) {
  for (const socket of state.sockets.keys()) {
    send(socket, payload);
  }
}

function handleSocketData(socket, buffer) {
  const message = decodeMessage(buffer);
  if (!message) {
    handleDisconnect(socket);
    return;
  }
  try {
    const data = JSON.parse(message);
    routeMessage(socket, data);
  } catch (err) {
    console.error("Failed to parse message", err);
  }
}

function handleDisconnect(socket) {
  const playerId = state.sockets.get(socket);
  state.sockets.delete(socket);
  if (playerId && state.players.has(playerId)) {
    state.players.delete(playerId);
    broadcast({ type: "playerLeft", playerId });
    if (state.hostId === playerId) {
      state.hostId = state.players.keys().next().value || null;
      broadcast({ type: "hostChanged", hostId: state.hostId });
    }
    if (state.players.size === 0) {
      resetGame();
    }
  }
}

function routeMessage(socket, data) {
  switch (data.type) {
    case "join":
      handleJoin(socket, data);
      break;
    case "movement":
      handleMovement(socket, data);
      break;
    case "requestStart":
      handleStart(socket);
      break;
    case "completeTask":
      handleCompleteTask(socket, data.taskId);
      break;
    case "attemptKill":
      handleKill(socket, data.targetId);
      break;
    case "reset":
      handleReset(socket);
      break;
    default:
      break;
  }
}

function handleJoin(socket, data) {
  if (!data.name || typeof data.name !== "string") return;
  const name = data.name.trim().slice(0, 18);
  const playerId = crypto.randomUUID();
  const color = COLORS[state.players.size % COLORS.length];
  const player = {
    id: playerId,
    name,
    color,
    role: "crew",
    alive: true,
    x: 160 + Math.random() * 200,
    y: 180 + Math.random() * 120,
    tasks: [],
    completedTasks: new Set(),
    killCooldown: 0,
  };

  state.players.set(playerId, player);
  state.sockets.set(socket, playerId);

  if (!state.hostId) {
    state.hostId = playerId;
  }

  send(socket, {
    type: "welcome",
    playerId,
    state: serializeState(),
  });

  broadcast({
    type: "playerJoined",
    player,
    hostId: state.hostId,
  });
}

function handleMovement(socket, data) {
  const player = getPlayer(socket);
  if (!player || !player.alive || state.phase !== "playing") return;
  const { x, y } = data;
  if (typeof x !== "number" || typeof y !== "number") return;
  player.x = clamp(x, 0, MAP_WIDTH);
  player.y = clamp(y, 0, MAP_HEIGHT);
  broadcast({ type: "playerMoved", playerId: player.id, x: player.x, y: player.y });
}

function handleStart(socket) {
  const player = getPlayer(socket);
  if (!player || player.id !== state.hostId) return;
  if (state.players.size < 2) {
    send(socket, { type: "notification", message: "Need at least 2 players to start." });
    return;
  }
  startGame();
}

function startGame() {
  state.phase = "playing";
  const players = Array.from(state.players.values());
  const impostorIndex = Math.floor(Math.random() * players.length);
  players.forEach((p, idx) => {
    p.role = idx === impostorIndex ? "impostor" : "crew";
    p.alive = true;
    p.completedTasks = new Set();
    p.tasks = generateTasks();
    p.killCooldown = 0;
  });
  state.gameId = crypto.randomUUID();
  broadcast({ type: "gameStarted", state: serializeState() });
}

function handleCompleteTask(socket, taskId) {
  const player = getPlayer(socket);
  if (!player || player.role !== "crew" || !player.alive || state.phase !== "playing") return;
  const task = player.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const taskPos = TASK_POSITIONS.find((t) => t.id === taskId);
  if (!taskPos) return;
  const dist = distance(player, taskPos);
  if (dist > 80) {
    send(socket, { type: "notification", message: "Move closer to the station." });
    return;
  }
  player.completedTasks.add(taskId);
  broadcast({
    type: "taskCompleted",
    playerId: player.id,
    taskId,
    progress: taskProgress(),
  });
  checkWinCondition();
}

function handleKill(socket, targetId) {
  const attacker = getPlayer(socket);
  if (!attacker || attacker.role !== "impostor" || !attacker.alive || state.phase !== "playing") {
    return;
  }
  const target = state.players.get(targetId);
  if (!target || !target.alive) return;
  if (attacker.killCooldown > Date.now()) {
    send(socket, { type: "notification", message: "Kill cooldown active." });
    return;
  }
  const dist = distance(attacker, target);
  if (dist > 90) {
    send(socket, { type: "notification", message: "Get closer to eliminate." });
    return;
  }
  target.alive = false;
  attacker.killCooldown = Date.now() + 8000;
  broadcast({ type: "playerKilled", targetId: target.id });
  checkWinCondition();
}

function handleReset(socket) {
  const player = getPlayer(socket);
  if (!player || player.id !== state.hostId) return;
  resetGame();
  broadcast({ type: "gameReset", state: serializeState() });
}

function resetGame() {
  state.phase = "lobby";
  for (const player of state.players.values()) {
    player.role = "crew";
    player.alive = true;
    player.tasks = [];
    player.completedTasks = new Set();
    player.x = 160 + Math.random() * 200;
    player.y = 180 + Math.random() * 120;
  }
  state.gameId = crypto.randomUUID();
}

function serializeState() {
  return {
    phase: state.phase,
    hostId: state.hostId,
    gameId: state.gameId,
    players: Array.from(state.players.values()).map((p) => ({
      ...p,
      completedTasks: Array.from(p.completedTasks),
    })),
    taskStations: TASK_POSITIONS,
  };
}

function generateTasks() {
  const shuffled = [...TASK_POSITIONS].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3).map((task) => ({ id: task.id, name: task.name }));
}

function taskProgress() {
  let totalTasks = 0;
  let completed = 0;
  for (const player of state.players.values()) {
    if (player.role !== "crew") continue;
    totalTasks += player.tasks.length;
    completed += player.completedTasks.size;
  }
  return totalTasks === 0 ? 0 : Math.round((completed / totalTasks) * 100);
}

function checkWinCondition() {
  const aliveCrew = Array.from(state.players.values()).filter((p) => p.role === "crew" && p.alive);
  const aliveImpostor = Array.from(state.players.values()).filter((p) => p.role === "impostor" && p.alive);
  if (aliveCrew.length === 0 && aliveImpostor.length > 0) {
    endGame("impostors");
  } else if (aliveImpostor.length === 0) {
    endGame("crew");
  } else if (taskProgress() >= 100) {
    endGame("crew");
  }
}

function endGame(winner) {
  state.phase = "ended";
  broadcast({ type: "gameEnded", winner });
}

function getPlayer(socket) {
  const id = state.sockets.get(socket);
  return id ? state.players.get(id) : null;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

server.listen(PORT, () => {
  console.log(`AmongThem server running on http://localhost:${PORT}`);
});

