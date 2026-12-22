// GET /api/admin/backup (auth, manager's ask 12 Nov): DATA_DIR as a zip, for the Owner of the legacy workspace only.
// DATA_DIR is not backed up by Embarko; this is how a real copy of the hosted data is taken (before a deploy, say).
// Each SQLite file is copied consistently with VACUUM INTO; every other file as it is. Stored, not compressed: no dependency.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { crc32 } from "node:zlib"
import { DatabaseSync } from "node:sqlite"
import { Hono } from "hono"
import { DATA_DIR, operator } from "./workspace"

type Entry = { name: string; data: Buffer }

/** Every file under DATA_DIR, databases copied consistently (their -wal and -shm are folded in and left out). */
export function snapshot(root = DATA_DIR): Entry[] {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "50agents-backup-"))
  const out: Entry[] = []
  try {
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name), name = path.relative(root, full).split(path.sep).join("/")
        if (e.isDirectory()) { walk(full); continue }
        if (!e.isFile() || /\.db-(wal|shm)$/.test(e.name)) continue
        if (e.name.endsWith(".db")) {
          const copy = path.join(tmp, `${out.length}.db`)
          const h = new DatabaseSync(full, { readOnly: true })
          try { h.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`) } finally { h.close() }
          out.push({ name, data: fs.readFileSync(copy) })
        } else out.push({ name, data: fs.readFileSync(full) })
      }
    }
    walk(root)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  return out
}

/** A plain zip (method 0, stored). */
export function zip(entries: Entry[]): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8"), crc = crc32(e.data) >>> 0, size = e.data.length
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8)
    local.writeUInt32LE(0, 10); local.writeUInt32LE(crc, 14); local.writeUInt32LE(size, 18); local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28)
    parts.push(local, name, e.data)
    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(0, 10)
    cen.writeUInt32LE(0, 12); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(size, 20); cen.writeUInt32LE(size, 24)
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42)
    central.push(cen, name)
    offset += 30 + name.length + size
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}

export const backup = new Hono().get("/backup", c => {
  if (!operator()) return c.json({ error: "Only whoever runs 50agents can take a backup." }, 403)
  const body = zip(snapshot())
  c.header("content-type", "application/zip")
  c.header("content-disposition", `attachment; filename="50agents-data-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.zip"`)
  c.header("cache-control", "no-store")
  return c.body(new Uint8Array(body))
})
