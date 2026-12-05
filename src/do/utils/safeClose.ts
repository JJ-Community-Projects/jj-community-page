// Closes a socket with `code`, falling back to a plain close() when close() refuses the code
// (the reserved 1005/1006). A socket that is already closed is left alone.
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
