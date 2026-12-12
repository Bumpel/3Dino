import { AppShell, Avatar, Burger, Group, Menu, NavLink, Text, UnstyledButton } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'
import { useLogout, useMe } from '../api/queries.ts'

const LINKS = [
  { to: '/models', label: 'Modelle' },
  { to: '/documents', label: 'Dokumente' },
  { to: '/wishlist', label: 'Meine Wunschliste' },
  { to: '/group', label: 'Gruppe' },
]

export function AppLayout() {
  const [opened, { toggle, close }] = useDisclosure()
  const location = useLocation()
  const navigate = useNavigate()
  const me = useMe().data
  const logout = useLogout()
  const links = me?.role === 'admin' ? [...LINKS, { to: '/admin', label: 'Verwaltung' }] : LINKS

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
      </AppShell.Header>
      <AppShell.Navbar p="sm">
        {links.map((l) => (
          <NavLink
            key={l.to}
            component={Link}
            to={l.to}
            label={l.label}
            active={location.pathname === l.to || location.pathname.startsWith(`${l.to}/`)}
            onClick={close}
          />
        ))}
      </AppShell.Navbar>
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  )
}
