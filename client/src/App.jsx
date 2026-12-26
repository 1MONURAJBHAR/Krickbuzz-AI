import { useEffect, useState } from "react";
import { io } from "socket.io-client";

const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
const M = "/api/matches/demo";

async function api(url, body) {
  const token = JSON.parse(localStorage.getItem("session") || "null")?.token;

  const r = await fetch(`${API_BASE}${url}`, {
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}

function Field({ label, name, type = "text" }) {
  return (
    <input
      aria-label={label}
      placeholder={label}
      name={name}
      type={type}
      required
    />
  );
}

const values = (e) => {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.target));
};

export default function App() {
  const [session, setSession] = useState(() =>
    JSON.parse(localStorage.getItem("session") || "null"),
  );

  const [balls, setBalls] = useState([]),
    [chat, setChat] = useState([]),
    [board, setBoard] = useState([]);
  const [online, setOnline] = useState(false),
    [msg, setMsg] = useState(""),
    [ans, setAns] = useState("");
  const run = (p) => p.then(() => setMsg("")).catch((e) => setMsg(e.message));
  const loadBoard = () => run(api(`${M}/leaderboard`).then(setBoard));

  useEffect(() => {
    let last = 0;
    const socket = io(API_BASE || undefined, {
      transports: ["websocket", "polling"],
    });
    socket.on("connect", () => {
      setOnline(true);
      socket.emit("join", { matchId: "demo", since: last });
      run(api(`${M}/chat`).then(setChat));
      loadBoard();
    });

    socket.on("disconnect", () => setOnline(false));

    socket.on("event", (e) => {
      if (e.type === "ball") {
        if (e.seq <= last) return;
        last = e.seq;
        setBalls((b) => [...b, e].slice(-300));
      }

      if (e.type === "commentary")
        setBalls((b) =>
          b.map((x) => (x.seq === e.seq ? { ...x, commentary: e.text } : x)),
        );
      if (e.type === "chat")
        setChat((c) => [...c.filter((x) => x._id !== e._id), e].slice(-50));
      if (e.type === "leaderboard") loadBoard();
    });
    return () => socket.disconnect();
  }, []);
  const latest = balls.at(-1);
  // full innings is at most ~150 deliveries, so 300 kept balls covers it
  const inn = balls.filter((b) => b.innings === latest?.innings);
  const runs = inn.reduce((s, b) => s + b.runs + b.extra, 0),
    legal = inn.filter((b) => b.legal).length,
    wk = inn.filter((b) => b.wicket).length;
  const ended = legal >= 120 || wk >= 10;
  const next = !latest
    ? { innings: 1, over: 1 }
    : ended
      ? { innings: latest.innings + 1, over: 1 }
      : { innings: latest.innings, over: latest.over + 1 };
  const login = (e) => {
    const mode = e.nativeEvent.submitter.value,
      v = values(e);
    run(
      api(`/api/auth/${mode}`, v).then((s) => {
        localStorage.setItem("session", JSON.stringify(s));
        setSession(s);
      }),
    );
  };

  return (
    <main>
      <section className="wide" aria-live="polite">
        <h1>Krikbuzz Live</h1>
        <p>
          Pune Panthers vs Mumbai Mariners ·{" "}
          {online ? "🟢 Live" : "🔴 Reconnecting…"}
        </p>
        {latest ? (
          <>
            <p className="score">
              {runs}/{wk}
            </p>
            <p>
              Innings {latest.innings} · {Math.floor(legal / 6)}.{legal % 6}{" "}
              overs · RR {legal ? ((runs * 6) / legal).toFixed(2) : "0.00"}
            </p>
          </>
        ) : (
          <p>Loading match…</p>
        )}
      </section>
      {msg && (
        <p role="alert" className="wide">
          {msg}
        </p>
      )}
      <section>
        <h2>Ball by ball</h2>
        {!balls.length && <p>No balls yet.</p>}
        <ul>
          {balls
            .slice(-30)
            .reverse()
            .map((b) => (
              <li key={b.seq}>
                <b>
                  {b.over - 1}.{b.ball}
                </b>{" "}
                {b.wicket ? "W" : b.extra ? "wd" : b.runs} ·{" "}
                {b.commentary || `${b.bowler} to ${b.batter}`}
              </li>
            ))}
        </ul>
      </section>
      <section>
        <h2>Predict over {next.over}</h2>
        {["0-5", "6-10", "11+"].map((bucket) => (
          <button
            key={bucket}
            disabled={!session}
            onClick={() => run(api(`${M}/predictions`, { ...next, bucket }))}
          >
            {bucket} runs
          </button>
        ))}
        <h2>Leaderboard</h2>
        {board.length ? (
          <ol>
            {board.map((u) => (
              <li key={u._id}>
                {u.name}: {u.points}
              </li>
            ))}
          </ol>
        ) : (
          <p>No predictions yet.</p>
        )}
      </section>
      {!session ? (
        <section className="wide">
          <h2>Log in to play and chat</h2>
          <form onSubmit={login}>
            <Field label="Email" name="email" type="email" />
            <Field label="Password" name="password" type="password" />
            <input
              name="name"
              aria-label="Name (signup only)"
              placeholder="Name (signup only)"
            />
            <button value="login">Log in</button>
            <button value="signup">Sign up</button>
          </form>
        </section>
      ) : (
        <>
          <section>
            <h2>Fan chat</h2>
            {!chat.length && <p>Say something first.</p>}
            <ul aria-live="polite">
              {chat.map((c) => (
                <li key={c._id}>
                  <b>{c.name}:</b> {c.text}
                </li>
              ))}
            </ul>
            <form
              onSubmit={(e) => {
                const f = e.target;
                run(api(`${M}/chat`, values(e)).then(() => f.reset()));
              }}
            >
              <Field label="Message" name="text" />
              <button>Send</button>
            </form>
          </section>
          <section>
            <h2>Ask the match</h2>
            <form
              onSubmit={(e) =>
                run(api(`${M}/ask`, values(e)).then((r) => setAns(r.answer)))
              }
            >
              <Field label="Who is the top scorer?" name="question" />
              <button>Ask</button>
            </form>
            <p aria-live="polite">{ans}</p>
            <button
              onClick={() => {
                localStorage.removeItem("session");
                setSession(null);
              }}
            >
              Log out
            </button>
          </section>
        </>
      )}
    </main>
  );
}
