import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { LedgerCore, ledgerSchema } from './ledger-core.mjs'
export * from './ledger-core.mjs'

export class Ledger extends LedgerCore {
  #db
  constructor(directory) {
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, 'local.key')
    if (!existsSync(path)) writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
    super(readFileSync(path))
    this.#db = new DatabaseSync(join(directory, 'rally.db'))
    this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;')
    this.#db.exec(ledgerSchema)
  }
  close() {
    this.#db.close()
  }
  one(sql, ...values) {
    return this.#db.prepare(sql).get(...values)
  }
  rows(sql, ...values) {
    return this.#db.prepare(sql).all(...values)
  }
  run(sql, ...values) {
    return this.#db.prepare(sql).run(...values)
  }
  transaction(fn) {
    // A signup callback can redeem a member pass through join(), which also
    // owns a transaction. Keep its effects inside the outer signup.
    const nested = this.#db.isTransaction
    this.#db.exec(nested ? 'SAVEPOINT ledger_nested' : 'BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.#db.exec(nested ? 'RELEASE ledger_nested' : 'COMMIT')
      return value
    } catch (error) {
      this.#db.exec(nested ? 'ROLLBACK TO ledger_nested; RELEASE ledger_nested' : 'ROLLBACK')
      throw error
    }
  }
}
