import { Alert, Badge, Box, Button, Center, Group, Loader, Text } from '@mantine/core'
import { Bounds, Grid, OrbitControls, useBounds } from '@react-three/drei'
import { Canvas, type RootState } from '@react-three/fiber'
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { formatSize } from '../lib/format.ts'

export interface ViewerFile {
  url: string
  format: string
  name: string
  /** Stück-Nummer je Dreieck (vom Server), für "Stücke einfärben"; nur bei STL */
  piecesUrl?: string
}

const PIECE_COLORS = [
  '#c9b48a',
  '#6fa8dc',
  '#e06666',
  '#93c47d',
  '#8e7cc3',
  '#f6b26b',
  '#76a5af',
  '#c27ba0',
  '#ffd966',
  '#a2c4c9',
]

/** Färbt jedes Dreieck nach seinem Stück; Stück 0 (das größte) bleibt in der Grundfarbe */
async function colourPieces(object: THREE.Object3D, url: string): Promise<number> {
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new Error('Stücke konnten nicht geladen werden')
  const count = Number(res.headers.get('X-Pieces') ?? 0)
  const labels = new Uint16Array(await res.arrayBuffer())
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return
    const g = o.geometry as THREE.BufferGeometry
    const n = g.attributes.position?.count ?? 0
    if (n !== labels.length * 3) return
    const colors = new Float32Array(n * 3)
    const c = new THREE.Color()
    for (let t = 0; t < labels.length; t++) {
      c.set(PIECE_COLORS[(labels[t] ?? 0) % PIECE_COLORS.length] as string)
      for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (t * 3 + k) * 3)
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    o.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide })
  })
  return count
}

export interface ModelViewerHandle {
  /** Aktuelle Ansicht als PNG (ohne Raster), z. B. für Vorschaubilder */
  capture: () => Promise<Blob | null>
}

const COLORS = ['#b9b4a9', '#c9b48a', '#a9b4b9', '#b9a9a4', '#a4b9a9', '#b4a9b9']

/** Lädt eine Datei und gibt ein three.js-Objekt in "Y oben"-Ausrichtung zurück (wie three.js es erwartet). */
async function loadObject(file: ViewerFile, material: THREE.Material): Promise<THREE.Object3D> {
  if (file.format === 'stl') {
    const geometry = await new STLLoader().loadAsync(file.url)
    // Viele Programme schreiben keine (oder falsche) Normalen in STL-Dateien; ohne sie wäre alles schwarz.
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, material)
    mesh.rotation.x = -Math.PI / 2 // STL ist "Z oben"
    return mesh
  }
  if (file.format === 'obj') {
    const group = await new OBJLoader().loadAsync(file.url)
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.material = material
        o.geometry.computeVertexNormals()
      }
    })
    return group
  }
  if (file.format === '3mf') {
    const group = await new ThreeMFLoader().loadAsync(file.url) // der Loader dreht schon auf "Y oben"
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = material
    })
    return group
  }
  throw new Error(`${file.name}: Format .${file.format} kann nicht angezeigt werden`)
}

/** Stellt die Teile nebeneinander auf den Boden (y = 0) */
function layout(objects: THREE.Object3D[]): THREE.Box3 {
  let x = 0
  const all = new THREE.Box3()
  for (const object of objects) {
    const holder = new THREE.Group()
    holder.add(object)
    holder.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(holder)
    const size = box.getSize(new THREE.Vector3())
    object.position.add(new THREE.Vector3(x - box.min.x, -box.min.y, -(box.min.z + box.max.z) / 2))
    x += size.x + Math.max(2, size.x * 0.15)
    object.updateMatrixWorld(true)
    all.union(new THREE.Box3().setFromObject(object))
  }
  return all
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; objects: THREE.Object3D[]; box: THREE.Box3 }

function useObjects(files: ViewerFile[], wireframe: boolean): LoadState {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const materials = useMemo(
    () =>
      COLORS.map(
        (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide }),
      ),
    [],
  )
  const key = files.map((f) => f.url).join('|')

  useEffect(() => {
    for (const m of materials) m.wireframe = wireframe
  }, [materials, wireframe])

  // biome-ignore lint/correctness/useExhaustiveDependencies: key fasst die Dateiliste zusammen
  useEffect(() => {
    let cancelled = false
    const loaded: THREE.Object3D[] = []
    setState({ status: 'loading' })
    ;(async () => {
      try {
        for (const [i, file] of files.entries()) {
          const material = materials[i % materials.length] as THREE.Material
          loaded.push(await loadObject(file, material))
          if (cancelled) return
        }
        setState({ status: 'ready', objects: loaded, box: layout(loaded) })
      } catch (error) {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    })()
    return () => {
      cancelled = true
      // Grafikspeicher freigeben: Modelle können hunderte MB groß sein
      for (const object of loaded) {
        object.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose()
        })
      }
    }
  }, [key])

  useEffect(
    () => () => {
      for (const m of materials) m.dispose()
    },
    [materials],
  )
  return state
}

function FitButton() {
  const bounds = useBounds()
  useEffect(() => {
    const handler = () => bounds.refresh().clip().fit()
    window.addEventListener('3dino:fit', handler)
    return () => window.removeEventListener('3dino:fit', handler)
  }, [bounds])
  return null
}

export function ModelViewer({
  files,
  ref,
  height = 520,
  onReady,
}: {
  files: ViewerFile[]
  ref?: Ref<ModelViewerHandle>
  height?: number | string
  /** wird aufgerufen, sobald die Modelle geladen sind und die Kamera ausgerichtet ist */
  onReady?: () => void
}) {
  const [wireframe, setWireframe] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [pieces, setPieces] = useState<number | null>(null)
  const state = useObjects(files, wireframe)
  const piecesUrl = files.length === 1 ? files[0]?.piecesUrl : undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: beim Wechsel der Dateien zurücksetzen
  useEffect(() => setPieces(null), [files.map((f) => f.url).join('|')])
  const showPieces = async () => {
    if (state.status !== 'ready' || !piecesUrl) return
    try {
      setPieces(await colourPieces(state.objects[0] as THREE.Object3D, piecesUrl))
      three.current?.invalidate()
    } catch {
      setPieces(-1)
    }
  }
  const onReadyRef = useRef(onReady)
  onReadyRef.current = onReady
  useEffect(() => {
    if (state.status !== 'ready') return
    // kurz warten, bis <Bounds> die Kamera fertig ausgerichtet hat
    const timer = setTimeout(() => onReadyRef.current?.(), 900)
    return () => clearTimeout(timer)
  }, [state.status])
  const three = useRef<RootState | null>(null)
  const grid = useRef<THREE.Mesh>(null)

  useImperativeHandle(ref, () => ({
    capture: () =>
      new Promise((resolve) => {
        const r = three.current
        if (!r || state.status !== 'ready') return resolve(null)
        const gridWasVisible = grid.current?.visible ?? false
        if (grid.current) grid.current.visible = false
        r.gl.render(r.scene, r.camera)
        r.gl.domElement.toBlob((blob) => {
          if (grid.current) grid.current.visible = gridWasVisible
          r.invalidate()
          resolve(blob)
        }, 'image/png')
      }),
  }))

  const size = state.status === 'ready' ? state.box.getSize(new THREE.Vector3()) : null
  const cell = size ? ([1, 5, 10, 25, 50, 100].find((s) => Math.max(size.x, size.z) / s < 14) ?? 200) : 10

  return (
    <Box
      pos="relative"
      h={height}
      bg="#0a0c0f"
      style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--mantine-color-dark-4)' }}
    >
      {state.status === 'loading' && (
        <Center pos="absolute" inset={0} style={{ zIndex: 1 }}>
          <Loader />
        </Center>
      )}
      {state.status === 'error' && (
        <Center pos="absolute" inset={0} p="md" style={{ zIndex: 1 }}>
          <Alert color="red">{state.message}</Alert>
        </Center>
      )}
      <Canvas
        camera={{ fov: 30, position: [150, 120, 200], near: 0.1, far: 100_000 }}
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        frameloop="demand"
        onCreated={(r) => {
          three.current = r
        }}
      >
        <color attach="background" args={['#0a0c0f']} />
        <hemisphereLight args={['#ffffff', '#30343c', 1.5]} />
        <directionalLight position={[2, 4, 3]} intensity={2.2} />
        <directionalLight position={[-3, 1, -3]} intensity={0.9} color="#bcd0ff" />
        {state.status === 'ready' && (
          <Bounds fit clip observe margin={1.15}>
            <FitButton />
            {state.objects.map((o) => (
              <primitive key={o.uuid} object={o} />
            ))}
          </Bounds>
        )}
        {state.status === 'ready' && size && (
          <Grid
            ref={grid}
            visible={showGrid}
            position={[(state.box.min.x + state.box.max.x) / 2, 0, 0]}
            args={[Math.max(size.x, size.z) * 3, Math.max(size.x, size.z) * 3]}
            cellSize={cell}
            sectionSize={cell * 10}
            cellColor="#2a3039"
            sectionColor="#3a414c"
            fadeDistance={Math.max(size.x, size.z) * 4}
          />
        )}
        <OrbitControls makeDefault />
      </Canvas>
      {state.status === 'ready' && size && (
        <>
          <Badge pos="absolute" top={10} right={10} variant="default" tt="none">
            {formatSize({ x: size.x, y: size.z, z: size.y })}
          </Badge>
          <Group pos="absolute" bottom={10} left={10} gap={6}>
            <Button size="compact-sm" variant="default" onClick={() => window.dispatchEvent(new Event('3dino:fit'))}>
              Ansicht zurücksetzen
            </Button>
            <Button size="compact-sm" variant={wireframe ? 'light' : 'default'} onClick={() => setWireframe((w) => !w)}>
              Drahtgitter
            </Button>
            <Button size="compact-sm" variant={showGrid ? 'light' : 'default'} onClick={() => setShowGrid((g) => !g)}>
              Raster {cell} mm
            </Button>
            {piecesUrl && files[0]?.format === 'stl' && (
              <Button
                size="compact-sm"
                variant={pieces ? 'light' : 'default'}
                onClick={showPieces}
                disabled={pieces !== null}
              >
                {pieces === null ? 'Stücke einfärben' : pieces < 0 ? 'Stücke: nicht möglich' : `${pieces} Stücke`}
              </Button>
            )}
          </Group>
        </>
      )}
      {files.length === 0 && (
        <Center pos="absolute" inset={0}>
          <Text c="dimmed">Keine 3D-Datei zum Anzeigen.</Text>
        </Center>
      )}
    </Box>
  )
}
