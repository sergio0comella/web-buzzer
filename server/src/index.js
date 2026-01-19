import "dotenv/config";
import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Server as SocketIOServer } from "socket.io";
import { nanoid } from "nanoid";

const PORT = Number(process.env.PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "*";
const ROOM_CODE_LENGTH = Number(process.env.ROOM_CODE_LENGTH || 6);

const app = express();
app.use(express.json());

// Minimal CORS for REST endpoints (socket.io CORS is configured separately)
app.use((req, res, next) => {
  const allow = CLIENT_ORIGIN === "*" ? "*" : CLIENT_ORIGIN;
  res.setHeader("Access-Control-Allow-Origin", allow);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
});

const server = http.createServer(app);

const io = new SocketIOServer(server, {
  cors: {
    origin: CLIENT_ORIGIN === "*" ? true : CLIENT_ORIGIN,
    methods: ["GET", "POST"]
  }
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

// Room state (in-memory). For scaling, move to Redis.
const rooms = new Map();
/**
 * room = {
 *  code,
 *  hostSocketId,
 *  hostToken,
 *  status: "IDLE" | "LOCKED",
 *  winner: { userId, name, socketId } | null,
 *  deadlineAt: number | null,
 *  members: Map(socketId -> { userId, name, isHost })
 * }
 */

function genRoomCode(len = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no O/0, I/1 confusion
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[Math.random() * alphabet.length | 0];
  return out;
}

function nowMs() {
  return Date.now();
}

function roomSnapshot(room) {
  const members = Array.from(room.members.values()).map(m => ({
    userId: m.userId,
    name: m.name,
    isHost: m.isHost
  }));
  return {
    roomCode: room.code,
    status: room.status,
    winner: room.winner ? { userId: room.winner.userId, name: room.winner.name } : null,
    deadlineAt: room.deadlineAt,
    members,
    serverNow: nowMs()
  };
}

function roomsListSnapshot() {
  const list = Array.from(rooms.values()).map(r => ({
    roomCode: r.code,
    status: r.status,
    membersCount: r.members?.size || 0,
    lastActivityAt: r.lastActivityAt || nowMs(),
    createdAt: r.createdAt || r.lastActivityAt || nowMs()
  }));
  list.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  return list;
}

function emitRoomsList() {
  io.emit("rooms:update", roomsListSnapshot());
}

function emitRoomState(room) {
  io.to(room.code).emit("room:state", roomSnapshot(room));
}

// Serve frontend if present (server/dist/public)
app.use(express.static(PUBLIC_DIR));
app.get("/health", (_req, res) => res.json({ ok: true, now: nowMs() }));

// List active rooms for the Home screen
app.get("/api/rooms", (_req, res) => {
  res.json(roomsListSnapshot());
});

app.get("*", (req, res, next) => {
  const indexPath = path.join(PUBLIC_DIR, "index.html");
  try {
    if (req.method === "GET") return res.sendFile(indexPath);
    return next();
  } catch {
    return res.status(404).send("Frontend not built. Run web build or use dev mode.");
  }
});

io.on("connection", (socket) => {
  socket.data.userId = null;
  socket.data.name = null;
  socket.data.roomCode = null;
  socket.data.isHost = false;

  socket.on("room:create", ({ name }) => {
    const safeName = (name || "Host").toString().slice(0, 32);
    let code = genRoomCode(ROOM_CODE_LENGTH);
    while (rooms.has(code)) code = genRoomCode(ROOM_CODE_LENGTH);

    const hostToken = nanoid(24);
    const userId = nanoid(10);

    const room = {
      code,
      hostSocketId: socket.id,
      hostToken,
      status: "IDLE",
      winner: null,
      deadlineAt: null,
      members: new Map(),
      createdAt: nowMs(),
      lastActivityAt: nowMs()
    };

    room.members.set(socket.id, { userId, name: safeName, isHost: true });
    rooms.set(code, room);

    socket.join(code);
    socket.data.userId = userId;
    socket.data.name = safeName;
    socket.data.roomCode = code;
    socket.data.isHost = true;

    socket.emit("room:created", { roomCode: code, hostToken, userId, serverNow: nowMs() });
    emitRoomState(room);
    emitRoomsList();
  });

  socket.on("room:join", ({ roomCode, name, userId }) => {
    const code = (roomCode || "").toString().trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit("room:error", { message: "Room not found." });
      return;
    }

    const safeName = (name || "Player").toString().slice(0, 32);
    const finalUserId = (userId || nanoid(10)).toString().slice(0, 40);

    room.members.set(socket.id, { userId: finalUserId, name: safeName, isHost: false });
    room.lastActivityAt = nowMs();

    socket.join(code);
    socket.data.userId = finalUserId;
    socket.data.name = safeName;
    socket.data.roomCode = code;
    socket.data.isHost = false;

    socket.emit("room:joined", { roomCode: code, userId: finalUserId, serverNow: nowMs() });
    emitRoomState(room);
    emitRoomsList();
  });

  socket.on("buzz:press", () => {
    const code = socket.data.roomCode;
    if (!code) return socket.emit("buzz:rejected", { reason: "not_in_room" });

    const room = rooms.get(code);
    if (!room) return socket.emit("buzz:rejected", { reason: "room_missing" });

    if (room.status !== "IDLE") return socket.emit("buzz:rejected", { reason: "already_locked" });

    const member = room.members.get(socket.id);
    if (!member) return socket.emit("buzz:rejected", { reason: "not_member" });

    room.status = "LOCKED";
    room.winner = { userId: member.userId, name: member.name, socketId: socket.id };
    room.deadlineAt = nowMs() + 3000;
    room.lastActivityAt = nowMs();

    io.to(code).emit("buzz:locked", {
      winner: { userId: member.userId, name: member.name },
      deadlineAt: room.deadlineAt,
      serverNow: nowMs()
    });
    emitRoomState(room);
    emitRoomsList();
  });

  socket.on("room:reset", ({ roomCode, hostToken }) => {
    const code = (roomCode || socket.data.roomCode || "").toString().trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit("room:error", { message: "Room not found." });
      return;
    }

    const ok = (hostToken && hostToken === room.hostToken) || socket.id === room.hostSocketId;
    if (!ok) {
      socket.emit("room:error", { message: "Not authorized to reset." });
      return;
    }

    room.status = "IDLE";
    room.winner = null;
    room.deadlineAt = null;
    room.lastActivityAt = nowMs();

    io.to(code).emit("room:resetDone", { serverNow: nowMs() });
    emitRoomState(room);
    emitRoomsList();
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;

    const room = rooms.get(code);
    if (!room) return;

    room.members.delete(socket.id);
    room.lastActivityAt = nowMs();

    if (socket.id === room.hostSocketId) {
      const next = Array.from(room.members.entries())[0];
      if (next) {
        const [nextSocketId, nextMember] = next;
        nextMember.isHost = true;
        room.hostSocketId = nextSocketId;
      }
    }

    if (room.members.size === 0) {
      rooms.delete(code);
      emitRoomsList();
      return;
    }

    emitRoomState(room);
    emitRoomsList();
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Buzz Room server running on http://0.0.0.0:${PORT}`);
});
