export const REALTIME_SYSTEM_CHANNEL = 'system_session_control_channel';
export const REALTIME_PRESENCE_CHANNEL = 'system_sessions_presence_channel';
export const PRESENCE_HEARTBEAT_INTERVAL_MS = 60000; // 60 segundos econômico

export interface ActiveSessionData {
  sessionId: string;
  userId: string;
  userEmail: string;
  userName: string;
  role: string;
  device: string;
  browser: string;
  currentModule: string;
  loginAt: string;
  lastActivityAt: string;
  isOnline: boolean;
}
