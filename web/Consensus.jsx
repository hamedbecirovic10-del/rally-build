import React, { useState } from 'react'
import { ArrowUpRight, Check, CircleCheck, LockKeyhole, Star } from 'lucide-react'
import './consensus.css'

function Ballot({ value, act, busy, done }) {
  // A blank form is distinct from intentionally ruling out every choice.
  const [picked, setPicked] = useState(value.mine?.acceptable ?? [])
  const [favorite, setFavorite] = useState(value.mine?.favorite ?? null)
  const [none, setNone] = useState(value.mine?.acceptable.length === 0)
  function toggle(index) {
    setNone(false)
    setPicked(picked.includes(index) ? picked.filter((i) => i !== index) : [...picked, index])
    if (favorite === index) setFavorite(null)
  }
  async function submit() {
    if (busy || (!picked.length && !none)) return
    const saved = await act('consensus', { id: value.id, acceptable: picked, favorite })
    if (saved) done()
  }
  return (
    <>
      <p>Select everything that works. Star your first choice to break a tie.</p>
      <div className="ballot" role="group" aria-label="Your private choices">
        {value.options.map((option, i) => {
          const checked = picked.includes(i)
          return (
            <div key={i} className={'ballot-option' + (checked ? ' selected' : '')}>
              <button
                type="button"
                disabled={busy}
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggle(i)}
              >
                <span className="ballot-check">{checked && <Check />}</span>
                <span dir="auto">{option}</span>
              </button>
              <button
                type="button"
                className="ballot-star"
                disabled={busy}
                aria-label={'Favorite ' + option}
                title={favorite === i ? 'Remove favorite' : 'Set as favorite'}
                aria-pressed={favorite === i}
                onClick={() => {
                  if (!checked) toggle(i)
                  setFavorite(favorite === i ? null : i)
                }}
              >
                <Star fill={favorite === i ? 'currentColor' : 'none'} />
              </button>
            </div>
          )
        })}
        <button
          type="button"
          className="ballot-none"
          disabled={busy}
          role="checkbox"
          aria-checked={none}
          onClick={() => {
            setNone(!none)
            setPicked([])
            setFavorite(null)
          }}
        >
          <span className="ballot-check">{none && <Check />}</span>None of these
        </button>
      </div>
      <div className="ballot-submit">
        <small>Only the result and vote count are shared.</small>
        <div>
          {value.mine && (
            <button type="button" className="ballot-link" onClick={done} disabled={busy}>
              Cancel
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={busy || (!none && !picked.length)}
            onClick={submit}
          >
            {value.mine ? 'Update vote' : 'Vote privately'}
          </button>
        </div>
      </div>
    </>
  )
}

function Round({ value, room, act, busy, jump }) {
  const [editing, setEditing] = useState(false)
  const [clearing, setClearing] = useState(false)
  const { status, source, options, winner, question, count, total } = value
  const open = status === 'open'
  return (
    <article className="plan consensus" aria-label="Private vote">
      <div className="ballot-header">
        <span>
          <LockKeyhole />
          Private vote
        </span>
        {status !== 'stale' && (
          <small role="status">
            {count} of {total} voted
          </small>
        )}
      </div>
      <h2 dir="auto">{question}</h2>
      {open && (!value.mine || editing) && (
        <Ballot value={value} act={act} busy={busy || clearing} done={() => setEditing(false)} />
      )}
      {open && value.mine && !editing && (
        <div className="ballot-saved">
          <span role="status">
            <CircleCheck />
            Vote saved privately
          </span>
          <button
            type="button"
            className="ballot-link"
            onClick={() => setEditing(true)}
            disabled={busy || clearing}
          >
            Edit vote
          </button>
        </div>
      )}
      {status === 'matched' && (
        <div className="ballot-result" role="status">
          <CircleCheck />
          <div>
            <strong dir="auto">{options[winner]}</strong>
            <small>Works for everyone</small>
          </div>
        </div>
      )}
      {status === 'conflict' && (
        <p role="status">No option worked for everyone. Start a new vote with different choices.</p>
      )}
      {status === 'stale' && (
        <p role="status">Group membership changed. Start a new vote so everyone can take part.</p>
      )}
      <div className="ballot-footer">
        {clearing ? (
          <>
            <small>Remove this vote and all responses?</small>
            <div>
              <button
                type="button"
                className="ballot-link"
                disabled={busy}
                onClick={() => setClearing(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ballot-link ballot-remove"
                disabled={busy}
                onClick={() => act('consensus', { id: value.id, close: true })}
              >
                Remove vote
              </button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="ballot-link" onClick={() => jump(source)}>
              View question <ArrowUpRight />
            </button>
            {room.admin && !editing && (
              <button type="button" className="ballot-link" disabled={busy} onClick={() => setClearing(true)}>
                Clear vote
              </button>
            )}
          </>
        )}
      </div>
    </article>
  )
}

export function Consensus(props) {
  return props.value && <Round key={props.value.id} {...props} />
}
