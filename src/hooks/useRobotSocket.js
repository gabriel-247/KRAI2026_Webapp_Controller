import { useCallback, useEffect, useRef, useState } from 'react'

const DEFAULT_PORT = 81
const RECONNECT_MS = 2500

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID()
  return `${Date.now()}-${Math.random()}`
}

export function useRobotSocket() {
  const [ip, setIp] = useState(() => localStorage.getItem('robot_ip') || '192.168.4.1')
  const [connected, setConnected] = useState(false)
  const [telemetry, setTelemetry] = useState(null)
  const [lastCanRx, setLastCanRx] = useState(null)
  const [canRxById, setCanRxById] = useState({})
  const [logs, setLogs] = useState([])
  const wsRef = useRef(null)
  const reconnectRef = useRef(null)
  const pingRef = useRef(null)

  const addLog = useCallback((dir, payload) => {
    setLogs((prev) => [
      { id: newId(), ts: new Date().toLocaleTimeString(), dir, payload },
      ...prev,
    ].slice(0, 80))
  }, [])

  const disconnect = useCallback(() => {
    if (reconnectRef.current) clearTimeout(reconnectRef.current)
    reconnectRef.current = null
    if (pingRef.current) clearInterval(pingRef.current)
    pingRef.current = null
    if (wsRef.current) {
      wsRef.current.onclose = null
      wsRef.current.close()
      wsRef.current = null
    }
    setConnected(false)
  }, [])

  const connect = useCallback((nextIp = ip) => {
    disconnect()
    localStorage.setItem('robot_ip', nextIp)
    setIp(nextIp)

    const ws = new WebSocket(`ws://${nextIp}:${DEFAULT_PORT}`)
    wsRef.current = ws

    ws.onopen = () => {
      setConnected(true)
      addLog('SYS', `connected ws://${nextIp}:${DEFAULT_PORT}`)
      const sendSys = (type) => {
        if (ws.readyState !== WebSocket.OPEN) return
        const payload = { type, source: 'webapp-xbox', ts: Date.now() }
        ws.send(JSON.stringify(payload))
        addLog('TX', payload)
      }

      setTimeout(() => sendSys('hello'), 100)
      pingRef.current = setInterval(() => sendSys('ping'), 1000)
    }

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data)
        setTelemetry(parsed)
        if (parsed?.type === 'canRx') {
          setLastCanRx(parsed)
          setCanRxById((prev) => ({
            ...prev,
            [parsed.packetId]: {
              ...parsed,
              ts: new Date().toLocaleTimeString(),
            },
          }))
        }
        addLog('RX', parsed)
      } catch {
        addLog('RX', event.data)
      }
    }

    ws.onerror = () => setConnected(false)
    ws.onclose = () => {
      setConnected(false)
      if (pingRef.current) clearInterval(pingRef.current)
      pingRef.current = null
      reconnectRef.current = setTimeout(() => connect(nextIp), RECONNECT_MS)
    }
  }, [addLog, disconnect, ip])

  const send = useCallback((payload) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return false
    wsRef.current.send(JSON.stringify(payload))
    addLog('TX', payload)
    return true
  }, [addLog])

  useEffect(() => () => disconnect(), [disconnect])

  return { ip, setIp, connected, telemetry, lastCanRx, canRxById, logs, connect, disconnect, send }
}
