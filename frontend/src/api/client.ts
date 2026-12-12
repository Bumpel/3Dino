import type { ApiErrorBody, ApiErrorDetail } from '@3dino/shared'

/** Ein Fehler vom Server, mit Status und Code aus dem einheitlichen Fehlerformat */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: ApiErrorDetail[]

  constructor(status: number, code: string, message: string, details: ApiErrorDetail[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

/** Wird aufgerufen, wenn der Server 401 meldet (Sitzung abgelaufen). Setzt die App beim Start. */
let onUnauthenticated: () => void = () => {}
export function setUnauthenticatedHandler(handler: () => void): void {
  onUnauthenticated = handler
}

function toApiError(status: number, body: unknown, fallback: string): ApiError {
  const error = (body as Partial<ApiErrorBody> | null)?.error
  if (error && typeof error.message === 'string') {
    return new ApiError(status, error.code ?? 'UNKNOWN', error.message, error.details ?? [])
  }
  return new ApiError(status, 'UNKNOWN', fallback)
}

/** Alle Serveranfragen laufen hierüber. Die Antwort wird über den Typparameter typisiert. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && typeof init.body === 'string') headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin' })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Der Server ist nicht erreichbar.')
  }
  const isJson = response.headers.get('Content-Type')?.includes('application/json')
  const body: unknown = isJson ? await response.json().catch(() => null) : null
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/login')) onUnauthenticated()
    throw toApiError(response.status, body, `Fehler ${response.status}`)
  }
  return body as T
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, data?: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(data ?? {}) }),
  patch: <T>(path: string, data: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(data) }),
  put: <T>(path: string, blob: Blob) =>
    request<T>(path, { method: 'PUT', body: blob, headers: { 'Content-Type': blob.type } }),
  putJson: <T>(path: string, data: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(data) }),
  postBlob: <T>(path: string, blob: Blob) =>
    request<T>(path, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type } }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
}

/**
 * Hochladen mit Fortschrittsanzeige. fetch kann (noch) keinen Upload-Fortschritt melden, XMLHttpRequest schon.
 * `onProgress` bekommt einen Wert von 0 bis 1.
 */
export function upload<T>(path: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', path)
    xhr.responseType = 'json'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as T)
      else {
        if (xhr.status === 401) onUnauthenticated()
        reject(toApiError(xhr.status, xhr.response, `Hochladen fehlgeschlagen (${xhr.status})`))
      }
    }
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK', 'Verbindung zum Server unterbrochen.'))
    xhr.send(form)
  })
}

/**
 * Lädt eine Datei, die der Server per POST erzeugt (z. B. ZIP-Export), und speichert sie im Browser.
 * Der Dateiname kommt aus dem Content-Disposition-Header.
 */
export async function downloadPost(path: string, data: unknown, fallbackName = 'export.zip'): Promise<void> {
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  } catch {
    throw new ApiError(0, 'NETWORK', 'Der Server ist nicht erreichbar.')
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    if (response.status === 401) onUnauthenticated()
    throw toApiError(response.status, body, `Fehler ${response.status}`)
  }
  const header = response.headers.get('Content-Disposition') ?? ''
  const name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(header)?.[1] ?? '') || fallbackName
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
