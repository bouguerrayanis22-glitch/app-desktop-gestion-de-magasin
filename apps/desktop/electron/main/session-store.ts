import type { PublicUser } from './auth'

const sessions = new Map<number, PublicUser>()

export function getSession(senderId: number): PublicUser | undefined {
  return sessions.get(senderId)
}

export function setSession(senderId: number, user: PublicUser): void {
  sessions.set(senderId, user)
}

export function deleteSession(senderId: number): void {
  sessions.delete(senderId)
}
