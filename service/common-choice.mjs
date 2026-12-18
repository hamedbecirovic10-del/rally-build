// Inputs are fixed-width ballots from one complete round. Each position
// encodes a veto (0), acceptance (1) or favorite (2). The landing page
// imports this rule alone and supplies its own synthetic ballots.
export function commonChoice(ballots) {
  // A single veto rules out a choice. Ties keep the original option order.
  let winner = null,
    score = -1
  for (let i = 0; i < ballots[0].length; i++) {
    if (ballots.some((code) => code[i] === '0')) continue
    const favorites = ballots.filter((code) => code[i] === '2').length
    if (favorites > score) {
      score = favorites
      winner = i
    }
  }
  return winner
}
