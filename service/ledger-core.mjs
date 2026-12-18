import {
  randomUUID,
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
export const hash = (value) => createHash('sha256').update(value).digest('hex')
export const uid = () => randomUUID()
export function check(ok, message = 'Membership required', status = 403) {
  if (!ok) throw Object.assign(new Error(message), { publicStatus: status })
}
export function line(value, max = 200) {
  check(
    typeof value === 'string' && value.trim().length && value.length <= max && !value.includes('\0'),
    'Please check the text and length.',
    400,
  )
  return value.trim()
}
const day = 86400000

function displayName(value) {
  const name = line(value, 48)
  check(!/[\p{C}]/u.test(name), 'Invalid name.', 400)
  return name
}

function handle(value) {
  check(
    typeof value === 'string' && /^[a-zA-Z0-9_]{3,24}$/.test(value),
    'Use 3–24 letters, numbers or underscores for your username.',
    400,
  )
  check(value.toLowerCase() !== 'rally', 'The username Rally is reserved for the agent.', 400)
  return value
}

const taken = 'That username is already taken. Choose another.'

// The version token is specific to one viewing context. It never grants access by itself.
function photoUrl(scope, subject, version, room) {
  if (!version) return
  const params = new URLSearchParams({ scope })
  if (scope === 'profile') params.set('id', subject)
  if (room) params.set('room', room)
  params.set('v', hash(JSON.stringify([scope, subject, room, version])))
  return '/api/photo?' + params
}

function preview(body) {
  if (!body) return
  const { author, actor, text, time, bot, media } = JSON.parse(body)
  return {
    author,
    actor,
    text: Array.from(text || (media?.[0]?.voice ? 'Voice message' : ''))
      .slice(0, 100)
      .join(''),
    time,
    bot,
  }
}

export const ledgerSchema = `
      CREATE TABLE IF NOT EXISTS people(id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, salt TEXT, verifier BLOB);
      CREATE TABLE IF NOT EXISTS member_profiles(
        account TEXT PRIMARY KEY, username TEXT NOT NULL COLLATE NOCASE UNIQUE, bio TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO member_profiles(account,username)
        SELECT id,'member_' || lower(hex(randomblob(8))) FROM people
        WHERE NOT EXISTS (SELECT 1 FROM member_profiles WHERE account=people.id);
      CREATE TABLE IF NOT EXISTS tickets(proof TEXT PRIMARY KEY, person TEXT, until INTEGER);
      CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, name TEXT, avatar INTEGER, creator TEXT, agent TEXT UNIQUE, revision INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS app_preferences(person TEXT, fingerprint TEXT, toolkit TEXT, preferred INTEGER, data TEXT, PRIMARY KEY(person,fingerprint));
      CREATE UNIQUE INDEX IF NOT EXISTS preferred_account ON app_preferences(person,toolkit) WHERE preferred=1;
      CREATE TABLE IF NOT EXISTS app_actions(id TEXT PRIMARY KEY, room TEXT, person TEXT, fingerprint TEXT, revision TEXT,
        status TEXT, created INTEGER, expires INTEGER, data TEXT, onceKey TEXT UNIQUE);
      CREATE TABLE IF NOT EXISTS calendar_saves(target TEXT PRIMARY KEY, action TEXT UNIQUE);
      CREATE INDEX IF NOT EXISTS personal_actions ON app_actions(person,room,created DESC);
      UPDATE app_actions SET status='uncertain' WHERE status='sending';
      CREATE TABLE IF NOT EXISTS calendar_links(person TEXT PRIMARY KEY, fingerprint TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS roster(room TEXT, person TEXT, limits TEXT, share TEXT, PRIMARY KEY(room,person));
      CREATE TABLE IF NOT EXISTS passes(digest TEXT PRIMARY KEY, kind TEXT, room TEXT, issuedBy TEXT, expiry INTEGER);
      CREATE UNIQUE INDEX IF NOT EXISTS one_shared_pass ON passes(room) WHERE kind='shared';
      CREATE TABLE IF NOT EXISTS feeds(id TEXT PRIMARY KEY, platform TEXT, chat TEXT, room TEXT, title TEXT, history TEXT, UNIQUE(platform,chat));
      CREATE TABLE IF NOT EXISTS posts(seq INTEGER PRIMARY KEY, room TEXT, recipient TEXT, id TEXT UNIQUE, body TEXT, onceKey TEXT UNIQUE);
      CREATE INDEX IF NOT EXISTS room_stream ON posts(room,recipient,seq);
      CREATE INDEX IF NOT EXISTS public_previews ON posts(room,json_extract(body,'$.time') DESC,seq DESC) WHERE recipient='';
      CREATE TABLE IF NOT EXISTS photos(scope TEXT, subject TEXT, version TEXT, bytes BLOB NOT NULL, PRIMARY KEY(scope,subject));
      CREATE TABLE IF NOT EXISTS uploads(room TEXT, id TEXT PRIMARY KEY, bytes BLOB);
      CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY, room TEXT, kind TEXT, text TEXT, done INTEGER, source TEXT);
      CREATE INDEX IF NOT EXISTS artifact_source ON artifacts(room,json_extract(source,'$.id'));
      CREATE TABLE IF NOT EXISTS memory_cursor(room TEXT, recipient TEXT, through INTEGER, PRIMARY KEY(room,recipient));
      CREATE TABLE IF NOT EXISTS memory_cards(
        seq INTEGER PRIMARY KEY, room TEXT NOT NULL, recipient TEXT NOT NULL, at INTEGER, priority INTEGER, chars INTEGER, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS recent_cards ON memory_cards(room,recipient,at DESC,seq DESC);
      CREATE INDEX IF NOT EXISTS important_cards ON memory_cards(room,recipient,priority DESC,at DESC,seq DESC);
      CREATE TABLE IF NOT EXISTS memory_terms(
        room TEXT, recipient TEXT, term TEXT, seq INTEGER, PRIMARY KEY(room,recipient,term,seq)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY, room TEXT, revision INTEGER, detail TEXT);
      CREATE TABLE IF NOT EXISTS ballots(proposal TEXT, person TEXT, yes INTEGER, PRIMARY KEY(proposal,person));
      CREATE TABLE IF NOT EXISTS meetups(room TEXT PRIMARY KEY, version TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS meetup_revisions(room TEXT, person TEXT, version TEXT NOT NULL, PRIMARY KEY(room,person));
      CREATE TABLE IF NOT EXISTS logbook(room TEXT, at INTEGER, title TEXT, detail TEXT, image TEXT);
`

export class LedgerCore {
  #key
  constructor(key) {
    this.#key = key
  }
  saveUpload(room, id, bytes) {
    this.run('INSERT INTO uploads VALUES(?,?,?)', room, id, bytes)
  }
  upload(room, id) {
    const row = this.one('SELECT bytes FROM uploads WHERE room=? AND id=?', room, id)
    if (row) return Buffer.from(row.bytes)
  }
  memoryTerm(room, recipient, term) {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify(['memory', room, recipient, term]))
      .digest('base64url')
  }
  // Authenticate the recipient and room alongside each encrypted record.
  seal(audience, data) {
    const iv = randomBytes(12),
      enc = createCipheriv('aes-256-gcm', this.#key, iv)
    enc.setAAD(Buffer.from(audience))
    const bytes = Buffer.concat([enc.update(Buffer.from(JSON.stringify(data))), enc.final()])
    return Buffer.concat([iv, enc.getAuthTag(), bytes]).toString('base64')
  }
  open(audience, body) {
    const buf = Buffer.from(body, 'base64')
    const dec = createDecipheriv('aes-256-gcm', this.#key, buf.subarray(0, 12))
    dec.setAAD(Buffer.from(audience))
    dec.setAuthTag(buf.subarray(12, 28))
    return JSON.parse(Buffer.concat([dec.update(buf.subarray(28)), dec.final()]).toString())
  }
  async authenticate(body, signup, onSignup) {
    const email = line(body.email, 254).toLowerCase()
    const pass = body.password
    check(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        typeof pass === 'string' &&
        pass.length >= 8 &&
        pass.length <= 256,
      'Use a valid email and at least eight password characters.',
      400,
    )
    const existing = this.one('SELECT * FROM people WHERE email=?', email)
    const salt = existing?.salt || randomBytes(18).toString('hex')
    const key = await derive(pass, salt, 64)
    const id = signup ? uid() : existing?.id
    if (signup) {
      const name = displayName(body.name)
      const username =
        body.username === undefined || body.username === ''
          ? 'member_' + randomBytes(8).toString('hex')
          : handle(body.username)
      this.transaction(() => {
        check(
          this.run('INSERT OR IGNORE INTO people VALUES(?,?,?,?,?)', id, name, email, salt, key).changes,
          'This account exists. Sign in instead.',
          409,
        )
        check(
          this.run('INSERT OR IGNORE INTO member_profiles(account,username) VALUES(?,?)', id, username)
            .changes,
          taken,
          409,
        )
        if (onSignup) {
          const result = onSignup(id)
          if (typeof result?.then === 'function') throw Error('Signup callback must be synchronous.')
        }
      })
    } else check(existing && timingSafeEqual(existing.verifier, key), 'Email or password incorrect.', 401)
    const token = randomBytes(32).toString('base64url')
    this.run('DELETE FROM tickets WHERE until<?', Date.now())
    this.run('INSERT INTO tickets VALUES(?,?,?)', hash(token), id, Date.now() + 7 * day)
    return token
  }
  who(token) {
    return (
      this.one(
        `SELECT id,name,email,username,bio FROM tickets JOIN people ON person=id
          JOIN member_profiles ON account=people.id WHERE proof=? AND until>?`,
        hash(token),
        Date.now(),
      ) || null
    )
  }
  updateProfile(id, body) {
    const name = displayName(body.name)
    const username = handle(body.username)
    const bio = typeof body.bio === 'string' ? body.bio.replaceAll('\r\n', '\n') : body.bio
    if (bio !== undefined)
      check(
        // Allow line breaks and emoji joins, but reject other control and formatting characters.
        typeof bio === 'string' && bio.length <= 160 && !/\p{C}/u.test(bio.replace(/[\n\u200d]/g, '')),
        'Use up to 160 characters without control codes for your bio.',
        400,
      )
    return this.transaction(() => {
      check(
        this.run(
          'UPDATE OR IGNORE member_profiles SET username=?,bio=COALESCE(?,bio) WHERE account=?',
          username,
          bio?.trim() ?? null,
          id,
        ).changes,
        taken,
        409,
      )
      check(this.run('UPDATE people SET name=? WHERE id=?', name, id).changes, 'Please sign in again.', 401)
      return this.one(
        'SELECT name,username,bio FROM people JOIN member_profiles ON account=id WHERE id=?',
        id,
      )
    })
  }
  signOut(token) {
    this.run('DELETE FROM tickets WHERE proof=?', hash(token))
  }
  create(person, name) {
    const id = uid()
    const counts = [0, 0, 0, 0, 0, 0]
    for (const g of this.groups(person)) counts[g.avatar]++
    this.transaction(() => {
      this.run(
        'INSERT INTO rooms(id,name,avatar,creator,agent) VALUES(?,?,?,?,?)',
        id,
        line(name, 60),
        counts.indexOf(Math.min(...counts)),
        person,
        uid(),
      )
      this.run('INSERT INTO roster(room,person) VALUES(?,?)', id, person)
    })
    return id
  }
  groups(person) {
    // Refresh open member selectors on joins and profile edits even before a
    // group has meetups. Never include a private preference or invite here.
    return this.rows(
      `SELECT rooms.id,name,avatar,creator,photos.version,
       (SELECT json_group_array(json_array(p.id,p.name,mp.username))
        FROM roster r JOIN people p ON p.id=r.person
        JOIN member_profiles mp ON mp.account=p.id WHERE r.room=rooms.id) AS rosterState,
       (SELECT body FROM posts WHERE posts.room=rooms.id AND recipient=''
        ORDER BY json_extract(body,'$.time') DESC, seq DESC LIMIT 1) AS lastPost
       FROM rooms JOIN roster ON rooms.id=roster.room
       LEFT JOIN photos ON photos.scope='group' AND photos.subject=rooms.id
       WHERE person=? ORDER BY rooms.rowid DESC`,
      person,
    ).map(({ creator, version, lastPost, rosterState, ...g }) => ({
      ...g,
      rosterKey: hash(rosterState),
      admin: creator === person,
      photo: photoUrl('group', g.id, version, g.id),
      preview: preview(lastPost),
    }))
  }
  profilePhoto(person) {
    const row = this.one("SELECT version FROM photos WHERE scope='profile' AND subject=?", person)
    return photoUrl('profile', person, row?.version)
  }
  setPhoto(person, scope, room, bytes) {
    check(scope === 'profile' || scope === 'group', 'Unknown photo type.', 400)
    if (scope === 'group') this.require(person, room, true)
    const subject = scope === 'group' ? room : person
    if (bytes === null) {
      this.run('DELETE FROM photos WHERE scope=? AND subject=?', scope, subject)
      return null
    }
    const version = uid()
    this.run('INSERT OR REPLACE INTO photos VALUES(?,?,?,?)', scope, subject, version, bytes)
    return photoUrl(scope, subject, version, scope === 'group' ? room : undefined)
  }
  photo(person, params) {
    const scope = params.get('scope')
    const room = params.get('room') ?? undefined
    const subject = scope === 'profile' ? params.get('id') : room
    check(scope === 'profile' || scope === 'group', 'Unknown photo type.', 400)
    if (room !== undefined) {
      this.require(person, line(room, 60))
      if (scope === 'profile') this.require(line(subject, 60), room)
    } else check(scope === 'profile' && subject === person)
    const row = this.one('SELECT version, bytes FROM photos WHERE scope=? AND subject=?', scope, subject)
    check(
      row && photoUrl(scope, subject, row.version, room) === '/api/photo?' + params,
      'Photo unavailable.',
      404,
    )
    return row.bytes
  }
  require(person, room, admin = false) {
    const found = this.one(
      'SELECT r.* FROM rooms r JOIN roster m ON r.id=m.room WHERE r.id=? AND m.person=?',
      room,
      person,
    )
    check(found && (!admin || found.creator === person))
    return found
  }
  invalidateMeetups(room, person) {
    const updated = this.run('UPDATE meetups SET version=? WHERE room=?', uid(), room)
    if (person && updated.changes)
      this.run('INSERT OR REPLACE INTO meetup_revisions VALUES(?,?,?)', room, person, uid())
  }
  // The matcher needs public identities and scheduling inputs. Fetch the roster in
  // one read, keeping decrypted limits and per-person versions server-side.
  meetupMembers(room) {
    return this.rows(
      `SELECT p.id,p.name,mp.username,r.limits,v.version FROM roster r
       JOIN people p ON p.id=r.person
       JOIN member_profiles mp ON mp.account=p.id
       LEFT JOIN meetup_revisions v ON v.room=r.room AND v.person=r.person
       WHERE r.room=? ORDER BY r.rowid`,
      room,
    ).map(({ id, name, username, limits, version }) => ({
      id,
      name,
      username,
      version,
      limits: limits ? this.open(JSON.stringify(['limits', id, room]), limits) : {},
    }))
  }
  bump(room) {
    this.run('UPDATE rooms SET revision=revision+1 WHERE id=?', room)
  }
  code(person, room, kind) {
    check(kind !== 'shared', 'Use a shared invitation.', 400)
    this.require(person, room, kind !== 'member')
    const token = randomBytes(6).toString('hex').toUpperCase()
    this.run('DELETE FROM passes WHERE expiry<=?', Date.now())
    this.run(
      'INSERT INTO passes VALUES(?,?,?,?,?)',
      hash(token),
      kind,
      room,
      person,
      Date.now() + (kind === 'member' ? day : 600000),
    )
    return token
  }
  // Reusable links are opt-in. The owner can rotate or revoke one without
  // changing existing memberships, single-use passes or channel pairings.
  sharedInvite(person, room) {
    this.require(person, room, true)
    const code = randomBytes(12).toString('hex').toUpperCase()
    const expires = Date.now() + day
    this.run(
      `INSERT INTO passes(digest,kind,room,issuedBy,expiry) VALUES(?,'shared',?,?,?)
       ON CONFLICT(room) WHERE kind='shared' DO UPDATE SET
       digest=excluded.digest, issuedBy=excluded.issuedBy, expiry=excluded.expiry`,
      hash(code),
      room,
      person,
      expires,
    )
    return { code, expires }
  }
  revokeSharedInvite(person, room) {
    this.require(person, room, true)
    this.run("DELETE FROM passes WHERE room=? AND kind='shared'", room)
    return { revoked: true }
  }
  sharedInviteExpiry(person, room) {
    if (this.require(person, room).creator !== person) return null
    return (
      this.one(
        "SELECT expiry FROM passes WHERE room=? AND issuedBy=? AND kind='shared' AND expiry>?",
        room,
        person,
        Date.now(),
      )?.expiry ?? null
    )
  }
  validMemberCode(code) {
    if (!/^(?:[A-F0-9]{12}|[A-F0-9]{24})$/i.test(code)) return false
    return !!this.one(
      'SELECT 1 FROM passes WHERE digest=? AND kind=? AND expiry>?',
      hash(code.toUpperCase()),
      code.length === 24 ? 'shared' : 'member',
      Date.now(),
    )
  }
  claim(code, kind) {
    check(kind !== 'shared', 'Code expired or invalid.', 400)
    const token = line(code, 24).toUpperCase()
    const reusable = kind === 'member' && token.length === 24
    const row = this.one(
      reusable
        ? 'SELECT room,issuedBy FROM passes WHERE digest=? AND kind=? AND expiry>?'
        : 'DELETE FROM passes WHERE digest=? AND kind=? AND expiry>? RETURNING room,issuedBy',
      hash(token),
      reusable ? 'shared' : kind,
      Date.now(),
    )
    check(row, 'Code expired or invalid.', 400)
    this.require(row.issuedBy, row.room, reusable || kind !== 'member')
    return row.room
  }
  join(person, code) {
    return this.transaction(() => {
      const room = this.claim(code, 'member')
      if (this.run('INSERT OR IGNORE INTO roster(room,person) VALUES(?,?)', room, person).changes) {
        this.bump(room)
        this.invalidateMeetups(room)
      }
      return room
    })
  }
  feed(platform, chat) {
    return this.one('SELECT * FROM feeds WHERE platform=? AND chat=?', platform, String(chat))
  }
  pair({ platform, chat, code, title, history }) {
    if (!['telegram', 'discord', 'whatsapp', 'linq'].includes(platform) || !chat || this.feed(platform, chat))
      return null
    try {
      return this.transaction(() => {
        const room = this.claim(code, platform)
        this.run(
          'INSERT INTO feeds VALUES(?,?,?,?,?,?)',
          uid(),
          platform,
          String(chat),
          room,
          String(title || platform),
          String(history || 'Earlier messages unavailable.'),
        )
        return room
      })
    } catch {
      return null
    }
  }
  unpair(person, room, id) {
    this.require(person, room, true)
    const feed = this.one('DELETE FROM feeds WHERE id=? AND room=? RETURNING platform', id, room)
    check(feed, 'Chat unavailable.', 404)
    this.run('DELETE FROM passes WHERE room=? AND kind=?', room, feed.platform)
  }
  prefs(person, room, field, ...write) {
    this.require(person, room)
    check(['limits', 'share'].includes(field))
    const label = JSON.stringify([field, person, room])
    if (write.length) {
      const save = () => {
        this.run(
          'UPDATE roster SET ' + field + '=? WHERE person=? AND room=?',
          write[0] ? this.seal(label, write[0]) : null,
          person,
          room,
        )
        if (field === 'limits') {
          this.bump(room)
          this.invalidateMeetups(room, person)
        }
      }
      return field === 'limits' ? this.transaction(save) : save()
    }
    const value = this.one(
      'SELECT ' + field + ' AS data FROM roster WHERE person=? AND room=?',
      person,
      room,
    ).data
    return value ? this.open(label, value) : undefined
  }
  // A local hint keeps planning offline until an account is linked. It never authorizes a read.
  calendarLink(person) {
    return this.one('SELECT fingerprint FROM calendar_links WHERE person=?', person)?.fingerprint
  }
  syncCalendar(person, accounts) {
    const ids = accounts
      .filter((a) => a.slug === 'googlecalendar')
      .map((a) => a.id)
      .sort()
    const next = ids.length ? hash(JSON.stringify(ids)) : undefined
    if (next === this.calendarLink(person)) return
    this.transaction(() => {
      if (next) this.run('INSERT OR REPLACE INTO calendar_links VALUES(?,?)', person, next)
      else this.run('DELETE FROM calendar_links WHERE person=?', person)
      this.run(
        'UPDATE rooms SET revision=revision+1 WHERE id IN (SELECT room FROM roster WHERE person=?)',
        person,
      )
    })
  }
  write(room, recipient, fields, key = null) {
    const post = { id: uid(), time: Date.now(), platform: 'web', bot: false, ...fields }
    const data = recipient ? this.seal(room + recipient + post.id, post) : JSON.stringify(post)
    const changed = this.run(
      'INSERT OR IGNORE INTO posts(room,recipient,id,body,onceKey) VALUES(?,?,?,?,?)',
      room,
      recipient,
      post.id,
      data,
      key,
    ).changes
    return changed ? post : null
  }
  stream(person, room, privateView = false, limit = 250, before) {
    this.require(person, room)
    const dest = privateView ? person : ''
    const order = privateView ? 'seq DESC' : "json_extract(body,'$.time') DESC, seq DESC"
    const args = [room, dest]
    let boundary = ''
    if (before !== undefined) {
      // Resolve only within the authenticated stream. Imported history may
      // precede newer rows, while encrypted personal messages use sequence alone.
      const cursor = this.one(
        'SELECT seq' +
          (privateView ? '' : ",json_extract(body,'$.time') AS time") +
          ' FROM posts WHERE room=? AND recipient=? AND id=?',
        room,
        dest,
        before,
      )
      check(cursor, 'Earlier messages unavailable.', 404)
      boundary = privateView ? ' AND seq<?' : " AND (json_extract(body,'$.time'),seq)<(?,?)"
      if (!privateView) args.push(cursor.time)
      args.push(cursor.seq)
    }
    return this.rows(
      'SELECT id,body FROM posts WHERE room=? AND recipient=?' + boundary + ' ORDER BY ' + order + ' LIMIT ?',
      ...args,
      limit,
    )
      .reverse()
      .map(({ id, body }) => (dest ? this.open(room + dest + id, body) : JSON.parse(body)))
  }
  collection(person, room, kind) {
    this.require(person, room)
    return this.rows(
      'SELECT id,text,done,source FROM artifacts WHERE room=? AND kind=? ORDER BY rowid',
      room,
      kind,
    ).map((item) => ({ ...item, source: JSON.parse(item.source), done: !!item.done }))
  }
  members(room) {
    return this.rows(
      `SELECT id,name,username,bio,photos.version FROM roster JOIN people ON id=person
       JOIN member_profiles ON account=people.id
       LEFT JOIN photos ON photos.scope='profile' AND photos.subject=people.id
       WHERE room=? ORDER BY roster.rowid`,
      room,
    ).map(({ version, ...member }) => ({ ...member, photo: photoUrl('profile', member.id, version, room) }))
  }
  proposal(person, room) {
    const current = this.require(person, room)
    const latest = this.one('SELECT * FROM proposals WHERE room=? ORDER BY rowid DESC LIMIT 1', room)
    if (!latest) return
    const plan = JSON.parse(latest.detail)
    const members = this.members(room)
    const expired =
      latest.revision !== current.revision ||
      (plan.start && Date.parse(plan.date + 'T' + plan.start + ':00') <= Date.now())
    const answers = expired ? [] : this.rows('SELECT person,yes FROM ballots WHERE proposal=?', latest.id)
    const pending = members.filter((m) => !answers.some((a) => a.person === m.id))
    const status = expired
      ? 'stale'
      : !plan.start || !plan.verified
        ? 'conflict'
        : answers.some((a) => !a.yes)
          ? 'declined'
          : pending.length
            ? 'pending'
            : 'approved'
    return {
      ...plan,
      status,
      canVote: status === 'pending' && pending.some((m) => m.id === person),
      waiting: status === 'pending' ? pending.map((m) => m.name) : [],
      votes: answers.map((a) => ({ name: members.find((m) => m.id === a.person).name, yes: !!a.yes })),
    }
  }
  vote(person, room, id, yes) {
    const plan = this.proposal(person, room)
    check(
      plan?.id === id && plan.canVote && typeof yes === 'boolean',
      'Review the active proposal before voting.',
      409,
    )
    this.run('INSERT INTO ballots VALUES(?,?,?)', id, person, Number(yes))
  }
  activity(room, { at, title, detail, image }) {
    if (image) this.run('UPDATE logbook SET image=NULL WHERE room=?', room)
    this.run(
      'INSERT INTO logbook VALUES(?,?,?,?,?)',
      room,
      at || Date.now(),
      title,
      detail || '',
      image || null,
    )
    this.run(
      'DELETE FROM logbook WHERE room=? AND rowid NOT IN (SELECT rowid FROM logbook WHERE room=? ORDER BY rowid DESC LIMIT 12)',
      room,
      room,
    )
  }
}
