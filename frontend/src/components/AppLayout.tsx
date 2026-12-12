import {
  AppShell,
  Avatar,
  Badge,
  Burger,
  Button,
  Group,
  Menu,
  NavLink,
  ScrollArea,
  Text,
  UnstyledButton,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useEffect } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useLogout, useMe } from '../api/queries.ts'
import { usePrintList, useWantedBadge } from '../api/werkstatt.ts'
import { installUndoKeys } from '../lib/undo.ts'
import { PrintListDrawer } from './catalog/PrintListDrawer.tsx'

interface NavItem {
  to: string
  label: string
  badge?: 'wanted'
}
const SECTIONS: { title: string; links: NavItem[] }[] = [
  {
    title: 'Sammlung',
    links: [
      { to: '/models', label: 'Stöbern' },
      { to: '/models/new', label: 'Hochladen' },
      { to: '/documents', label: 'Dokumente' },
    ],
  },
  {
    title: 'Meine Werkstatt',
    links: [
      { to: '/lists', label: 'Meine Listen' },
      { to: '/army', label: 'Meine Armee' },
      { to: '/rosters', label: 'Armeelisten' },
      { to: '/recipes', label: 'Farbrezepte' },
      { to: '/log', label: 'Druck-Log' },
      { to: '/wanted', label: 'Gesucht', badge: 'wanted' },
    ],
  },
  {
    title: 'Werkzeuge',
    links: [
      { to: '/planner', label: 'Plattenplaner' },
      { to: '/compare', label: 'Größenvergleich' },
      { to: '/kitbash', label: 'Kitbash' },
      { to: '/squad', label: 'Squad bauen' },
    ],
  },
  {
    title: 'Gruppe',
    links: [
      { to: '/wishlist', label: 'Meine Wunschliste' },
      { to: '/group', label: 'Mitglieder' },
    ],
  },
]

export function AppLayout() {
  const [opened, { toggle, close }] = useDisclosure()
  const location = useLocation()
  const navigate = useNavigate()
  const me = useMe().data
  const logout = useLogout()
  const [printOpen, printList] = useDisclosure(false)
  const printCount = usePrintList().data?.length ?? 0
  const wanted = useWantedBadge().data ?? 0
  useEffect(() => installUndoKeys(), [])
  const sections =
    me?.role === 'admin' ? [...SECTIONS, { title: 'Admin', links: [{ to: '/admin', label: 'Verwaltung' }] }] : SECTIONS
  const isActive = (to: string) =>
    location.pathname === to ||
    (to !== '/models' && location.pathname.startsWith(`${to}/`)) ||
    (to === '/models' && /^\/(models\/\d+|parts\/)/.test(location.pathname))

  return (
    <AppShell
      header={{ height: 56 }}
      navbar={{ width: 220, breakpoint: 'sm', collapsed: { mobile: !opened } }}
      padding="lg"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menü" />
            <UnstyledButton component={Link} to="/models">
              <Group gap={8}>
                <img src="/logo.svg" alt="" width={28} height={28} />
                <Text fw={700} size="lg">
                  3Dino
                </Text>
              </Group>
            </UnstyledButton>
          </Group>
          <Group gap="sm">
            <Button
              variant={printCount ? 'filled' : 'default'}
              size="xs"
              onClick={printList.open}
              aria-label="Druckliste öffnen"
            >
              Druckliste {printCount > 0 && `(${printCount})`}
            </Button>
            {me && (
              <Menu position="bottom-end">
                <Menu.Target>
                  <UnstyledButton aria-label="Benutzermenü">
                    <Group gap={8}>
                      <Avatar size="sm" color="gold" radius="xl">
                        {me.displayName.slice(0, 1).toUpperCase()}
                      </Avatar>
                      <Text size="sm" visibleFrom="xs">
                        {me.displayName}
                      </Text>
                    </Group>
                  </UnstyledButton>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>
                    @{me.username} · {me.role === 'admin' ? 'Admin' : 'Benutzer'}
                  </Menu.Label>
                  <Menu.Item component={Link} to="/profile">
                    Profil
                  </Menu.Item>
                  <Menu.Item onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}>
                    Abmelden
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar p="sm">
        <ScrollArea>
          {sections.map((section) => (
            <div key={section.title}>
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} px="sm" pt="sm" pb={4}>
                {section.title}
              </Text>
              {section.links.map((l) => (
                <NavLink
                  key={l.to}
                  component={Link}
                  to={l.to}
                  label={l.label}
                  active={isActive(l.to)}
                  onClick={close}
                  rightSection={
                    l.badge === 'wanted' && wanted > 0 ? (
                      <Badge size="xs" color="red" circle>
                        {wanted}
                      </Badge>
                    ) : null
                  }
                />
              ))}
            </div>
          ))}
        </ScrollArea>
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
      <PrintListDrawer opened={printOpen} onClose={printList.close} />
    </AppShell>
  )
}
