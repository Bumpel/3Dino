/**
 * Alle Serverdaten als TanStack-Query-Hooks. Komponenten rufen nur diese Hooks auf, nie fetch direkt.
 * Nach Änderungen werden die betroffenen Abfragen ungültig gemacht (invalidateQueries) und neu geladen.
 */
import type {
  DocumentItem,
  DocumentUpdate,
  GroupMember,
  ImportResult,
  LookupResult,
  ModelDetail,
  ModelFacets,
  ModelList,
  ModelListQuery,
  ModelUpdate,
  PasswordChange,
  PriceHistoryEntry,
  PriceRunDetail,
  PriceRunSummary,
  PriceStatus,
  ProfileUpdate,
  UploadResult,
  User,
  UserCreate,
  UserUpdate,
  WishItem,
  WishItemInput,
  WishItemUpdate,
  Wishlist,
} from '@3dino/shared'
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from './client.ts'

// ── Anmeldung und Profil ──────────────────────────────────────────────────────────────────────

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<{ user: User }>('/api/auth/me').then((r) => r.user),
    retry: false,
  })

export function useLogin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: { username: string; password: string }) => api.post<{ user: User }>('/api/auth/login', data),
    onSuccess: (r) => {
      qc.clear()
      qc.setQueryData(['me'], r.user)
    },
  })
}

export function useLogout() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/api/auth/logout'),
    onSettled: () => {
      qc.clear()
      qc.setQueryData(['me'], null)
    },
  })
}

export function useUpdateProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: ProfileUpdate) => api.patch<{ user: User }>('/api/auth/me', data),
    onSuccess: (r) => qc.setQueryData(['me'], r.user),
  })
}

export const useChangePassword = () =>
  useMutation({ mutationFn: (data: PasswordChange) => api.post('/api/auth/password', data) })

// ── Benutzer und Gruppe ───────────────────────────────────────────────────────────────────────

export const useUsers = () =>
  useQuery({ queryKey: ['users'], queryFn: () => api.get<{ users: User[] }>('/api/users').then((r) => r.users) })
export const useGroup = () =>
  useQuery({
    queryKey: ['group'],
    queryFn: () => api.get<{ members: GroupMember[] }>('/api/group').then((r) => r.members),
  })

function useUserMutation<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }) })
}
export const useCreateUser = () => useUserMutation((data: UserCreate) => api.post('/api/users', data))
export const useUpdateUser = () =>
  useUserMutation(({ id, ...data }: UserUpdate & { id: number }) => api.patch(`/api/users/${id}`, data))
export const useResetPassword = () =>
  useUserMutation(({ id, password }: { id: number; password: string }) =>
    api.post(`/api/users/${id}/password`, { password }),
  )

// ── Modelle ───────────────────────────────────────────────────────────────────────────────────

/** Modellliste seitenweise ("Mehr laden"): jede Seite holt `limit` Einträge ab dem nächsten offset. */
export function useModels(params: Omit<ModelListQuery, 'offset'>) {
  const base = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => [k, String(v)])
  return useInfiniteQuery({
    queryKey: ['models', params],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.get<ModelList>(`/api/models?${new URLSearchParams([...base, ['offset', String(pageParam)]])}`),
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.items.length, 0)
      return loaded < last.total ? loaded : undefined
    },
    placeholderData: keepPreviousData,
  })
}
export const useModelFacets = () =>
  useQuery({ queryKey: ['facets'], queryFn: () => api.get<ModelFacets>('/api/models/facets') })
export const useModel = (id: number) =>
  useQuery({
    queryKey: ['model', id],
    queryFn: () => api.get<{ model: ModelDetail }>(`/api/models/${id}`).then((r) => r.model),
    // solange Dateien ausgewertet werden, regelmäßig nachsehen
    refetchInterval: (q) => (q.state.data?.pendingCount ? 3000 : false),
  })

export function useModelMutations(id: number) {
  const qc = useQueryClient()
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['model', id] })
    qc.invalidateQueries({ queryKey: ['models'] })
    qc.invalidateQueries({ queryKey: ['facets'] })
  }
  return {
    update: useMutation({
      mutationFn: (data: ModelUpdate) => api.patch(`/api/models/${id}`, data),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: () => api.del(`/api/models/${id}`), onSuccess: refresh }),
    removeFile: useMutation({
      mutationFn: (fileId: number) => api.del(`/api/models/${id}/files/${fileId}`),
      onSuccess: refresh,
    }),
    setThumbnail: useMutation({
      mutationFn: (blob: Blob) => api.put(`/api/models/${id}/thumbnail`, blob),
      onSuccess: refresh,
    }),
    removeThumbnail: useMutation({ mutationFn: () => api.del(`/api/models/${id}/thumbnail`), onSuccess: refresh }),
    refresh,
  }
}
export type { UploadResult }

// ── Dokumente ─────────────────────────────────────────────────────────────────────────────────

export const useDocuments = () =>
  useQuery({
    queryKey: ['documents'],
    queryFn: () => api.get<{ documents: DocumentItem[] }>('/api/documents').then((r) => r.documents),
  })

export function useDocumentMutations() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: ['documents'] })
  return {
    update: useMutation({
      mutationFn: ({ id, ...data }: DocumentUpdate & { id: number }) => api.patch(`/api/documents/${id}`, data),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/documents/${id}`), onSuccess: refresh }),
    refresh,
  }
}

// ── Wunschliste und Preise ────────────────────────────────────────────────────────────────────

export const useWishlist = (who: string) =>
  useQuery({ queryKey: ['wishlist', who], queryFn: () => api.get<Wishlist>(`/api/wishlists/${who}`) })

export const useHistory = (itemId: number | null) =>
  useQuery({
    queryKey: ['history', itemId],
    queryFn: () =>
      api.get<{ history: PriceHistoryEntry[] }>(`/api/wishlist/items/${itemId}/history`).then((r) => r.history),
    enabled: itemId !== null,
  })

export function useWishMutations() {
  const qc = useQueryClient()
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['wishlist'] })
    qc.invalidateQueries({ queryKey: ['group'] })
  }
  return {
    create: useMutation({
      mutationFn: (data: WishItemInput) => api.post<{ item: WishItem }>('/api/wishlist/items', data),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({ id, ...data }: WishItemUpdate & { id: number }) =>
        api.patch<{ item: WishItem }>(`/api/wishlist/items/${id}`, data),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: (id: number) => api.del(`/api/wishlist/items/${id}`), onSuccess: refresh }),
    check: useMutation({
      mutationFn: (id: number) => api.post<{ log: string[]; item: WishItem }>(`/api/wishlist/items/${id}/check`),
      onSuccess: refresh,
    }),
    checkAll: useMutation({
      mutationFn: () => api.post('/api/wishlist/check'),
      onSuccess: () => qc.invalidateQueries({ queryKey: ['price-status'] }),
    }),
    importItems: useMutation({
      mutationFn: (data: { items: unknown[]; replace: boolean }) =>
        api.post<ImportResult>('/api/wishlist/import', data),
      onSuccess: refresh,
    }),
    refresh,
  }
}

export const lookupUrl = (url: string) => api.post<LookupResult>('/api/wishlist/lookup', { url })

/** Status der Preisprüfung. Fragt alle 1,5 s nach, solange eine Prüfung läuft, sonst nicht. */
export function usePriceStatus() {
  return useQuery({
    queryKey: ['price-status'],
    queryFn: () => api.get<PriceStatus>('/api/prices/status'),
    refetchInterval: (q) => (q.state.data?.running ? 1500 : false),
  })
}

export const usePriceRuns = () =>
  useQuery({
    queryKey: ['price-runs'],
    queryFn: () => api.get<{ runs: PriceRunSummary[] }>('/api/admin/price-runs').then((r) => r.runs),
  })
export const usePriceRun = (id: number | null) =>
  useQuery({
    queryKey: ['price-run', id],
    queryFn: () => api.get<{ run: PriceRunDetail }>(`/api/admin/price-runs/${id}`).then((r) => r.run),
    enabled: id !== null,
  })
export function useStartPriceCheck() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.post('/api/admin/price-check'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['price-status'] }),
  })
}
