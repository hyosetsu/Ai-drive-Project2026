export const CHAT_ROOM_ID = 'general';

export type Message = {
  id: string;
  roomId: string;
  seq: string;
  userName: string;
  comment: string;
  createdAt: string;
};

export type Seat = {
  roomId: typeof CHAT_ROOM_ID;
  seatNo: number;
  ownerToken: string;
  instanceId: string;
  socketId: string;
};
