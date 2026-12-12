import { notifications } from '@mantine/notifications'
import { ApiError } from '../api/client.ts'

export function showError(error: unknown): void {
  const message = error instanceof ApiError || error instanceof Error ? error.message : String(error)
  notifications.show({ color: 'red', title: 'Das hat nicht geklappt', message, autoClose: 8000 })
}

export function showSuccess(message: string): void {
  notifications.show({ color: 'teal', message, autoClose: 3000 })
}
