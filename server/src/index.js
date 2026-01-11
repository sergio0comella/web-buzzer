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
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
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

function emitRoomState(room) {
  io.to(room.code).emit("room:state", roomSnapshot(room));
}

// Serve frontend if present (server/dist/public)
app.use(express.static(PUBLIC_DIR));
app.get("/health", (_req, res) => res.json({ ok: true, now: nowMs() }));
app.get("*", (req, res, next) => {
  // If public exists with index.html, serve it; otherwise 404
  const indexPath = path.join(PUBLIC_DIR, "index.html");
  try {
    if (req.method === "GET") {
      return res.sendFile(indexPath);
    }
    return next();
  } catch {
    return res.status(404).send("Frontend not built. Run web build or use dev mode.");
  }
});

io.on("connection", (socket) => {
  // client provides a stable userId; otherwise we generate one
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
      members: new Map()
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

    socket.join(code);
    socket.data.userId = finalUserId;
    socket.data.name = safeName;
    socket.data.roomCode = code;
    socket.data.isHost = false;

    socket.emit("room:joined", { roomCode: code, userId: finalUserId, serverNow: nowMs() });
    emitRoomState(room);
  });

  socket.on("buzz:press", () => {
    const code = socket.data.roomCode;
    if (!code) {
      socket.emit("buzz:rejected", { reason: "not_in_room" });
      return;
    }
    const room = rooms.get(code);
    if (!room) {
      socket.emit("buzz:rejected", { reason: "room_missing" });
      return;
    }
    if (room.status !== "IDLE") {
      socket.emit("buzz:rejected", { reason: "already_locked" });
      return;
    }

    const member = room.members.get(socket.id);
    if (!member) {
      socket.emit("buzz:rejected", { reason: "not_member" });
      return;
    }

    room.status = "LOCKED";
    room.winner = { userId: member.userId, name: member.name, socketId: socket.id };
    room.deadlineAt = nowMs() + 3000;

    io.to(code).emit("buzz:locked", {
      winner: { userId: member.userId, name: member.name },
      deadlineAt: room.deadlineAt,
      serverNow: nowMs()
    });
    emitRoomState(room);
  });

  socket.on("room:reset", ({ roomCode, hostToken }) => {
    const code = (roomCode || socket.data.roomCode || "").toString().trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      socket.emit("room:error", { message: "Room not found." });
      return;
    }
    // authorize: must be host token OR host socket
    const ok = (hostToken && hostToken === room.hostToken) || socket.id === room.hostSocketId;
    if (!ok) {
      socket.emit("room:error", { message: "Not authorized to reset." });
      return;
    }

    room.status = "IDLE";
    room.winner = null;
    room.deadlineAt = null;

    io.to(code).emit("room:resetDone", { serverNow: nowMs() });
    emitRoomState(room);
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;

    room.members.delete(socket.id);

    // If host disconnects, keep room alive but transfer host to first member if any
    if (socket.id === room.hostSocketId) {
      const next = Array.from(room.members.entries())[0];
      if (next) {
        const [nextSocketId, nextMember] = next;
        nextMember.isHost = true;
        room.hostSocketId = nextSocketId;
        // keep same hostToken (so original link still works)
        // notify everyone
      }
    }

    // If room empty, delete it
    if (room.members.size === 0) {
      rooms.delete(code);
      return;
    }

    emitRoomState(room);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Buzz Room server running on http://0.0.0.0:${PORT}`);
});
