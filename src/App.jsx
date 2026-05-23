import { useMemo, useState } from 'react'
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
        <input type="checkbox" checked={sendEnabled} onChange={(event) => setSendEnabled(event.target.checked)} />
        <span>Send controller command every 50 ms</span>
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

function App() {
  const [tab, setTab] = useState('control')
  const [sendEnabled, setSendEnabled] = useState(true)
  const gamepad = useGamepad()
  const robot = useRobotSocket()
  const loopEnabled = sendEnabled && robot.connected && gamepad.connected
  const lastCommand = useControlLoop({ enabled: loopEnabled, gamepad, send: robot.send, periodMs: 50 })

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
      </nav>

      {tab === 'control' ? (
        <ControlPage gamepad={gamepad} robot={robot} lastCommand={lastCommand} sendEnabled={sendEnabled} setSendEnabled={setSendEnabled} />
      ) : (
        <MonitoringPage telemetry={robot.telemetry} logs={robot.logs} />
      )}
    </main>
  )
}

export default App
