export const CHAT_ROOM_ID = 'general';
export const CHAT_MAX_PAYLOAD_BYTES = 16 * 1024;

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

export type ChatBatch = {
  generation: string;
  batchId: string;
  fromSeq: string;
  toSeq: string;
  messages: Message[];
};

export type ChatBatchAck = {
  success: true;
  data: Pick<ChatBatch, 'generation' | 'batchId' | 'toSeq'>;
};
