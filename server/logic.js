export const bucketOf = (r) => (r <= 5 ? 0 : r <= 10 ? 1 : 2);
export const points = (guess, runs) =>
  [10, 3, 0][Math.abs(guess - bucketOf(runs))];
export function scoreboard(balls) {
  const runs = balls.reduce((s, b) => s + b.runs + b.extra, 0);
  const legal = balls.filter((b) => b.legal).length;
  return {
    innings: balls[0]?.innings ?? 1,
    runs,
    wickets: balls.filter((b) => b.wicket).length,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    runRate: legal ? +((runs * 6) / legal).toFixed(2) : 0,
  };
}
