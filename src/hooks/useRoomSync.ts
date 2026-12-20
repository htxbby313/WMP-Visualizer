import { useCallback, useEffect, useRef, useState } from 'react';
import { isRunningInsideDiscord } from '../lib/discordActivity';
import type { RoomParticipant, RoomQueueTrack, SharedRoomState, VisualizerColorId, VisualizerMode } from '../types/player';

export interface RoomStatePatch {
  visualizerMode?: VisualizerMode;
  visualizerColorId?: VisualizerColorId;
  customColorHex?: string;
  isPlaying?: boolean;
  trackTitle?: string;
  trackArtist?: string;
  trackId?: string;
  activeTrack?: RoomQueueTrack;
}

interface UseRoomSyncOptions {
  roomId: string | null;
  guildId?: string | null;
  displayName: string;
  avatarUrl?: string;
  source: 'discord' | 'web';
  onRemoteState: (state: SharedRoomState, isInit: boolean) => void;
  onCommandResult?: (result: { ok: boolean; message: string }) => void;
}

export function useRoomSync({
  roomId,
  guildId,
  displayName,
  avatarUrl,
  source,
  onRemoteState,
  onCommandResult,
}: UseRoomSyncOptions) {
  const [connected, setConnected] = useState(false);
  const [participants, setParticipants] = useState<RoomParticipant[]>([]);
  const [lastUpdatedBy, setLastUpdatedBy] = useState<string | null>(null);
  const [lastCommandNotice, setLastCommandNotice] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const onRemoteStateRef = useRef(onRemoteState);
  onRemoteStateRef.current = onRemoteState;
  const onCommandResultRef = useRef(onCommandResult);
  onCommandResultRef.current = onCommandResult;

  const isApplyingRemoteRef = useRef(false);

  useEffect(() => {
    if (!roomId) {
      setConnected(false);
      setParticipants([]);
      setLastCommandNotice(null);
      return;
    }

    let closed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const inDiscord = source === 'discord' || isRunningInsideDiscord();
      const wsPath = inDiscord && reconnectAttempt % 2 === 1 ? '/.proxy/ws/room' : '/ws/room';
      const url = `${proto}//${window.location.host}${wsPath}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return;
      }

      wsRef.current = ws;

      ws.addEventListener('open', () => {
        if (closed) {
          ws.close();
          return;
        }
        reconnectAttempt = 0;
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'room:join',
            roomId,
            guildId: guildId || undefined,
            name: displayName,
            avatarUrl,
            source,
          }),
        );

        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      });

      ws.addEventListener('message', (event) => {
        let msg: { type?: string; state?: SharedRoomState; ok?: boolean; message?: string };
        try {
          msg = JSON.parse(String(event.data)) as typeof msg;
        } catch {
          return;
        }

        if (msg.type === 'room:command:result' && typeof msg.message === 'string') {
          setLastCommandNotice(msg.message);
          onCommandResultRef.current?.({ ok: Boolean(msg.ok), message: msg.message });
          return;
        }

        if ((msg.type === 'room:init' || msg.type === 'room:state') && msg.state) {
          setParticipants(msg.state.participants ?? []);
          setLastUpdatedBy(msg.state.updatedBy ?? null);
          if (msg.state.lastCommandNotice) {
            setLastCommandNotice(msg.state.lastCommandNotice);
          }
          isApplyingRemoteRef.current = true;
          try {
            onRemoteStateRef.current(msg.state, msg.type === 'room:init');
          } finally {
            window.setTimeout(() => {
              isApplyingRemoteRef.current = false;
            }, 0);
          }
        }
      });

      ws.addEventListener('close', () => {
        setConnected(false);
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!closed) {
          const delay = Math.min(12_000, 1200 * Math.pow(1.6, reconnectAttempt));
          reconnectAttempt += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      });

      ws.addEventListener('error', () => {
        // Close handler manages reconnect
      });
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [roomId, guildId, displayName, avatarUrl, source]);

  const publishUpdate = useCallback((patch: RoomStatePatch) => {
    if (isApplyingRemoteRef.current) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        type: 'room:update',
        patch,
      }),
    );
  }, []);

  const sendCommand = useCallback((command: string): boolean => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(
      JSON.stringify({
        type: 'room:command',
        command,
      }),
    );
    return true;
  }, []);

  return {
    connected,
    participants,
    lastUpdatedBy,
    lastCommandNotice,
    publishUpdate,
    sendCommand,
  };
}
