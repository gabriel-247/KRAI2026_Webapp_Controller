import { useCallback, useEffect, useRef, useState } from 'react'

const DEFAULT_PORT = 81
const RECONNECT_MS = 2500
const MAX_WS_LOGS = 50
const MAX_SERIAL_LOGS = 80
const PING_INTERVAL_MS = 1000
const PONG_TIMEOUT_MS = 2500
const RATE_WINDOW_MS = 1000

const DEFAULT_LINK_QUALITY = {
  rttMs: null,
  jitterMs: null,
  missedPongs: 0,
  txRate: 0,
  rxRate: 0,
  lastRxAgeMs: null,
  reconnects: 0,
  sendFailures: 0,
}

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
  const [serialLogs, setSerialLogs] = useState([])
  const [logs, setLogs] = useState([])
  const [linkQuality, setLinkQuality] = useState(DEFAULT_LINK_QUALITY)
  const wsRef = useRef(null)
  const reconnectRef = useRef(null)
  const pingRef = useRef(null)
  const rateRef = useRef(null)
  const lastPingRef = useRef(null)
  const lastRxAtRef = useRef(null)
  const txCountRef = useRef(0)
  const rxCountRef = useRef(0)
  const reconnectCountRef = useRef(0)
  const sendFailureCountRef = useRef(0)
  const missedPongCountRef = useRef(0)
  const lastRttRef = useRef(null)

  const noteTx = useCallback(() => {
    txCountRef.current += 1
  }, [])

  const noteRx = useCallback(() => {
    rxCountRef.current += 1
    lastRxAtRef.current = Date.now()
  }, [])

  const addLog = useCallback((dir, payload) => {
    setLogs((prev) => [
      { id: newId(), ts: new Date().toLocaleTimeString(), dir, payload },
      ...prev,
    ].slice(0, MAX_WS_LOGS))
  }, [])

  const disconnect = useCallback(() => {
    if (reconnectRef.current) clearTimeout(reconnectRef.current)
    reconnectRef.current = null
    if (pingRef.current) clearInterval(pingRef.current)
    pingRef.current = null
    if (rateRef.current) clearInterval(rateRef.current)
    rateRef.current = null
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
        if (type === 'ping') {
          payload.seq = (lastPingRef.current?.seq ?? 0) + 1
          lastPingRef.current = {
            seq: payload.seq,
            ts: payload.ts,
            deadline: payload.ts + PONG_TIMEOUT_MS,
          }
        }
        ws.send(JSON.stringify(payload))
        noteTx()
        if (type !== 'ping') addLog('TX', payload)
      }

      setTimeout(() => sendSys('hello'), 100)
      pingRef.current = setInterval(() => sendSys('ping'), PING_INTERVAL_MS)
      rateRef.current = setInterval(() => {
        const now = Date.now()
        const pendingPing = lastPingRef.current
        if (pendingPing && now > pendingPing.deadline) {
          missedPongCountRef.current += 1
          lastPingRef.current = null
        }

        const txRate = txCountRef.current
        const rxRate = rxCountRef.current
        txCountRef.current = 0
        rxCountRef.current = 0

        setLinkQuality((prev) => ({
          ...prev,
          txRate: Math.round((txRate * 1000) / RATE_WINDOW_MS),
          rxRate: Math.round((rxRate * 1000) / RATE_WINDOW_MS),
          missedPongs: missedPongCountRef.current,
          lastRxAgeMs: lastRxAtRef.current ? now - lastRxAtRef.current : null,
          reconnects: reconnectCountRef.current,
          sendFailures: sendFailureCountRef.current,
        }))
      }, RATE_WINDOW_MS)
    }

    ws.onmessage = (event) => {
      noteRx()
      try {
        const parsed = JSON.parse(event.data)
        setTelemetry(parsed)
        if (parsed?.type === 'pong') {
          const now = Date.now()
          const sentAt = Number(parsed.ts || 0)
          if (sentAt > 0) {
            const rttMs = now - sentAt
            const previousRtt = lastRttRef.current
            const jitterMs = previousRtt == null ? 0 : Math.abs(rttMs - previousRtt)
            lastRttRef.current = rttMs
            lastPingRef.current = null
            setLinkQuality((prev) => ({
              ...prev,
              rttMs,
              jitterMs,
              missedPongs: missedPongCountRef.current,
              lastRxAgeMs: 0,
              reconnects: reconnectCountRef.current,
              sendFailures: sendFailureCountRef.current,
            }))
          }
          return
        }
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
        if (parsed?.type === 'serialLog') {
          setSerialLogs((prev) => [
            {
              id: newId(),
              ts: new Date().toLocaleTimeString(),
              source: parsed.source || 'STM',
              line: parsed.line || '',
            },
            ...prev,
          ].slice(0, MAX_SERIAL_LOGS))
        }
        if (parsed?.type !== 'pong') addLog('RX', parsed)
      } catch {
        addLog('RX', event.data)
      }
    }

    ws.onerror = () => setConnected(false)
    ws.onclose = () => {
      setConnected(false)
      if (pingRef.current) clearInterval(pingRef.current)
      pingRef.current = null
      if (rateRef.current) clearInterval(rateRef.current)
      rateRef.current = null
      reconnectCountRef.current += 1
      setLinkQuality((prev) => ({
        ...prev,
        reconnects: reconnectCountRef.current,
      }))
      reconnectRef.current = setTimeout(() => connect(nextIp), RECONNECT_MS)
    }
  }, [addLog, disconnect, ip, noteRx, noteTx])

  const send = useCallback((payload) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) {
      sendFailureCountRef.current += 1
      setLinkQuality((prev) => ({
        ...prev,
        sendFailures: sendFailureCountRef.current,
      }))
      return false
    }
    wsRef.current.send(JSON.stringify(payload))
    noteTx()
    addLog('TX', payload)
    return true
  }, [addLog, noteTx])

  useEffect(() => () => disconnect(), [disconnect])

  return { ip, setIp, connected, telemetry, lastCanRx, canRxById, serialLogs, logs, linkQuality, connect, disconnect, send }
}
