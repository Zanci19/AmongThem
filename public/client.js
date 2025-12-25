const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const playerNameEl = document.getElementById("playerName");
const roleEl = document.getElementById("role");
const phaseEl = document.getElementById("phase");
const progressEl = document.getElementById("taskProgress");
const playerListEl = document.getElementById("playerList");
const taskListEl = document.getElementById("taskList");
const notificationEl = document.getElementById("notification");
const joinBtn = document.getElementById("joinBtn");
const startBtn = document.getElementById("startBtn");
const resetBtn = document.getElementById("resetBtn");
const nameInput = document.getElementById("nameInput");
const taskModal = document.getElementById("taskModal");
const taskTitle = document.getElementById("taskTitle");
const taskContent = document.getElementById("taskContent");
const finishTask = document.getElementById("finishTask");

let socket = null;
let playerId = null;
let gameState = null;
let pressed = {};
let taskTarget = null;
let currentTask = null;
let lastSent = 0;

canvas.width = window.innerWidth;
canvas.height = window.innerHeight;

window.addEventListener("resize", () => {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
});

joinBtn.addEventListener("click", connect);
startBtn.addEventListener("click", () => socket?.send(JSON.stringify({ type: "requestStart" })));
resetBtn.addEventListener("click", () => socket?.send(JSON.stringify({ type: "reset" })));

finishTask.addEventListener("click", () => {
  if (currentTask) {
    socket?.send(JSON.stringify({ type: "completeTask", taskId: currentTask.id }));
    hideTask();
  }
});

document.addEventListener("keydown", (e) => {
  pressed[e.key.toLowerCase()] = true;
  if (e.key === "e" && !taskModal.classList.contains("hidden")) {
    hideTask();
  }
});
document.addEventListener("keyup", (e) => (pressed[e.key.toLowerCase()] = false));

canvas.addEventListener("click", () => {
  if (currentTask) return;
  const me = gameState?.players?.find((p) => p.id === playerId);
  if (!me || !gameState || gameState.phase !== "playing") return;
  const task = nearestTask(me);
  if (task && distance(me, task) < 80 && !me.completedTasks.includes(task.id)) {
    openTask(task);
  } else if (me.role === "impostor") {
    const victim = closestVictim(me);
    if (victim && distance(me, victim) < 90) {
      socket.send(JSON.stringify({ type: "attemptKill", targetId: victim.id }));
    }
  }
});

function connect() {
  if (socket && socket.readyState === WebSocket.OPEN) return;
  socket = new WebSocket(`ws://${location.host}`);
  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({ type: "join", name: nameInput.value || "Crewmate" }));
  });
  socket.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    handleMessage(data);
  });
  socket.addEventListener("close", () => showNotification("Disconnected from server"));
}

function handleMessage(data) {
  switch (data.type) {
    case "welcome":
      playerId = data.playerId;
      gameState = data.state;
      updateHUD();
      break;
    case "playerJoined":
    case "playerLeft":
    case "playerMoved":
    case "taskCompleted":
    case "playerKilled":
    case "hostChanged":
      refreshState(data);
      break;
    case "gameStarted":
    case "gameReset":
      gameState = data.state;
      updateHUD();
      break;
    case "gameEnded":
      phaseEl.textContent = `Ended - ${data.winner} win`;
      showNotification(`${capitalize(data.winner)} victory!`, 5000);
      break;
    case "notification":
      showNotification(data.message);
      break;
    default:
      break;
  }
}

function refreshState(event) {
  if (!gameState) return;
  switch (event.type) {
    case "playerJoined":
      gameState.players.push(event.player);
      gameState.hostId = event.hostId;
      break;
    case "playerLeft":
      gameState.players = gameState.players.filter((p) => p.id !== event.playerId);
      break;
    case "playerMoved":
      updatePlayer(event.playerId, { x: event.x, y: event.y });
      break;
    case "taskCompleted":
      updatePlayer(event.playerId, {
        completedTasks: [
          ...(gameState.players.find((p) => p.id === event.playerId)?.completedTasks || []),
          event.taskId,
        ],
      });
      updateTaskProgress(event.progress);
      break;
    case "playerKilled":
      updatePlayer(event.targetId, { alive: false });
      showNotification("A crewmate was eliminated!");
      break;
    case "hostChanged":
      gameState.hostId = event.hostId;
      break;
  }
  updateHUD();
}

function updatePlayer(id, updates) {
  const player = gameState.players.find((p) => p.id === id);
  if (player) Object.assign(player, updates);
}

function updateTaskProgress(progress) {
  progressEl.style.width = `${progress}%`;
}

function updateHUD() {
  if (!gameState) return;
  const me = gameState.players.find((p) => p.id === playerId);
  playerNameEl.textContent = me?.name || "-";
  roleEl.textContent = me?.role ? capitalize(me.role) : "-";
  roleEl.style.color = me?.role === "impostor" ? "#ef5350" : "#4dd0e1";
  phaseEl.textContent = capitalize(gameState.phase);
  updateTaskProgress(taskProgress());
  renderPlayerList();
  renderTasks(me);
}

function renderPlayerList() {
  playerListEl.innerHTML = "";
  for (const player of gameState.players) {
    const el = document.createElement("div");
    el.className = "player";
    el.innerHTML = `
      <span class="dot" style="background:${player.color}"></span>
      <strong>${player.name}</strong>
      <span class="pill ${player.alive ? player.role : "dead"}">${player.alive ? capitalize(player.role) : "Ghost"}</span>
      ${player.id === gameState.hostId ? '<span class="pill crew">Host</span>' : ""}
    `;
    playerListEl.appendChild(el);
  }
}

function renderTasks(me) {
  taskListEl.innerHTML = "";
  if (!me || !me.tasks) return;
  for (const task of me.tasks) {
    const li = document.createElement("li");
    const done = me.completedTasks.includes(task.id);
    li.innerHTML = `
      <span>${task.name}</span>
      <span class="pill ${done ? "crew" : ""}">${done ? "Done" : "Pending"}</span>
    `;
    taskListEl.appendChild(li);
  }
}

function taskProgress() {
  const crew = gameState.players.filter((p) => p.role === "crew");
  const total = crew.reduce((acc, p) => acc + p.tasks.length, 0);
  const done = crew.reduce((acc, p) => acc + p.completedTasks.length, 0);
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

function showNotification(message, duration = 2000) {
  notificationEl.textContent = message;
  if (duration) {
    setTimeout(() => (notificationEl.textContent = ""), duration);
  }
}

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}

function nearestTask(player) {
  if (!gameState?.taskStations) return null;
  return gameState.taskStations.reduce((closest, t) => {
    const dist = distance(player, t);
    if (!closest || dist < closest.dist) {
      return { ...t, dist };
    }
    return closest;
  }, null);
}

function closestVictim(me) {
  const candidates = gameState.players.filter((p) => p.alive && p.id !== me.id && p.role !== "impostor");
  return candidates.reduce((closest, p) => {
    const dist = distance(me, p);
    if (!closest || dist < closest.dist) {
      return { ...p, dist };
    }
    return closest;
  }, null);
}

function openTask(task) {
  currentTask = task;
  taskTitle.textContent = task.name;
  taskContent.innerHTML = "";
  const mini = document.createElement("div");
  mini.className = "mini-task";

  if (task.id === "engines") {
    mini.innerHTML = `
      <p>Drag the slider to align the thruster.</p>
      <div class="slider"><div class="thumb" id="thumb"></div></div>
    `;
    const thumb = mini.querySelector("#thumb");
    let dragging = false;
    const slider = mini.querySelector(".slider");
    const target = Math.random();
    thumb.style.left = `${target * 100}%`;
    thumb.addEventListener("mousedown", () => (dragging = true));
    document.addEventListener("mouseup", () => (dragging = false));
    document.addEventListener("mousemove", (e) => {
      if (!dragging) return;
      const rect = slider.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      thumb.style.left = `${pct * 100}%`;
    });
  } else if (task.id === "download") {
    mini.innerHTML = `
      <p>Hold to transfer data.</p>
      <div class="task-meter"><div class="fill" id="meterFill"></div></div>
    `;
    const fill = mini.querySelector("#meterFill");
    let progress = 0;
    const interval = setInterval(() => {
      progress = Math.min(100, progress + 5);
      fill.style.width = `${progress}%`;
      if (progress >= 100) clearInterval(interval);
    }, 120);
  } else if (task.id === "wiring") {
    mini.innerHTML = `<p>Activate three matching channels.</p><div class="task-grid" id="grid"></div>`;
    const grid = mini.querySelector("#grid");
    for (let i = 0; i < 6; i++) {
      const btn = document.createElement("button");
      btn.textContent = i + 1;
      btn.addEventListener("click", () => btn.classList.toggle("active"));
      grid.appendChild(btn);
    }
  } else if (task.id === "oxygen") {
    mini.innerHTML = `<p>Tap the filter five times to clear leaves.</p><div class="task-meter"><div class="fill" id="leafFill"></div></div>`;
    const fill = mini.querySelector("#leafFill");
    let taps = 0;
    mini.addEventListener("click", () => {
      taps = Math.min(5, taps + 1);
      fill.style.width = `${(taps / 5) * 100}%`;
    });
  } else if (task.id === "shields") {
    mini.innerHTML = `<p>Prime shields by charging cells.</p><div class="task-grid" id="shieldGrid"></div>`;
    const grid = mini.querySelector("#shieldGrid");
    for (let i = 0; i < 4; i++) {
      const btn = document.createElement("button");
      btn.textContent = "Charge";
      btn.addEventListener("click", () => btn.classList.toggle("active"));
      grid.appendChild(btn);
    }
  }
  taskContent.appendChild(mini);
  taskModal.classList.remove("hidden");
}

function hideTask() {
  currentTask = null;
  taskModal.classList.add("hidden");
}

function gameLoop() {
  requestAnimationFrame(gameLoop);
  if (!gameState) return;
  const me = gameState.players.find((p) => p.id === playerId);
  if (me && gameState.phase === "playing" && me.alive) {
    handleMovement(me);
  }
  drawScene();
}

function handleMovement(me) {
  const speed = 2.2;
  let dx = 0;
  let dy = 0;
  if (pressed["w"] || pressed["arrowup"]) dy -= speed;
  if (pressed["s"] || pressed["arrowdown"]) dy += speed;
  if (pressed["a"] || pressed["arrowleft"]) dx -= speed;
  if (pressed["d"] || pressed["arrowright"]) dx += speed;
  if (dx !== 0 || dy !== 0) {
    me.x = clamp(me.x + dx, 0, 1200);
    me.y = clamp(me.y + dy, 0, 720);
    const now = Date.now();
    if (now - lastSent > 40) {
      socket?.send(JSON.stringify({ type: "movement", x: me.x, y: me.y }));
      lastSent = now;
    }
  }
}

function drawScene() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!gameState) return;

  // Static map
  drawRoom(80, 80, 320, 200, "#1c2a44", "Cafeteria");
  drawRoom(500, 80, 260, 200, "#182338", "Navigation");
  drawRoom(820, 120, 260, 180, "#152030", "Weapons");
  drawRoom(80, 380, 320, 220, "#182338", "Storage");
  drawRoom(520, 340, 300, 260, "#1c2a44", "Reactor");
  drawRoom(880, 360, 220, 200, "#182338", "Shields");

  if (gameState.taskStations) {
    for (const station of gameState.taskStations) {
      ctx.fillStyle = "rgba(77, 208, 225, 0.15)";
      ctx.beginPath();
      ctx.arc(station.x, station.y, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#4dd0e1";
      ctx.font = "12px Segoe UI";
      ctx.fillText(station.name, station.x - station.name.length * 3, station.y - 32);
    }
  }

  for (const player of gameState.players) {
    drawPlayer(player);
  }
}

function drawRoom(x, y, w, h, color, label) {
  ctx.fillStyle = color;
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  ctx.font = "14px Segoe UI";
  ctx.fillText(label, x + 12, y + 22);
}

function drawPlayer(player) {
  const radius = 16;
  ctx.fillStyle = player.color;
  ctx.beginPath();
  ctx.ellipse(player.x, player.y, radius, radius * 1.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = player.role === "impostor" ? "#ef5350" : "#4dd0e1";
  ctx.fillRect(player.x - 12, player.y - 6, 24, 12);
  ctx.fillStyle = "#0b111e";
  ctx.font = "12px Segoe UI";
  ctx.textAlign = "center";
  ctx.fillText(player.name, player.x, player.y - 22);
  if (!player.alive) {
    ctx.strokeStyle = "#cfd8dc";
    ctx.beginPath();
    ctx.moveTo(player.x - 16, player.y - 18);
    ctx.lineTo(player.x + 16, player.y + 18);
    ctx.moveTo(player.x + 16, player.y - 18);
    ctx.lineTo(player.x - 16, player.y + 18);
    ctx.stroke();
  }
}

function distance(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dy = (a.y || 0) - (b.y || 0);
  return Math.sqrt(dx * dx + dy * dy);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

gameLoop();
