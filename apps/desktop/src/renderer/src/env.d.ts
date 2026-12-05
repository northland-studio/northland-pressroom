import type { PressroomApi } from '../../shared/ipc'

declare global {
  interface Window {
    pressroom: PressroomApi
  }
}

export {}
