import crypto from 'node:crypto';
import type { SyncEventName } from './types.ts';

interface SseClient {
  connectionId: string;
  clientId: string;
  workspaceId: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  connectedAt: number;
}

const encoder = new TextEncoder();

export class SseEventHub {
  private readonly workspaces = new Map<string, Map<string, SseClient>>();
  private readonly heartbeatIntervalMs: number;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(heartbeatIntervalMs = 25_000) {
    this.heartbeatIntervalMs = heartbeatIntervalMs;
  }

  private ensureHeartbeat(): void {
    if (this.heartbeatTimer || this.heartbeatIntervalMs <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      this.sendHeartbeat();
    }, this.heartbeatIntervalMs);
    (this.heartbeatTimer as unknown as { unref?: () => void })?.unref?.();
  }

  private stopHeartbeatIfIdle(): void {
    if (this.getTotalConnections() === 0 && this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private sendHeartbeat(): void {
    const chunk = encoder.encode(': heartbeat\n\n');
    for (const [workspaceId, clients] of this.workspaces.entries()) {
      const dead: string[] = [];
      for (const [connId, client] of clients.entries()) {
        try {
          client.controller.enqueue(chunk);
        } catch {
          dead.push(connId);
        }
      }
      if (dead.length > 0) {
        for (const connId of dead) {
          clients.delete(connId);
        }
        if (clients.size === 0) {
          this.workspaces.delete(workspaceId);
        } else {
          this.broadcastPresence(workspaceId);
        }
      }
    }
    this.stopHeartbeatIfIdle();
  }

  private removeClient(workspaceId: string, connectionId: string): void {
    const clients = this.workspaces.get(workspaceId);
    if (!clients) return;
    if (!clients.delete(connectionId)) return;

    if (clients.size === 0) {
      this.workspaces.delete(workspaceId);
    } else {
      this.broadcastPresence(workspaceId);
    }
    this.stopHeartbeatIfIdle();
  }

  private getPresencePayload(workspaceId: string): {
    onlineCount: number;
    clients: Array<{ clientId: string; connectedAt: number }>;
  } {
    const clientsMap = this.workspaces.get(workspaceId);
    if (!clientsMap) {
      return { onlineCount: 0, clients: [] };
    }
    const byClientId = new Map<string, number>();
    for (const c of clientsMap.values()) {
      const prev = byClientId.get(c.clientId);
      if (prev === undefined || c.connectedAt < prev) {
        byClientId.set(c.clientId, c.connectedAt);
      }
    }
    const clients = Array.from(byClientId.entries()).map(([clientId, connectedAt]) => ({
      clientId,
      connectedAt,
    }));
    return {
      onlineCount: clients.length,
      clients,
    };
  }

  private broadcastPresence(workspaceId: string): void {
    this.broadcast(workspaceId, 'presence', this.getPresencePayload(workspaceId));
  }

  createStream(
    workspaceId: string,
    clientId?: string,
    abortSignal?: AbortSignal
  ): ReadableStream<Uint8Array> {
    const connectionId = crypto.randomUUID();
    const effectiveClientId = (clientId || '').trim().slice(0, 64) || connectionId;

    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        let wsMap = this.workspaces.get(workspaceId);
        if (!wsMap) {
          wsMap = new Map();
          this.workspaces.set(workspaceId, wsMap);
        }

        wsMap.set(connectionId, {
          connectionId,
          clientId: effectiveClientId,
          workspaceId,
          controller,
          connectedAt: Date.now(),
        });

        this.ensureHeartbeat();

        // Send initial SSE open comment & immediate presence broadcast
        try {
          controller.enqueue(encoder.encode(`: connected ${connectionId}\n\n`));
        } catch {
          this.removeClient(workspaceId, connectionId);
          return;
        }

        this.broadcastPresence(workspaceId);

        if (abortSignal) {
          const onAbort = () => {
            this.removeClient(workspaceId, connectionId);
            try {
              controller.close();
            } catch {
              // Already closed
            }
          };
          if (abortSignal.aborted) {
            onAbort();
          } else {
            abortSignal.addEventListener('abort', onAbort, { once: true });
          }
        }
      },
      cancel: () => {
        this.removeClient(workspaceId, connectionId);
      },
    });

    return stream;
  }

  broadcast(workspaceId: string, event: SyncEventName, data: unknown): number {
    const clients = this.workspaces.get(workspaceId);
    if (!clients || clients.size === 0) return 0;

    const payload = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const dead: string[] = [];
    let delivered = 0;

    for (const [connId, client] of clients.entries()) {
      try {
        client.controller.enqueue(payload);
        delivered++;
      } catch {
        dead.push(connId);
      }
    }

    if (dead.length > 0) {
      for (const connId of dead) {
        clients.delete(connId);
      }
      if (clients.size === 0) {
        this.workspaces.delete(workspaceId);
      } else if (event !== 'presence') {
        this.broadcastPresence(workspaceId);
      }
      this.stopHeartbeatIfIdle();
    }

    return delivered;
  }

  getTotalConnections(): number {
    let total = 0;
    for (const map of this.workspaces.values()) {
      total += map.size;
    }
    return total;
  }

  getWorkspaceOnlineCount(workspaceId: string): number {
    return this.getPresencePayload(workspaceId).onlineCount;
  }

  disconnectWorkspace(workspaceId: string): void {
    const clients = this.workspaces.get(workspaceId);
    if (!clients) return;
    for (const client of clients.values()) {
      try {
        client.controller.close();
      } catch {
        // Already closed
      }
    }
    this.workspaces.delete(workspaceId);
    this.stopHeartbeatIfIdle();
  }

  shutdown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const clients of this.workspaces.values()) {
      for (const client of clients.values()) {
        try {
          client.controller.close();
        } catch {
          // Already closed
        }
      }
    }
    this.workspaces.clear();
  }
}
