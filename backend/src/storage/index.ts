import type { Config } from '../config.ts'
import { LocalFileStorage } from './local.ts'
import type { FileStorage } from './types.ts'

export function createStorage(config: Config): FileStorage {
  return new LocalFileStorage(config.filesDir)
}

export type { FileStorage, SavedFile } from './types.ts'
