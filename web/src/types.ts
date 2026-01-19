export type RoomStatus = "IDLE" | "LOCKED";

export type Member = {
  userId: string;
  name: string;
  isHost: boolean;
};

export type RoomState = {
  roomCode: string;
  status: RoomStatus;
  winner: { userId: string; name: string } | null;
  deadlineAt: number | null;
  members: Member[];
  serverNow: number;
};

export type RoomListItem = {
  roomCode: string;
  status: RoomStatus;
  membersCount: number;
  lastActivityAt: number;
  createdAt: number;
};
