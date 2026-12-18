import { check, hash } from './ledger-core.mjs'

// These preferences cannot authorize access. Every operation still resolves a
// current private connection at the provider under the signed-in member.
export function accountBook(db, apps) {
  const key = (person, id) => hash(JSON.stringify([person, id]))
  const audience = (person, id) => 'app-preferences:' + key(person, id)
  function preference(person, id) {
    const row = db.one(
      'SELECT data FROM app_preferences WHERE person=? AND fingerprint=?',
      person,
      key(person, id),
    )
    return row && db.open(audience(person, id), row.data)
  }
  function preferred(person, slug) {
    const row = db.one(
      'SELECT data,fingerprint FROM app_preferences WHERE person=? AND toolkit=? AND preferred=1',
      person,
      slug,
    )
    return row && db.open('app-preferences:' + row.fingerprint, row.data).id
  }
  function decorate(person, accounts) {
    const choices = new Map()
    return accounts.map((a) => {
      if (!choices.has(a.slug)) choices.set(a.slug, preferred(person, a.slug))
      const label = preference(person, a.id)?.label || a.label || a.name + ' · …' + a.id.slice(-6)
      return { ...a, identity: a.label, label, isDefault: choices.get(a.slug) === a.id }
    })
  }
  async function manage(person, body) {
    const update = ['rename', 'default'].includes(body.action)
    let result
    try {
      result = await apps.manage(person, update ? { action: 'connections' } : body)
    } catch {
      if (body.action === 'connect')
        check(
          false,
          'Composio could not open this connection. Retry or check the app’s authentication configuration in your Composio project.',
          502,
        )
      check(false, 'Unable to verify this app. Check your connection.', 502)
    }
    if (!result.configured || !result.accounts) {
      check(!update, 'Connect an account first.', 409)
      return result
    }
    if (update) {
      const selected = result.accounts.find((a) => a.id === body.accountId)
      check(selected, 'This account is no longer available.', 409)
      const { id, slug } = selected
      const previous = preference(person, id)
      const rename = body.action === 'rename'
      if (rename)
        check(
          typeof body.label === 'string' && body.label.trim().length <= 40 && !/\p{C}/u.test(body.label),
          'Use a name of up to 40 characters.',
          400,
        )
      const label = rename ? body.label.trim() : previous?.label
      if (label && rename)
        check(
          !decorate(person, result.accounts).some(
            (a) => a.slug === slug && a.id !== id && a.label.toLowerCase() === label.toLowerCase(),
          ),
          'That name is already in use for this app.',
          409,
        )
      const primary = !rename || preferred(person, slug) === id
      db.transaction(() => {
        if (primary)
          db.run('UPDATE app_preferences SET preferred=0 WHERE person=? AND toolkit=?', person, slug)
        db.run(
          'INSERT OR REPLACE INTO app_preferences VALUES(?,?,?,?,?)',
          person,
          key(person, id),
          slug,
          Number(primary),
          db.seal(audience(person, id), { id, label }),
        )
      })
    }
    if (result.disconnected) {
      const fingerprint = key(person, body.accountId)
      db.transaction(() => {
        db.run('DELETE FROM app_preferences WHERE person=? AND fingerprint=?', person, fingerprint)
        db.run(
          "UPDATE app_actions SET status='revoked' WHERE person=? AND fingerprint=? AND status IN ('pending','draft')",
          person,
          fingerprint,
        )
      })
    }
    db.syncCalendar(person, result.accounts)
    return { ...result, accounts: decorate(person, result.accounts) }
  }
  async function list(person, slug) {
    const result = await manage(person, { action: 'connections' })
    return result.accounts.filter((a) => a.slug === slug)
  }
  // A briefing must not update a shared plan or its calendar fingerprint.
  async function forContext(person) {
    const result = await apps.manage(person, { action: 'connections' })
    return decorate(person, result.accounts)
  }
  return { manage, preferred, list, key, forContext }
}
