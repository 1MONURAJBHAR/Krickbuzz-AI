import mongoose from "mongoose";

const model = (name, def, index, opts) => {
  const s = new mongoose.Schema(def, { timestamps: true });
  if (index) s.index(index, opts);
  return mongoose.model(name, s);
};

export const User = model("User", {
  email: { type: String, unique: true },
  hash: String,
  name: String,
  role: { type: String, default: "fan" },
});
export const Ball = model(
  "Ball",
  {
    matchId: String,
    seq: Number,
    innings: Number,
    over: Number,
    ball: Number,
    batter: String,
    bowler: String,
    runs: Number,
    extra: Number,
    legal: Boolean,
    wicket: Boolean,
    commentary: String,
  },
  { matchId: 1, seq: 1 },
  { unique: true },
);
export const Prediction = model(
  "Prediction",
  {
    matchId: String,
    userId: String,
    name: String,
    innings: Number,
    over: Number,
    bucket: String,
    points: Number,
  },
  { matchId: 1, userId: 1, innings: 1, over: 1 },
  { unique: true },
);
export const Chat = model(
  "Chat",
  { matchId: String, name: String, text: String },
  { matchId: 1, createdAt: -1 },
);
