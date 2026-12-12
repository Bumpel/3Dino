import { Center, Loader } from '@mantine/core'
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router'
import { useMe } from '../api/queries.ts'

/** Zeigt den Inhalt nur angemeldeten Benutzern; sonst geht es zum Login (und danach zurück hierher). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe()
  const location = useLocation()
  if (me.isPending) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    )
  }
  if (!me.data) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }
  return children
}

/** Nur für Admins; andere sehen einen Hinweis. Die echte Prüfung macht das Backend. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const me = useMe()
  if (me.data?.role !== 'admin') {
    return <Center py="xl">Kein Zugriff: Diese Seite ist nur für Admins.</Center>
  }
  return children
}
