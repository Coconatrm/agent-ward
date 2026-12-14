import { readdir, unlink } from 'node:fs/promises'
import path from 'node:path'

export async function removeJsonFixtures(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) await unlink(path.join(dir, entry.name))
  }
}
