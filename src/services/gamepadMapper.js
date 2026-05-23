const BUTTON_NAMES = [
  'a', 'b', 'x', 'y', 'lb', 'rb', 'ltButton', 'rtButton',
  'back', 'start', 'leftStick', 'rightStick',
  'dpadUp', 'dpadDown', 'dpadLeft', 'dpadRight', 'home',
]

export const EMPTY_GAMEPAD = {
  connected: false,
  id: '',
  index: -1,
  axes: { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
  buttons: Object.fromEntries(BUTTON_NAMES.map((name) => [name, false])),
  rawButtons: [],
}

function deadzone(value, zone = 0.08) {
  if (Math.abs(value) < zone) return 0
  return Number(value.toFixed(3))
}

function triggerValue(button) {
  if (!button) return 0
  return Number((button.value ?? 0).toFixed(3))
}

function buttonActive(button) {
  if (!button) return false
  return button.pressed || (button.value ?? 0) > 0.05
}

export function mapGamepad(gamepad) {
  if (!gamepad) return EMPTY_GAMEPAD

  const rawButtons = Array.from(gamepad.buttons).map((button, index) => ({
    index,
    pressed: button.pressed,
    value: Number((button.value ?? 0).toFixed(3)),
  }))

  return {
    connected: true,
    id: gamepad.id,
    index: gamepad.index,
    axes: {
      lx: deadzone(gamepad.axes[0] ?? 0),
      ly: deadzone(gamepad.axes[1] ?? 0),
      rx: deadzone(gamepad.axes[2] ?? 0),
      ry: deadzone(gamepad.axes[3] ?? 0),
      lt: triggerValue(gamepad.buttons[6]),
      rt: triggerValue(gamepad.buttons[7]),
    },
    buttons: Object.fromEntries(
      BUTTON_NAMES.map((name, index) => [name, buttonActive(gamepad.buttons[index])])
    ),
    rawButtons,
  }
}

export function toRobotCommand(gamepadState, seq) {
  const rawPressed = gamepadState.rawButtons
    .filter((button) => button.pressed || button.value > 0.05)
    .map((button) => button.index)
  const pressed = Object.fromEntries(
    Object.entries(gamepadState.buttons).filter(([, active]) => active)
  )

  return {
    type: 'control',
    seq,
    axes: gamepadState.axes,
    buttons: gamepadState.buttons,
    pressed,
    rawPressed,
  }
}
