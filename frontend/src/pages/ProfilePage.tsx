import { passwordChangeSchema, profileUpdateSchema } from '@3dino/shared'
import { Button, Group, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useChangePassword, useMe, useUpdateProfile } from '../api/queries.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError, showSuccess } from '../lib/notify.ts'

export function ProfilePage() {
  const me = useMe().data
  const update = useUpdateProfile()
  const changePassword = useChangePassword()
  const profile = useForm({
    initialValues: { displayName: me?.displayName ?? '', email: me?.email ?? '' },
    validate: zodValidate(profileUpdateSchema),
  })
  const password = useForm({
    initialValues: { currentPassword: '', newPassword: '', repeat: '' },
    validate: (values) => ({
      ...zodValidate(passwordChangeSchema)(values),
      ...(values.repeat !== values.newPassword && { repeat: 'stimmt nicht mit dem neuen Passwort überein' }),
    }),
  })
  if (!me) return null

  return (
    <Stack maw={520}>
      <div>
        <Title order={2}>Profil</Title>
        <Text c="dimmed">
          Angemeldet als @{me.username} ({me.role === 'admin' ? 'Admin' : 'Benutzer'})
        </Text>
      </div>
      <Paper withBorder p="md">
        <form
          onSubmit={profile.onSubmit((values) =>
            update.mutate(values, { onSuccess: () => showSuccess('Gespeichert'), onError: showError }),
          )}
        >
          <Stack>
            <Title order={4}>Angaben</Title>
            <TextInput label="Anzeigename" {...profile.getInputProps('displayName')} />
            <TextInput label="E-Mail (optional)" type="email" {...profile.getInputProps('email')} />
            <Group>
              <Button type="submit" loading={update.isPending}>
                Speichern
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
      <Paper withBorder p="md">
        <form
          onSubmit={password.onSubmit(({ currentPassword, newPassword }) =>
            changePassword.mutate(
              { currentPassword, newPassword },
              {
                onSuccess: () => {
                  password.reset()
                  showSuccess('Passwort geändert. Andere Geräte wurden abgemeldet.')
                },
                onError: showError,
              },
            ),
          )}
        >
          <Stack>
            <Title order={4}>Passwort ändern</Title>
            <PasswordInput
              label="Bisheriges Passwort"
              autoComplete="current-password"
              {...password.getInputProps('currentPassword')}
            />
            <PasswordInput
              label="Neues Passwort"
              description="mindestens 10 Zeichen"
              autoComplete="new-password"
              {...password.getInputProps('newPassword')}
            />
            <PasswordInput
              label="Neues Passwort wiederholen"
              autoComplete="new-password"
              {...password.getInputProps('repeat')}
            />
            <Group>
              <Button type="submit" variant="light" loading={changePassword.isPending}>
                Passwort ändern
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Stack>
  )
}
