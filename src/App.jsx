import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { useControlLoop } from './hooks/useControlLoop'
import { useGamepad } from './hooks/useGamepad'
import { useRobotConnection } from './hooks/useRobotConnection'

const DEFAULT_XBOX_CAN_MAPPING = {
  y: { motor1Deg: 3600, motor2Deg: 0 },
  a: { motor1Deg: 0, motor2Deg: 0 },
  b: { motor1Deg: 0, motor2Deg: 3600 },
  x: { motor1Deg: 0, motor2Deg: 0 },
}

const XBOX_MAPPING_STORAGE_KEY = 'xbox_can_mapping_v1'

const CAN_PACKET_OPTIONS = [
  { id: 21, name: 'Packet 1 - MEK1 motor target' },
  { id: 22, name: 'Packet 2 - MEK1 proximity' },
  { id: 23, name: 'Packet 3 - MEK2 servo + pneumatic' },
  { id: 24, name: 'Packet 4 - Base velocity' },
]

const BASE_XBOX_MAX_PERCENT = 100

const TRANSPORT_OPTIONS = [
  { id: 'websocket', name: 'WebSocket' },
  { id: 'serial', name: 'USB Serial' },
]

function floatToBytes(value) {
  const buffer = new ArrayBuffer(4)
  new DataView(buffer).setFloat32(0, Number(value) || 0, true)
  return Array.from(new Uint8Array(buffer))
}

function hexByte(value) {
  return Number(value & 0xff).toString(16).toUpperCase().padStart(2, '0')
}

function payloadHex(payload) {
  return payload.map(hexByte).join(' ')
}

function buildPacket1(motorElevatorDeg, motorGripperDeg) {
  return [
    ...floatToBytes(motorElevatorDeg),
    ...floatToBytes(motorGripperDeg),
  ]
}

function clampPercent(value) {
  return Math.max(-100, Math.min(100, Math.round(Number(value) || 0)))
}

function int16ToBytes(value) {
  const buffer = new ArrayBuffer(2)
  new DataView(buffer).setInt16(0, clampPercent(value), true)
  return Array.from(new Uint8Array(buffer))
}

function buildPacket4(motor1Percent, motor2Percent, motor3Percent, motor4Percent) {
  return [
    ...int16ToBytes(motor1Percent),
    ...int16ToBytes(motor2Percent),
    ...int16ToBytes(motor3Percent),
    ...int16ToBytes(motor4Percent),
  ]
}

function clampUnit(value) {
  return Math.max(-1, Math.min(1, Number(value) || 0))
}

function mixBaseDrive(gamepad, maxPercent = 100) {
  const axes = gamepad?.axes ?? {}
  const x = clampUnit(axes.lx)
  const y = clampUnit(-(axes.ly ?? 0))
  const rot = clampUnit(axes.rx)
  const scale = Math.max(0, Math.min(100, Number(maxPercent) || 0))

  const raw = [
    y + x + rot,
    y - x - rot,
    y - x + rot,
    y + x - rot,
  ]
  const peak = Math.max(1, ...raw.map((value) => Math.abs(value)))

  return raw.map((value) => clampPercent((value / peak) * scale))
}

function proximityBits(mask = 0) {
  return Array.from({ length: 8 }, (_, index) => Boolean(mask & (1 << index)))
}

function activeProximityLabels(mask = 0) {
  return proximityBits(mask)
    .map((active, index) => (active ? `P${index + 1}` : null))
    .filter(Boolean)
}

function loadXboxCanMapping() {
  try {
    const raw = localStorage.getItem(XBOX_MAPPING_STORAGE_KEY)
    if (!raw) return DEFAULT_XBOX_CAN_MAPPING

    const parsed = JSON.parse(raw)
    const next = {}

    for (const key of Object.keys(DEFAULT_XBOX_CAN_MAPPING)) {
      const current = parsed?.[key] ?? {}
      next[key] = {
        motor1Deg: String(current.motor1Deg ?? DEFAULT_XBOX_CAN_MAPPING[key].motor1Deg),
        motor2Deg: String(current.motor2Deg ?? DEFAULT_XBOX_CAN_MAPPING[key].motor2Deg),
      }
    }

    return next
  } catch {
    return DEFAULT_XBOX_CAN_MAPPING
  }
}

function resolveMappedMotorDeg(value, fallback) {
  const trimmed = String(value ?? '').trim()
  if (trimmed === '-') return fallback

  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : 0
}

function StatusPill({ active, label }) {
  return <span className={`pill ${active ? 'on' : 'off'}`}>{label}</span>
}

function stickStyle(x = 0, y = 0) {
  const travel = 16
  return {
    transform: `translate(calc(-50% + ${x * travel}px), calc(-50% + ${y * travel}px))`,
  }
}

function triggerFillStyle(value = 0) {
  return { width: `${Math.max(0, Math.min(1, value)) * 100}%` }
}

function ControllerVisual({ gamepad }) {
  const { axes, buttons } = gamepad

  return (
    <section className="panel controller-panel">
      <div className="panel-title">
        <span>Controller View</span>
        <StatusPill active={gamepad.connected} label={gamepad.connected ? 'Live Input' : 'No Controller'} />
      </div>

      <div className="controller-shell" aria-label="Xbox style controller input view">
        <div className="shoulder-row">
          <div className={`shoulder-button ${buttons.lb ? 'active' : ''}`}>LB</div>
          <div className={`shoulder-button ${buttons.rb ? 'active' : ''}`}>RB</div>
        </div>

        <div className="trigger-row">
          <div className={`trigger-meter ${buttons.ltButton ? 'active' : ''}`}>
            <span>LT</span>
            <div><i style={triggerFillStyle(axes.lt)} /></div>
          </div>
          <div className={`trigger-meter ${buttons.rtButton ? 'active' : ''}`}>
            <span>RT</span>
            <div><i style={triggerFillStyle(axes.rt)} /></div>
          </div>
        </div>

        <div className="controller-body">
          <div className="controller-grip left" />
          <div className="controller-grip right" />

          <div className="controller-face">
            <div className="left-zone">
              <div className="dpad">
                <button className={buttons.dpadUp ? 'active up' : 'up'}>U</button>
                <button className={buttons.dpadLeft ? 'active left' : 'left'}>L</button>
                <button className={buttons.dpadRight ? 'active right' : 'right'}>R</button>
                <button className={buttons.dpadDown ? 'active down' : 'down'}>D</button>
              </div>

              <div className="stick-area">
                <div className={`stick-ring ${buttons.leftStick ? 'active' : ''}`}>
                  <div className="stick-dot" style={stickStyle(axes.lx, axes.ly)} />
                </div>
                <span>LS</span>
              </div>
            </div>

            <div className="center-zone">
              <div className="mode-lights">
                <i className={gamepad.connected ? 'on' : ''} />
                <i />
                <i />
                <i />
              </div>
              <div className="brand-mark">Logitech</div>
              <div className="system-buttons">
                <button className={buttons.back ? 'active' : ''}>Back</button>
                <button className={buttons.home ? 'active home' : 'home'}>X</button>
                <button className={buttons.start ? 'active' : ''}>Start</button>
              </div>
              <div className="utility-buttons">
                <span>MODE</span>
                <span>VIB</span>
              </div>
            </div>

            <div className="right-zone">
              <div className="face-buttons">
                <button className={`face-y ${buttons.y ? 'active' : ''}`}>Y</button>
                <button className={`face-x ${buttons.x ? 'active' : ''}`}>X</button>
                <button className={`face-b ${buttons.b ? 'active' : ''}`}>B</button>
                <button className={`face-a ${buttons.a ? 'active' : ''}`}>A</button>
              </div>

              <div className="stick-area right-stick">
                <div className={`stick-ring ${buttons.rightStick ? 'active' : ''}`}>
                  <div className="stick-dot" style={stickStyle(axes.rx, axes.ry)} />
                </div>
                <span>RS</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function ConnectionPanel({ robot, sendEnabled, setSendEnabled, transportMode, setTransportMode }) {
  const [draftIp, setDraftIp] = useState(robot.ip)
  const [draftBaudRate, setDraftBaudRate] = useState(String(robot.baudRate || 115200))

  useEffect(() => {
    setDraftIp(robot.ip)
  }, [robot.ip])

  useEffect(() => {
    setDraftBaudRate(String(robot.baudRate || 115200))
  }, [robot.baudRate])

  const connectLabel = transportMode === 'serial' ? 'Connect USB' : 'Connect'
  const endpointLabel = transportMode === 'serial'
    ? (robot.connected ? robot.ip : 'No USB serial')
    : (robot.connected ? `ws://${robot.ip}:81` : 'No active socket')
  const handleTransportChange = (nextMode) => {
    robot.disconnect()
    setTransportMode(nextMode)
  }

  return (
    <section className="panel connection-panel">
      <div className="connection-head">
        <div>
          <span className="connection-kicker">Robot Link</span>
          <h2>{transportMode === 'serial' ? 'USB Serial Connection' : 'WebSocket Connection'}</h2>
        </div>
        <div className="connection-status">
          <StatusPill active={robot.connected} label={robot.connected ? 'Online' : 'Offline'} />
          <span>{endpointLabel}</span>
        </div>
      </div>

      <div className="connect-toolbar">
        <label>
          Transport
          <select value={transportMode} onChange={(event) => handleTransportChange(event.target.value)}>
            {TRANSPORT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>{option.name}</option>
            ))}
          </select>
        </label>
        {transportMode === 'websocket' ? (
          <label>
            Robot IP
            <input value={draftIp} onChange={(event) => setDraftIp(event.target.value)} placeholder="192.168.4.1" />
          </label>
        ) : (
          <label>
            Baudrate
            <input
              type="number"
              value={draftBaudRate}
              onChange={(event) => setDraftBaudRate(event.target.value)}
              placeholder="115200"
            />
          </label>
        )}
        <button onClick={() => (
          transportMode === 'serial'
            ? robot.connect(Number(draftBaudRate) || 115200)
            : robot.connect(draftIp.trim())
        )}>{connectLabel}</button>
        <button className="ghost" onClick={robot.disconnect}>Disconnect</button>
      </div>

      {transportMode === 'serial' && (
        <p className="connection-hint">
          USB Serial uses newline JSON. Browser will ask you to select the ESP COM port.
        </p>
      )}

      <label className="switch-row connection-switch">
        <input type="checkbox" checked={sendEnabled} onChange={(event) => setSendEnabled(event.target.checked)} disabled />
        <span>Generic Xbox TX disabled. Packet TX uses the CAN dashboard below.</span>
      </label>
    </section>
  )
}

function formatMs(value) {
  return value == null ? '-' : `${Math.round(value)} ms`
}

function LinkQualityPanel({ linkQuality, connected }) {
  const rttOk = connected && linkQuality.rttMs != null && linkQuality.rttMs < 100 && linkQuality.missedPongs === 0

  return (
    <section className="panel link-quality-panel">
      <div className="panel-title">
        <span>Link Quality</span>
        <StatusPill active={rttOk} label={connected ? 'Measured' : 'Offline'} />
      </div>
      <div className="link-metric-grid">
        <div><span>RTT</span><b>{formatMs(linkQuality.rttMs)}</b></div>
        <div><span>Jitter</span><b>{formatMs(linkQuality.jitterMs)}</b></div>
        <div><span>Missed pong</span><b>{linkQuality.missedPongs}</b></div>
        <div><span>TX rate</span><b>{linkQuality.txRate}/s</b></div>
        <div><span>RX rate</span><b>{linkQuality.rxRate}/s</b></div>
        <div><span>Last RX</span><b>{formatMs(linkQuality.lastRxAgeMs)}</b></div>
        <div><span>Reconnects</span><b>{linkQuality.reconnects}</b></div>
        <div><span>Send failed</span><b>{linkQuality.sendFailures}</b></div>
      </div>
    </section>
  )
}

function WebSocketLogPanel({ logs, selectedPacket }) {
  const [packetIdFilter, setPacketIdFilter] = useState(String(selectedPacket || ''))
  const [logPaused, setLogPaused] = useState(false)
  const [visibleLogs, setVisibleLogs] = useState(logs)
  const packetOptions = useMemo(() => {
    const knownIds = new Set(CAN_PACKET_OPTIONS.map((packet) => packet.id))
    const seenIds = Array.from(new Set(logs
      .map((entry) => entry.payload)
      .filter((payload) => payload && typeof payload === 'object')
      .map((payload) => Number(payload.packetId))
      .filter((packetId) => Number.isFinite(packetId))))
      .filter((packetId) => !knownIds.has(packetId))
      .sort((a, b) => a - b)
      .map((packetId) => ({ id: packetId, name: 'Unknown packet' }))

    return [...CAN_PACKET_OPTIONS, ...seenIds]
  }, [logs])

  useEffect(() => {
    if (!logPaused) setVisibleLogs(logs)
  }, [logPaused, logs])

  useEffect(() => {
    setPacketIdFilter(String(selectedPacket || ''))
  }, [selectedPacket])

  const filteredLogs = visibleLogs.filter((entry) => {
    if (packetIdFilter.trim() === '') return true
    const packetId = Number(packetIdFilter)
    if (!Number.isFinite(packetId)) return true
    const payload = entry.payload
    return payload && typeof payload === 'object' && Number(payload.packetId) === packetId
  })

  return (
    <section className="panel log-panel">
      <div className="panel-title log-title">
        <span>WebSocket Log</span>
        <div className="log-actions">
          <button
            className={logPaused ? 'active' : 'ghost'}
            onClick={() => setLogPaused((paused) => !paused)}
          >
            {logPaused ? 'Resume' : 'Pause'}
          </button>
          <select
            value={packetOptions.some((packet) => String(packet.id) === packetIdFilter) ? packetIdFilter : ''}
            onChange={(event) => setPacketIdFilter(event.target.value)}
          >
            <option value="">All packets</option>
            {packetOptions.map((packet) => (
              <option key={packet.id} value={packet.id}>
                {packet.id} - {packet.name}
              </option>
            ))}
          </select>
          <label className="packet-filter">
            ID
            <input
              type="number"
              value={packetIdFilter}
              onChange={(event) => setPacketIdFilter(event.target.value)}
              placeholder="all"
            />
          </label>
        </div>
      </div>
      <div className="log-list">
        {filteredLogs.length === 0 ? <p className="empty">No matching websocket traffic.</p> : filteredLogs.map((entry) => (
          <div key={entry.id} className="log-entry">
            <b className={entry.dir.toLowerCase()}>{entry.dir}</b>
            <code>{typeof entry.payload === 'string' ? entry.payload : JSON.stringify(entry.payload)}</code>
          </div>
        ))}
      </div>
    </section>
  )
}

function SerialLogPanel({ serialLogs }) {
  const [sourceFilter, setSourceFilter] = useState('')
  const sources = useMemo(() => (
    Array.from(new Set(serialLogs.map((entry) => entry.source).filter(Boolean))).sort()
  ), [serialLogs])
  const filteredLogs = sourceFilter
    ? serialLogs.filter((entry) => entry.source === sourceFilter)
    : serialLogs

  return (
    <section className="panel serial-log-panel">
      <div className="panel-title log-title">
        <span>STM Serial Monitor</span>
        <div className="log-actions">
          <select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
            <option value="">All boards</option>
            {sources.map((source) => (
              <option key={source} value={source}>{source}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="serial-log-list">
        {filteredLogs.length === 0 ? <p className="empty">No STM serial log received.</p> : filteredLogs.map((entry) => (
          <div key={entry.id} className="serial-log-entry">
            <b>{entry.source}</b>
            <code>{entry.line}</code>
          </div>
        ))}
      </div>
    </section>
  )
}

function ControlBusPage({
  robot,
  sendEnabled,
  setSendEnabled,
  transportMode,
  setTransportMode,
  xboxMapping,
  updateXboxMapping,
  resetXboxMapping,
  gamepad,
  logs,
}) {
  const [selectedPacket, setSelectedPacket] = useState('21')
  const [motorElevator, setMotorElevator] = useState('0')
  const [motorGripper, setMotorGripper] = useState('0')
  const [servo1, setServo1] = useState('90')
  const [servo2, setServo2] = useState('90')
  const [servoDpadUpDeg, setServoDpadUpDeg] = useState('180')
  const [servoDpadDownDeg, setServoDpadDownDeg] = useState('0')
  const [servoDpadRightDeg, setServoDpadRightDeg] = useState('180')
  const [servoDpadLeftDeg, setServoDpadLeftDeg] = useState('0')
  const [lbPneumaticChannel, setLbPneumaticChannel] = useState('1')
  const [rbPneumaticChannel, setRbPneumaticChannel] = useState('2')
  const [pneumatics, setPneumatics] = useState(Array(7).fill(false))
  const [baseMotor1, setBaseMotor1] = useState('0')
  const [baseMotor2, setBaseMotor2] = useState('0')
  const [baseMotor3, setBaseMotor3] = useState('0')
  const [baseMotor4, setBaseMotor4] = useState('0')
  const [baseTxStatus, setBaseTxStatus] = useState('TX off')
  const latestGamepadRef = useRef(gamepad)
  const previousMek2Buttons = useRef(gamepad.buttons)
  const lastBasePayloadRef = useRef('')
  const baseXboxMotors = useMemo(
    () => mixBaseDrive(gamepad, BASE_XBOX_MAX_PERCENT),
    [gamepad]
  )

  const packet1Payload = buildPacket1(parseFloat(motorElevator), parseFloat(motorGripper))
  const packet4Payload = buildPacket4(baseMotor1, baseMotor2, baseMotor3, baseMotor4)
  const baseXboxPayload = buildPacket4(...baseXboxMotors)

  const pneumaticMask = pneumatics.reduce((mask, active, index) => (
    active ? mask | (1 << index) : mask
  ), 0)

  const packet3Payload = [
    Math.max(0, Math.min(180, parseInt(servo1 || '0', 10))),
    Math.max(0, Math.min(180, parseInt(servo2 || '0', 10))),
    pneumaticMask,
  ]

  const lastCanRx = robot.lastCanRx
  const proxMask = lastCanRx?.packetId === 22 ? (lastCanRx.payload?.[0] ?? 0) : 0
  const proxList = activeProximityLabels(proxMask)

  const sendCan = (packetId, payload, decoded) => {
    return robot.send({ type: 'canTx', packetId, payload, decoded })
  }

  const sendPacket3 = (nextServo1, nextServo2, nextPneumatics = pneumatics, source = 'xbox:dpad-servo') => {
    const nextPneumaticMask = nextPneumatics.reduce((mask, active, index) => (
      active ? mask | (1 << index) : mask
    ), 0)
    const nextPayload = [
      Math.max(0, Math.min(180, Math.round(Number(nextServo1) || 0))),
      Math.max(0, Math.min(180, Math.round(Number(nextServo2) || 0))),
      nextPneumaticMask,
    ]

    return sendCan(23, nextPayload, {
      servo1Deg: nextPayload[0],
      servo2Deg: nextPayload[1],
      pneumaticMask: nextPneumaticMask,
      source,
    })
  }

  const updateBothServosFromGamepad = (nextAngle) => {
    const clamped = Math.max(0, Math.min(180, Math.round(Number(nextAngle) || 0)))
    setServo1(String(clamped))
    setServo2(String(clamped))
    sendPacket3(clamped, clamped)
  }

  const toggleMappedPneumatic = (channelValue, source) => {
    const channel = Math.max(1, Math.min(7, Math.round(Number(channelValue) || 1)))
    const nextPneumatics = pneumatics.map((active, index) => (
      index === channel - 1 ? !active : active
    ))
    setPneumatics(nextPneumatics)
    sendPacket3(servo1, servo2, nextPneumatics, source)
  }

  useEffect(() => {
    latestGamepadRef.current = gamepad
  }, [gamepad])

  useEffect(() => {
    const previous = previousMek2Buttons.current || {}
    const current = gamepad.buttons || {}

    if (current.dpadUp && !previous.dpadUp) {
      updateBothServosFromGamepad(servoDpadUpDeg)
    }

    if (current.dpadDown && !previous.dpadDown) {
      updateBothServosFromGamepad(servoDpadDownDeg)
    }

    if (current.dpadRight && !previous.dpadRight) {
      updateBothServosFromGamepad(servoDpadRightDeg)
    }

    if (current.dpadLeft && !previous.dpadLeft) {
      updateBothServosFromGamepad(servoDpadLeftDeg)
    }

    if (current.start && !previous.start) {
      updateBothServosFromGamepad(90)
    }

    if (current.lb && !previous.lb) {
      toggleMappedPneumatic(lbPneumaticChannel, 'xbox:lb-pneumatic')
    }

    if (current.rb && !previous.rb) {
      toggleMappedPneumatic(rbPneumaticChannel, 'xbox:rb-pneumatic')
    }

    previousMek2Buttons.current = current
  }, [
    gamepad.buttons,
    lbPneumaticChannel,
    pneumatics,
    rbPneumaticChannel,
    robot.connected,
    servo1,
    servo2,
    servoDpadDownDeg,
    servoDpadLeftDeg,
    servoDpadRightDeg,
    servoDpadUpDeg,
  ])

  useEffect(() => {
    if (!robot.connected) {
      setBaseTxStatus('WebSocket offline')
      return undefined
    }

    if (!gamepad.connected) {
      setBaseTxStatus('Gamepad offline')
      return undefined
    }

    const sendBaseXbox = () => {
      const currentGamepad = latestGamepadRef.current
      const [motor1Percent, motor2Percent, motor3Percent, motor4Percent] = mixBaseDrive(
        currentGamepad,
        BASE_XBOX_MAX_PERCENT
      )
      const payload = buildPacket4(motor1Percent, motor2Percent, motor3Percent, motor4Percent)
      const payloadKey = payload.join(',')

      if (payloadKey === lastBasePayloadRef.current) {
        return
      }

      lastBasePayloadRef.current = payloadKey
      const sent = sendCan(24, payload, {
        motor1Percent,
        motor2Percent,
        motor3Percent,
        motor4Percent,
        source: 'xbox:base',
      })

      setBaseTxStatus(sent ? `TX ${motor1Percent}, ${motor2Percent}, ${motor3Percent}, ${motor4Percent}` : 'WebSocket blocked')
    }

    sendBaseXbox()
    const timer = setInterval(sendBaseXbox, 50)
    return () => clearInterval(timer)
  }, [gamepad.connected, robot.connected])

  useEffect(() => {
    if (robot.connected && gamepad.connected) {
      return
    }

    if (robot.connected) {
      lastBasePayloadRef.current = '0,0,0,0,0,0,0,0'
      sendCan(24, buildPacket4(0, 0, 0, 0), {
        motor1Percent: 0,
        motor2Percent: 0,
        motor3Percent: 0,
        motor4Percent: 0,
        source: 'xbox:base-stop',
      })
    }
  }, [gamepad.connected, robot.connected])

  const renderSelectedPacket = () => {
    if (selectedPacket === '21') {
      return (
        <>
          <div className="panel-title"><span>Packet 1 - Motor Target</span><b>ID 21</b></div>
          <div className="field-grid">
            <label>
              Motor elevator deg
              <input value={motorElevator} onChange={(event) => setMotorElevator(event.target.value)} />
            </label>
            <label>
              Motor gripper deg
              <input value={motorGripper} onChange={(event) => setMotorGripper(event.target.value)} />
            </label>
          </div>
          <code className="payload-preview">{payloadHex(packet1Payload)}</code>
          <button onClick={() => sendCan(21, packet1Payload, {
            motorElevatorDeg: Number(motorElevator) || 0,
            motorGripperDeg: Number(motorGripper) || 0,
          })}>Send Packet 1</button>
        </>
      )
    }

    if (selectedPacket === '23') {
      return (
        <>
          <div className="panel-title"><span>Packet 3 - Servo + Pneumatic</span><b>ID 23</b></div>
          <div className="field-grid">
            <label>
              Servo 1 deg
              <input value={servo1} onChange={(event) => setServo1(event.target.value)} />
            </label>
            <label>
              Servo 2 deg
              <input value={servo2} onChange={(event) => setServo2(event.target.value)} />
            </label>
            <label>
              DPad Up deg
              <input
                type="number"
                min="0"
                max="180"
                value={servoDpadUpDeg}
                onChange={(event) => setServoDpadUpDeg(event.target.value)}
              />
            </label>
            <label>
              DPad Down deg
              <input
                type="number"
                min="0"
                max="180"
                value={servoDpadDownDeg}
                onChange={(event) => setServoDpadDownDeg(event.target.value)}
              />
            </label>
            <label>
              DPad Right deg
              <input
                type="number"
                min="0"
                max="180"
                value={servoDpadRightDeg}
                onChange={(event) => setServoDpadRightDeg(event.target.value)}
              />
            </label>
            <label>
              DPad Left deg
              <input
                type="number"
                min="0"
                max="180"
                value={servoDpadLeftDeg}
                onChange={(event) => setServoDpadLeftDeg(event.target.value)}
              />
            </label>
            <label>
              LB pneumatic
              <select value={lbPneumaticChannel} onChange={(event) => setLbPneumaticChannel(event.target.value)}>
                {pneumatics.map((_, index) => (
                  <option key={index + 1} value={index + 1}>P{index + 1}</option>
                ))}
              </select>
            </label>
            <label>
              RB pneumatic
              <select value={rbPneumaticChannel} onChange={(event) => setRbPneumaticChannel(event.target.value)}>
                {pneumatics.map((_, index) => (
                  <option key={index + 1} value={index + 1}>P{index + 1}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="toggle-grid">
            {pneumatics.map((active, index) => (
              <button
                key={index}
                className={active ? 'active' : ''}
                onClick={() => setPneumatics((prev) => prev.map((value, i) => i === index ? !value : value))}
              >
                P{index + 1}
              </button>
            ))}
          </div>
          <code className="payload-preview">{payloadHex(packet3Payload)} | mask 0x{hexByte(pneumaticMask)}</code>
          <button onClick={() => sendCan(23, packet3Payload, {
            servo1Deg: packet3Payload[0],
            servo2Deg: packet3Payload[1],
            pneumaticMask,
          })}>Send Packet 3</button>
        </>
      )
    }

    if (selectedPacket === '24') {
      return (
        <>
          <div className="panel-title"><span>Packet 4 - Base Velocity</span><b>ID 24</b></div>
          <div className="field-grid">
            <label>
              Motor 1 %
              <input type="number" min="-100" max="100" value={baseMotor1} onChange={(event) => setBaseMotor1(event.target.value)} />
            </label>
            <label>
              Motor 2 %
              <input type="number" min="-100" max="100" value={baseMotor2} onChange={(event) => setBaseMotor2(event.target.value)} />
            </label>
            <label>
              Motor 3 %
              <input type="number" min="-100" max="100" value={baseMotor3} onChange={(event) => setBaseMotor3(event.target.value)} />
            </label>
            <label>
              Motor 4 %
              <input type="number" min="-100" max="100" value={baseMotor4} onChange={(event) => setBaseMotor4(event.target.value)} />
            </label>
          </div>
          <code className="payload-preview">{payloadHex(packet4Payload)}</code>
          <button onClick={() => sendCan(24, packet4Payload, {
            motor1Percent: clampPercent(baseMotor1),
            motor2Percent: clampPercent(baseMotor2),
            motor3Percent: clampPercent(baseMotor3),
            motor4Percent: clampPercent(baseMotor4),
          })}>Send Packet 4</button>
        </>
      )
    }

    return (
      <>
        <div className="panel-title"><span>Packet 2 - Proximity Status</span><b>ID 22</b></div>
        <div className="proximity-summary">
          <div>
            <span>Mask</span>
            <b>0x{hexByte(proxMask)}</b>
          </div>
          <div>
            <span>Active</span>
            <b>{proxList.length}</b>
          </div>
          <div>
            <span>ON</span>
            <b>{proxList.length === 0 ? '-' : proxList.join(', ')}</b>
          </div>
        </div>
        <div className="proximity-grid">
          {proximityBits(proxMask).map((active, index) => (
            <div key={index} className={`prox-cell ${active ? 'active' : ''}`}>
              <span>P{index + 1}</span>
              <b>{active ? 'ON' : 'OFF'}</b>
            </div>
          ))}
        </div>
        <code className="payload-preview">mask 0x{hexByte(proxMask)}</code>
      </>
    )
  }

  const renderSelectedMapping = () => {
    if (selectedPacket === '21') {
      return (
        <>
          <div className="mapping-editor">
            {[
              ['y', 'Y'],
              ['a', 'A'],
              ['b', 'B'],
              ['x', 'X'],
            ].map(([key, label]) => (
              <div key={key} className="mapping-row">
                <div className="mapping-key">
                  <b>{label}</b>
                  <span>Packet 1</span>
                </div>
                <label>
                  Motor 1 deg
                  <input
                    value={xboxMapping[key].motor1Deg}
                    placeholder="0 or -"
                    onChange={(event) => updateXboxMapping(key, 'motor1Deg', event.target.value)}
                  />
                </label>
                <label>
                  Motor 2 deg
                  <input
                    value={xboxMapping[key].motor2Deg}
                    placeholder="0 or -"
                    onChange={(event) => updateXboxMapping(key, 'motor2Deg', event.target.value)}
                  />
                </label>
              </div>
            ))}
          </div>
        </>
      )
    }

    if (selectedPacket === '24') {
      return (
        <div className="base-xbox-settings">
          <div className="panel-title sub-title">
            <span>Xbox Base Drive</span>
            <StatusPill active={robot.connected && gamepad.connected} label="Packet 24 TX" />
          </div>
          <p className="muted-line">{baseTxStatus}</p>
          <div className="base-mix-grid">
            {baseXboxMotors.map((value, index) => (
              <div key={index}>
                <span>M{index + 1}</span>
                <b>{value}%</b>
              </div>
            ))}
          </div>
          <code className="payload-preview">{payloadHex(baseXboxPayload)}</code>
        </div>
      )
    }

    return <p className="empty mapping-empty">No Xbox mapping configured for this packet.</p>
  }

  return (
    <div className="page-grid can-grid">
      <ConnectionPanel
        robot={robot}
        sendEnabled={sendEnabled}
        setSendEnabled={setSendEnabled}
        transportMode={transportMode}
        setTransportMode={setTransportMode}
      />
      <LinkQualityPanel linkQuality={robot.linkQuality} connected={robot.connected} />

      <section className="panel can-card can-packet-panel">
        <div className="packet-select-row">
          <label>
            Packet
            <select value={selectedPacket} onChange={(event) => setSelectedPacket(event.target.value)}>
              {CAN_PACKET_OPTIONS.map((packet) => (
                <option key={packet.id} value={packet.id}>{packet.name}</option>
              ))}
            </select>
          </label>
        </div>
        {renderSelectedPacket()}
      </section>

      <ControllerVisual gamepad={gamepad} />

      <section className="panel mapping-settings-panel">
        <div className="panel-title">
          <span>Xbox Mapping & Settings</span>
          {selectedPacket === '21' && <button className="ghost" onClick={resetXboxMapping}>Reset Default</button>}
        </div>
        {renderSelectedMapping()}
      </section>

      <WebSocketLogPanel logs={logs} selectedPacket={selectedPacket} />
    </div>
  )
}

function SystemMonitorPage({ robot, sendEnabled, setSendEnabled, transportMode, setTransportMode }) {
  return (
    <div className="page-grid monitor-grid">
      <ConnectionPanel
        robot={robot}
        sendEnabled={sendEnabled}
        setSendEnabled={setSendEnabled}
        transportMode={transportMode}
        setTransportMode={setTransportMode}
      />
      <LinkQualityPanel linkQuality={robot.linkQuality} connected={robot.connected} />
      <SerialLogPanel serialLogs={robot.serialLogs} />
      <section className="panel monitor-placeholder-panel">
        <div className="panel-title">
          <span>Board Maintenance</span>
          <StatusPill active={false} label="Planned" />
        </div>
        <div className="monitor-placeholder-list">
          <div><b>Board Reset</b><span>Controls will live here.</span></div>
          <div><b>Power Monitor</b><span>Voltage and current telemetry will live here.</span></div>
          <div><b>Board Health</b><span>Heartbeat, fault, and diagnostics will live here.</span></div>
        </div>
      </section>
    </div>
  )
}

function App() {
  const [activeView, setActiveView] = useState('control')
  const [transportMode, setTransportMode] = useState(() => localStorage.getItem('robot_transport_mode') || 'websocket')
  const [sendEnabled, setSendEnabled] = useState(false)
  const [xboxMapping, setXboxMapping] = useState(() => loadXboxCanMapping())
  const gamepad = useGamepad()
  const robot = useRobotConnection(transportMode)
  const previousButtons = useRef(gamepad.buttons)
  const previousPacket1Target = useRef({ motor1Deg: 0, motor2Deg: 0 })
  const xboxTxEnabled = false
  const loopEnabled = xboxTxEnabled && sendEnabled && robot.connected && gamepad.connected
  useControlLoop({ enabled: loopEnabled, gamepad, send: robot.send, periodMs: 50 })

  useEffect(() => {
    localStorage.setItem(XBOX_MAPPING_STORAGE_KEY, JSON.stringify(xboxMapping))
  }, [xboxMapping])

  useEffect(() => {
    localStorage.setItem('robot_transport_mode', transportMode)
  }, [transportMode])

  const updateXboxMapping = (buttonKey, field, nextValue) => {
    setXboxMapping((prev) => ({
      ...prev,
      [buttonKey]: {
        ...prev[buttonKey],
        [field]: nextValue,
      },
    }))
  }

  const resetXboxMapping = () => {
    setXboxMapping(DEFAULT_XBOX_CAN_MAPPING)
  }

  useEffect(() => {
    const previous = previousButtons.current || {}
    const current = gamepad.buttons || {}

    const sendPacket1FromButton = (input, motor1Deg, motor2Deg) => {
      const resolvedMotor1Deg = resolveMappedMotorDeg(motor1Deg, previousPacket1Target.current.motor1Deg)
      const resolvedMotor2Deg = resolveMappedMotorDeg(motor2Deg, previousPacket1Target.current.motor2Deg)
      const payload = buildPacket1(resolvedMotor1Deg, resolvedMotor2Deg)
      const sent = robot.send({
        type: 'canTx',
        packetId: 21,
        payload,
        decoded: { motor1Deg: resolvedMotor1Deg, motor2Deg: resolvedMotor2Deg, source: `xbox:${input}` },
      })
      if (sent) {
        previousPacket1Target.current = {
          motor1Deg: resolvedMotor1Deg,
          motor2Deg: resolvedMotor2Deg,
        }
      }
      return sent
    }

    if (current.y && !previous.y) {
      const mapping = xboxMapping.y
      sendPacket1FromButton('y', mapping.motor1Deg, mapping.motor2Deg)
    }

    if (current.a && !previous.a) {
      const mapping = xboxMapping.a
      sendPacket1FromButton('a', mapping.motor1Deg, mapping.motor2Deg)
    }

    if (current.b && !previous.b) {
      const mapping = xboxMapping.b
      sendPacket1FromButton('b', mapping.motor1Deg, mapping.motor2Deg)
    }

    if (current.x && !previous.x) {
      const mapping = xboxMapping.x
      sendPacket1FromButton('x', mapping.motor1Deg, mapping.motor2Deg)
    }

    previousButtons.current = current
  }, [gamepad.buttons, robot, xboxMapping])

  const health = useMemo(() => ({
    gamepad: gamepad.connected,
    websocket: robot.connected,
    sending: loopEnabled,
  }), [gamepad.connected, loopEnabled, robot.connected])

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">KRAI 2026</p>
          <h1>Xbox Robot Console</h1>
        </div>
        <div className="top-status">
          <StatusPill active={health.gamepad} label="Gamepad" />
          <StatusPill active={health.websocket} label={transportMode === 'serial' ? 'USB Serial' : 'WebSocket'} />
          <StatusPill active={health.sending} label="TX Loop" />
        </div>
      </header>

      <nav className="tabs view-tabs" aria-label="Dashboard views">
        <button className={activeView === 'control' ? 'active' : 'ghost'} onClick={() => setActiveView('control')}>
          Control Bus
        </button>
        <button className={activeView === 'monitor' ? 'active' : 'ghost'} onClick={() => setActiveView('monitor')}>
          System Monitor
        </button>
      </nav>

      {activeView === 'control' ? (
        <ControlBusPage
          robot={robot}
          sendEnabled={sendEnabled}
          setSendEnabled={setSendEnabled}
          transportMode={transportMode}
          setTransportMode={setTransportMode}
          xboxMapping={xboxMapping}
          updateXboxMapping={updateXboxMapping}
          resetXboxMapping={resetXboxMapping}
          gamepad={gamepad}
          logs={robot.logs}
        />
      ) : (
        <SystemMonitorPage
          robot={robot}
          sendEnabled={sendEnabled}
          setSendEnabled={setSendEnabled}
          transportMode={transportMode}
          setTransportMode={setTransportMode}
        />
      )}
    </main>
  )
}

export default App


