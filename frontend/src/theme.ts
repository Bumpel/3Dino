import { createTheme, type MantineColorsTuple } from '@mantine/core'

// Gold wie in der Desktop-App von 3Dino (#d9a441), als 10 Abstufungen von hell nach dunkel
const gold: MantineColorsTuple = [
  '#fdf6e7',
  '#f7e9c8',
  '#efd393',
  '#e8bd5b',
  '#e2ab36',
  '#d9a441',
  '#c4902a',
  '#a87a20',
  '#8c6418',
  '#6f4e10',
]

export const theme = createTheme({
  primaryColor: 'gold',
  primaryShade: 5,
  colors: { gold },
  fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
  defaultRadius: 'md',
})
