// Falls back to a plain close() when the code is refused (reserved 1005/1006); already closed: no-op.
export function safeClose(ws: WebSocket, code?: number, reason?: string) {
  try {
    ws.close(code, reason)
  } catch {
    try {
      ws.close()
    } catch {
      // already closed
    }
  }
}
