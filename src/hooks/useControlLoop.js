import { useEffect, useRef, useState } from 'react'
import { toRobotCommand } from '../services/gamepadMapper'

export function useControlLoop({ enabled, gamepad, send, periodMs = 50 }) {
  const seqRef = useRef(0)
  const latestGamepad = useRef(gamepad)
  const lastDebugRef = useRef('')
  const [lastCommand, setLastCommand] = useState(null)

  useEffect(() => {
    latestGamepad.current = gamepad
    if (gamepad.connected) {
      const command = toRobotCommand(gamepad, seqRef.current++)
      setLastCommand(command)
      if (enabled) {
        send(command)

        const activeSnapshot = JSON.stringify({
          axes: command.axes,
          pressed: command.pressed,
          rawPressed: command.rawPressed,
        })

        if (activeSnapshot !== lastDebugRef.current) {
          lastDebugRef.current = activeSnapshot
          send({
            type: 'debugGamepad',
            seq: command.seq,
            id: gamepad.id,
            index: gamepad.index,
            axes: command.axes,
            pressed: command.pressed,
            rawPressed: command.rawPressed,
            rawButtons: gamepad.rawButtons,
          })
        }
      }
    }
  }, [enabled, gamepad, send])

  useEffect(() => {
    if (!enabled) return undefined

    const timer = setInterval(() => {
      const current = latestGamepad.current
      if (!current.connected) return
      const command = toRobotCommand(current, seqRef.current++)
      setLastCommand(command)
      if (enabled) send(command)
    }, periodMs)

    return () => clearInterval(timer)
  }, [enabled, periodMs, send])

  return lastCommand
}
