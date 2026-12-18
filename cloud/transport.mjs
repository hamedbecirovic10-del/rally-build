// Workerd supports manual redirects. Reject them before any credential can
// follow a cross-origin redirect. Preserve each adapter's transport contract.
export async function outbound(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'manual' })
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel()
    throw Error('Unexpected redirect')
  }
  return response
}
