# Buzz Room (Web Buzzer) — VPS-ready

A real-time multi-user buzzer web app for board games / quiz nights.

- One user creates a **room** (becomes **host**)
- Others join via **room code**
- Everyone has a big **BUZZ** button (mobile-first)
- First buzz **locks** the room (no more buzzes)
- Winner gets **3 seconds** to answer (server-authoritative countdown)
- Host can **RESET** to unlock again

## Tech
- Backend: Node.js + Express + Socket.IO
- Frontend: Vite + React
- Deploy: Docker Compose (recommended) or plain Node

---

## Quick start (Docker, recommended)

Requirements: Docker + Docker Compose

```bash
docker compose up --build -d
```

Open:
- http://YOUR_VPS_IP:8080

Logs:
```bash
docker compose logs -f
```

Stop:
```bash
docker compose down
```

---

## Quick start (without Docker)

Requirements: Node.js 18+ (or 20+)

### Backend
```bash
cd server
npm install
npm run dev
```

### Frontend (in another terminal)
```bash
cd web
npm install
npm run dev -- --host
```

Open:
- Frontend: http://YOUR_VPS_IP:5173
- Backend: http://YOUR_VPS_IP:3001

---

## Production notes (VPS)

### Option A: Docker (easiest)
Use the Docker instructions above.

### Option B: pm2
Build frontend then serve via backend:

```bash
cd web
npm install
npm run build

cd ../server
npm install
npm run build
npm install -g pm2
pm2 start dist/index.js --name buzz-room
pm2 save
pm2 startup
```

Backend serves the built frontend on `/`.

---

## Environment variables (server)
Create `server/.env` (optional):

- `PORT` (default 3001)
- `CLIENT_ORIGIN` (default `*` for simplicity; set to your domain for tighter CORS)
- `ROOM_CODE_LENGTH` (default 6)

---

## How it works
Server is authoritative:
- First `buzz:press` received while room is `IDLE` locks the room.
- Server sets `deadlineAt = now + 3000`.
- Clients render countdown using server time sync.

Enjoy.
