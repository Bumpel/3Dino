import { Badge, Group } from '@mantine/core'

export function TagsLine({ tags }: { tags: string[] }) {
  if (!tags.length) return null
  return (
    <Group gap={6}>
      {tags.map((t) => (
        <Badge key={t} variant="outline" color="gray" tt="none">
          {t}
        </Badge>
      ))}
    </Group>
  )
}
