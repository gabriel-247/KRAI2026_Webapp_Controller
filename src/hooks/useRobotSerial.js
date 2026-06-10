import { useCallback, useEffect, useRef, useState } from 'react'

const MAX_SERIAL_LOGS = 80
const MAX_TRANSPORT_LOGS = 50
const RATE_WINDOW_MS = 1000
const DEFAULT_BAUD_RATE = 115200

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

function safeJsonParse(line) {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

export function useRobotSerial() {
  const [connected, setConnected] = useState(false)
  const [portLabel, setPortLabel] = useState('No USB serial selected')
  const [baudRate, setBaudRate] = useState(() => Number(localStorage.getItem('robot_serial_baud')) || DEFAULT_BAUD_RATE)
  const [telemetry, setTelemetry] = useState(null)
  const [lastCanRx, setLastCanRx] = useState(null)
  const [canRxById, setCanRxById] = useState({})
  const [serialLogs, setSerialLogs] = useState([])
  const [logs, setLogs] = useState([])
  const [linkQuality, setLinkQuality] = useState(DEFAULT_LINK_QUALITY)
  const portRef = useRef(null)
  const readerRef = useRef(null)
  const writerRef = useRef(null)
  const keepReadingRef = useRef(false)
  const txCountRef = useRef(0)
  const rxCountRef = useRef(0)
  const sendFailureCountRef = useRef(0)
  const lastRxAtRef = useRef(null)
  const rateRef = useRef(null)

  const addLog = useCallback((dir, payload) => {
    setLogs((prev) => [
      { id: newId(), ts: new Date().toLocaleTimeString(), dir, payload },
      ...prev,
    ].slice(0, MAX_TRANSPORT_LOGS))
  }, [])

  const noteRx = useCallback(() => {
    rxCountRef.current += 1
    lastRxAtRef.current = Date.now()
  }, [])

  const handleMessage = useCallback((message) => {
    setTelemetry(message)

    if (message?.type === 'canRx') {
      setLastCanRx(message)
      setCanRxById((prev) => ({
        ...prev,
        [message.packetId]: {
          ...message,
          ts: new Date().toLocaleTimeString(),
        },
      }))
    }

    if (message?.type === 'serialLog') {
      setSerialLogs((prev) => [
        {
          id: newId(),
          ts: new Date().toLocaleTimeString(),
          source: message.source || 'STM',
          line: message.line || '',
        },
        ...prev,
      ].slice(0, MAX_SERIAL_LOGS))
    }

    addLog('RX', message)
  }, [addLog])

  const startRateMonitor = useCallback(() => {
    if (rateRef.current) clearInterval(rateRef.current)
    rateRef.current = setInterval(() => {
      const now = Date.now()
      const txRate = txCountRef.current
      const rxRate = rxCountRef.current
      txCountRef.current = 0
      rxCountRef.current = 0

      setLinkQuality((prev) => ({
        ...prev,
        txRate: Math.round((txRate * 1000) / RATE_WINDOW_MS),
        rxRate: Math.round((rxRate * 1000) / RATE_WINDOW_MS),
        lastRxAgeMs: lastRxAtRef.current ? now - lastRxAtRef.current : null,
        sendFailures: sendFailureCountRef.current,
      }))
    }, RATE_WINDOW_MS)
  }, [])

  const disconnect = useCallback(async () => {
    keepReadingRef.current = false
    if (rateRef.current) clearInterval(rateRef.current)
    rateRef.current = null

    try {
      await readerRef.current?.cancel()
    } catch {
      // Port may already be closing.
    }

    try {
      readerRef.current?.releaseLock()
    } catch {
      // Reader may already be released.
    }

    try {
      writerRef.current?.releaseLock()
    } catch {
      // Writer may already be released.
    }

    readerRef.current = null
    writerRef.current = null

    try {
      if (portRef.current?.readable || portRef.current?.writable) {
        await portRef.current.close()
      }
    } catch {
      // Some browsers throw if the port is already closed.
    }

    setConnected(false)
  }, [])

  const readLoop = useCallback(async (port) => {
    const decoder = new TextDecoder()
    let buffer = ''

    while (keepReadingRef.current && port.readable) {
      const reader = port.readable.getReader()
      readerRef.current = reader

      try {
        while (keepReadingRef.current) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split(/\r?\n/)
          buffer = lines.pop() ?? ''

          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed) continue
            noteRx()
            const parsed = safeJsonParse(trimmed)
            if (parsed) {
              handleMessage(parsed)
            } else {
              addLog('RX', trimmed)
              setSerialLogs((prev) => [
                {
                  id: newId(),
                  ts: new Date().toLocaleTimeString(),
                  source: 'ESP',
                  line: trimmed,
                },
                ...prev,
              ].slice(0, MAX_SERIAL_LOGS))
            }
          }
        }
      } catch (error) {
        if (keepReadingRef.current) addLog('SYS', `serial read error: ${error.message}`)
      } finally {
        try {
          reader.releaseLock()
        } catch {
          // Reader may already be released.
        }
      }
    }

    setConnected(false)
  }, [addLog, handleMessage, noteRx])

  const connect = useCallback(async (nextBaudRate = baudRate) => {
    if (!navigator.serial) {
      addLog('SYS', 'Web Serial API is not available in this browser')
      return false
    }

    await disconnect()

    try {
      const selectedPort = await navigator.serial.requestPort()
      const parsedBaudRate = Number(nextBaudRate) || DEFAULT_BAUD_RATE
      await selectedPort.open({ baudRate: parsedBaudRate })

      portRef.current = selectedPort
      writerRef.current = selectedPort.writable.getWriter()
      keepReadingRef.current = true
      setConnected(true)
      setBaudRate(parsedBaudRate)
      setPortLabel('USB serial connected')
      localStorage.setItem('robot_serial_baud', String(parsedBaudRate))
      addLog('SYS', `connected USB serial @ ${parsedBaudRate}`)
      startRateMonitor()
      readLoop(selectedPort)
      return true
    } catch (error) {
      setConnected(false)
      addLog('SYS', `serial connect failed: ${error.message}`)
      return false
    }
  }, [addLog, baudRate, disconnect, readLoop, startRateMonitor])

  const send = useCallback((payload) => {
    if (!writerRef.current) {
      sendFailureCountRef.current += 1
      setLinkQuality((prev) => ({
        ...prev,
        sendFailures: sendFailureCountRef.current,
      }))
      return false
    }

    const line = `${JSON.stringify(payload)}\n`
    const bytes = new TextEncoder().encode(line)
    writerRef.current.write(bytes).catch((error) => {
      sendFailureCountRef.current += 1
      setLinkQuality((prev) => ({
        ...prev,
        sendFailures: sendFailureCountRef.current,
      }))
      addLog('SYS', `serial send failed: ${error.message}`)
    })
    txCountRef.current += 1
    addLog('TX', payload)
    return true
  }, [addLog])

  useEffect(() => () => {
    disconnect()
  }, [disconnect])

  return {
    mode: 'serial',
    ip: portLabel,
    setIp: setPortLabel,
    connected,
    telemetry,
    lastCanRx,
    canRxById,
    serialLogs,
    logs,
    linkQuality,
    baudRate,
    setBaudRate,
    connect,
    disconnect,
    send,
  }
}
