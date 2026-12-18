import React, { useState } from 'react'
import { ArrowLeft, Camera, Check, ChevronRight, Copy, Pencil } from 'lucide-react'
import { Portrait } from './avatars'
import { platformLabel } from './Groups'
import './profile.css'

export function Member({ person, self, open }) {
  return (
    <button
      className="row member-link"
      type="button"
      onClick={() => open('profile', { id: person.id, members: true })}
    >
      <Portrait name={person.name} photo={person.photo} size={38} />
      <span>
        <b>
          {person.name}
          {self && ' (you)'}
        </b>
        <small>@{person.username}</small>
      </span>
      <ChevronRight />
    </button>
  )
}

export function Profile({ item, data, act, open, busy }) {
  const { me, room } = data
  const self = item?.id === me.id
  const member = self ? me : room?.members.find((m) => m.id === item?.id)
  const [editing, setEditing] = useState(false)
  const [copied, setCopied] = useState(false)
  if (!member && !item?.source) return <p>This member is no longer available.</p>
  const person = member || item.source
  return (
    <div className="public-profile">
      {item.members && !editing && (
        <button className="link" onClick={() => open('members')}>
          <ArrowLeft /> Group info
        </button>
      )}
      <div className="identity">
        {self ? (
          <button
            className="edit-photo"
            aria-label="Change profile photo"
            onClick={() => open('profilePhoto')}
          >
            <Portrait name={person.name} photo={person.photo} size={88} />
            <span>
              <Camera />
            </span>
          </button>
        ) : (
          <Portrait name={person.name} photo={person.photo} size={88} />
        )}
        {!editing && (
          <>
            <h2>{person.name}</h2>
            {member ? (
              <button
                type="button"
                className="handle"
                aria-label={'Copy @' + member.username}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText('@' + member.username)
                    setCopied(true)
                  } catch {
                    setCopied(false)
                  }
                }}
              >
                @{member.username} {copied ? <Check /> : <Copy />}
              </button>
            ) : (
              <small>
                {person.sample ? 'Sample · ' : ''}
                {platformLabel(person.platform)} participant
              </small>
            )}
          </>
        )}
      </div>
      {editing ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (await act('profile', Object.fromEntries(new FormData(e.currentTarget)))) {
              setEditing(false)
              setCopied(false)
            }
          }}
        >
          <label>
            Display name
            <input name="name" required maxLength={48} defaultValue={me.name} />
          </label>
          <label>
            Username
            <input
              name="username"
              required
              minLength={3}
              maxLength={24}
              pattern="[a-zA-Z0-9_]{3,24}"
              autoCapitalize="none"
              spellCheck={false}
              title="3 to 24 letters, numbers or underscores"
              defaultValue={me.username}
            />
          </label>
          <label>
            Bio
            <textarea
              name="bio"
              defaultValue={me.bio}
              rows={3}
              maxLength={160}
              placeholder="What should your groups know about you?"
            />
          </label>
          <small>Anyone in your groups can see these details.</small>
          <div className="row">
            <button type="button" className="outline" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="primary" disabled={busy}>
              Save profile
            </button>
          </div>
        </form>
      ) : (
        <>
          {person.bio && <p className="profile-bio">{person.bio}</p>}
          {self ? (
            <>
              <button type="button" className="outline full" onClick={() => setEditing(true)}>
                <Pencil /> Edit profile
              </button>
              <small className="profile-scope">
                Your groups can see this profile. Your email stays private.
              </small>
            </>
          ) : (
            <div className="profile-scope">
              {member ? 'Member of ' : 'Posted in '}
              {room.name}
            </div>
          )}
        </>
      )}
    </div>
  )
}
