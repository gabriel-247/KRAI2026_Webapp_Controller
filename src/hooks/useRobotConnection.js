import { useMemo } from 'react'
import { useRobotSerial } from './useRobotSerial'
import { useRobotSocket } from './useRobotSocket'

export function useRobotConnection(mode) {
  const websocket = useRobotSocket()
  const serial = useRobotSerial()

  return useMemo(() => (
    mode === 'serial' ? serial : websocket
  ), [mode, serial, websocket])
}
