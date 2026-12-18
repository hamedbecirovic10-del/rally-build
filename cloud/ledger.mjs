import { LedgerCore, ledgerSchema } from '../service/ledger-core.mjs'

// SQLite bindings on Workers use ArrayBuffer. Copy only a view's own bytes,
// never the surrounding Buffer pool or the rest of a chunked upload.
function bind(value) {
  if (!ArrayBuffer.isView(value)) return value
  const { buffer, byteOffset, byteLength } = value
  return byteLength === buffer.byteLength ? buffer : buffer.slice(byteOffset, byteOffset + byteLength)
}

function decode(row) {
  for (const [field, value] of Object.entries(row)) {
    if (value instanceof ArrayBuffer) row[field] = Buffer.from(value)
  }
  return row
}

const partSize = 1024 * 1024

export class CloudLedger extends LedgerCore {
  #storage

  constructor(storage, key) {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/i.test(key))
      throw new Error('Ledger encryption requires a 32-byte hexadecimal secret.')
    super(Buffer.from(key, 'hex'))
    this.#storage = storage
    this.transaction(() => {
      storage.sql.exec(ledgerSchema)
      storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS upload_parts (
          room TEXT NOT NULL, id TEXT NOT NULL, part INTEGER NOT NULL,
          bytes BLOB NOT NULL, PRIMARY KEY (id, part)
        )`)
    })
  }
  // Durable Object storage is owned by the runtime.
  close() {}
  one(sql, ...values) {
    // .one() on a Workers cursor throws when no record exists.
    return this.rows(sql, ...values)[0]
  }
  rows(sql, ...values) {
    return this.#storage.sql
      .exec(sql, ...values.map(bind))
      .toArray()
      .map(decode)
  }
  run(sql, ...values) {
    this.#storage.sql.exec(sql, ...values.map(bind))
    // rowsWritten counts index updates too. Approvals depend on exactly one
    // affected table row, including INSERT OR IGNORE and conditional UPDATE.
    return this.#storage.sql.exec('SELECT changes() AS changes').one()
  }
  transaction(fn) {
    return this.#storage.transactionSync(fn)
  }

  // An attachment can exceed the Durable Object SQLite row limit.
  saveUpload(room, id, bytes) {
    this.transaction(() => {
      for (let offset = 0; offset < bytes.length || offset === 0; offset += partSize) {
        this.run(
          'INSERT INTO upload_parts VALUES(?,?,?,?)',
          room,
          id,
          offset / partSize,
          bytes.subarray(offset, offset + partSize),
        )
      }
    })
  }
  upload(room, id) {
    const parts = this.rows('SELECT bytes FROM upload_parts WHERE id=? AND room=? ORDER BY part', id, room)
    if (parts.length) return Buffer.concat(parts.map((p) => p.bytes))
  }
}
