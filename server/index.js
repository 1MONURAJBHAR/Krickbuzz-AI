import "dotenv/config";
import express from "express";
import http from "http";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Redis from "ioredis";
import { Server } from "socket.io";
import { WebSocketServer } from "ws";
import { User, Ball, Prediction, Chat } from "./db.js";
import cors from "cors";
import { scoreboard } from "./logic.js";
import { commentary, isAbusive, answer } from "./ai.js";
import * as sim from "./sim.js";
const {
  MONGO_URI,
  JWT_SECRET,
  REDIS_URL,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  PORT = 4000,
} = process.env;
if (!JWT_SECRET) throw new Error("JWT_SECRET is required");
await mongoose.connect(MONGO_URI);
await Promise.all([Ball.init(), Prediction.init(), User.init()]);
if (ADMIN_EMAIL && ADMIN_PASSWORD)
  await User.updateOne(
    { email: ADMIN_EMAIL.toLowerCase() },
    {
      $setOnInsert: {
        hash: await bcrypt.hash(ADMIN_PASSWORD, 10),
        name: "Admin",
        role: "admin",
      },
    },
    { upsert: true },
  );

const app = express(),
  server = http.createServer(app);

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  }),
);
app.use(express.json({ limit: "10kb" }));  


const allowedOrigins = [
  "http://localhost:5173",
  process.env.CLIENT_URL?.replace(/\/$/, ""),
].filter(Boolean);

const io = new Server(server, {
  destroyUpgrade: false,
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
});


const wss = new WebSocketServer({ noServer: true });
const subs = new Set();
function deliver({ matchId, msg }) {
  for (const s of subs)
    if (s.matchId === matchId) s.queue ? s.queue.push(msg) : s.send(msg);
}
const pub = REDIS_URL && new Redis(REDIS_URL);
if (REDIS_URL) {
  const sub = new Redis(REDIS_URL);
  await sub.subscribe("events");
  sub.on("message", (_, m) => deliver(JSON.parse(m)));
}
const publish = (matchId, msg) => {
  const e = JSON.stringify({ matchId, msg });
  pub ? pub.publish("events", e) : deliver(JSON.parse(e));
};

// Buffer live events while replaying, then flush without duplicates
async function subscribe(matchId, since, send) {
  const s = { matchId, send, queue: [] };
  subs.add(s);
  let last = Number(since) || 0;
  for (const b of await Ball.find({ matchId, seq: { $gt: last } })
    .sort({ seq: 1 })
    .lean()) {
    send({ type: "ball", ...b });
    last = b.seq;
  }
  s.queue.filter((m) => m.type !== "ball" || m.seq > last).forEach(send);
  s.queue = null;
  return () => subs.delete(s);
}
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname !== "/ws") return;
  wss.handleUpgrade(req, socket, head, async (ws) => {
    let off,
      closed = false;
    ws.on("close", () => {
      closed = true;
      off?.();
    });
    off = await subscribe(
      url.searchParams.get("matchId"),
      url.searchParams.get("since"),
      (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)),
    );
    if (closed) off();
  });
});
io.on("connection", (socket) => {
  let off,
    joined = false;
  socket.on("join", async (d) => {
    if (joined) return;
    joined = true;
    off = await subscribe(String(d?.matchId), d?.since, (m) =>
      socket.emit("event", m),
    );
    if (socket.disconnected) off();
  });
  socket.on("disconnect", () => off?.());
});

app.use(express.json({ limit: "10kb" }));
const fail = (res, code, error) => res.status(code).json({ error });
const session = (u) => {
  const user = { id: u.id, name: u.name, email: u.email, role: u.role };
  return { token: jwt.sign(user, JWT_SECRET, { expiresIn: "7d" }), user };
};
const auth = (req, res, next) => {
  try {
    req.user = jwt.verify(req.headers.authorization?.split(" ")[1], JWT_SECRET);
    next();
  } catch {
    fail(res, 401, "Login required");
  }
};
app.get("/api/health", (req, res) => res.json({ status: "ok" }));
app.post("/api/auth/signup", async (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (
    !/^\S+@\S+\.\S+$/.test(email) ||
    String(password ?? "").length < 6 ||
    !String(name ?? "").trim()
  )
    return fail(
      res,
      400,
      "Valid email, name and 6+ character password required",
    );
  try {
    res
      .status(201)
      .json(
        session(
          await User.create({
            email: email.toLowerCase(),
            name: String(name).slice(0, 30),
            hash: await bcrypt.hash(String(password), 10),
          }),
        ),
      );
  } catch (e) {
    if (e.code !== 11000) throw e;
    fail(res, 409, "Email already registered");
  }
});
app.post("/api/auth/login", async (req, res) => {
  const u = await User.findOne({
    email: String(req.body?.email).toLowerCase(),
  });
  u && (await bcrypt.compare(String(req.body.password), u.hash))
    ? res.json(session(u))
    : fail(res, 401, "Wrong email or password");
});
app.get("/api/matches", (req, res) =>
  res.json([
    { id: "demo", title: "Pune Panthers vs Mumbai Mariners", status: "live" },
  ]),
);
app.param("id", (req, res, next, id) =>
  id === "demo" ? next() : fail(res, 404, "Match not found"),
);
const M = "/api/matches/:id";
app.get(`${M}/balls`, async (req, res) =>
  res.json({
    balls: await Ball.find({
      matchId: req.params.id,
      seq: { $gt: Number(req.query.since) || 0 },
    })
      .sort({ seq: 1 })
      .lean(),
  }),
);
app.get(`${M}/score`, async (req, res) => {
  const last = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 });
  res.json(
    scoreboard(
      last
        ? await Ball.find({ matchId: "demo", innings: last.innings }).lean()
        : [],
    ),
  );
});
app.post(`${M}/predictions`, auth, async (req, res) => {
  const { innings, over, bucket } = req.body ?? {};
  if (!["0-5", "6-10", "11+"].includes(bucket))
    return fail(res, 400, "Invalid bucket");
  const last = await Ball.findOne({ matchId: "demo" }).sort({ seq: -1 });
  let next = { innings: 1, over: 1 };
  if (last) {
    const balls = await Ball.find({ matchId: "demo", innings: last.innings });
    const ended =
      balls.filter((b) => b.legal).length >= 120 ||
      balls.filter((b) => b.wicket).length >= 10;
    next = ended
      ? { innings: last.innings + 1, over: 1 }
      : { innings: last.innings, over: last.over + 1 };
  }
  if (innings !== next.innings || over !== next.over)
    return fail(res, 409, "That over is locked or not open yet");
  try {
    res
      .status(201)
      .json(
        await Prediction.create({
          matchId: "demo",
          userId: req.user.id,
          name: req.user.name,
          innings,
          over,
          bucket,
        }),
      );
  } catch (e) {
    if (e.code !== 11000) throw e;
    fail(res, 409, "Already predicted this over");
  }
});
app.get(`${M}/leaderboard`, async (req, res) =>
  res.json(
    await Prediction.aggregate([
      { $match: { matchId: "demo" } },
      {
        $group: {
          _id: "$userId",
          name: { $first: "$name" },
          points: { $sum: "$points" },
        },
      },
      { $sort: { points: -1 } },
      { $limit: 20 },
    ]),
  ),
);
const hits = new Map();
async function limited(id) {
  if (pub) {
    const k = `rl:${id}`;
    const [[, n]] = await pub.multi().incr(k).expire(k, 10, "NX").exec();
    return n > 5;
  }
  const now = Date.now(),
    recent = (hits.get(id) || []).filter((t) => now - t < 10000);
  if (recent.length >= 5) return true;
  hits.set(id, [...recent, now]);
  return false;
}
app.get(`${M}/chat`, async (req, res) =>
  res.json(
    (
      await Chat.find({ matchId: "demo" }).sort({ createdAt: -1 }).limit(50)
    ).reverse(),
  ),
);
app.post(`${M}/chat`, auth, async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text || text.length > 200)
    return fail(res, 400, "Message must be 1-200 characters");
  if (await limited(req.user.id))
    return fail(res, 429, "Slow down: 5 messages per 10 seconds");
  if (await isAbusive(text))
    return fail(res, 422, "Message blocked by moderation");
  const m = await Chat.create({ matchId: "demo", name: req.user.name, text });
  publish("demo", { type: "chat", _id: m.id, name: m.name, text });
  res.status(201).json(m);
});
app.post(`${M}/ask`, auth, async (req, res) =>
  res.json({
    answer: await answer(
      "demo",
      String(req.body?.question ?? "").slice(0, 200),
    ),
  }),
);
const comment = async (b) => {
  const text = await commentary(b);
  await Ball.updateOne({ _id: b._id }, { commentary: text });
  publish("demo", { type: "commentary", seq: b.seq, text });
};
const later = (b) => comment(b).catch((e) => console.error(e.message));
app.post(`${M}/simulate`, auth, async (req, res) => {
  if (req.user.role !== "admin") return fail(res, 403, "Admin only");
  if (process.env.SIM === "0")
    return fail(res, 409, "Simulator runs on another instance");
  const ball = await sim.nextBall();
  later(ball);
  res.json({ ball });
});
app.use(express.static(new URL("../client/dist", import.meta.url).pathname));
server.listen(PORT, () => {
  console.log("listening", PORT);
  sim.start(publish, later);
});
