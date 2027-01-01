const http = require("http");
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const root = __dirname;
const dbPath = path.join(root, "dayline.sqlite");
const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    series_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    category TEXT,
    priority TEXT,
    repeat TEXT,
    series_occurrence INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS migration_state (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000_000) req.destroy(); });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch (error) { reject(error); }
    });
  });
}

function send(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(value));
}

function taskFromRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    seriesId: row.series_id,
    title: row.title,
    description: row.description || "",
    date: row.date,
    completed: Boolean(row.completed),
    skipped: Boolean(row.skipped),
    category: row.category || "Personal",
    priority: row.priority || "normal",
    repeat: row.repeat || "none",
    seriesOccurrence: Boolean(row.series_occurrence)
  };
}

function listTasks() {
  return db.prepare("SELECT * FROM tasks ORDER BY date, rowid").all().map(taskFromRow);
}

function upsertTask(task) {
  db.prepare(`
    INSERT INTO tasks (id, series_id, title, description, date, completed, skipped, category, priority, repeat, series_occurrence)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      series_id=excluded.series_id, title=excluded.title, description=excluded.description, date=excluded.date,
      completed=excluded.completed, skipped=excluded.skipped, category=excluded.category,
      priority=excluded.priority, repeat=excluded.repeat, series_occurrence=excluded.series_occurrence
  `).run(
    task.id, task.seriesId || null, task.title || "", task.description || "", task.date || "",
    task.completed ? 1 : 0, task.skipped ? 1 : 0, task.category || "Personal",
    task.priority || "normal", task.repeat || "none", task.seriesOccurrence ? 1 : 0
  );
}

const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon"
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/api/tasks" && req.method === "GET") {
    return send(res, 200, { tasks: listTasks() });
  }
  if (url.pathname === "/api/tasks/sync" && req.method === "PUT") {
    try {
      const body = await readJson(req);
      const tasks = Array.isArray(body.tasks) ? body.tasks : [];
      db.exec("BEGIN");
      try {
        db.prepare("DELETE FROM tasks").run();
        tasks.forEach(upsertTask);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return send(res, 200, { tasks: listTasks() });
    } catch (error) { return send(res, 400, { error: error.message }); }
  }
  if (url.pathname === "/api/tasks/migrate" && req.method === "POST") {
    try {
      const body = await readJson(req);
      const incoming = Array.isArray(body.tasks) ? body.tasks : [];
      db.prepare("INSERT OR IGNORE INTO migration_state(key, value) VALUES ('localStorageMigrated', 'true')").run();
      db.exec("BEGIN");
      try {
        incoming.forEach((task) => {
          const existing = db.prepare("SELECT id FROM tasks WHERE id = ?").get(task.id);
          if (!existing) upsertTask(task);
        });
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      return send(res, 200, { tasks: listTasks(), migrated: incoming.length });
    } catch (error) { return send(res, 400, { error: error.message }); }
  }
  if (url.pathname === "/api/tasks" && req.method === "POST") {
    try {
      const task = await readJson(req);
      if (!task.id || !task.title) return send(res, 400, { error: "Task id and title are required" });
      upsertTask(task);
      return send(res, 201, { task: taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(task.id)) });
    } catch (error) { return send(res, 400, { error: error.message }); }
  }
  if (url.pathname.startsWith("/api/tasks/") && req.method === "PUT") {
    try {
      const id = decodeURIComponent(url.pathname.slice("/api/tasks/".length));
      const updates = await readJson(req);
      const task = taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(id));
      if (!task) return send(res, 404, { error: "Task not found" });
      const merged = { ...task, ...updates, id };
      upsertTask(merged);
      return send(res, 200, { task: taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(id)) });
    } catch (error) { return send(res, 400, { error: error.message }); }
  }
  if (url.pathname.startsWith("/api/tasks/") && url.pathname.endsWith("/status") && req.method === "PATCH") {
    try {
      const encodedId = url.pathname.slice("/api/tasks/".length, -"/status".length);
      const id = decodeURIComponent(encodedId);
      const updates = await readJson(req);
      let task = taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(id));
      if (!task && id.includes(":")) {
        const seriesId = id.slice(0, id.indexOf(":"));
        const date = id.slice(id.indexOf(":") + 1);
        task = taskFromRow(db.prepare("SELECT * FROM tasks WHERE series_id=?").get(seriesId));
        if (task) {
          task = { ...task, id, date, seriesOccurrence: true, completed: false, skipped: false };
        }
      }
      if (!task) return send(res, 404, { error: "Task not found" });
      const status = updates.status;
      task.completed = status === "done";
      task.skipped = status === "skipped";
      upsertTask(task);
      return send(res, 200, { task: taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(id)) });
    } catch (error) { return send(res, 400, { error: error.message }); }
  }
  if (url.pathname.startsWith("/api/tasks/") && req.method === "DELETE") {
    const id = decodeURIComponent(url.pathname.slice("/api/tasks/".length));
    const task = taskFromRow(db.prepare("SELECT * FROM tasks WHERE id=?").get(id));
    if (task && task.seriesId) {
      db.prepare("DELETE FROM tasks WHERE series_id=? OR id=?").run(task.seriesId, task.seriesId);
    } else {
      db.prepare("DELETE FROM tasks WHERE id=?").run(id);
    }
    return send(res, 200, { deleted: true });
  }

  let filePath = path.join(root, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
  if (!filePath.startsWith(root)) return send(res, 403, { error: "Forbidden" });
  fs.readFile(filePath, (error, data) => {
    if (error) {
      fs.readFile(path.join(root, "index.html"), (fallbackError, fallback) => {
        if (fallbackError) return send(res, 404, { error: "Not found" });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(fallback);
      });
      return;
    }
    res.writeHead(200, { "Content-Type": mime[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, "0.0.0.0", () => {
  console.log(`Dayline listening on port ${port}`);
  console.log(`Local: http://127.0.0.1:${port}`);
});
