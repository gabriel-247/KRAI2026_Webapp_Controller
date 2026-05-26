import { useEffect, useRef, useState } from 'react'
import { EMPTY_GAMEPAD, mapGamepad } from '../services/gamepadMapper'

export function useGamepad() {
  const [state, setState] = useState(EMPTY_GAMEPAD)
  const frameRef = useRef(null)
  const snapshotRef = useRef('')

  useEffect(() => {
    const poll = () => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : []
      const pad = pads.find(Boolean)
      const nextState = mapGamepad(pad)
      const nextSnapshot = JSON.stringify(nextState)

      if (nextSnapshot !== snapshotRef.current) {
        snapshotRef.current = nextSnapshot
        setState(nextState)
      }

      frameRef.current = requestAnimationFrame(poll)
    }

    const handleDisconnect = () => {
      snapshotRef.current = JSON.stringify(EMPTY_GAMEPAD)
      setState(EMPTY_GAMEPAD)
    }

    window.addEventListener('gamepaddisconnected', handleDisconnect)
    frameRef.current = requestAnimationFrame(poll)

    return () => {
      window.removeEventListener('gamepaddisconnected', handleDisconnect)
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    }
  }, [])

  return state
}
