import { io, Socket } from "socket.io-client";

const API_BASE =
  (import.meta as any).env?.VITE_API_BASE ||
  (location.origin.includes("5173") ? "http://localhost:3001" : location.origin);

export const socket: Socket = io(API_BASE, {
  transports: ["websocket"],
  autoConnect: false
});

export function getApiBase() {
  return API_BASE;
}
