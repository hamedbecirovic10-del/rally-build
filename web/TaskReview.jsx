import React, { useState } from 'react'
import { ArrowUpRight, Check, ListChecks } from 'lucide-react'
import './task-review.css'

export function TaskReview({ value, act, busy, jump }) {
  const [picked, setPicked] = useState(value.items.map((item) => item.id))
  const submit = (selected) => act('task', { reviewId: value.id, selected })
  return (
    <section className="plan task-review" aria-label="Review commitments">
      <div className="task-review-top">
        <ListChecks /> Review commitments
      </div>
      <p>Only you see this review. Add the selected messages to the shared checklist.</p>
      {value.items.map((item) => {
        const checked = picked.includes(item.id)
        return (
          <div className="review-item" key={item.id}>
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              disabled={busy}
              onClick={() => setPicked(checked ? picked.filter((i) => i !== item.id) : [...picked, item.id])}
            >
              <span className="review-check">{checked && <Check size={14} />}</span>
              <span>
                <b dir="auto">{item.author}</b>
                <span dir="auto">{item.text}</span>
              </span>
            </button>
            <button
              className="icon"
              title="View source"
              aria-label={'View message from ' + item.author}
              onClick={() => jump(item)}
            >
              <ArrowUpRight />
            </button>
          </div>
        )
      })}
      <div className="row buttons">
        <button className="primary" disabled={busy || !picked.length} onClick={() => submit(picked)}>
          Add {picked.length} {picked.length === 1 ? 'task' : 'tasks'}
        </button>
        <button className="link" disabled={busy} onClick={() => submit([])}>
          Dismiss
        </button>
      </div>
    </section>
  )
}
