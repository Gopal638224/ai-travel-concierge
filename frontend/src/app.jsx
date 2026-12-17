import { useState, useEffect } from "react";
import "./App.css";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const API = "http://127.0.0.1:8000";

const emptyTrip = {
  origin: "",
  destination: "",
  purpose: "",
  duration: "",
  travelers: "",
  budget: "",
  priorities: [],
};

const greeting = {
  sender: "ai",
  text: "Hi! I'm your AI Travel Concierge 👋 Tell me about your trip in your own words. You don't need to fill out a form — I'll ask what I need along the way.",
};

/* ---------------- Sign in / Sign up screen ---------------- */
function AuthScreen({ onAuth }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);

    try {
      const res = await fetch(
        `${API}/auth/${mode === "login" ? "login" : "register"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: email.trim(), password }),
        }
      );
      const data = await res.json();

      if (!res.ok) {
        let msg = "Something went wrong";
        if (typeof data.detail === "string") msg = data.detail;
        else if (Array.isArray(data.detail))
          msg = "Please enter a valid email address";
        setError(msg);
        return;
      }

      onAuth(data.token, data.email);
    } catch (err) {
      setError("Could not reach the server. Is the backend running?");
    } finally {
      setBusy(false);
    }
  };

  const box = {
    width: "100%",
    padding: "12px 14px",
    marginBottom: "12px",
    borderRadius: "10px",
    border: "1px solid rgba(128,128,128,0.45)",
    fontSize: "15px",
    boxSizing: "border-box",
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
      }}
    >
      <form
        onSubmit={submit}
        style={{
          width: "100%",
          maxWidth: "380px",
          padding: "28px",
          borderRadius: "16px",
          border: "1px solid rgba(128,128,128,0.35)",
        }}
      >
        <h2 style={{ marginTop: 0 }}>✈ Travel Concierge</h2>
        <p style={{ opacity: 0.7, marginTop: 0 }}>
          {mode === "login"
            ? "Sign in to continue your trips."
            : "Create an account to save your trips."}
        </p>

        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          style={box}
        />

        <input
          type="password"
          placeholder="Password (at least 6 characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          style={box}
        />

        {error && (
          <p style={{ color: "#dc2626", fontSize: "14px", marginTop: 0 }}>
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          style={{
            width: "100%",
            padding: "12px",
            borderRadius: "10px",
            border: "none",
            cursor: "pointer",
            fontSize: "15px",
          }}
        >
          {busy ? "Please wait..." : mode === "login" ? "Sign in" : "Sign up"}
        </button>

        <p style={{ textAlign: "center", fontSize: "14px", marginBottom: 0 }}>
          {mode === "login" ? "New here? " : "Already have an account? "}
          <span
            style={{ cursor: "pointer", textDecoration: "underline" }}
            onClick={() => {
              setError("");
              setMode(mode === "login" ? "register" : "login");
            }}
          >
            {mode === "login" ? "Create an account" : "Sign in"}
          </span>
        </p>
      </form>
    </div>
  );
}

/* ---------------- Main app ---------------- */
function App() {
  const [token, setToken] = useState(
    () => localStorage.getItem("tc_token") || ""
  );
  const [userEmail, setUserEmail] = useState(
    () => localStorage.getItem("tc_email") || ""
  );

  const [messages, setMessages] = useState([greeting]);
  const [input, setInput] = useState("");
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [trip, setTrip] = useState(emptyTrip);
  const [view, setView] = useState("chat");
  const [trips, setTrips] = useState([]);

  // ---------- Auth helpers ----------
  const handleAuth = (newToken, email) => {
    localStorage.setItem("tc_token", newToken);
    localStorage.setItem("tc_email", email);
    setToken(newToken);
    setUserEmail(email);
  };

  const logout = () => {
    localStorage.removeItem("tc_token");
    localStorage.removeItem("tc_email");
    setToken("");
    setUserEmail("");
    setTrips([]);
    setMessages([greeting]);
    setTrip(emptyTrip);
    setInput("");
    setSessionId(crypto.randomUUID());
    setView("chat");
  };

  // fetch that sends the login token and signs out if it is rejected
  const authFetch = async (path, options = {}) => {
    const res = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`,
      },
    });
    if (res.status === 401) logout();
    return res;
  };

  // ---------- Saved trips (PostgreSQL through FastAPI) ----------
  const loadTrips = async () => {
    try {
      const res = await authFetch("/trips");
      if (res.ok) setTrips(await res.json());
    } catch (err) {
      console.error("Could not load trips", err);
    }
  };

  const openTrip = async (id) => {
    try {
      const res = await authFetch(`/trips/${id}`);
      if (!res.ok) return;
      const data = await res.json();

      setSessionId(data.id);
      setMessages(
        data.messages.length
          ? data.messages.map((m) => ({ sender: m.sender, text: m.text }))
          : [greeting]
      );
      setTrip({ ...emptyTrip, ...data.trip });
      setInput("");
      setView("chat");
    } catch (err) {
      console.error("Could not open trip", err);
    }
  };

  const removeTrip = async (id) => {
    if (!window.confirm("Delete this trip?")) return;
    try {
      const res = await authFetch(`/trips/${id}`, { method: "DELETE" });
      if (!res.ok) return;
      setTrips((prev) => prev.filter((t) => t.id !== id));
      if (id === sessionId) startNewTrip();
    } catch (err) {
      console.error("Could not delete trip", err);
    }
  };

  useEffect(() => {
    if (token) loadTrips();
  }, [token]);

  // ---------- Send message to FastAPI (which calls n8n) ----------
  const sendMessage = async () => {
    if (!input.trim()) return;

    const userText = input.trim();

    setMessages((prev) => [...prev, { sender: "user", text: userText }]);
    setInput("");

    try {
      const response = await authFetch("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userText,
          session_id: sessionId,
        }),
      });

      if (response.status === 401) return;

      if (!response.ok) {
        throw new Error("Server error");
      }

      const data = await response.json();

      // Update Trip Planner with AI-extracted information
      if (data.trip) {
        setTrip((prev) => ({ ...prev, ...data.trip }));
      }

      // Show AI response
      setMessages((prev) => [...prev, { sender: "ai", text: data.reply }]);

      // Refresh the My Trips list
      loadTrips();
    } catch (error) {
      console.error("Chat error:", error);

      setMessages((prev) => [
        ...prev,
        {
          sender: "ai",
          text: "Sorry, I couldn't connect to the AI server. Please make sure the FastAPI backend is running.",
        },
      ]);
    }
  };

  // Quick-start buttons
  const quickStart = (text) => {
    setInput(text);
  };

  // New trip
  const startNewTrip = () => {
    setMessages([
      {
        sender: "ai",
        text: "New trip started ✈️ Tell me about your journey in your own words.",
      },
    ]);

    setInput("");
    setSessionId(crypto.randomUUID());
    setTrip(emptyTrip);
    setView("chat");
  };

  // Not signed in: show the sign-in screen
  if (!token) {
    return <AuthScreen onAuth={handleAuth} />;
  }

  return (
    <div className="app">

      {/* ================= SIDEBAR ================= */}
      <aside className="sidebar">

        <div className="logo">
          <div className="logo-icon">✈</div>

          <div>
            <h2>Travel Concierge</h2>
            <span>AI Travel Assistant</span>
          </div>
        </div>

        <button className="new-trip" onClick={startNewTrip}>
          ＋ New Trip
        </button>

        <nav>
          <div
            className={`nav-item ${view === "chat" ? "active" : ""}`}
            onClick={() => setView("chat")}
            style={{ cursor: "pointer" }}
          >
            💬 AI Concierge
          </div>

          <div
            className={`nav-item ${view === "trips" ? "active" : ""}`}
            onClick={() => {
              loadTrips();
              setView("trips");
            }}
            style={{ cursor: "pointer" }}
          >
            🧳 My Trips{trips.length ? ` (${trips.length})` : ""}
          </div>

          <div className="nav-item">
            ❤️ Saved Places
          </div>

          <div className="nav-item">
            ⚙ Preferences
          </div>
        </nav>

        <div className="profile">
          <div className="avatar">
            {(userEmail || "G").charAt(0).toUpperCase()}
          </div>

          <div>
            <strong>{userEmail || "Traveler"}</strong>
            <small
              onClick={logout}
              style={{ cursor: "pointer", textDecoration: "underline" }}
            >
              Sign out
            </small>
          </div>
        </div>

      </aside>


      {/* ================= MAIN ================= */}
      <main className="main">

        <header className="topbar">

          <div>
            <h1>{view === "chat" ? "AI Travel Concierge" : "My Trips"}</h1>

            <p>
              {view === "chat"
                ? "Plan your journey naturally through conversation."
                : "Your saved trips. Open one to continue the conversation."}
            </p>
          </div>

          <div className="status">
            <span></span>
            AI Online
          </div>

        </header>

        {view === "chat" ? (
          <section className="chat-area">

            {/* CHAT MESSAGES */}
            <div className="messages">

              {messages.map((message, index) => (

                <div
                  key={index}
                  className={`message-row ${message.sender}`}
                >

                  {message.sender === "ai" && (
                    <div className="ai-avatar">
                      ✦
                    </div>
                  )}

                  <div className="message">
                    {message.sender === "ai" ? (
                      <ReactMarkdown
  remarkPlugins={[remarkGfm]}
  components={{
    a: (props) => (
      <a {...props} target="_blank" rel="noreferrer" />
    ),
  }}
>
                        {message.text}
                      </ReactMarkdown>
                    ) : (
                      message.text
                    )}
                  </div>

                </div>

              ))}

            </div>


            {/* QUICK OPTIONS */}
            <div className="quick-title">
              Start with an idea
            </div>


            <div className="quick-options">

              <button onClick={() => quickStart("I'm planning a vacation")}>
                🏖️ Vacation
              </button>

              <button
                onClick={() => quickStart("I'm travelling for a medical visit")}
              >
                🏥 Medical Visit
              </button>

              <button
                onClick={() => quickStart("I want a peaceful meditation trip")}
              >
                🧘 Wellness
              </button>

              <button onClick={() => quickStart("I'm travelling for education")}>
                🎓 Education
              </button>

              <button
                onClick={() =>
                  quickStart("I'm travelling for a business meeting")
                }
              >
                💼 Work
              </button>

              <button
                onClick={() => quickStart("I'm travelling with my family")}
              >
                👨‍👩‍👧 Family
              </button>

            </div>


            {/* INPUT */}
            <div className="input-area">

              <input
                type="text"
                placeholder="Tell me about your trip..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    sendMessage();
                  }
                }}
              />

              <button onClick={sendMessage}>
                ➤
              </button>

            </div>


            <p className="hint">
              Your AI concierge will ask questions based on
              your requirements.
            </p>

          </section>
        ) : (
          <section className="chat-area" style={{ overflowY: "auto" }}>

            {trips.length === 0 && (
              <p style={{ opacity: 0.7, padding: "16px" }}>
                No saved trips yet. Start a conversation and your trip will
                appear here.
              </p>
            )}

            {trips.map((t) => (
              <div
                key={t.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  padding: "14px 16px",
                  margin: "8px 0",
                  borderRadius: "12px",
                  border:
                    t.id === sessionId
                      ? "2px solid #6366f1"
                      : "1px solid rgba(128,128,128,0.35)",
                }}
              >
                <div>
                  <strong>{t.title}</strong>
                  <div style={{ fontSize: "13px", opacity: 0.75 }}>
                    {[t.destination, t.duration].filter(Boolean).join(" · ") ||
                      "Details not decided yet"}
                  </div>
                  <div style={{ fontSize: "12px", opacity: 0.6 }}>
                    {t.updated_at
                      ? new Date(t.updated_at).toLocaleString()
                      : ""}
                  </div>
                </div>

                <div style={{ display: "flex", gap: "8px" }}>
                  <button onClick={() => openTrip(t.id)}>Open</button>
                  <button onClick={() => removeTrip(t.id)}>Delete</button>
                </div>
              </div>
            ))}

          </section>
        )}

      </main>


      {/* ================= TRIP PLANNER ================= */}
      <aside className="trip-panel">

        <div className="panel-header">

          <h2>Trip Planner</h2>

          <span>
            AI Updated
          </span>

        </div>


        <div className="trip-card">

          <div className="trip-field">
            <label>ORIGIN</label>
            <div>🛫 {trip.origin || "Not decided yet"}</div>
          </div>

          <div className="trip-field">
            <label>DESTINATION</label>
            <div>📍 {trip.destination || "Not decided yet"}</div>
          </div>

          <div className="trip-field">
            <label>PURPOSE</label>
            <div>🎯 {trip.purpose || "Discovering..."}</div>
          </div>

          <div className="trip-field">
            <label>DURATION</label>
            <div>🗓️ {trip.duration || "Not decided yet"}</div>
          </div>

          <div className="trip-field">
            <label>TRAVELERS</label>
            <div>👥 {trip.travelers || "Not decided yet"}</div>
          </div>

          <div className="trip-field">
            <label>BUDGET</label>
            <div>₹ {trip.budget || "Not decided yet"}</div>
          </div>

        </div>


        {/* AI PRIORITIES */}
        <div className="ai-priority">

          <h3>
            AI Priorities
          </h3>

          <div className="priority">
            <span>Personalization</span>
            <b>High</b>
          </div>

          <div className="priority">
            <span>Budget Awareness</span>
            <b>Active</b>
          </div>

          <div className="priority">
            <span>Dynamic Planning</span>
            <b>Active</b>
          </div>

        </div>

      </aside>

    </div>
  );
}

export default App;