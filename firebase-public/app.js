const STORAGE_KEY = "dayline-tasks-v1";
const STORAGE_BACKUP_KEY = "dayline-tasks-backup-v1";
const THEME_KEY = "dayline-theme";
const ONBOARDING_KEY = "dayline-onboarding-v1";

const $ = (selector) => document.querySelector(selector);
const taskList = $("#taskList");
const taskComposer = $("#taskComposer");
const taskInput = $("#taskInput");

let selectedDate = toDateKey(new Date());
let activeView = "day";
let tasks = loadTasks();
let taskSearchQuery = "";
let taskFilter = "all";
let undoSnapshot = null;

const POWER_PRINCIPLES = [
  { text: "Win attention by doing the work before asking to be seen.", law: "Law 6 · Cultivate attention" },
  { text: "Move calmly: not every disagreement deserves your energy.", law: "Law 9 · Win through action" },
  { text: "Keep your next step visible only to the person who needs to see it.", law: "Law 3 · Guard your intentions" },
  { text: "Make small promises, keep them, and let consistency create trust.", law: "Law 43 · Win hearts and minds" },
  { text: "Choose depth over noise; mastery makes the room notice.", law: "Law 7 · Let others work for you" },
  { text: "Preserve your options until action becomes unmistakably clear.", law: "Law 29 · Plan for the end" },
  { text: "Use a quiet pause to turn reaction into a better decision.", law: "Law 36 · Ignore what distracts" },
  { text: "Build allies through useful, specific acts—never empty promises.", law: "Law 10 · Avoid the unhappy" },
  { text: "Let your actions set the standard while your ego stays in the background.", law: "Law 1 · Rise without conflict" },
  { text: "Every finished task is a smaller world brought under control.", law: "Law 16 · Create strategic scarcity" },
  { text: "Make room for reflection, then move with precision.", law: "Law 32 · Master timing" },
  { text: "End the day with evidence of progress, not only intention.", law: "Law 35 · Master the moment" }
];

const firstQuoteIndex = (() => {
  const today = new Date();
  return Math.floor(
    (Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(today.getFullYear(), 0, 0)) / 86400000
  ) % POWER_PRINCIPLES.length;
})();
let quoteIndex = firstQuoteIndex;

function renderDailyQuote() {
  const principle = POWER_PRINCIPLES[quoteIndex];
  $("#dailyQuote").textContent = principle.text;
  $("#dailyQuoteSource").textContent = `Daily principle · ${principle.law}`;
}

function toDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function fromDateKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function loadTasks() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved)) return saved;
  } catch (_) {}

  try {
    const backup = JSON.parse(localStorage.getItem(STORAGE_BACKUP_KEY));
    if (Array.isArray(backup)) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(backup));
      return backup;
    }
  } catch (_) {}

  const today = toDateKey(new Date());
  if (localStorage.getItem(ONBOARDING_KEY) !== "complete") {
    return [];
  }
  return [
    { id: createId(), title: "Review project priorities", date: today, completed: true, category: "Work" },
    { id: createId(), title: "Finish FDE learning session", date: today, completed: false, category: "Learning" },
    { id: createId(), title: "Take a 30-minute walk", date: today, completed: false, category: "Personal" },
    { id: createId(), title: "Plan tomorrow’s schedule", date: today, completed: false, category: "Planning" }
  ];
}

function createId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `task-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function saveTasks() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(tasks));
  saveTasksToIndexedDb();
  if (window.DaylineCloud) {
    window.DaylineCloud.saveAllTasks(tasks).catch(() => {});
  }
  fetch("/api/tasks/sync", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tasks })
  }).catch(() => {});
}

function openDaylineDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      resolve(null);
      return;
    }
    const request = indexedDB.open("dayline-local", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("workspace")) {
        db.createObjectStore("workspace");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveTasksToIndexedDb() {
  try {
    const db = await openDaylineDb();
    if (!db) return;
    const transaction = db.transaction("workspace", "readwrite");
    transaction.objectStore("workspace").put(tasks, "tasks");
  } catch (_) {}
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function getTasksForDate(dateKey) {
  const expanded = [];
  const seen = new Set();

  const date = fromDateKey(dateKey);
  tasks.forEach((task) => {
    if (task.seriesOccurrence) return;
    if (!task.seriesId) {
      if (task.date === dateKey) expanded.push(task);
      return;
    }
    const start = fromDateKey(task.date);
    if (date < start) return;

    let matches = false;
    if (task.repeat === "daily") matches = true;
    if (task.repeat === "weekly") {
      matches = Math.floor((date - start) / 86400000) % 7 === 0;
    }
    if (task.repeat === "monthly") {
      matches = date.getDate() === start.getDate();
    }
    if (task.repeat === "yearly") {
      matches = date.getFullYear() === start.getFullYear();
    }
    if (!matches) return;

    const key = `${task.seriesId}:${dateKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    const override = tasks.find((item) =>
      item.seriesOccurrence && item.seriesId === task.seriesId && item.date === dateKey
    );
    expanded.push({
      ...task,
      id: `${task.seriesId}:${dateKey}`,
      date: dateKey,
      occurrenceOf: task.seriesId,
      completed: Boolean(override?.completed),
      skipped: Boolean(override?.skipped),
      seriesOccurrence: true
    });
  });

  return expanded;
}

function getPeriodTasks() {
  const selected = fromDateKey(selectedDate);
  if (activeView === "history") {
    return getExpandedTasksBetween(new Date(selected.getFullYear(), 0, 1), new Date(selected.getFullYear(), 11, 31))
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  if (activeView === "year") {
    return getExpandedTasksBetween(new Date(selected.getFullYear(), 0, 1), new Date(selected.getFullYear(), 11, 31));
  }
  if (activeView === "month") {
    return getExpandedTasksBetween(
      new Date(selected.getFullYear(), selected.getMonth(), 1),
      new Date(selected.getFullYear(), selected.getMonth() + 1, 0)
    );
  }
  return getTasksForDate(selectedDate);
}

function getExpandedTasksBetween(start, end) {
  const expanded = [];
  const seen = new Set();
  const current = new Date(start);
  while (current <= end) {
    getTasksForDate(toDateKey(current)).forEach((task) => {
      const key = `${task.seriesId || task.id}:${task.date}`;
      if (!seen.has(key)) {
        seen.add(key);
        expanded.push(task);
      }
    });
    current.setDate(current.getDate() + 1);
  }
  return expanded;
}

function calculatePercent(items) {
  if (!items.length) return 0;
  return Math.round((items.filter((task) => task.completed).length / items.length) * 100);
}

function repeatLabel(repeat) {
  return {
    daily: "Repeats every day",
    weekly: "Repeats every week",
    monthly: "Repeats every month",
    yearly: "Repeats every day this year"
  }[repeat] || "Repeats";
}

function getRepeatDates(startDateKey, repeat) {
  const start = fromDateKey(startDateKey);
  if (repeat === "none") return [startDateKey];

  if (repeat === "daily") {
    const dates = [];
    const current = new Date(start);
    for (let index = 0; index < 366 * 50; index++) {
      dates.push(toDateKey(current));
      current.setDate(current.getDate() + 1);
    }
    return dates;
  }

  if (repeat === "yearly") {
    const dates = [];
    const end = new Date(start.getFullYear(), 11, 31);
    const current = new Date(start.getFullYear(), 0, 1);
    while (current <= end) {
      dates.push(toDateKey(current));
      current.setDate(current.getDate() + 1);
    }
    return dates;
  }

  const dates = [];
  const end = new Date(start.getFullYear(), 11, 31);
  const current = new Date(start);
  const step = repeat === "weekly" ? 7 : 1;
  const monthTarget = start.getDate();

  while (current <= end) {
    if (repeat === "monthly") {
      const daysInMonth = new Date(current.getFullYear(), current.getMonth() + 1, 0).getDate();
      current.setDate(Math.min(monthTarget, daysInMonth));
      dates.push(toDateKey(current));
      current.setMonth(current.getMonth() + 1);
    } else {
      dates.push(toDateKey(current));
      current.setDate(current.getDate() + step);
    }
  }
  return dates;
}

function renderDateStrip() {
  const date = fromDateKey(selectedDate);
  const strip = $("#dateStrip");
  strip.innerHTML = "";
  for (let offset = -3; offset <= 3; offset++) {
    const current = new Date(date);
    current.setDate(date.getDate() + offset);
    const key = toDateKey(current);
    const button = document.createElement("button");
    button.className = "date-item";
    if (key === selectedDate) button.classList.add("active");
    if (getTasksForDate(key).length) button.classList.add("has-task");
    button.innerHTML = `<span>${current.toLocaleDateString("en-US", { weekday: "short" })}</span><strong>${current.getDate()}</strong>`;
    button.addEventListener("click", () => {
      selectedDate = key;
      activeView = "day";
      setActiveNav();
      render();
    });
    strip.appendChild(button);
  }
}

function renderTasks() {
  const selected = fromDateKey(selectedDate);
  let items = getPeriodTasks();
  const search = taskSearchQuery.trim().toLowerCase();
  if (search) {
    items = items.filter((task) =>
      task.title.toLowerCase().includes(search)
      || (task.description || "").toLowerCase().includes(search)
      || (task.category || "").toLowerCase().includes(search)
    );
  }
  if (taskFilter === "open") items = items.filter((task) => !task.completed && !task.skipped);
  if (taskFilter === "completed") items = items.filter((task) => task.completed);
  if (taskFilter === "high") items = items.filter((task) => task.priority === "high");
  $("#taskCount").textContent = `${items.length} ${items.length === 1 ? "task" : "tasks"}`;

  if (!items.length) {
    taskList.innerHTML = `<div class="empty-state"><strong>Nothing here yet</strong><span>Add a task and build your momentum.</span></div>`;
    return;
  }

  const visibleItems = activeView === "day"
    ? items
    : activeView === "history"
      ? items.slice().sort((a, b) => b.date.localeCompare(a.date))
      : items.slice().sort((a, b) => a.date.localeCompare(b.date));

  taskList.innerHTML = visibleItems.map((task) => {
    const sourceId = task.seriesId || task.id;
    const repeatValue = task.repeat || "none";
    const dateLabel = activeView === "day"
      ? (task.category || "Task")
      : fromDateKey(task.date).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: activeView === "history" ? "numeric" : undefined
        });
    return `
      <article class="task-item ${task.completed ? "completed" : ""} ${task.skipped ? "skipped" : ""} priority-${escapeHtml(task.priority || "normal")}" data-id="${task.id}">
        <div>
          <span class="task-name">${escapeHtml(task.title)}</span>
          ${task.description ? `<span class="task-description">${escapeHtml(task.description)}</span>` : ""}
          <label class="task-repeat-control" title="Change repeat schedule">
            <svg viewBox="0 0 24 24"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.5 9A7 7 0 0 1 18 6l2 2M17.5 15A7 7 0 0 1 6 18l-2-2"/></svg>
            <select data-source-id="${escapeHtml(sourceId)}" aria-label="Repeat schedule">
              <option value="none" ${repeatValue === "none" ? "selected" : ""}>Does not repeat</option>
              <option value="daily" ${repeatValue === "daily" ? "selected" : ""}>Repeats every day</option>
              <option value="weekly" ${repeatValue === "weekly" ? "selected" : ""}>Repeats every week</option>
              <option value="monthly" ${repeatValue === "monthly" ? "selected" : ""}>Repeats every month</option>
              <option value="yearly" ${repeatValue === "yearly" ? "selected" : ""}>Repeats every day this year</option>
            </select>
          </label>
          <span class="task-meta">${dateLabel}</span>
        </div>
        <div class="task-actions">
          <button class="status-button done-button ${task.completed ? "active" : ""}" aria-label="Mark task done" title="Done">Done</button>
          <button class="status-button skipped-button ${task.skipped ? "active" : ""}" aria-label="Mark task skipped" title="Skipped">Skipped</button>
          <button class="edit-button" aria-label="Edit task">✎</button>
          <button class="delete-button" aria-label="Delete task">×</button>
        </div>
      </article>`;
  }).join("");

  taskList.querySelectorAll(".task-item").forEach((item) => {
    const id = item.dataset.id;
    item.querySelector(".done-button").addEventListener("click", () => setTaskStatus(id, "done"));
    item.querySelector(".skipped-button").addEventListener("click", () => setTaskStatus(id, "skipped"));
    item.querySelector(".delete-button").addEventListener("click", () => deleteTask(id));
    item.querySelector(".edit-button").addEventListener("click", () => openTaskEditor(id));
    item.querySelector(".task-repeat-control select").addEventListener("change", (event) => {
      setTaskRepeat(event.target.dataset.sourceId, event.target.value);
    });
  });
}

function setTaskRepeat(sourceId, repeat) {
  let baseTask = tasks.find((task) => task.id === sourceId);
  if (!baseTask) {
    baseTask = tasks.find((task) => task.seriesId === sourceId);
  }
  if (!baseTask) return;

  if (repeat === "none") {
    baseTask.repeat = "none";
    baseTask.seriesId = null;
  } else {
    baseTask.repeat = repeat;
    baseTask.seriesId = baseTask.seriesId || createId();
  }

  if (repeat === "yearly") {
    baseTask.date = `${fromDateKey(baseTask.date).getFullYear()}-01-01`;
  }

  tasks.forEach((task) => {
    if (task.seriesOccurrence && task.seriesId === baseTask.seriesId) {
      task.repeat = repeat;
    }
  });

  saveTasks();
  render();
}

function renderProgress() {
  const items = getPeriodTasks();
  const completed = items.filter((task) => task.completed).length;
  const percent = calculatePercent(items);
  $("#progressPercent").textContent = `${percent}%`;
  $("#progressRing").style.setProperty("--percent", `${percent * 3.6}deg`);
  $("#totalStat").textContent = items.length;
  $("#doneStat").textContent = completed;
  $("#leftStat").textContent = items.length - completed;

  updateMascot(items, completed, percent);

  if (activeView === "history") {
    $("#progressLabel").textContent = "ALL-TIME PROGRESS";
    $("#progressTitle").textContent = "Task history";
  } else if (activeView === "year") {
    $("#progressLabel").textContent = "YEARLY PROGRESS";
    $("#progressTitle").textContent = String(fromDateKey(selectedDate).getFullYear());
  } else if (activeView === "month") {
    $("#progressLabel").textContent = "MONTHLY PROGRESS";
    $("#progressTitle").textContent = fromDateKey(selectedDate).toLocaleDateString("en-US", { month: "long" });
  } else {
    $("#progressLabel").textContent = "DAILY PROGRESS";
    $("#progressTitle").textContent = "Today";
  }
}

function applyPlanningStyle() {
  const goal = localStorage.getItem("dayline-planning-goal") || "Balanced";
  const companionKicker = $("#mascotKicker");
  if (!companionKicker) return;
  if (goal === "Focused") {
    companionKicker.textContent = "FOCUS MODE";
  } else if (goal === "Ambitious") {
    companionKicker.textContent = "MOMENTUM MODE";
  } else {
    companionKicker.textContent = "YOUR DAILY GUIDE";
  }
}

function updateMascot(items, completed, percent) {
  const card = $("#mascotCard");
  const title = $("#mascotTitle");
  const message = $("#mascotMessage");
  const profileName = localStorage.getItem("dayline-profile-name");
  card.classList.remove("celebrating");
  card.dataset.state = "idle";
  const greeting = profileName ? `Hi ${profileName}!` : null;
  const goal = localStorage.getItem("dayline-planning-goal") || "Balanced";
  const goalMessage = goal === "Focused"
    ? "Protect the next block and finish one clear task."
    : goal === "Ambitious"
      ? "Aim high: choose the next win and build momentum."
      : "One focused task can change the pace of your day.";

  if (!items.length) {
    title.textContent = greeting || "Ready when you are!";
    message.textContent = goalMessage;
  } else if (percent === 100) {
    title.textContent = greeting || "All done — amazing!";
    message.textContent = "You completed every task. Take a bow!";
    card.classList.add("celebrating");
    card.dataset.state = "complete";
  } else if (percent >= 50) {
    title.textContent = goal === "Focused"
      ? (greeting || "Stay focused!")
      : goal === "Ambitious"
        ? (greeting || "Strong momentum!")
        : (greeting || "Great progress!");
    message.textContent = goal === "Focused"
      ? `${completed} complete — protect the next focus block.`
      : goal === "Ambitious"
        ? `${completed} complete — aim for the next strong win.`
        : `${completed} down — keep going, you’re almost there.`;
    card.dataset.state = "progress";
  } else {
    title.textContent = goal === "Focused"
      ? (greeting || "Protect your focus.")
      : goal === "Ambitious"
        ? (greeting || "Push the pace.")
        : (greeting || "You’ve got this!");
    message.textContent = goal === "Focused"
      ? `${items.length - completed} left — complete the most important one first.`
      : goal === "Ambitious"
        ? `${items.length - completed} left — turn the next task into a win.`
        : `${items.length - completed} ${items.length - completed === 1 ? "task" : "tasks"} left — one step at a time.`;
  }
}

function renderBarChart() {
  const chart = $("#barChart");
  const selected = fromDateKey(selectedDate);
  const year = selected.getFullYear();
  const month = activeView === "day" ? selected.getMonth() : selected.getMonth();
  chart.innerHTML = "";

  for (let index = 0; index < 12; index++) {
    const monthTasks = getExpandedTasksBetween(
      new Date(year, index, 1),
      new Date(year, index + 1, 0)
    );
    const percent = calculatePercent(monthTasks);
    const column = document.createElement("div");
    column.className = `bar-column ${index === month ? "current" : ""}`;
    column.title = `${percent}%`;
    column.innerHTML = `<div class="bar-track"><div class="bar-fill" style="height:${Math.max(percent, monthTasks.length ? 5 : 0)}%"></div></div><span>${new Intl.DateTimeFormat("en-US", { month: "narrow" }).format(new Date(year, index, 1))}</span>`;
    chart.appendChild(column);
  }

  const monthTasks = getExpandedTasksBetween(
    new Date(year, month, 1),
    new Date(year, month + 1, 0)
  );
  $("#monthName").textContent = new Intl.DateTimeFormat("en-US", { month: "long" }).format(selected);
  $("#monthPercent").textContent = `${calculatePercent(monthTasks)}%`;
}

function renderYearCard() {
  const year = fromDateKey(selectedDate).getFullYear();
  const items = getExpandedTasksBetween(new Date(year, 0, 1), new Date(year, 11, 31));
  const percent = calculatePercent(items);
  const yearPercent = document.querySelector("#yearPercent");
  yearPercent.textContent = `${percent}%`;
  $("#yearCard p").textContent = `${year} GOAL`;
  $("#yearMessage").textContent = percent >= 70
    ? "Well done — keep shining!"
    : percent > 0
      ? "You’re building momentum."
      : "Every small win counts.";
}

function renderStreak() {
  let streak = 0;
  const cursor = new Date();
  const todayItems = getTasksForDate(toDateKey(cursor));
  if (!todayItems.length || !todayItems.some((task) => task.completed)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (true) {
    const items = getTasksForDate(toDateKey(cursor));
    if (!items.length || !items.some((task) => task.completed)) break;
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  $("#streakCount").textContent = `${streak} ${streak === 1 ? "day" : "days"}`;
  $("#streakMessage").textContent = streak
    ? "Consistency is becoming your advantage."
    : "Complete a task today to begin.";
}

function renderHeading() {
  const date = fromDateKey(selectedDate);
  const todayKey = toDateKey(new Date());
  if (activeView === "history") {
    $("#eyebrow").textContent = "TASK HISTORY";
    $("#pageTitle").textContent = "Previous months";
    $("#listTitle").textContent = "All past tasks";
  } else if (activeView === "year") {
    $("#eyebrow").textContent = "YEARLY SUMMARY";
    $("#pageTitle").textContent = String(date.getFullYear());
    $("#listTitle").textContent = "Tasks this year";
  } else if (activeView === "month") {
    $("#eyebrow").textContent = "MONTHLY SUMMARY";
    $("#pageTitle").textContent = date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    $("#listTitle").textContent = "Tasks this month";
  } else {
    $("#eyebrow").textContent = selectedDate === todayKey ? "TODAY" : date.toLocaleDateString("en-US", { weekday: "long" }).toUpperCase();
    $("#pageTitle").textContent = selectedDate === todayKey ? "My day" : date.toLocaleDateString("en-US", { month: "long", day: "numeric" });
    if (selectedDate === todayKey) {
      const goal = localStorage.getItem("dayline-planning-goal")
        || "Balanced";
      $("#listTitle").textContent = goal === "Focused"
        ? "Today’s tasks · Let’s keep a focused week"
        : goal === "Ambitious"
          ? "Today’s tasks · Ready for an ambitious week?"
          : "Today’s tasks · Let’s keep a balanced week";
    } else {
      $("#listTitle").textContent = "Tasks for the day";
    }
  }
}

function render() {
  renderHeading();
  renderDateStrip();
  renderTasks();
  renderProgress();
  renderBarChart();
  renderYearCard();
  renderStreak();
  renderDailyQuote();
  applyPlanningStyle();
}

function toggleTask(id) {
  setTaskStatus(id, "done");
}

function setTaskStatus(id, status) {
  const task = tasks.find((item) => item.id === id)
    || tasks.find((item) => item.seriesId && id.startsWith(`${item.seriesId}:`));
  if (!task) return;

  const isOccurrence = id.includes(":") && task.seriesId;
  const occurrenceDate = isOccurrence ? id.slice(id.indexOf(":") + 1) : task.date;

  if (isOccurrence) {
    let occurrence = tasks.find((item) => item.id === id);
    if (!occurrence) {
      occurrence = {
        ...task,
        id,
        date: occurrenceDate,
        completed: false,
        skipped: false,
        seriesOccurrence: true
      };
      tasks.push(occurrence);
    }
    if (status === "done") {
      occurrence.completed = !occurrence.completed;
      occurrence.skipped = false;
    } else {
      occurrence.skipped = !occurrence.skipped;
      occurrence.completed = false;
    }
  } else {
    if (status === "done") {
      task.completed = !task.completed;
      task.skipped = false;
    } else {
      task.skipped = !task.skipped;
      task.completed = false;
    }
  }

  saveTasks();
  render();
  if ((status === "done" && (isOccurrence
    ? tasks.find((item) => item.id === id)?.completed
    : task.completed))) {
    celebrate();
  }
}

function deleteTask(id) {
  const task = tasks.find((item) => item.id === id)
    || tasks.find((item) => item.seriesId && id.startsWith(`${item.seriesId}:`));
  if (!task) return;
  undoSnapshot = tasks.map((item) => ({ ...item }));
  if (task.seriesId) {
    const confirmed = window.confirm("Delete this entire repeating series?");
    if (!confirmed) return;
    tasks = tasks.filter((item) => item.seriesId !== task.seriesId);
  } else {
    tasks = tasks.filter((item) => item.id !== id);
  }
  saveTasks();
  render();
  showUndoToast("Task deleted");
}

function showUndoToast(message) {
  $("#toastMessage").textContent = message;
  $("#toast").classList.add("show");
  const undo = $("#toastUndo");
  undo.hidden = false;
  window.setTimeout(() => {
    $("#toast").classList.remove("show");
    undo.hidden = true;
  }, 5000);
}

$("#toastUndo").addEventListener("click", () => {
  if (!undoSnapshot) return;
  tasks = undoSnapshot.map((item) => ({ ...item }));
  undoSnapshot = null;
  saveTasks();
  render();
  $("#toast").classList.remove("show");
  $("#toastUndo").hidden = true;
});

let editingTaskId = null;

function openTaskEditor(id) {
  const task = tasks.find((item) => item.id === id)
    || tasks.find((item) => item.seriesId && id.startsWith(`${item.seriesId}:`));
  if (!task) return;
  editingTaskId = task.id;
  $("#editTitle").value = task.title || "";
  $("#editDescription").value = task.description || "";
  $("#editCategory").value = task.category || "Personal";
  $("#editPriority").value = task.priority || "normal";
  $("#editSheet").classList.add("open");
  window.setTimeout(() => $("#editTitle").focus(), 220);
}

function closeTaskEditor() {
  $("#editSheet").classList.remove("open");
  editingTaskId = null;
}

$("#editBackdrop").addEventListener("click", closeTaskEditor);
$("#editClose").addEventListener("click", closeTaskEditor);
$("#editForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!editingTaskId) return;
  const title = $("#editTitle").value.trim();
  if (!title) return;
  const task = tasks.find((item) => item.id === editingTaskId);
  if (!task) return;
  task.title = title;
  task.description = $("#editDescription").value.trim();
  task.category = $("#editCategory").value;
  task.priority = $("#editPriority").value;
  saveTasks();
  closeTaskEditor();
  render();
  showUndoToast("Task updated");
});

function addTask(title) {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  const description = $("#taskDescription").value.trim();
  const category = $("#taskCategory").value;
  const priority = $("#taskPriority").value;
  const repeat = $("#taskRepeat").value;
  const seriesId = repeat === "none" ? null : createId();
  const taskDate = repeat === "yearly"
    ? `${fromDateKey(selectedDate).getFullYear()}-01-01`
    : selectedDate;

  tasks.push({
    id: createId(),
    seriesId,
    title: cleanTitle,
    description,
    date: taskDate,
    completed: false,
    category,
    priority,
    repeat
  });
  saveTasks();
  taskInput.value = "";
  $("#taskDescription").value = "";
  $("#taskRepeat").value = "none";
  taskComposer.classList.remove("open");
  render();
}

function celebrate() {
  $("#toastMessage").textContent = "One step closer to your goal.";
  $("#toast").classList.add("show");
  const confetti = $("#confetti");
  confetti.innerHTML = "";
  for (let index = 0; index < 28; index++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.top = `${-10 - Math.random() * 20}px`;
    piece.style.background = ["#2f7d64", "#e09a55", "#837c9a", "#d8c65a"][index % 4];
    piece.style.animationDelay = `${Math.random() * 0.35}s`;
    confetti.appendChild(piece);
  }
  window.setTimeout(() => $("#toast").classList.remove("show"), 2600);
  window.setTimeout(() => { confetti.innerHTML = ""; }, 1900);
}

function setActiveNav() {
  document.querySelectorAll(".nav-item[data-view]").forEach((item) => {
    item.classList.toggle("active", item.dataset.view === activeView);
  });
}

$("#taskComposer").addEventListener("submit", (event) => {
  event.preventDefault();
  addTask(taskInput.value);
});

$("#taskSearch").addEventListener("input", (event) => {
  taskSearchQuery = event.target.value;
  renderTasks();
});
$("#taskFilter").addEventListener("change", (event) => {
  taskFilter = event.target.value;
  renderTasks();
});

$("#addTaskButton").addEventListener("click", () => {
  taskComposer.classList.toggle("open");
  if (taskComposer.classList.contains("open")) taskInput.focus();
});

document.querySelectorAll(".nav-item[data-view]").forEach((button) => {
  button.addEventListener("click", () => {
    activeView = button.dataset.view;
    setActiveNav();
    render();
  });
});

function moveSelectedDate(days) {
  const date = fromDateKey(selectedDate);
  date.setDate(date.getDate() + days);
  selectedDate = toDateKey(date);
  activeView = "day";
  setActiveNav();
  render();
}

$("#previousDate").addEventListener("click", () => moveSelectedDate(-1));
$("#nextDate").addEventListener("click", () => moveSelectedDate(1));
$("#scrollLeft").addEventListener("click", () => moveSelectedDate(-7));
$("#scrollRight").addEventListener("click", () => moveSelectedDate(7));
$("#todayButton").addEventListener("click", () => {
  selectedDate = toDateKey(new Date());
  activeView = "day";
  setActiveNav();
  render();
});

$("#phonePreviewButton").addEventListener("click", () => {
  window.open("phone-preview.html", "_blank", "popup,width=430,height=880");
});



$("#themeButton").addEventListener("click", () => {
  document.body.classList.toggle("dark");
  localStorage.setItem(THEME_KEY, document.body.classList.contains("dark") ? "dark" : "light");
});

if (localStorage.getItem(THEME_KEY) === "dark") {
  document.body.classList.add("dark");
}

const profileSheet = $("#profileSheet");
const profileNameInput = $("#profileNameInput");
const notificationToggle = $("#notificationToggle");
const notificationStatus = $("#notificationStatus");

function setProfileName(name) {
  const cleanName = name.trim();
  if (!cleanName) return false;
  localStorage.setItem("dayline-profile-name", cleanName);
  if (window.DaylineCloud) {
    window.DaylineCloud.saveProfile({
      name: cleanName,
      goal: localStorage.getItem("dayline-planning-goal") || "Balanced",
      dailyReminders: localStorage.getItem("dayline-daily-reminders") === "enabled",
      updatedAt: new Date().toISOString()
    }).catch(() => {});
  }
  const profileName = document.querySelector(".profile strong");
  const avatar = document.querySelector(".avatar");
  if (profileName) profileName.textContent = `${cleanName}’s workspace`;
  if (avatar) avatar.textContent = cleanName.charAt(0).toUpperCase();
  return true;
}

function openProfile() {
  profileNameInput.value = localStorage.getItem("dayline-profile-name") || "";
  const profileGoal = localStorage.getItem("dayline-planning-goal") || "Balanced";
  selectedGoal = profileGoal;
  document.querySelectorAll("[data-profile-goal]").forEach((option) => {
    option.classList.toggle("selected", option.dataset.profileGoal === profileGoal);
  });
  notificationToggle.checked = localStorage.getItem("dayline-daily-reminders") === "enabled";
  updateNotificationStatus();
  profileSheet.classList.add("open");
  window.setTimeout(() => profileNameInput.focus(), 220);
}

function closeProfile() {
  profileSheet.classList.remove("open");
}

function updateNotificationStatus() {
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const installed = window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true;

  if (ios && !installed) {
    notificationStatus.textContent = "Add Dayline to Home Screen before enabling";
    notificationToggle.disabled = false;
  } else if (!("Notification" in window)) {
    notificationStatus.textContent = "Notifications are not supported by this browser";
    notificationToggle.disabled = true;
  } else if (Notification.permission === "denied") {
    notificationStatus.textContent = "Blocked — enable notifications in Safari settings";
  } else if (notificationToggle.checked) {
    notificationStatus.textContent = "Daily reminders enabled";
  } else {
    notificationStatus.textContent = "Get notified about pending tasks";
  }
}

async function showPendingTaskNotification() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (localStorage.getItem("dayline-daily-reminders") !== "enabled") return;

  const today = toDateKey(new Date());
  const pending = getTasksForDate(today).filter((task) => !task.completed);
  if (!pending.length) return;

  const lastReminder = localStorage.getItem("dayline-last-reminder-date");
  if (lastReminder === today) return;

  const name = localStorage.getItem("dayline-profile-name");
  const title = name ? `Hi ${name}, you have pending tasks` : "You have pending tasks";
  const body = `${pending.length} task${pending.length === 1 ? " remains" : "s remain"} for today.`;

  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, {
      body,
      icon: "./icon.svg",
      badge: "./icon.svg",
      tag: "dayline-daily-tasks",
      data: { url: "./" }
    });
  } else {
    new Notification(title, { body, icon: "./icon.svg", tag: "dayline-daily-tasks" });
  }
  localStorage.setItem("dayline-last-reminder-date", today);
}

async function sendTestNotification() {
  if (!("Notification" in window)) {
    notificationStatus.textContent = "Notifications are not supported by this browser";
    return;
  }

  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const installed = window.matchMedia("(display-mode: standalone)").matches
    || window.navigator.standalone === true;
  if (ios && !installed) {
    notificationStatus.textContent = "Install Dayline before testing notifications";
    return;
  }

  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") {
    notificationToggle.checked = false;
    localStorage.setItem("dayline-daily-reminders", "disabled");
    updateNotificationStatus();
    return;
  }

  localStorage.setItem("dayline-daily-reminders", "enabled");
  notificationToggle.checked = true;
  updateNotificationStatus();
  const name = localStorage.getItem("dayline-profile-name");
  const title = name ? `Hi ${name}!` : "Dayline reminder";

  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, {
      body: "Test reminder — Dayline notifications are working.",
      icon: "./icon.svg",
      badge: "./icon.svg",
      tag: "dayline-test",
      data: { url: "./" }
    });
  } else {
    new Notification(title, {
      body: "Test reminder — Dayline notifications are working.",
      icon: "./icon.svg",
      tag: "dayline-test"
    });
  }
}

$("#profileButton").addEventListener("click", openProfile);
$("#mobileProfileButton").addEventListener("click", openProfile);
document.querySelectorAll("[data-profile-goal]").forEach((option) => {
  option.addEventListener("click", () => {
    selectedGoal = option.dataset.profileGoal;
    localStorage.setItem("dayline-planning-goal", selectedGoal);
    document.querySelectorAll("[data-profile-goal]").forEach((item) => {
      item.classList.toggle("selected", item === option);
    });
    applyPlanningStyle();
  });
});
$("#profileClose").addEventListener("click", closeProfile);
$("#profileBackdrop").addEventListener("click", closeProfile);
$("#notificationTest").addEventListener("click", sendTestNotification);
$("#profileSave").addEventListener("click", async () => {
  const saved = setProfileName(profileNameInput.value);
  if (!saved) {
    profileNameInput.focus();
    return;
  }
  localStorage.setItem("dayline-planning-goal", selectedGoal);
  if (window.DaylineCloud) {
    window.DaylineCloud.saveProfile({
      name: profileNameInput.value.trim(),
      goal: selectedGoal,
      dailyReminders: notificationToggle.checked,
      updatedAt: new Date().toISOString()
    }).catch(() => {});
  }

  if (notificationToggle.checked) {
    if ("Notification" in window) {
      const permission = Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
      if (permission === "granted") {
        localStorage.setItem("dayline-daily-reminders", "enabled");
        await showPendingTaskNotification();
      } else {
        notificationToggle.checked = false;
        localStorage.setItem("dayline-daily-reminders", "disabled");
      }
    } else {
      notificationToggle.checked = false;
    }
  } else {
    localStorage.setItem("dayline-daily-reminders", "disabled");
  }

  updateNotificationStatus();
  render();
  closeProfile();
});

notificationToggle.addEventListener("change", async () => {
  if (notificationToggle.checked) {
    const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const installed = window.matchMedia("(display-mode: standalone)").matches
      || window.navigator.standalone === true;
    if (ios && !installed) {
      notificationToggle.checked = false;
      updateNotificationStatus();
      return;
    }
    if (!("Notification" in window)) {
      notificationToggle.checked = false;
      updateNotificationStatus();
      return;
    }
    const permission = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
    if (permission === "granted") {
      localStorage.setItem("dayline-daily-reminders", "enabled");
      notificationToggle.checked = true;
      if (window.DaylineCloud) {
        window.DaylineCloud.saveProfile({
          name: localStorage.getItem("dayline-profile-name") || "",
          goal: localStorage.getItem("dayline-planning-goal") || "Balanced",
          dailyReminders: true,
          updatedAt: new Date().toISOString()
        }).catch(() => {});
      }
    } else {
      notificationToggle.checked = false;
      localStorage.setItem("dayline-daily-reminders", "disabled");
    }
  } else {
    localStorage.setItem("dayline-daily-reminders", "disabled");
    notificationToggle.checked = false;
    if (window.DaylineCloud) {
      window.DaylineCloud.saveProfile({
        name: localStorage.getItem("dayline-profile-name") || "",
        goal: localStorage.getItem("dayline-planning-goal") || "Balanced",
        dailyReminders: false,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }
  }
  updateNotificationStatus();
});

if (localStorage.getItem("dayline-daily-reminders") === "enabled") {
  window.setTimeout(showPendingTaskNotification, 1500);
  window.setInterval(showPendingTaskNotification, 60 * 60 * 1000);
}

function playNewYearCelebration() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const notes = [261.63, 329.63, 392, 523.25, 392, 523.25];
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.16;
      oscillator.type = "triangle";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.30);
    });
  } catch (_) {}
}

function getYearSummary(year) {
  const yearTasks = getExpandedTasksBetween(new Date(year, 0, 1), new Date(year, 11, 31));
  const completed = yearTasks.filter((task) => task.completed).length;
  return {
    total: yearTasks.length,
    completed,
    percent: yearTasks.length ? Math.round((completed / yearTasks.length) * 100) : 0
  };
}

function showNewYearCelebration(force = false) {
  const now = new Date();
  const priorYear = now.getFullYear() - 1;
  const key = `dayline-new-year-${priorYear}`;

  if (!force && localStorage.getItem(key) === "shown") return;

  const summary = getYearSummary(priorYear);
  const name = localStorage.getItem("dayline-profile-name");
  $("#newYearNumber").textContent = String(now.getFullYear());
  $("#newYearGreeting").textContent = name ? `Happy New Year, ${name}!` : "Happy New Year!";
  $("#newYearCompleted").textContent = String(summary.completed);
  $("#newYearPercent").textContent = `${summary.percent}%`;

  if (summary.percent >= 80) {
    $("#newYearMessage").textContent = "Exceptional year. Keep showing up—the next great year starts with today.";
  } else if (summary.percent >= 50) {
    $("#newYearMessage").textContent = "Strong momentum. Carry what worked into the new year and stay ahead of your tasks.";
  } else if (summary.total) {
    $("#newYearMessage").textContent = "Every step still counts. Reset with focus, plan clearly, and make this your strongest year.";
  } else {
    $("#newYearMessage").textContent = "A fresh start is here. Add your first task and begin building momentum right away.";
  }

  $("#newYearSheet").classList.add("open");
  localStorage.setItem(key, "shown");
  playNewYearCelebration();
  celebrate();
  if (navigator.vibrate) navigator.vibrate([120, 80, 120]);
}

function closeNewYearCelebration() {
  $("#newYearSheet").classList.remove("open");
}

$("#newYearBackdrop").addEventListener("click", closeNewYearCelebration);
$("#newYearClose").addEventListener("click", closeNewYearCelebration);
$("#newYearDone").addEventListener("click", closeNewYearCelebration);

function scheduleNewYearCelebration() {
  const now = new Date();
  const isNewYearMidnight = now.getMonth() === 0 && now.getDate() === 1 && now.getHours() === 0;
  if (isNewYearMidnight) showNewYearCelebration(false);

  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  window.setTimeout(() => {
    showNewYearCelebration(false);
    scheduleNewYearCelebration();
  }, Math.max(1000, nextMidnight.getTime() - now.getTime()));
}

scheduleNewYearCelebration();

const initialProfileName = localStorage.getItem("dayline-profile-name");
if (initialProfileName) {
  const profileName = document.querySelector(".profile strong");
  const avatar = document.querySelector(".avatar");
  if (profileName) profileName.textContent = `${initialProfileName}’s workspace`;
  if (avatar) avatar.textContent = initialProfileName.charAt(0).toUpperCase();
  notificationToggle.checked = localStorage.getItem("dayline-daily-reminders") === "enabled";
  updateNotificationStatus();
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

let onboardingStep = 0;
let selectedGoal = localStorage.getItem("dayline-planning-goal") || "Balanced";
let onboardingName = localStorage.getItem("dayline-profile-name") || "";

const onboardingScreens = [
  {
    step: "MAKE IT YOURS",
    title: "What should we call you?",
    text: "Use a name that makes Dayline feel personal.",
    button: "Continue",
    fields: '<input class="onboarding-input" id="onboardingName" maxlength="40" placeholder="Your name" autocomplete="name" />'
  },
  {
    step: "CHOOSE YOUR RHYTHM",
    title: "What kind of week are you building?",
    text: "Dayline will adapt your progress and encouragement to your rhythm.",
    button: "Start planning",
    fields: `
      <div class="goal-options" role="radiogroup" aria-label="Planning goal">
        <button class="goal-option ${selectedGoal === "Balanced" ? "selected" : ""}" type="button" data-goal="Balanced"><span>◒</span><strong>Balanced Week</strong><small>Steady pace</small></button>
        <button class="goal-option ${selectedGoal === "Focused" ? "selected" : ""}" type="button" data-goal="Focused"><span>◎</span><strong>Focused Week</strong><small>Fewer priorities</small></button>
        <button class="goal-option ${selectedGoal === "Ambitious" ? "selected" : ""}" type="button" data-goal="Ambitious"><span>↗</span><strong>Ambitious Week</strong><small>More to achieve</small></button>
      </div>`
  }
];

function renderOnboarding() {
  const screen = onboardingScreens[onboardingStep];
  $("#onboardingStep").textContent = screen.step;
  $("#onboardingTitle").textContent = screen.title;
  $("#onboardingText").textContent = screen.text;
  $("#onboardingNext").innerHTML = `${screen.button} <span>→</span>`;
  $("#onboardingFields").innerHTML = screen.fields;

  document.querySelectorAll(".onboarding-progress span").forEach((dot, index) => {
    dot.classList.toggle("active", index === onboardingStep);
  });

  document.querySelectorAll(".goal-option").forEach((option) => {
    option.addEventListener("click", () => {
      selectedGoal = option.dataset.goal;
      document.querySelectorAll(".goal-option").forEach((item) => item.classList.remove("selected"));
      option.classList.add("selected");
    });
  });
}

function finishOnboarding() {
  if (onboardingName) {
    setProfileName(onboardingName);
  }
  localStorage.setItem("dayline-planning-goal", selectedGoal);
  if (window.DaylineCloud) {
    window.DaylineCloud.saveProfile({
      name: localStorage.getItem("dayline-profile-name") || "",
      goal: selectedGoal,
      updatedAt: new Date().toISOString()
    }).catch(() => {});
  }
  localStorage.setItem(ONBOARDING_KEY, "complete");
  $("#onboarding").classList.add("hidden");
  render();
  window.setTimeout(() => { $("#onboarding").remove(); }, 220);
}

$("#onboardingNext").addEventListener("click", () => {
  if (onboardingStep === 0) {
    const nameInput = $("#onboardingName");
    if (nameInput) onboardingName = nameInput.value.trim();
  }
  if (onboardingStep < onboardingScreens.length - 1) {
    onboardingStep += 1;
    renderOnboarding();
  } else {
    finishOnboarding();
  }
});

$("#onboardingClose").addEventListener("click", finishOnboarding);

const savedProfileName = localStorage.getItem("dayline-profile-name");
if (savedProfileName) {
  const profileName = document.querySelector(".profile strong");
  if (profileName) profileName.textContent = `${savedProfileName}’s workspace`;
}

if (localStorage.getItem(ONBOARDING_KEY) === "complete") {
  $("#onboarding").remove();
} else if (!window.DaylineCloud) {
  renderOnboarding();
}

render();

async function restoreTasksFromIndexedDb() {
  try {
    const db = await openDaylineDb();
    if (!db) return;
    const transaction = db.transaction("workspace", "readonly");
    const request = transaction.objectStore("workspace").get("tasks");
    request.onsuccess = () => {
      const stored = request.result;
      if (!localStorage.getItem(STORAGE_KEY) && Array.isArray(stored)) {
        tasks = stored;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
        localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(stored));
        render();
      }
    };
  } catch (_) {}
}

restoreTasksFromIndexedDb();

async function hydrateFromDatabase() {
  try {
    if (window.DaylineCloud) {
      try {
        const cloudProfile = await window.DaylineCloud.getProfile();
        if (cloudProfile && cloudProfile.name) {
          setProfileName(cloudProfile.name);
          localStorage.setItem(ONBOARDING_KEY, "complete");
          if (cloudProfile.goal) {
            localStorage.setItem("dayline-planning-goal", cloudProfile.goal);
            selectedGoal = cloudProfile.goal;
          }
          if (typeof cloudProfile.dailyReminders === "boolean") {
            localStorage.setItem(
              "dayline-daily-reminders",
              cloudProfile.dailyReminders ? "enabled" : "disabled"
            );
            notificationToggle.checked = cloudProfile.dailyReminders;
          }
          const onboarding = $("#onboarding");
          if (onboarding) onboarding.remove();
          applyPlanningStyle();
        } else {
          const onboarding = $("#onboarding");
          if (onboarding) renderOnboarding();
        }
      } catch (_) {}
      await new Promise((resolve) => {
        window.DaylineCloud.start(({ connected, tasks: cloudTasks }) => {
          if (connected && Array.isArray(cloudTasks)) {
            if (cloudTasks.length) {
              tasks = cloudTasks;
              localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
              localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(tasks));
              saveTasksToIndexedDb();
              render();
            } else {
              const localTasks = loadTasks();
              if (Array.isArray(localTasks) && localTasks.length) {
                tasks = localTasks;
                window.DaylineCloud.saveAllTasks(localTasks).catch(() => {});
              }
            }
          }
          resolve();
        });
      });
    }
    const response = await fetch("/api/tasks", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    const serverTasks = Array.isArray(data.tasks) ? data.tasks : [];
    if (serverTasks.length) {
      tasks = serverTasks;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
      localStorage.setItem(STORAGE_BACKUP_KEY, JSON.stringify(tasks));
    } else {
      const local = loadTasks();
      if (Array.isArray(local) && local.length) {
        await fetch("/api/tasks/migrate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tasks: local })
        }).catch(() => {});
      }
    }
  } catch (_) {}
  render();
}

hydrateFromDatabase();

window.setInterval(() => {
  quoteIndex = (quoteIndex + 1) % POWER_PRINCIPLES.length;
  const quoteCard = document.querySelector(".quote-card");
  if (quoteCard) quoteCard.classList.add("changing");
  window.setTimeout(() => {
    renderDailyQuote();
    if (quoteCard) quoteCard.classList.remove("changing");
  }, 180);
}, 12000);
