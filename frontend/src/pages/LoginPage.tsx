import { Alert, Button, Center, Group, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { useLogin, useMe } from '../api/queries.ts'

export function LoginPage() {
  const me = useMe()
  const login = useLogin()
  const navigate = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/models'
  const form = useForm({ initialValues: { username: '', password: '' } })

  if (me.data) return <Navigate to={from} replace />

  return (
    <Center mih="100vh" p="md">
      <Paper withBorder p="xl" w={380}>
        <form
          onSubmit={form.onSubmit((values) =>
            login.mutate(values, { onSuccess: () => navigate(from, { replace: true }) }),
          )}
        >
          <Stack>
            <Group gap="sm" justify="center">
              <img src="/logo.svg" alt="" width={40} height={40} />
              <Title order={2}>3Dino</Title>
            </Group>
            <Text c="dimmed" ta="center" size="sm">
              Melde dich mit deinem Benutzernamen an.
            </Text>
            {login.error && (
              <Alert color="red" role="alert">
                {login.error.message}
              </Alert>
            )}
            <TextInput
              label="Benutzername"
              autoComplete="username"
              autoFocus
              required
              {...form.getInputProps('username')}
            />
            <PasswordInput
              label="Passwort"
              autoComplete="current-password"
              required
              {...form.getInputProps('password')}
            />
            <Button type="submit" loading={login.isPending}>
              Anmelden
            </Button>
            <Text c="dimmed" size="xs" ta="center">
              Noch kein Konto? Ein Admin der Gruppe legt es dir an.
            </Text>
          </Stack>
        </form>
      </Paper>
    </Center>
  )
}
