import { Ball, Prediction } from "./db.js";
import { points } from "./logic.js";
const BAT = [
  "Arjun",
  "Kabir",
  "Rohan",
  "Dev",
  "Ishan",
  "Neel",
  "Sameer",
  "Vikram",
  "Yash",
  "Aman",
  "Tanmay",
];
const BOWL = ["Zaheer", "Harsh", "Pranav", "Nikhil", "Omkar"];
const OUTCOMES = [0, 0, 0, 1, 1, 1, 1, 2, 2, 3, 4, 4, 6, "W", "wd"];
let queue = Promise.resolve(),
  publish;
async function bowl() {
  const last = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 }).lean();
  let innings = last?.innings ?? 1;
  let prev = last
    ? await Ball.find({ matchId: "demo", innings }).sort({ seq: 1 }).lean()
    : [];
  const count = (a) => a.filter((b) => b.legal).length;
  if (count(prev) >= 120 || prev.filter((b) => b.wicket).length >= 10) {
    innings++;
    prev = [];
  }
  const legalBefore = count(prev),
    over = Math.floor(legalBefore / 6) + 1;
  const o = OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)],
    wicket = o === "W",
    legal = o !== "wd";
  const batter = BAT[Math.min(10, prev.filter((b) => b.wicket).length)];
  const ball = (
    await Ball.create({
      matchId: "demo",
      seq: (last?.seq ?? 0) + 1,
      innings,
      over,
      ball: (legalBefore % 6) + 1,
      batter,
      bowler: BOWL[(over - 1) % BOWL.length],
      runs: typeof o === "number" ? o : 0,
      extra: legal ? 0 : 1,
      legal,
      wicket,
    })
  ).toObject();
  publish("demo", { type: "ball", ...ball });
  const all = [...prev, ball],
    legalNow = count(all);
  if ((legal && legalNow % 6 === 0) || all.filter((b) => b.wicket).length >= 10)
    await score(
      innings,
      over,
      all.filter((b) => b.over === over),
    );
  return ball;
}
async function score(innings, over, balls) {
  const runs = balls.reduce((s, b) => s + b.runs + b.extra, 0);
  for (const p of await Prediction.find({ matchId: "demo", innings, over })) {
    // anything created after the over's first ball is void
    p.points =
      p.createdAt < balls[0].createdAt
        ? points(["0-5", "6-10", "11+"].indexOf(p.bucket), runs)
        : 0;
    await p.save();
  }
  publish("demo", { type: "leaderboard" });
}
export const nextBall = () => (queue = queue.catch(() => {}).then(bowl));
export function start(pub, onBall) {
  publish = pub;
  const tick = async () => {
    try {
      onBall(await nextBall());
    } catch (e) {
      console.error(e.message);
    }
    setTimeout(tick, 2500);
  };
  if (process.env.SIM !== "0") tick();
}
