/**
 * Kleiner Pool von Worker-Threads. Jede Aufgabe bekommt den Dateiinhalt (wird übertragen, nicht kopiert)
 * und liefert ein Ergebnis (jobs.ts). Rendern ist reine Rechenarbeit; im Hauptthread würde es den Server lahmlegen.
 */
import { availableParallelism } from 'node:os'
import { Worker } from 'node:worker_threads'
import type { MeshJob, MeshJobResult } from './jobs.ts'
import type { ProcessResult } from './process.ts'
import type { Socket } from './sockets.ts'

interface Pending {
  resolve: (r: MeshJobResult) => void
  reject: (e: Error) => void
}

/** Uint8Array aus dem Worker wieder als Buffer (ohne Kopie) */
const asBuffer = (u: Uint8Array | null | undefined) => (u ? Buffer.from(u.buffer, u.byteOffset, u.byteLength) : null)

export class MeshPool {
  private readonly workers: Worker[] = []
  private readonly idle: Worker[] = []
  private readonly queue: { data: Buffer; job: MeshJob; pending: Pending }[] = []
  private readonly busy = new Map<Worker, Pending>()
  private nextId = 1

  constructor(size = Math.max(1, Math.min(4, availableParallelism() - 1))) {
    for (let i = 0; i < size; i++) this.release(this.spawn())
  }

  private spawn(): Worker {
    const w = new Worker(new URL('./worker.ts', import.meta.url))
    w.on('message', (msg: { result?: MeshJobResult; error?: string }) => {
      const p = this.busy.get(w)
      this.busy.delete(w)
      if (msg.result) p?.resolve(msg.result)
      else p?.reject(new Error(msg.error ?? 'Worker-Fehler'))
      this.release(w)
    })
    w.on('error', (error) => {
      // Ein abgestürzter Worker (z. B. zu wenig Speicher) wird ersetzt, die Aufgabe scheitert
      this.busy.get(w)?.reject(error)
      this.busy.delete(w)
      this.workers.splice(this.workers.indexOf(w), 1)
      this.release(this.spawn())
    })
    this.workers.push(w)
    return w
  }

  private release(w: Worker): void {
    const job = this.queue.shift()
    if (!job) {
      w.unref() // ein wartender Worker soll das Beenden des Programms nicht aufhalten
      this.idle.push(w)
      return
    }
    w.ref()
    this.busy.set(w, job.pending)
    const ab = job.data.buffer.slice(job.data.byteOffset, job.data.byteOffset + job.data.byteLength) as ArrayBuffer
    w.postMessage({ id: this.nextId++, data: ab, job: job.job }, [ab])
  }

  exec(data: Buffer, job: MeshJob): Promise<MeshJobResult> {
    return new Promise((resolve, reject) => {
      this.queue.push({ data, job, pending: { resolve, reject } })
      const w = this.idle.pop()
      if (w) this.release(w)
    })
  }

  /** Vollständige Auswertung einer Datei */
  async run(data: Buffer, format: string): Promise<ProcessResult> {
    const r = await this.exec(data, { op: 'process', format })
    if (r.op !== 'process') throw new Error('Falsche Antwort vom Worker')
    const x = r.result
    return { ...x, thumbPng: asBuffer(x.thumbPng), sheetPng: asBuffer(x.sheetPng), viewStl: asBuffer(x.viewStl) }
  }

  /** Eine STL erzeugen: vereinfacht (lite), skaliert (stl) oder mit Matrix gebacken (bake) */
  async stl(data: Buffer, job: Extract<MeshJob, { op: 'lite' | 'stl' | 'bake' }>): Promise<Buffer> {
    const r = await this.exec(data, job)
    if (r.op !== 'stl') throw new Error('Falsche Antwort vom Worker')
    return asBuffer(r.stl) as Buffer
  }

  async sockets(data: Buffer, format: string): Promise<Socket[]> {
    const r = await this.exec(data, { op: 'sockets', format })
    if (r.op !== 'sockets') throw new Error('Falsche Antwort vom Worker')
    return r.sockets
  }

  async pieces(data: Buffer, format: string): Promise<{ labels: Uint16Array; count: number }> {
    const r = await this.exec(data, { op: 'pieces', format })
    if (r.op !== 'pieces') throw new Error('Falsche Antwort vom Worker')
    return { labels: r.labels, count: r.count }
  }

  async close(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()))
  }
}
