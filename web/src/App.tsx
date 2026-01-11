import React, { useEffect, useMemo, useRef, useState } from "react";
import { socket, getApiBase } from "./socket";
import type { RoomState } from "./types";

type View = "HOME" | "ROOM";

function loadLocal(key: string, fallback = "") {
  try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
}
function saveLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch {}
}

export default function App() {
  const [view, setView] = useState<View>("HOME");
  const [name, setName] = useState(loadLocal("buzz:name", ""));
  const [roomCode, setRoomCode] = useState(loadLocal("buzz:roomCode", ""));
  const [userId, setUserId] = useState(loadLocal("buzz:userId", ""));
  const [hostToken, setHostToken] = useState(loadLocal("buzz:hostToken", ""));
  const [state, setState] = useState<RoomState | null>(null);
  const [error, setError] = useState<string>("");

  // time sync
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);
  const rafRef = useRef<number | null>(null);
  const [countdownMs, setCountdownMs] = useState<number>(0);

  const isInRoom = view === "ROOM" && !!state?.roomCode;

  const amIHost = useMemo(() => {
    if (!state) return false;
    const me = state.members.find(m => m.userId === userId);
    return !!me?.isHost;
  }, [state, userId]);

  const locked = state?.status === "LOCKED";
  const winnerName = state?.winner?.name || null;

  function syncOffset(serverNow: number) {
    const clientNow = Date.now();
    setServerOffsetMs(serverNow - clientNow);
  }

  function startCountdown(deadlineAt: number) {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);

    const tick = () => {
      const now = Date.now() + serverOffsetMs;
      const left = Math.max(0, deadlineAt - now);
      setCountdownMs(left);
      if (left > 0) rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }

  useEffect(() => {
    // socket listeners
    const onRoomCreated = (payload: any) => {
      setError("");
      setRoomCode(payload.roomCode);
      setUserId(payload.userId);
      setHostToken(payload.hostToken);
      saveLocal("buzz:roomCode", payload.roomCode);
      saveLocal("buzz:userId", payload.userId);
      saveLocal("buzz:hostToken", payload.hostToken);
      syncOffset(payload.serverNow);
      setView("ROOM");
    };

    const onRoomJoined = (payload: any) => {
      setError("");
      setRoomCode(payload.roomCode);
      setUserId(payload.userId);
      saveLocal("buzz:roomCode", payload.roomCode);
      saveLocal("buzz:userId", payload.userId);
      syncOffset(payload.serverNow);
      setView("ROOM");
    };

    const onRoomState = (payload: RoomState) => {
      setState(payload);
      syncOffset(payload.serverNow);
      if (payload.deadlineAt) startCountdown(payload.deadlineAt);
      else setCountdownMs(0);
    };

    const onBuzzLocked = (payload: any) => {
      syncOffset(payload.serverNow);
      startCountdown(payload.deadlineAt);

      // visual feedback
      const card = document.querySelector(".card");
      card?.classList.add("buzzed");
      setTimeout(() => card?.classList.remove("buzzed"), 400);
    };


    const onResetDone = (payload: any) => {
      syncOffset(payload.serverNow);
      setCountdownMs(0);
    };

    const onErr = (payload: any) => setError(payload?.message || "Error");

    socket.on("room:created", onRoomCreated);
    socket.on("room:joined", onRoomJoined);
    socket.on("room:state", onRoomState);
    socket.on("buzz:locked", onBuzzLocked);
    socket.on("room:resetDone", onResetDone);
    socket.on("room:error", onErr);

    return () => {
      socket.off("room:created", onRoomCreated);
      socket.off("room:joined", onRoomJoined);
      socket.off("room:state", onRoomState);
      socket.off("buzz:locked", onBuzzLocked);
      socket.off("room:resetDone", onResetDone);
      socket.off("room:error", onErr);
    };
  }, [serverOffsetMs]);

  useEffect(() => {
    if (!socket.connected) {
      socket.connect();
    }
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  function createRoom() {
    setError("");
    const n = name.trim();
    if (!n) return setError("Inserisci un nome.");
    saveLocal("buzz:name", n);
    socket.emit("room:create", { name: n });
  }

  function joinRoom() {
    setError("");
    const n = name.trim();
    const code = roomCode.trim().toUpperCase();
    if (!n) return setError("Inserisci un nome.");
    if (!code) return setError("Inserisci il codice stanza.");
    saveLocal("buzz:name", n);
    saveLocal("buzz:roomCode", code);
    socket.emit("room:join", { roomCode: code, name: n, userId: userId || undefined });
  }

  function pressBuzz() {
    socket.emit("buzz:press");
  }

  function resetRoom() {
    // try with token if we have it; server also accepts host socket
    socket.emit("room:reset", { roomCode, hostToken: hostToken || undefined });
  }

  function leaveLocal() {
    // this is a local UI leave; socket rooms are left only by disconnect.
    setView("HOME");
    setState(null);
    setCountdownMs(0);
  }

  const countdownSec = (countdownMs / 1000).toFixed(1);

  return (
    <div className="container">
      <h1>Buzz Room</h1>
      <p className="small">API: <span className="mono">{getApiBase()}</span></p>

      {view === "HOME" && (
        <div className="card">
          <h2>Entra o crea una stanza</h2>

          <div className="row">
            <div className="col">
              <label className="small">Nome</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Es. Sergio" />
            </div>
            <div className="col">
              <label className="small">Codice stanza (per entrare)</label>
              <input value={roomCode} onChange={(e) => setRoomCode(e.target.value.toUpperCase())} placeholder="ES: ABCD12" />
            </div>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            <div className="col">
              <button onClick={createRoom}>Crea stanza</button>
            </div>
            <div className="col">
              <button className="secondary" onClick={joinRoom}>Entra</button>
            </div>
          </div>

          {error && <p style={{ color: "var(--danger)", fontWeight: 700 }}>{error}</p>}

          <p className="small" style={{ marginTop: 10 }}>
            Suggerimento: il “primo” è determinato dal server, non dallo smartphone.
          </p>
        </div>
      )}

      {isInRoom && state && (
        <div className="card">
          <div className="kv">
  <div>
    <span className="badge">Stanza: <span className="mono">{state.roomCode}</span></span>{" "}
    <span className="badge">Stato: {state.status}</span>
  </div>

  <div style={{ display: "flex", gap: 8 }}>
    {amIHost && (
      <button
        className="secondary small-reset"
        onClick={resetRoom}
        title="Reset stanza"
      >
        Reset
      </button>
    )}
    <button className="secondary" onClick={leaveLocal}>
      Esci
    </button>
  </div>
</div>
 

          <div style={{ marginTop: 12 }}>
            {state.status === "IDLE" && (
              <p><b>Pronto.</b> Premi BUZZ per prenotarti.</p>
            )}
            {state.status === "LOCKED" && (
              <p>
                <b>Ha buzzato: {winnerName}</b>{" "}
                {state.deadlineAt ? <span>(tempo: {countdownSec}s)</span> : null}
              </p>
            )}
          </div>

          <div style={{ marginTop: 14 }}>
            <button
              className={`buzz-button ${locked ? "locked" : ""}`}
              onClick={pressBuzz}
              disabled={locked}
              aria-label="Buzz"
            >
              BUZZ
            </button>
          </div>


          <div style={{ marginTop: 14 }}>
            <h2>Partecipanti</h2>
            <div className="list">
              {state.members.map((m) => (
                <div key={m.userId} className="member">
                  <div>
                    <b>{m.name}</b> {m.userId === userId ? <span className="small">(tu)</span> : null}
                  </div>
                  <div className="small">{m.isHost ? "host" : ""}</div>
                </div>
              ))}
            </div>
          </div>

          {error && <p style={{ color: "var(--danger)", fontWeight: 700 }}>{error}</p>}
        </div>
      )}
    </div>
  );
}
