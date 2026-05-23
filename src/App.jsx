import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { useControlLoop } from './hooks/useControlLoop'
import { useGamepad } from './hooks/useGamepad'
import { useRobotSocket } from './hooks/useRobotSocket'

const AXIS_LABELS = [
  ['lx', 'Left X'], ['ly', 'Left Y'], ['rx', 'Right X'], ['ry', 'Right Y'], ['lt', 'LT'], ['rt', 'RT'],
]

const BUTTON_LABELS = [
  ['a', 'A'], ['b', 'B'], ['x', 'X'], ['y', 'Y'],
  ['lb', 'LB'], ['rb', 'RB'], ['ltButton', 'LT'], ['rtButton', 'RT'],
  ['back', 'Back'], ['start', 'Start'], ['leftStick', 'LS'], ['rightStick', 'RS'],
  ['dpadUp', 'D-Up'], ['dpadDown', 'D-Down'], ['dpadLeft', 'D-Left'], ['dpadRight', 'D-Right'],
  ['home', 'Home'],
]

const DEFAULT_XBOX_CAN_MAPPING = {
  y: { motor1Deg: 3600, motor2Deg: 0 },
  a: { motor1Deg: 0, motor2Deg: 0 },
  b: { motor1Deg: 0, motor2Deg: 3600 },
  x: { motor1Deg: 0, motor2Deg: 0 },
}

const XBOX_MAPPING_STORAGE_KEY = 'xbox_can_mapping_v1'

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
        motor1Deg: Number(current.motor1Deg ?? DEFAULT_XBOX_CAN_MAPPING[key].motor1Deg) || 0,
        motor2Deg: Number(current.motor2Deg ?? DEFAULT_XBOX_CAN_MAPPING[key].motor2Deg) || 0,
      }
    }

    return next
  } catch {
    return DEFAULT_XBOX_CAN_MAPPING
  }
}

function JsonBlock({ value }) {
  return <pre className="json-block">{JSON.stringify(value ?? {}, null, 2)}</pre>
}

function StatusPill({ active, label }) {
  return <span className={`pill ${active ? 'on' : 'off'}`}>{label}</span>
}

function AxisMeter({ label, value }) {
  const pct = Math.min(Math.abs(value), 1) * 50
  const isNegative = value < 0
  return (
    <div className="axis-row">
      <div className="axis-head">
        <span>{label}</span>
        <b>{value.toFixed(2)}</b>
      </div>
      <div className="axis-track">
        <div className="axis-zero" />
        <div
          className={`axis-fill ${isNegative ? 'neg' : 'pos'}`}
          style={isNegative ? { right: '50%', width: `${pct}%` } : { left: '50%', width: `${pct}%` }}
        />
      </div>
    </div>
  )
}

function ConnectionPanel({ robot, sendEnabled, setSendEnabled }) {
  const [draftIp, setDraftIp] = useState(robot.ip)
  const sendTest = () => {
    robot.send({ type: 'test', source: 'manual-button', ts: Date.now() })
  }

  return (
    <section className="panel connection-panel">
      <div className="panel-title">
        <span>Connection</span>
        <StatusPill active={robot.connected} label={robot.connected ? 'WS Online' : 'WS Offline'} />
      </div>
      <div className="connect-row">
        <input value={draftIp} onChange={(event) => setDraftIp(event.target.value)} placeholder="192.168.4.1" />
        <button onClick={() => robot.connect(draftIp.trim())}>Connect</button>
        <button className="ghost" onClick={robot.disconnect}>Disconnect</button>
        <button className="ghost" onClick={sendTest}>Send Test</button>
      </div>
      <label className="switch-row">
        <input type="checkbox" checked={sendEnabled} onChange={(event) => setSendEnabled(event.target.checked)} disabled />
        <span>Xbox TX disabled sementara. Pakai tab CAN untuk kirim packet.</span>
      </label>
    </section>
  )
}

function ControlPage({ gamepad, robot, lastCommand, sendEnabled, setSendEnabled }) {
  return (
    <div className="page-grid control-grid">
      <ConnectionPanel robot={robot} sendEnabled={sendEnabled} setSendEnabled={setSendEnabled} />

      <section className="panel gamepad-panel">
        <div className="panel-title">
          <span>Xbox Controller</span>
          <StatusPill active={gamepad.connected} label={gamepad.connected ? 'Detected' : 'Waiting'} />
        </div>
        <div className="muted-line">{gamepad.connected ? gamepad.id : 'Press any controller button if browser has not detected it yet.'}</div>
        <div className="axis-grid">
          {AXIS_LABELS.map(([key, label]) => <AxisMeter key={key} label={label} value={gamepad.axes[key]} />)}
        </div>
      </section>

      <section className="panel button-panel">
        <div className="panel-title"><span>Active Buttons</span></div>
        <div className="button-grid">
          {BUTTON_LABELS.map(([key, label]) => (
            <div key={key} className={`button-cell ${gamepad.buttons[key] ? 'active' : ''}`}>{label}</div>
          ))}
        </div>
      </section>

      <section className="panel raw-panel">
        <div className="panel-title"><span>Raw Button Index</span></div>
        <div className="raw-grid">
          {gamepad.rawButtons.length === 0 ? (
            <p className="empty">No raw button data.</p>
          ) : gamepad.rawButtons.map((button) => (
            <div key={button.index} className={`raw-cell ${button.pressed || button.value > 0.05 ? 'active' : ''}`}>
              <span>#{button.index}</span>
              <b>{button.value.toFixed(2)}</b>
              <small>{button.pressed ? 'pressed' : 'idle'}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="panel preview-panel">
        <div className="panel-title"><span>Last Command</span></div>
        <JsonBlock value={lastCommand} />
      </section>
    </div>
  )
}

function valueOrDash(value, suffix = '') {
  if (value === undefined || value === null) return '-'
  if (typeof value === 'number') return `${value.toFixed(2)}${suffix}`
  return String(value)
}

function SensorCard({ title, value, hint }) {
  return (
    <div className="sensor-card">
      <span>{title}</span>
      <b>{value}</b>
      {hint && <small>{hint}</small>}
    </div>
  )
}

function MonitoringPage({ telemetry, logs }) {
  const proximity = telemetry?.mekanisme?.proximity ?? telemetry?.proximity
  const encoder = telemetry?.base?.encoder ?? telemetry?.encoder
  const status = telemetry?.status ?? {}

  return (
    <div className="page-grid monitor-grid">
      <section className="panel sensor-panel">
        <div className="panel-title"><span>Sensor Summary</span></div>
        <div className="sensor-grid">
          <SensorCard title="Battery" value={valueOrDash(status.battery, ' V')} hint="from ESP32 telemetry" />
          <SensorCard title="CAN" value={valueOrDash(status.can)} hint="bus health" />
          <SensorCard title="Encoder 1" value={Array.isArray(encoder) ? valueOrDash(encoder[0]) : valueOrDash(encoder?.degrees, ' deg')} />
          <SensorCard title="Proximity" value={Array.isArray(proximity) ? proximity.map(Boolean).join(' ') : valueOrDash(proximity?.p1 ?? proximity)} />
        </div>
      </section>

      <section className="panel telemetry-panel">
        <div className="panel-title"><span>Latest Telemetry</span></div>
        <JsonBlock value={telemetry} />
      </section>

      <section className="panel log-panel">
        <div className="panel-title"><span>WebSocket Log</span></div>
        <div className="log-list">
          {logs.length === 0 ? <p className="empty">No websocket traffic yet.</p> : logs.map((entry) => (
            <div key={entry.id} className="log-entry">
              <span>{entry.ts}</span>
              <b className={entry.dir.toLowerCase()}>{entry.dir}</b>
              <code>{typeof entry.payload === 'string' ? entry.payload : JSON.stringify(entry.payload)}</code>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function CanPage({ robot, mappingLogs, xboxMapping, updateXboxMapping, resetXboxMapping }) {
  const [motorElevator, setMotorElevator] = useState('0')
  const [motorGripper, setMotorGripper] = useState('0')
  const [servo1, setServo1] = useState('90')
  const [servo2, setServo2] = useState('90')
  const [pneumatics, setPneumatics] = useState(Array(7).fill(false))

  const packet1Payload = buildPacket1(parseFloat(motorElevator), parseFloat(motorGripper))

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
    robot.send({ type: 'canTx', packetId, payload, decoded })
  }

  return (
    <div className="page-grid can-grid">
      <section className="panel can-card">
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
      </section>

      <section className="panel can-card">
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
      </section>

      <section className="panel can-card">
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
        <JsonBlock value={lastCanRx} />
      </section>

      <section className="panel can-card">
        <div className="panel-title">
          <span>Xbox CAN Mapping</span>
          <button className="ghost" onClick={resetXboxMapping}>Reset Default</button>
        </div>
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
                  type="number"
                  value={xboxMapping[key].motor1Deg}
                  onChange={(event) => updateXboxMapping(key, 'motor1Deg', event.target.value)}
                />
              </label>
              <label>
                Motor 2 deg
                <input
                  type="number"
                  value={xboxMapping[key].motor2Deg}
                  onChange={(event) => updateXboxMapping(key, 'motor2Deg', event.target.value)}
                />
              </label>
            </div>
          ))}
        </div>
        <div className="log-list mapping-log">
          {mappingLogs.length === 0 ? <p className="empty">No mapped Xbox command yet.</p> : mappingLogs.map((entry) => (
            <div key={entry.id} className="log-entry">
              <span>{entry.ts}</span>
              <b className="tx">{entry.input}</b>
              <code>{entry.text}</code>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function App() {
  const [tab, setTab] = useState('control')
  const [sendEnabled, setSendEnabled] = useState(false)
  const [mappingLogs, setMappingLogs] = useState([])
  const [xboxMapping, setXboxMapping] = useState(() => loadXboxCanMapping())
  const gamepad = useGamepad()
  const robot = useRobotSocket()
  const previousButtons = useRef(gamepad.buttons)
  const xboxTxEnabled = false
  const loopEnabled = xboxTxEnabled && sendEnabled && robot.connected && gamepad.connected
  const lastCommand = useControlLoop({ enabled: loopEnabled, gamepad, send: robot.send, periodMs: 50 })

  useEffect(() => {
    localStorage.setItem(XBOX_MAPPING_STORAGE_KEY, JSON.stringify(xboxMapping))
  }, [xboxMapping])

  const updateXboxMapping = (buttonKey, field, nextValue) => {
    setXboxMapping((prev) => ({
      ...prev,
      [buttonKey]: {
        ...prev[buttonKey],
        [field]: Number(nextValue) || 0,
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
      const payload = buildPacket1(motor1Deg, motor2Deg)
      const sent = robot.send({
        type: 'canTx',
        packetId: 21,
        payload,
        decoded: { motor1Deg, motor2Deg, source: `xbox:${input}` },
      })

      setMappingLogs((prev) => [{
        id: `${Date.now()}-${Math.random()}`,
        ts: new Date().toLocaleTimeString(),
        input: input.toUpperCase(),
        text: `Packet 1 -> M1=${motor1Deg} M2=${motor2Deg} payload=${payloadHex(payload)} ${sent ? '' : '(not connected)'}`,
      }, ...prev].slice(0, 20))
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
          <StatusPill active={health.websocket} label="WebSocket" />
          <StatusPill active={health.sending} label="TX Loop" />
        </div>
      </header>

      <nav className="tabs">
        <button className={tab === 'control' ? 'active' : ''} onClick={() => setTab('control')}>Control</button>
        <button className={tab === 'monitoring' ? 'active' : ''} onClick={() => setTab('monitoring')}>Monitoring</button>
        <button className={tab === 'can' ? 'active' : ''} onClick={() => setTab('can')}>CAN</button>
      </nav>

      {tab === 'control' ? (
        <ControlPage gamepad={gamepad} robot={robot} lastCommand={lastCommand} sendEnabled={sendEnabled} setSendEnabled={setSendEnabled} />
      ) : tab === 'can' ? (
        <CanPage
          robot={robot}
          mappingLogs={mappingLogs}
          xboxMapping={xboxMapping}
          updateXboxMapping={updateXboxMapping}
          resetXboxMapping={resetXboxMapping}
        />
      ) : (
        <MonitoringPage telemetry={robot.telemetry} logs={robot.logs} />
      )}
    </main>
  )
}

export default App


