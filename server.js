require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error("Set JWT_SECRET in .env to a random value at least 32 characters long.");
  process.exit(1);
}

const fs = require("fs");
const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);
const db = new Database(path.join(dataDir, "cbt.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','student')),
 created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS exams (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, instructions TEXT DEFAULT '',
 duration_minutes INTEGER NOT NULL, marks_per_question REAL NOT NULL DEFAULT 1,
 access_mode TEXT NOT NULL CHECK(access_mode IN ('open','restricted')),
 access_code TEXT, access_password_hash TEXT, published INTEGER DEFAULT 1,
 show_result INTEGER DEFAULT 1, created_by INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS questions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, exam_id INTEGER NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
 body TEXT NOT NULL, options_json TEXT NOT NULL, correct_index INTEGER NOT NULL,
 explanation TEXT DEFAULT '', position INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS attempts (
 id INTEGER PRIMARY KEY AUTOINCREMENT, exam_id INTEGER NOT NULL REFERENCES exams(id),
 student_id INTEGER NOT NULL REFERENCES users(id), answers_json TEXT NOT NULL,
 score REAL NOT NULL, total REAL NOT NULL, submitted_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
 username TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

const adminName = process.env.ADMIN_USERNAME || "admin";
const adminPass = process.env.ADMIN_PASSWORD || "ChangeThisAdminPassword123!";
if (!db.prepare("SELECT id FROM users WHERE username=?").get(adminName)) {
  db.prepare("INSERT INTO users(username,password_hash,role) VALUES(?,?, 'admin')")
    .run(adminName, bcrypt.hashSync(adminPass, 12));
  console.log(`Initial admin created: ${adminName}. Change the password before deployment.`);
}

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

function tokenFor(user) {
  return jwt.sign({ id: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: "12h" });
}
function auth(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: "Please log in again." }); }
}
function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Administrator access required." });
  next();
}
function cleanExam(exam) {
  return {
    id: exam.id, title: exam.title, instructions: exam.instructions,
    duration_minutes: exam.duration_minutes, marks_per_question: exam.marks_per_question,
    access_mode: exam.access_mode, published: !!exam.published,
    show_result: !!exam.show_result, created_at: exam.created_at
  };
}

app.post("/api/register", async (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");
  if (username.length < 3 || password.length < 8) return res.status(400).json({ error: "Username must be 3+ characters and password 8+ characters." });
  try {
    const info = db.prepare("INSERT INTO users(username,password_hash,role) VALUES(?,?,'student')")
      .run(username, await bcrypt.hash(password, 12));
    const user = { id: Number(info.lastInsertRowid), username, role: "student" };
    res.json({ token: tokenFor(user), user });
  } catch { res.status(409).json({ error: "That username is already taken." }); }
});

app.post("/api/login", async (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE username=?").get(String(req.body.username || "").trim());
  if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.password_hash)))
    return res.status(401).json({ error: "Incorrect username or password." });
  res.json({ token: tokenFor(user), user: { id: user.id, username: user.username, role: user.role } });
});

app.get("/api/me", auth, (req, res) => res.json({ user: req.user }));

app.get("/api/exams", auth, (req, res) => {
  const rows = req.user.role === "admin"
    ? db.prepare("SELECT * FROM exams ORDER BY id DESC").all()
    : db.prepare("SELECT * FROM exams WHERE published=1 ORDER BY id DESC").all();
  res.json(rows.map(cleanExam));
});

app.post("/api/exams", auth, adminOnly, async (req, res) => {
  const { title, instructions = "", duration_minutes, marks_per_question = 1,
    access_mode = "open", access_password = "", show_result = true } = req.body;
  if (!String(title || "").trim() || !Number.isInteger(Number(duration_minutes)) || Number(duration_minutes) < 1)
    return res.status(400).json({ error: "Enter an exam title and a duration of at least one minute." });
  if (!["open", "restricted"].includes(access_mode)) return res.status(400).json({ error: "Invalid access mode." });
  if (access_mode === "restricted" && String(access_password).length < 4)
    return res.status(400).json({ error: "Restricted exams need an access password of at least 4 characters." });
  const code = access_mode === "restricted" ? crypto.randomBytes(4).toString("hex").toUpperCase() : null;
  const passHash = access_mode === "restricted" ? await bcrypt.hash(access_password, 12) : null;
  const info = db.prepare(`INSERT INTO exams(title,instructions,duration_minutes,marks_per_question,access_mode,access_code,access_password_hash,show_result,created_by)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(String(title).trim(), String(instructions), Number(duration_minutes),
      Number(marks_per_question) || 1, access_mode, code, passHash, show_result ? 1 : 0, req.user.id);
  res.json({ exam: cleanExam(db.prepare("SELECT * FROM exams WHERE id=?").get(info.lastInsertRowid)), access_code: code });
});

app.post("/api/exams/:id/questions", auth, adminOnly, (req, res) => {
  const examId = Number(req.params.id);
  if (!db.prepare("SELECT id FROM exams WHERE id=?").get(examId)) return res.status(404).json({ error: "Exam not found." });
  const body = String(req.body.body || "").trim();
  const options = req.body.options;
  const correct = Number(req.body.correct_index);
  if (!body || !Array.isArray(options) || options.length < 2 || options.length > 6 ||
      options.some(x => !String(x).trim()) || !Number.isInteger(correct) || correct < 0 || correct >= options.length)
    return res.status(400).json({ error: "Provide a question, 2–6 options and a valid correct option." });
  db.prepare("INSERT INTO questions(exam_id,body,options_json,correct_index,explanation,position) VALUES(?,?,?,?,?,?)")
    .run(examId, body, JSON.stringify(options.map(String)), correct, String(req.body.explanation || ""),
      db.prepare("SELECT COUNT(*) n FROM questions WHERE exam_id=?").get(examId).n);
  res.json({ ok: true });
});

app.post("/api/exams/:id/access", auth, (req, res) => {
  const exam = db.prepare("SELECT * FROM exams WHERE id=? AND published=1").get(Number(req.params.id));
  if (!exam) return res.status(404).json({ error: "Exam not found or not published." });
  if (exam.access_mode === "restricted") {
    if (String(req.body.access_code || "").toUpperCase() !== exam.access_code ||
        !bcrypt.compareSync(String(req.body.access_password || ""), exam.access_password_hash))
      return res.status(403).json({ error: "Invalid examination access code or password." });
  }
  const questions = db.prepare("SELECT id,body,options_json,position FROM questions WHERE exam_id=? ORDER BY position,id").all(exam.id);
  if (!questions.length) return res.status(400).json({ error: "This examination has no questions yet." });
  res.json({ exam: cleanExam(exam), questions: questions.map(q => ({
    id: q.id, body: q.body, options: JSON.parse(q.options_json), position: q.position
  })) });
});

app.post("/api/exams/:id/submit", auth, (req, res) => {
  if (req.user.role !== "student") return res.status(403).json({ error: "Only student accounts can submit an exam." });
  const exam = db.prepare("SELECT * FROM exams WHERE id=? AND published=1").get(Number(req.params.id));
  if (!exam) return res.status(404).json({ error: "Exam not found." });
  if (db.prepare("SELECT id FROM attempts WHERE exam_id=? AND student_id=?").get(exam.id, req.user.id))
    return res.status(409).json({ error: "You have already submitted this examination." });
  const questions = db.prepare("SELECT id,correct_index FROM questions WHERE exam_id=?").all(exam.id);
  const answers = req.body.answers || {};
  let correct = 0;
  for (const q of questions) if (Number(answers[q.id]) === q.correct_index) correct++;
  const score = correct * exam.marks_per_question;
  const total = questions.length * exam.marks_per_question;
  const info = db.prepare("INSERT INTO attempts(exam_id,student_id,answers_json,score,total) VALUES(?,?,?,?,?)")
    .run(exam.id, req.user.id, JSON.stringify(answers), score, total);
  if (exam.show_result) {
    res.json({ attempt_id: Number(info.lastInsertRowid), score, total,
      percentage: total ? Math.round(score / total * 100) : 0, result_visible: true });
  } else {
    res.json({ attempt_id: Number(info.lastInsertRowid), result_visible: false });
  }
});

app.get("/api/results", auth, (req, res) => {
  const rows = req.user.role === "admin"
    ? db.prepare(`SELECT a.id,a.score,a.total,a.submitted_at,u.username,e.title exam_title
      FROM attempts a JOIN users u ON u.id=a.student_id JOIN exams e ON e.id=a.exam_id ORDER BY a.id DESC`).all()
    : db.prepare(`SELECT a.id,a.score,a.total,a.submitted_at,e.title exam_title
      FROM attempts a JOIN exams e ON e.id=a.exam_id WHERE a.student_id=? ORDER BY a.id DESC`).all(req.user.id);
  res.json(rows);
});

app.post("/api/exams/:id/publish", auth, adminOnly, (req, res) => {
  db.prepare("UPDATE exams SET published=? WHERE id=?").run(req.body.published ? 1 : 0, Number(req.params.id));
  res.json({ ok: true });
});

// Chat is authenticated. Messages are plain text; keep it for classroom use.
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    socket.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch { next(new Error("Authentication required")); }
});
io.on("connection", socket => {
  socket.on("chat:send", raw => {
    const body = String(raw || "").trim().slice(0, 1000);
    if (!body) return;
    const info = db.prepare("INSERT INTO messages(user_id,username,body) VALUES(?,?,?)")
      .run(socket.user.id, socket.user.username, body);
    const msg = db.prepare("SELECT id,username,body,created_at FROM messages WHERE id=?").get(info.lastInsertRowid);
    io.emit("chat:message", msg);
  });
  socket.on("chat:history", () => {
    socket.emit("chat:history", db.prepare("SELECT id,username,body,created_at FROM messages ORDER BY id DESC LIMIT 50").all().reverse());
  });
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
server.listen(PORT, () => console.log(`CBT app running at http://localhost:${PORT}`));
