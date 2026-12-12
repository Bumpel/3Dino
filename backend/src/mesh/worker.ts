/** Worker-Thread: bekommt { id, data, job } und schickt das Ergebnis von runJob zurück. */
import { parentPort } from 'node:worker_threads'
import { type MeshJob, runJob } from './jobs.ts'

parentPort?.on('message', async (msg: { id: number; data: ArrayBuffer; job: MeshJob }) => {
  try {
    const result = await runJob(Buffer.from(msg.data), msg.job)
    parentPort?.postMessage({ id: msg.id, result })
  } catch (error) {
    parentPort?.postMessage({ id: msg.id, error: error instanceof Error ? error.message : String(error) })
  }
})
