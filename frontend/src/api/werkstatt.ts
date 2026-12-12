/**
 * Hooks für die Funktionen aus der Desktop-App: Katalog (Teile), Markierungen, Druckliste, Listen, Log, Fotos,
 * Rezepte, Armeelisten, Gesucht, Armee, Einstellungen, Meldungen, Baukasten und Verwaltung.
 */
import type {
  ArmyRow,
  FlagEntry,
  FlagInput,
  ListDetail,
  ListSave,
  ListSummary,
  LogInput,
  Mark,
  MarkInput,
  PartDetail,
  PartList,
  PartListQuery,
  PartSummary,
  PartUpdate,
  Photo,
  PrintLogEntry,
  Recipe,
  RecipeInput,
  Roster,
  RosterInput,
  Socket,
  Suggestion,
  Wanted,
} from '@3dino/shared'
import {
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { pushUndo } from '../lib/undo.ts'
import { api } from './client.ts'

export const queryString = (params: object) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '' && v !== null)
      .map(([k, v]) => [k, String(v)]),
  ).toString()

/** Nach Änderungen an Teilen: alles neu laden, was Teile zeigt */
export function refreshParts(qc: QueryClient) {
  for (const key of ['parts', 'part', 'model', 'models', 'facets', 'printlist', 'list', 'army', 'rosters']) {
    qc.invalidateQueries({ queryKey: [key] })
  }
}

// ── Katalog ──────────────────────────────────────────────────────────────────────────────────

export function useParts(params: Omit<PartListQuery, 'offset'>) {
  return useInfiniteQuery({
    queryKey: ['parts', params],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.get<PartList>(`/api/parts?${queryString({ ...params, offset: pageParam })}`),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0)
      return loaded < last.total ? loaded : undefined
    },
    placeholderData: keepPreviousData,
  })
}

export const partIds = (params: object) =>
  api.get<{ ids: number[] }>(`/api/parts/ids?${queryString(params)}`).then((r) => r.ids)

export const usePart = (id: number) =>
  useQuery({
    queryKey: ['part', id],
    queryFn: () => api.get<{ part: PartDetail }>(`/api/parts/${id}`).then((r) => r.part),
    // solange die Auswertung läuft, regelmäßig nachsehen
    refetchInterval: (q) => (q.state.data?.renderState === 'pending' ? 3000 : false),
  })

export function usePartMutations(id: number) {
  const qc = useQueryClient()
  const done = () => refreshParts(qc)
  return {
    update: useMutation({
      mutationFn: (data: PartUpdate) => api.patch<{ part: PartDetail }>(`/api/parts/${id}`, data),
      onSuccess: done,
    }),
    reset: useMutation({ mutationFn: () => api.post(`/api/parts/${id}/reset`), onSuccess: done }),
    reprocess: useMutation({ mutationFn: () => api.post(`/api/parts/${id}/reprocess`), onSuccess: done }),
    flag: useMutation({ mutationFn: (data: FlagInput) => api.post(`/api/parts/${id}/flag`, data), onSuccess: done }),
    unflag: useMutation({ mutationFn: () => api.del(`/api/parts/${id}/flag`), onSuccess: done }),
    scale: useMutation({
      mutationFn: (items: { fileId: number; factor: number }[]) => api.putJson('/api/scale', { items }),
      onSuccess: done,
    }),
  }
}

// ── Markierungen (mit Rückgängig) ───────────────────────────────────────────────────────────

const EMPTY: Mark = { favourite: false, printed: false, painted: false, qty: 0, note: null }

/**
 * Was Rückgängig zurückschreibt: nur die Felder, die die Aktion geändert hat (und was davon abhing).
 * So bleibt z. B. ein „gedruckt“ aus dem Druck-Log erhalten, wenn man danach „bemalt“ zurücknimmt.
 */
export function undoChange(before: Mark, change: Omit<MarkInput, 'fileId'>): Omit<MarkInput, 'fileId'> {
  const keys = Object.keys(change) as (keyof Mark)[]
  const restore: Record<string, unknown> = Object.fromEntries(keys.map((k) => [k, before[k]]))
  // "nicht gedruckt" bzw. Menge 0 hat auch Menge und "bemalt" gelöscht: die kommen zurück
  if (change.printed === false || change.qty === 0)
    Object.assign(restore, { printed: before.printed, qty: before.qty, painted: before.painted })
  // "bemalt" hat "gedruckt" mitgesetzt, wenn es vorher nicht gedruckt war
  if (change.painted === true && !before.printed) restore.printed = false
  // "gedruckt" an: Menge zurück (0 = nicht gedruckt)
  if (change.printed === true) restore.qty = before.qty
  return restore as Omit<MarkInput, 'fileId'>
}

export function useSetMark() {
  const qc = useQueryClient()
  const send = (data: MarkInput) => api.putJson<{ mark: Mark | null }>('/api/marks', data)
  return useMutation({
    mutationFn: async ({
      part,
      change,
    }: {
      part: Pick<PartSummary, 'id' | 'title' | 'mark'>
      change: Omit<MarkInput, 'fileId'>
    }) => {
      const before = part.mark ?? EMPTY
      const r = await send({ fileId: part.id, ...change })
      pushUndo({
        label: `Markierung von ${part.title}`,
        undo: () => send({ fileId: part.id, ...undoChange(before, change) }).then(() => refreshParts(qc)),
        redo: () => send({ fileId: part.id, ...change }).then(() => refreshParts(qc)),
      })
      return r
    },
    onSuccess: () => refreshParts(qc),
  })
}

// ── Druckliste ──────────────────────────────────────────────────────────────────────────────

export const usePrintList = () =>
  useQuery({
    queryKey: ['printlist'],
    queryFn: () => api.get<{ items: PartSummary[] }>('/api/printlist').then((r) => r.items),
  })

export function usePrintListMutations() {
  const qc = useQueryClient()
  const add = (fileIds: number[]) => api.post<{ added: number }>('/api/printlist', { fileIds })
  const remove = (fileIds: number[]) => api.post('/api/printlist/remove', { fileIds })
  const done = () => refreshParts(qc)
  return {
    add: useMutation({
      mutationFn: async (fileIds: number[]) => {
        const r = await add(fileIds)
        pushUndo({
          label: 'Zur Druckliste',
          undo: () => remove(fileIds).then(done),
          redo: () => add(fileIds).then(done),
        })
        return r
      },
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: async (fileIds: number[]) => {
        await remove(fileIds)
        pushUndo({
          label: 'Aus der Druckliste',
          undo: () => add(fileIds).then(done),
          redo: () => remove(fileIds).then(done),
        })
      },
      onSuccess: done,
    }),
    clear: useMutation({
      mutationFn: async (all: number[]) => {
        await api.del('/api/printlist')
        pushUndo({
          label: 'Druckliste geleert',
          undo: () => add(all).then(done),
          redo: () => api.del('/api/printlist').then(done),
        })
      },
      onSuccess: done,
    }),
  }
}

// ── Listen ──────────────────────────────────────────────────────────────────────────────────

export const useLists = () =>
  useQuery({ queryKey: ['lists'], queryFn: () => api.get<{ lists: ListSummary[] }>('/api/lists').then((r) => r.lists) })
export const useList = (id: number | null) =>
  useQuery({
    queryKey: ['list', id],
    queryFn: () => api.get<{ list: ListDetail }>(`/api/lists/${id}`).then((r) => r.list),
    enabled: id !== null,
  })
export function useListMutations() {
  const qc = useQueryClient()
  const done = () => {
    qc.invalidateQueries({ queryKey: ['lists'] })
    qc.invalidateQueries({ queryKey: ['list'] })
  }
  return {
    save: useMutation({
      mutationFn: (data: ListSave) => api.post<{ id: number }>('/api/lists', data),
      onSuccess: done,
    }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: number; name: string }) => api.patch(`/api/lists/${id}`, { name }),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/lists/${id}`), onSuccess: done }),
  }
}

// ── Druck-Log ───────────────────────────────────────────────────────────────────────────────

export const useLog = (open = false) =>
  useQuery({
    queryKey: ['log', open],
    queryFn: () => api.get<{ entries: PrintLogEntry[] }>(`/api/log${open ? '?open=1' : ''}`).then((r) => r.entries),
  })
export function useLogMutations() {
  const qc = useQueryClient()
  const done = () => {
    qc.invalidateQueries({ queryKey: ['log'] })
    refreshParts(qc)
  }
  return {
    add: useMutation({
      mutationFn: (data: LogInput) => api.post<{ added: number }>('/api/log', data),
      onSuccess: done,
    }),
    fixed: useMutation({ mutationFn: (id: number) => api.post(`/api/log/${id}/fixed`), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/log/${id}`), onSuccess: done }),
  }
}

// ── Fotos ───────────────────────────────────────────────────────────────────────────────────

export const usePhotos = (mine = false) =>
  useQuery({
    queryKey: ['photos', mine],
    queryFn: () => api.get<{ photos: Photo[] }>(`/api/photos${mine ? '?mine=1' : ''}`).then((r) => r.photos),
  })
export function usePhotoMutations() {
  const qc = useQueryClient()
  const done = () => {
    qc.invalidateQueries({ queryKey: ['photos'] })
    refreshParts(qc)
  }
  return {
    add: useMutation({
      mutationFn: ({ fileId, blob }: { fileId: number; blob: Blob }) =>
        api.postBlob(`/api/parts/${fileId}/photos`, blob),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/photos/${id}`), onSuccess: done }),
  }
}

// ── Farbrezepte ─────────────────────────────────────────────────────────────────────────────

export const useRecipes = () =>
  useQuery({
    queryKey: ['recipes'],
    queryFn: () => api.get<{ recipes: Recipe[] }>('/api/recipes').then((r) => r.recipes),
  })
export function useRecipeMutations() {
  const qc = useQueryClient()
  const done = () => {
    qc.invalidateQueries({ queryKey: ['recipes'] })
    qc.invalidateQueries({ queryKey: ['part'] })
  }
  return {
    save: useMutation({
      mutationFn: ({ id, ...data }: RecipeInput & { id?: number }) =>
        id ? api.putJson<{ id: number }>(`/api/recipes/${id}`, data) : api.post<{ id: number }>('/api/recipes', data),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/recipes/${id}`), onSuccess: done }),
    link: useMutation({
      mutationFn: (data: { fileId: number; recipeId: number | null }) => api.putJson('/api/recipe-links', data),
      onSuccess: done,
    }),
  }
}

// ── Armeelisten, Gesucht, Armee ─────────────────────────────────────────────────────────────

export const useRosters = () =>
  useQuery({
    queryKey: ['rosters'],
    queryFn: () => api.get<{ rosters: Roster[] }>('/api/rosters').then((r) => r.rosters),
  })
export function useRosterMutations() {
  const qc = useQueryClient()
  const done = () => qc.invalidateQueries({ queryKey: ['rosters'] })
  return {
    save: useMutation({
      mutationFn: ({ id, ...data }: RosterInput & { id?: number }) =>
        id ? api.putJson<{ id: number }>(`/api/rosters/${id}`, data) : api.post<{ id: number }>('/api/rosters', data),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/rosters/${id}`), onSuccess: done }),
  }
}

export const useWanted = () =>
  useQuery({ queryKey: ['wanted'], queryFn: () => api.get<{ wanted: Wanted[] }>('/api/wanted').then((r) => r.wanted) })
export const useWantedBadge = () =>
  useQuery({
    queryKey: ['wanted-badge'],
    queryFn: () => api.get<{ count: number }>('/api/wanted/badge').then((r) => r.count),
    refetchInterval: 5 * 60_000,
  })
export function useWantedMutations() {
  const qc = useQueryClient()
  const done = () => {
    qc.invalidateQueries({ queryKey: ['wanted'] })
    qc.invalidateQueries({ queryKey: ['wanted-badge'] })
  }
  return {
    add: useMutation({
      mutationFn: (data: { name: string; note: string | null }) => api.post('/api/wanted', data),
      onSuccess: done,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/wanted/${id}`), onSuccess: done }),
    seen: useMutation({ mutationFn: () => api.post('/api/wanted/seen'), onSuccess: done }),
  }
}

export const useArmy = () =>
  useQuery({ queryKey: ['army'], queryFn: () => api.get<{ rows: ArmyRow[] }>('/api/army').then((r) => r.rows) })

// ── Einstellungen je Benutzer ───────────────────────────────────────────────────────────────

export const useSetting = <T>(key: string) =>
  useQuery({
    queryKey: ['setting', key],
    queryFn: () => api.get<{ value: T | null }>(`/api/settings/${key}`).then((r) => r.value),
    staleTime: Number.POSITIVE_INFINITY,
  })
export function useSaveSetting() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: unknown }) => api.putJson(`/api/settings/${key}`, { value }),
    onSuccess: (_r, v) => qc.setQueryData(['setting', v.key], v.value),
  })
}

// ── Meldungen (Admin) ───────────────────────────────────────────────────────────────────────

export const useFlags = (status: 'open' | 'all') =>
  useQuery({
    queryKey: ['flags', status],
    queryFn: () => api.get<{ flags: FlagEntry[] }>(`/api/flags?status=${status}`).then((r) => r.flags),
  })
export function useResolveFlag() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action }: { id: number; action: 'apply' | 'dismiss' }) => api.post(`/api/flags/${id}/${action}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['flags'] })
      refreshParts(qc)
    },
  })
}

// ── Baukasten ───────────────────────────────────────────────────────────────────────────────

export const useSimilar = (id: number, limit = 24) =>
  useQuery({
    queryKey: ['similar', id, limit],
    queryFn: () =>
      api
        .get<{ items: (PartSummary & { score: number })[] }>(`/api/parts/${id}/similar?limit=${limit}`)
        .then((r) => r.items),
  })
export const fetchSuggestions = (p: { part: string; other?: number; body?: number; legs?: number }) =>
  api.get<{ items: Suggestion[] }>(`/api/builder/suggest?${queryString(p)}`).then((r) => r.items)
export const fetchRandom = (p: { part?: string; faction?: string }) =>
  api.get<{ part: PartSummary | null }>(`/api/builder/random?${queryString(p)}`).then((r) => r.part)
export const fetchSquadPool = (models: number[]) =>
  api.get<{ items: PartSummary[] }>(`/api/builder/squad-pool?models=${models.join(',')}`).then((r) => r.items)
export const fetchSockets = (id: number) =>
  api.get<{ sockets: Socket[] }>(`/api/parts/${id}/sockets`).then((r) => r.sockets)
export const fetchParts = (params: object) => api.get<PartList>(`/api/parts?${queryString(params)}`)

// ── Verwaltung ──────────────────────────────────────────────────────────────────────────────

export interface LibraryInfo {
  configured: boolean
  libraryDir: string | null
  sevenZip: boolean
  status: {
    running: boolean
    startedAt: string | null
    finishedAt: string | null
    total: number
    done: number
    current: string | null
    added: number
    updated: number
    skipped: number
    copies: number
    errors: string[]
  }
  summary: {
    sources: number
    done: number
    copies: number
    empty: number
    errors: { path: string; error: string | null }[]
  }
}
export const useLibrary = () =>
  useQuery({
    queryKey: ['library'],
    queryFn: () => api.get<LibraryInfo>('/api/admin/library'),
    refetchInterval: (q) => (q.state.data?.status.running ? 1500 : false),
  })
export function useLibraryScan() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/api/admin/library/scan'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }),
  })
}
