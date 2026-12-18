// Only the shared outcome belongs in conversational context. In particular,
// never copy a proposal's source messages, individual votes or waiting list.
export function publicPlan(plan) {
  if (!plan) return
  const { kind, status, sample } = plan
  const result = {
    kind,
    status,
    sample: !!sample,
    outcome: kind === 'meeting' ? 'No invite sent.' : 'Not booked.',
  }
  if (status !== 'pending' && status !== 'approved') return result
  return {
    ...result,
    title: plan.title.slice(0, 120).toWellFormed(),
    date: plan.date,
    start: plan.start,
    end: plan.end,
    zone: plan.zone,
    pricePerPersonEUR: plan.price,
    approvalsNeeded: plan.waiting.length,
  }
}

// A question is already public. No tally, IDs, options list or personal ballot
// belongs in the model input. A roster change also retires a former result.
export function publicChoice(choice) {
  if (!choice) return
  const { question, status } = choice
  return status === 'matched'
    ? { question, status, result: choice.options[choice.winner] }
    : { question, status }
}

// Keep a request for the group's current status out of public web search.
// Named topics ("current status of my flight") still follow normal routing.
export function briefingLanguage(request) {
  if (
    /^(?:please )?(?:catch me up|brief me|where do we stand|what did i miss|what(?:'s|’s| is) (?:our |the )?(?:current )?(?:plan|status|next)|(?:our |group |plan |current )?status|(?:give me a )?(?:quick )?recap)[.!?]*$/i.test(
      request,
    )
  )
    return 'en'
  if (
    /^(?:bitte )?(?:was habe? ich verpasst|wo stehen wir|wie ist der (?:aktuelle )?stand|was steht an|was ist (?:unser|der) plan|kurzes update)[.!?]*$/i.test(
      request,
    )
  )
    return 'de'
}

// Use the very same scoped evidence as live chat, even if every provider is
// down. These are highlights, never totals inferred from a truncated window.
export function localBriefing({ groupPlan: plan, groupChoice, evidence }, language) {
  const de = language === 'de'
  const lines = []
  if (plan) {
    const state = {
      stale: de ? 'Plan veraltet. Bitte neu planen.' : 'Plan out of date. Ask me to replan.',
      conflict: de ? 'Kein gemeinsamer Termin gefunden.' : 'No suitable time confirmed.',
      declined: de ? 'Vorschlag abgelehnt.' : 'Proposal declined.',
      approved: de ? 'Von allen bestätigt.' : 'Everyone approved.',
      pending: (de ? 'Ausstehende Zusagen · ' : 'Approvals needed · ') + plan.approvalsNeeded,
    }
    if (plan.start) {
      const price =
        plan.pricePerPersonEUR === undefined
          ? ''
          : ' · €' + plan.pricePerPersonEUR + (de ? ' pro Person' : ' each')
      lines.push(
        plan.title + ' · ' + plan.date + ' · ' + plan.start + '–' + plan.end + ' ' + plan.zone + price,
      )
    }
    const outcome = de
      ? plan.kind === 'meeting'
        ? 'Keine Einladung verschickt.'
        : 'Nicht gebucht.'
      : plan.outcome
    lines.push((plan.sample ? (de ? 'Beispiel · ' : 'Sample · ') : '') + state[plan.status] + ' ' + outcome)
  }
  if (groupChoice) {
    const details = {
      matched: groupChoice.result,
      open: de ? 'Abstimmung läuft noch.' : 'Voting is still open.',
      conflict: de ? 'Keine Option passt für alle.' : 'No option works for everyone.',
      stale: de
        ? 'Die Gruppe hat sich geändert. Bitte neu abstimmen.'
        : 'Membership changed. Start a new vote.',
    }
    lines.push(groupChoice.question + ' → ' + details[groupChoice.status])
  }
  const highlights = (heading, records, limit) => {
    if (!records.length) return
    lines.push(heading)
    for (const { body } of records.slice(0, limit))
      lines.push('• ' + (body.length > 150 ? body.slice(0, 149).toWellFormed() + '…' : body))
  }
  const tasks = evidence.filter((e) => e.kind === 'task')
  highlights(
    de ? 'Offen' : 'Open tasks',
    tasks.filter((e) => !e.done),
    4,
  )
  highlights(
    de ? 'Entscheidungen' : 'Decisions',
    evidence.filter((e) => e.kind === 'decision'),
    2,
  )
  highlights(
    de ? 'Erledigt' : 'Completed',
    tasks.filter((e) => e.done),
    2,
  )
  return lines.join('\n')
}
