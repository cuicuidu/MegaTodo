import {
  Bell,
  Check,
  Circle,
  Clock3,
  GripVertical,
  Minus,
  Plus,
  Settings,
  Trash2,
  X,
  createIcons,
} from "lucide";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./styles.css";

type Priority = "low" | "medium" | "high";

interface TodoTask {
  Id: string;
  Title: string;
  Note: string;
  Completed: boolean;
  Priority: Priority;
  DueDate: string;
  ReminderAt: string;
  RemindedAt: string;
  CreatedAt: string;
  UpdatedAt: string;
  CompletedAt: string;
  Order: number;
}

interface AppState {
  Tasks: TodoTask[];
  AutoStartEnabled: boolean;
  AutoStartHidden: boolean;
  TopMost: boolean;
  Opacity: number;
  HasWindowPosition: boolean;
  WindowLeft: number;
  WindowTop: number;
}

type TabKey = "active" | "completed";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) {
  throw new Error("Missing app root");
}
const appRoot = app;

const DEFAULT_OPACITY = 56;
const MIN_OPACITY = 35;
const MAX_OPACITY = 90;

let state: AppState = {
  Tasks: [],
  AutoStartEnabled: false,
  AutoStartHidden: true,
  TopMost: true,
  Opacity: DEFAULT_OPACITY,
  HasWindowPosition: false,
  WindowLeft: 0,
  WindowTop: 0,
};

let activeTab: TabKey = "active";
let editingTaskId: string | null = null;
let isCreating = false;
let draggedTaskId: string | null = null;
let reminderTitles: string[] = [];
let settingsOpen = false;
const isTauriRuntime = "__TAURI_INTERNALS__" in window;
const currentWindow = isTauriRuntime ? getCurrentWindow() : null;

const icons = {
  Bell,
  Check,
  Circle,
  Clock3,
  GripVertical,
  Minus,
  Plus,
  Settings,
  Trash2,
  X,
};

function clampOpacity(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return DEFAULT_OPACITY;
  }
  return Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(numeric)));
}

function opacityVars(): { shell: string; glass: string } {
  const transparency = clampOpacity(state.Opacity);
  const shellAlpha = Math.min(0.9, Math.max(0.1, 1 - transparency / 100));
  const glassAlpha = Math.max(0.08, shellAlpha - 0.08);
  return {
    shell: shellAlpha.toFixed(2),
    glass: glassAlpha.toFixed(2),
  };
}

function shellStyle(): string {
  const opacity = opacityVars();
  return `--shell-alpha: ${opacity.shell}; --glass-alpha: ${opacity.glass};`;
}

function applyOpacityPreview(): void {
  const shell = document.querySelector<HTMLElement>(".shell");
  if (!shell) return;
  const opacity = opacityVars();
  shell.style.setProperty("--shell-alpha", opacity.shell);
  shell.style.setProperty("--glass-alpha", opacity.glass);
}

function uid(): string {
  if ("crypto" in window && "randomUUID" in window.crypto) {
    return window.crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
}

function pad(value: number): string {
  return value.toString().padStart(2, "0");
}

function nowIso(): string {
  return new Date().toISOString();
}

function localIsoFromParts(date: string, hour: string, minute: string): string {
  return `${date}T${pad(Number(hour))}:${pad(Number(minute))}:00.0000000`;
}

function normalizeDateInput(value: string): string {
  const parsed = parseDate(value);
  if (!parsed) {
    return todayDateInput();
  }
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`;
}

function normalizeHourInput(value: string): string {
  const parsed = parseDate(value);
  return pad(parsed ? parsed.getHours() : new Date().getHours());
}

function normalizeMinuteInput(value: string): string {
  const parsed = parseDate(value);
  return pad(parsed ? parsed.getMinutes() : roundMinute(new Date()).getMinutes());
}

function todayDateInput(): string {
  const today = new Date();
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}

function roundMinute(value: Date): Date {
  const rounded = new Date(value);
  rounded.setSeconds(0, 0);
  const next = Math.ceil((rounded.getMinutes() + 1) / 5) * 5;
  rounded.setMinutes(next);
  return rounded;
}

function parseDate(value: string): Date | null {
  if (!value.trim()) {
    return null;
  }

  const normalized = value.replace(/(\.\d{3})\d+/, "$1");
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return parsed;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function friendlyTime(value: string): string {
  const date = parseDate(value);
  if (!date) {
    return "";
  }

  const today = new Date();
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (sameDay(date, today)) {
    return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  if (sameDay(date, tomorrow)) {
    return `明天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  if (sameDay(date, yesterday)) {
    return `昨天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

function priorityText(priority: Priority): string {
  if (priority === "high") return "高";
  if (priority === "low") return "低";
  return "中";
}

function priorityRank(priority: Priority): number {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
}

function isOverdue(task: TodoTask): boolean {
  const dueDate = parseDate(task.DueDate);
  return Boolean(dueDate && !task.Completed && dueDate.getTime() < Date.now());
}

function taskOrder(task: TodoTask): number {
  const order = Number(task.Order);
  return Number.isFinite(order) && order > 0 ? order : Number.MAX_SAFE_INTEGER;
}

function compareTaskOrder(a: TodoTask, b: TodoTask): number {
  const orderCompare = taskOrder(a) - taskOrder(b);
  if (orderCompare !== 0) return orderCompare;
  return a.CreatedAt.localeCompare(b.CreatedAt);
}

function manualTasksForTab(tab: TabKey): TodoTask[] {
  return [...state.Tasks]
    .filter((task) => (tab === "completed" ? task.Completed : !task.Completed))
    .sort(compareTaskOrder);
}

function normalizeTaskOrders(): void {
  (["active", "completed"] as TabKey[]).forEach((tab) => {
    manualTasksForTab(tab).forEach((task, index) => {
      task.Order = (index + 1) * 1024;
    });
  });
}

function nextOrderFor(completed: boolean, excludeId = ""): number {
  const sameGroupOrders = state.Tasks
    .filter((task) => task.Completed === completed && task.Id !== excludeId)
    .map(taskOrder)
    .filter((order) => order < Number.MAX_SAFE_INTEGER);
  return (sameGroupOrders.length ? Math.max(...sameGroupOrders) : 0) + 1024;
}

function visibleTasks(): TodoTask[] {
  if (activeTab === "completed") {
    return manualTasksForTab("completed").sort(compareCompletedTasks);
  }
  return manualTasksForTab("active").sort(compareActiveTasks);
}

function compareActiveTasks(a: TodoTask, b: TodoTask): number {
  const priorityCompare = priorityRank(b.Priority) - priorityRank(a.Priority);
  if (priorityCompare !== 0) return priorityCompare;
  return compareTaskOrder(a, b);
}

function compareCompletedTasks(a: TodoTask, b: TodoTask): number {
  return completedTime(b).getTime() - completedTime(a).getTime();
}

function completedTime(task: TodoTask): Date {
  return parseDate(task.CompletedAt) ?? parseDate(task.UpdatedAt) ?? parseDate(task.CreatedAt) ?? new Date(0);
}

function emptyTask(): TodoTask {
  const now = nowIso();
  return {
    Id: uid(),
    Title: "",
    Note: "",
    Completed: false,
    Priority: "medium",
    DueDate: "",
    ReminderAt: "",
    RemindedAt: "",
    CreatedAt: now,
    UpdatedAt: now,
    CompletedAt: "",
    Order: nextOrderFor(false),
  };
}

async function loadState(): Promise<void> {
  if (isTauriRuntime) {
    state = await invoke<AppState>("load_state");
  } else {
    state = demoState();
  }
  normalizeLoadedState();

  if (isTauriRuntime) {
    try {
      state.AutoStartEnabled = await invoke<boolean>("get_autostart_enabled");
    } catch (error) {
      console.error("Failed to query autostart state", error);
    }
  }

  render();
}

function normalizeLoadedState(): void {
  if (!Array.isArray(state.Tasks)) {
    state.Tasks = [];
  }
  state.AutoStartEnabled = Boolean(state.AutoStartEnabled);
  state.AutoStartHidden = state.AutoStartHidden !== false;
  state.TopMost = state.TopMost !== false;
  state.Opacity = clampOpacity(state.Opacity);
  normalizeLoadedTasks();
  normalizeTaskOrders();
}

function normalizeLoadedTasks(): void {
  state.Tasks.forEach((task) => {
    if (task.Completed && !task.CompletedAt) {
      task.CompletedAt = task.UpdatedAt || task.CreatedAt || nowIso();
    }
    if (!task.Completed) {
      task.CompletedAt = "";
    }
  });
}

async function persist(): Promise<void> {
  if (isTauriRuntime) {
    await invoke("save_state", { state });
  }
}

async function updateTask(task: TodoTask): Promise<void> {
  task.UpdatedAt = nowIso();
  const index = state.Tasks.findIndex((item) => item.Id === task.Id);
  if (!Number.isFinite(Number(task.Order)) || Number(task.Order) <= 0) {
    task.Order = nextOrderFor(task.Completed, task.Id);
  }
  if (index >= 0) {
    const previous = state.Tasks[index];
    if (previous.Completed !== task.Completed) {
      task.Order = nextOrderFor(task.Completed, task.Id);
      task.CompletedAt = task.Completed ? nowIso() : "";
    }
    if (previous.ReminderAt !== task.ReminderAt) {
      task.RemindedAt = "";
    }
    state.Tasks[index] = task;
  } else {
    task.Order = nextOrderFor(task.Completed, task.Id);
    task.CompletedAt = task.Completed ? nowIso() : "";
    state.Tasks.push(task);
  }
  await persist();
  render();
}

async function quickAdd(title: string): Promise<void> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return;
  const task = emptyTask();
  task.Title = cleanTitle;
  task.Order = nextOrderFor(false);
  state.Tasks.push(task);
  await persist();
  render();
}

async function toggleTask(id: string): Promise<void> {
  const task = state.Tasks.find((item) => item.Id === id);
  if (!task) return;
  task.Completed = !task.Completed;
  task.Order = nextOrderFor(task.Completed, task.Id);
  task.CompletedAt = task.Completed ? nowIso() : "";
  task.UpdatedAt = nowIso();
  await persist();
  render();
}

async function deleteTask(id: string): Promise<void> {
  state.Tasks = state.Tasks.filter((task) => task.Id !== id);
  await persist();
  closeEditor();
  render();
}

async function reorderTask(draggedId: string, targetId: string): Promise<void> {
  if (draggedId === targetId) return;

  const group = manualTasksForTab(activeTab);
  const fromIndex = group.findIndex((task) => task.Id === draggedId);
  const toIndex = group.findIndex((task) => task.Id === targetId);
  if (fromIndex < 0 || toIndex < 0) return;

  const [dragged] = group.splice(fromIndex, 1);
  group.splice(toIndex, 0, dragged);
  group.forEach((task, index) => {
    task.Order = (index + 1) * 1024;
    task.UpdatedAt = nowIso();
  });

  await persist();
  render();
}

async function setTopMost(topmost: boolean): Promise<void> {
  state.TopMost = topmost;
  if (isTauriRuntime) {
    await invoke("set_topmost", { topmost });
  }
  await persist();
  render();
}

async function setAutostartEnabled(enabled: boolean): Promise<void> {
  const previous = state.AutoStartEnabled;
  state.AutoStartEnabled = enabled;
  render();

  try {
    if (isTauriRuntime) {
      await invoke("set_autostart_enabled", { enabled });
      state.AutoStartEnabled = await invoke<boolean>("get_autostart_enabled");
    }
    await persist();
  } catch (error) {
    console.error("Failed to update autostart", error);
    state.AutoStartEnabled = previous;
  }

  render();
}

async function setAutostartHidden(enabled: boolean): Promise<void> {
  state.AutoStartHidden = enabled;
  if (isTauriRuntime) {
    await invoke("set_autostart_hidden", { enabled });
  }
  await persist();
  render();
}

async function setOpacity(value: unknown, save = false): Promise<void> {
  state.Opacity = clampOpacity(value);
  applyOpacityPreview();
  const output = document.querySelector<HTMLOutputElement>("#opacityValue");
  if (output) {
    output.value = `${state.Opacity}%`;
    output.textContent = `${state.Opacity}%`;
  }
  if (save) {
    await persist();
  }
}

async function hideToTray(): Promise<void> {
  if (isTauriRuntime) {
    await invoke("hide_to_tray");
  }
}

function openEditor(task?: TodoTask): void {
  if (task) {
    editingTaskId = task.Id;
    isCreating = false;
  } else {
    editingTaskId = null;
    isCreating = true;
  }
  render();
}

function closeEditor(): void {
  editingTaskId = null;
  isCreating = false;
}

function render(): void {
  const tasks = visibleTasks();
  const activeCount = state.Tasks.filter((task) => !task.Completed).length;

  appRoot.innerHTML = `
    <main class="shell" style="${shellStyle()}">
      <div class="resize-handle resize-n" data-resize-direction="North"></div>
      <div class="resize-handle resize-e" data-resize-direction="East"></div>
      <div class="resize-handle resize-s" data-resize-direction="South"></div>
      <div class="resize-handle resize-w" data-resize-direction="West"></div>
      <div class="resize-handle resize-ne" data-resize-direction="NorthEast"></div>
      <div class="resize-handle resize-nw" data-resize-direction="NorthWest"></div>
      <div class="resize-handle resize-se" data-resize-direction="SouthEast"></div>
      <div class="resize-handle resize-sw" data-resize-direction="SouthWest"></div>
      <section class="glass">
        <header class="topbar drag-zone" data-window-drag>
          <div data-window-drag>
            <h1 data-window-drag>MegaTodo</h1>
          </div>
          <div class="window-actions">
            <button class="icon-button" id="settingsButton" type="button" aria-label="设置" title="设置">
              <i data-lucide="settings"></i>
            </button>
            <button class="icon-button" id="trayButton" type="button" aria-label="最小化到托盘" title="最小化到托盘">
              <i data-lucide="minus"></i>
            </button>
            <button class="icon-button primary" id="addButton" type="button" aria-label="新增任务" title="新增任务">
              <i data-lucide="plus"></i>
            </button>
          </div>
        </header>

        <nav class="tabs" aria-label="任务状态">
          <button class="${activeTab === "active" ? "active" : ""}" id="activeTab" type="button">
            待办
          </button>
          <button class="${activeTab === "completed" ? "active" : ""}" id="completedTab" type="button">
            完成
          </button>
        </nav>

        <form class="quick-add" id="quickAddForm">
          <input id="quickAddInput" autocomplete="off" placeholder="添加单次待办" />
        </form>

        <section class="task-list" aria-label="任务列表">
          ${tasks.length ? renderTaskList(tasks) : renderEmpty()}
        </section>

        <footer class="status-line">
          <span>${activeCount} 个待办</span>
        </footer>
      </section>
      ${renderEditor()}
      ${renderReminder()}
      ${renderSettings()}
    </main>
  `;

  createIcons({ icons });
  bindEvents();
}

function renderTaskList(tasks: TodoTask[]): string {
  if (activeTab === "completed") {
    return renderCompletedSections(tasks);
  }
  return tasks.map(renderTask).join("");
}

function renderCompletedSections(tasks: TodoTask[]): string {
  const groups: Array<{ key: string; title: string; tasks: TodoTask[] }> = [
    { key: "day", title: "过去一天", tasks: [] },
    { key: "week", title: "过去一周", tasks: [] },
    { key: "month", title: "过去一个月", tasks: [] },
    { key: "year", title: "过去一年", tasks: [] },
    { key: "older", title: "更早", tasks: [] },
  ];

  tasks.forEach((task) => {
    groups[completedGroupIndex(task)].tasks.push(task);
  });

  return groups
    .filter((group) => group.tasks.length > 0)
    .map(
      (group) => `
        <section class="completed-group" data-group="${group.key}">
          <h2>${group.title}</h2>
          ${group.tasks.map(renderTask).join("")}
        </section>
      `,
    )
    .join("");
}

function completedGroupIndex(task: TodoTask): number {
  const ageMs = Date.now() - completedTime(task).getTime();
  const ageDays = Math.max(0, ageMs / 86_400_000);
  if (ageDays <= 1) return 0;
  if (ageDays <= 7) return 1;
  if (ageDays <= 30) return 2;
  if (ageDays <= 365) return 3;
  return 4;
}

function renderTask(task: TodoTask): string {
  const due = friendlyTime(task.DueDate);
  const reminder = friendlyTime(task.ReminderAt);
  const meta = [
    due ? `<span class="${isOverdue(task) ? "danger" : ""}"><i data-lucide="clock-3"></i>${due}</span>` : "",
    reminder ? `<span><i data-lucide="bell"></i>${reminder}</span>` : "",
  ]
    .filter(Boolean)
    .join("");
  const canDrag = activeTab === "active";

  return `
    <article class="task ${canDrag ? "" : "no-drag"} ${task.Completed ? "done" : ""} ${
      isOverdue(task) ? "overdue" : ""
    }" data-task-id="${
      task.Id
    }">
      ${
        canDrag
          ? `<span class="drag-handle" data-action="drag" aria-label="拖动排序" title="拖动排序">
              <i data-lucide="grip-vertical"></i>
            </span>`
          : ""
      }
      <button class="check-button" type="button" data-action="toggle" aria-label="${
        task.Completed ? "取消完成" : "完成任务"
      }">
        <i data-lucide="${task.Completed ? "check" : "circle"}"></i>
      </button>
      <button class="task-body" type="button" data-action="edit">
        <span class="task-title">${escapeHtml(task.Title)}</span>
        ${task.Note ? `<span class="task-note">${escapeHtml(task.Note)}</span>` : ""}
        <span class="task-meta">${meta}</span>
      </button>
      <span class="priority ${task.Priority}">${priorityText(task.Priority)}</span>
    </article>
  `;
}

function renderReminder(): string {
  if (reminderTitles.length === 0) {
    return "";
  }

  return `
    <div class="reminder-backdrop">
      <section class="reminder-panel" role="alert">
        <div class="reminder-head">
          <h2>待办提醒</h2>
          <button class="icon-button" id="dismissReminder" type="button" aria-label="关闭提醒">
            <i data-lucide="x"></i>
          </button>
        </div>
        <ul>
          ${reminderTitles.map((title) => `<li>${escapeHtml(title)}</li>`).join("")}
        </ul>
      </section>
    </div>
  `;
}

function renderSettings(): string {
  if (!settingsOpen) {
    return "";
  }

  return `
    <div class="settings-backdrop" id="settingsBackdrop">
      <section class="settings-panel" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
        <div class="settings-head">
          <h2 id="settingsTitle">设置</h2>
          <button class="icon-button" id="closeSettings" type="button" aria-label="关闭设置">
            <i data-lucide="x"></i>
          </button>
        </div>

        <label class="setting-row">
          <span>开机自启动</span>
          <input class="setting-toggle" id="autoStartEnabled" type="checkbox" ${state.AutoStartEnabled ? "checked" : ""} />
        </label>

        <label class="setting-row">
          <span>开机后后台运行</span>
          <input class="setting-toggle" id="autoStartHidden" type="checkbox" ${state.AutoStartHidden ? "checked" : ""} />
        </label>

        <label class="setting-row">
          <span>永远置顶</span>
          <input class="setting-toggle" id="topMostSetting" type="checkbox" ${state.TopMost ? "checked" : ""} />
        </label>

        <label class="setting-row range-setting">
          <span>透明度</span>
          <span class="range-row">
            <input id="opacityRange" type="range" min="${MIN_OPACITY}" max="${MAX_OPACITY}" value="${clampOpacity(
              state.Opacity,
            )}" />
            <output id="opacityValue">${clampOpacity(state.Opacity)}%</output>
          </span>
        </label>
      </section>
    </div>
  `;
}

function renderEmpty(): string {
  return `
    <div class="empty">
      <i data-lucide="circle"></i>
      <p>${activeTab === "completed" ? "还没有完成记录" : "今天很清爽"}</p>
    </div>
  `;
}

function renderEditor(): string {
  const editingTask = editingTaskId ? state.Tasks.find((task) => task.Id === editingTaskId) : null;
  if (!editingTask && !isCreating) {
    return "";
  }

  const task = editingTask ? { ...editingTask } : emptyTask();
  const dueEnabled = Boolean(task.DueDate);
  const reminderEnabled = Boolean(task.ReminderAt);

  return `
    <div class="modal-backdrop">
      <form class="editor" id="editorForm">
        <div class="editor-head">
          <h2>${isCreating ? "新增任务" : "编辑任务"}</h2>
          <button class="icon-button" id="closeEditor" type="button" aria-label="关闭">
            <i data-lucide="x"></i>
          </button>
        </div>

        <label class="field">
          <span>标题</span>
          <input id="editTitle" required maxlength="120" value="${escapeHtml(task.Title)}" />
        </label>

        <label class="field">
          <span>备注</span>
          <textarea id="editNote" rows="3" maxlength="600">${escapeHtml(task.Note)}</textarea>
        </label>

        <div class="split-row">
          <label class="field">
            <span>优先级</span>
            <select id="editPriority">
              ${renderPriorityOption("low", task.Priority)}
              ${renderPriorityOption("medium", task.Priority)}
              ${renderPriorityOption("high", task.Priority)}
            </select>
          </label>
          <label class="switch-field">
            <input id="editCompleted" type="checkbox" ${task.Completed ? "checked" : ""} />
            <span>已完成</span>
          </label>
        </div>

        ${renderDateTimeFields("due", "截止", task.DueDate, dueEnabled)}
        ${renderDateTimeFields("reminder", "提醒", task.ReminderAt, reminderEnabled)}

        <div class="editor-actions">
          ${!isCreating ? `<button class="danger-button" id="deleteButton" type="button"><i data-lucide="trash-2"></i>删除</button>` : ""}
          <button class="text-button" id="cancelEdit" type="button">取消</button>
          <button class="save-button" type="submit">保存</button>
        </div>
      </form>
    </div>
  `;
}

function renderPriorityOption(value: Priority, selected: Priority): string {
  const labels: Record<Priority, string> = {
    low: "低",
    medium: "中",
    high: "高",
  };
  return `<option value="${value}" ${selected === value ? "selected" : ""}>${labels[value]}</option>`;
}

function renderDateTimeFields(prefix: string, label: string, value: string, enabled: boolean): string {
  const fallback = roundMinute(new Date());
  const dateValue = value ? normalizeDateInput(value) : `${fallback.getFullYear()}-${pad(fallback.getMonth() + 1)}-${pad(fallback.getDate())}`;
  const hourValue = value ? normalizeHourInput(value) : pad(fallback.getHours());
  const minuteValue = value ? normalizeMinuteInput(value) : pad(fallback.getMinutes());

  return `
    <fieldset class="datetime">
      <label class="switch-field">
        <input id="${prefix}Enabled" type="checkbox" ${enabled ? "checked" : ""} />
        <span>${label}</span>
      </label>
      <div class="time-grid ${enabled ? "" : "disabled"}" id="${prefix}Grid">
        <input id="${prefix}Date" type="date" value="${dateValue}" ${enabled ? "" : "disabled"} />
        <select id="${prefix}Hour" ${enabled ? "" : "disabled"} aria-label="${label}小时">
          ${numberOptions(0, 23, hourValue)}
        </select>
        <select id="${prefix}Minute" ${enabled ? "" : "disabled"} aria-label="${label}分钟">
          ${numberOptions(0, 59, minuteValue)}
        </select>
      </div>
    </fieldset>
  `;
}

function numberOptions(from: number, to: number, selected: string): string {
  let html = "";
  for (let value = from; value <= to; value += 1) {
    const text = pad(value);
    html += `<option value="${text}" ${text === selected ? "selected" : ""}>${text}</option>`;
  }
  return html;
}

function bindEvents(): void {
  document.querySelector<HTMLButtonElement>("#settingsButton")?.addEventListener("click", () => {
    settingsOpen = true;
    render();
  });
  document.querySelector<HTMLButtonElement>("#trayButton")?.addEventListener("click", () => {
    void hideToTray();
  });
  document.querySelector<HTMLButtonElement>("#addButton")?.addEventListener("click", () => openEditor());
  document.querySelector<HTMLButtonElement>("#dismissReminder")?.addEventListener("click", () => {
    reminderTitles = [];
    render();
  });
  document.querySelector<HTMLButtonElement>("#activeTab")?.addEventListener("click", () => {
    activeTab = "active";
    render();
  });
  document.querySelector<HTMLButtonElement>("#completedTab")?.addEventListener("click", () => {
    activeTab = "completed";
    render();
  });

  document.querySelector<HTMLFormElement>("#quickAddForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const input = document.querySelector<HTMLInputElement>("#quickAddInput");
    if (!input) return;
    void quickAdd(input.value);
  });

  document.querySelectorAll<HTMLElement>("[data-task-id]").forEach((element) => {
    const id = element.dataset.taskId;
    if (!id) return;
    element.querySelector<HTMLElement>('[data-action="toggle"]')?.addEventListener("click", () => {
      void toggleTask(id);
    });
    element.querySelector<HTMLElement>('[data-action="edit"]')?.addEventListener("click", () => {
      const task = state.Tasks.find((item) => item.Id === id);
      if (task) openEditor(task);
    });
    const dragHandle = element.querySelector<HTMLElement>('[data-action="drag"]');
    dragHandle?.addEventListener("pointerdown", (event) => {
      if (!isPrimaryLeftPointer(event)) return;
      event.preventDefault();
      event.stopPropagation();
      draggedTaskId = id;
      element.classList.add("dragging");
      dragHandle.setPointerCapture(event.pointerId);
    });
    dragHandle?.addEventListener("pointermove", (event) => {
      if (draggedTaskId !== id) return;
      event.preventDefault();
      clearDragTargets();
      const target = taskElementAtPoint(event.clientX, event.clientY);
      if (target && target.dataset.taskId !== id) {
        target.classList.add("drag-over");
      }
    });
    dragHandle?.addEventListener("pointerup", (event) => {
      if (draggedTaskId !== id) return;
      event.preventDefault();
      const target = taskElementAtPoint(event.clientX, event.clientY);
      const targetId = target?.dataset.taskId;
      draggedTaskId = null;
      clearDragMarkers();
      if (targetId && targetId !== id) {
        void reorderTask(id, targetId);
      }
    });
    dragHandle?.addEventListener("pointercancel", () => {
      draggedTaskId = null;
      clearDragMarkers();
    });
  });
  bindSettings();
  bindEditor();
  bindWindowChrome();
}

function clearDragMarkers(): void {
  document.querySelectorAll<HTMLElement>(".task.dragging, .task.drag-over").forEach((element) => {
    element.classList.remove("dragging", "drag-over");
  });
}

function clearDragTargets(): void {
  document.querySelectorAll<HTMLElement>(".task.drag-over").forEach((element) => {
    element.classList.remove("drag-over");
  });
}

function taskElementAtPoint(x: number, y: number): HTMLElement | null {
  const element = document.elementFromPoint(x, y);
  return element instanceof HTMLElement ? element.closest<HTMLElement>("[data-task-id]") : null;
}

function bindWindowChrome(): void {
  document.querySelectorAll<HTMLElement>("[data-window-drag]").forEach((element) => {
    element.addEventListener("pointerdown", (event) => {
      if (!isPrimaryLeftPointer(event) || isInteractiveTarget(event.target)) return;
      void currentWindow?.startDragging();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-resize-direction]").forEach((element) => {
    element.addEventListener("pointerdown", (event) => {
      if (!isPrimaryLeftPointer(event)) return;
      const direction = element.dataset.resizeDirection;
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      void currentWindow?.startResizeDragging(direction as never);
    });
  });
}

function isPrimaryLeftPointer(event: PointerEvent): boolean {
  return event.isPrimary && event.button === 0;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return Boolean(target.closest("button, input, textarea, select, label, a, .task-list, .editor, .settings-panel"));
}

function bindSettings(): void {
  document.querySelector<HTMLButtonElement>("#closeSettings")?.addEventListener("click", () => {
    settingsOpen = false;
    render();
  });

  document.querySelector<HTMLDivElement>("#settingsBackdrop")?.addEventListener("click", (event) => {
    if (event.target === event.currentTarget) {
      settingsOpen = false;
      render();
    }
  });

  document.querySelector<HTMLInputElement>("#autoStartEnabled")?.addEventListener("change", (event) => {
    void setAutostartEnabled((event.currentTarget as HTMLInputElement).checked);
  });

  document.querySelector<HTMLInputElement>("#autoStartHidden")?.addEventListener("change", (event) => {
    void setAutostartHidden((event.currentTarget as HTMLInputElement).checked);
  });

  document.querySelector<HTMLInputElement>("#topMostSetting")?.addEventListener("change", (event) => {
    void setTopMost((event.currentTarget as HTMLInputElement).checked);
  });

  const opacityRange = document.querySelector<HTMLInputElement>("#opacityRange");
  opacityRange?.addEventListener("input", () => {
    void setOpacity(opacityRange.value);
  });
  opacityRange?.addEventListener("change", () => {
    void setOpacity(opacityRange.value, true);
  });
}

function bindEditor(): void {
  const form = document.querySelector<HTMLFormElement>("#editorForm");
  if (!form) return;

  document.querySelector<HTMLButtonElement>("#closeEditor")?.addEventListener("click", () => {
    closeEditor();
    render();
  });
  document.querySelector<HTMLButtonElement>("#cancelEdit")?.addEventListener("click", () => {
    closeEditor();
    render();
  });
  document.querySelector<HTMLButtonElement>("#deleteButton")?.addEventListener("click", () => {
    if (editingTaskId) {
      void deleteTask(editingTaskId);
    }
  });

  ["due", "reminder"].forEach((prefix) => {
    const enabled = document.querySelector<HTMLInputElement>(`#${prefix}Enabled`);
    enabled?.addEventListener("change", () => updateDateTimeEnabled(prefix, enabled.checked));
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const original = editingTaskId ? state.Tasks.find((task) => task.Id === editingTaskId) : null;
    const task = original ? { ...original } : emptyTask();

    task.Title = readValue("#editTitle");
    task.Note = readValue("#editNote");
    task.Priority = readValue("#editPriority") as Priority;
    task.Completed = Boolean(document.querySelector<HTMLInputElement>("#editCompleted")?.checked);
    task.DueDate = readDateTime("due");
    task.ReminderAt = readDateTime("reminder");
    task.UpdatedAt = nowIso();
    if (!original) {
      task.CreatedAt = task.UpdatedAt;
    }

    if (!task.Title.trim()) {
      document.querySelector<HTMLInputElement>("#editTitle")?.focus();
      return;
    }

    closeEditor();
    void updateTask(task);
  });
}

function updateDateTimeEnabled(prefix: string, enabled: boolean): void {
  document.querySelector(`#${prefix}Grid`)?.classList.toggle("disabled", !enabled);
  ["Date", "Hour", "Minute"].forEach((suffix) => {
    const input = document.querySelector<HTMLInputElement | HTMLSelectElement>(`#${prefix}${suffix}`);
    if (input) input.disabled = !enabled;
  });
}

function readDateTime(prefix: string): string {
  const enabled = document.querySelector<HTMLInputElement>(`#${prefix}Enabled`)?.checked;
  if (!enabled) return "";
  const date = readValue(`#${prefix}Date`) || todayDateInput();
  const hour = readValue(`#${prefix}Hour`) || "00";
  const minute = readValue(`#${prefix}Minute`) || "00";
  return localIsoFromParts(date, hour, minute);
}

function readValue(selector: string): string {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
  return element?.value.trim() ?? "";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

if (isTauriRuntime) {
  void listen<AppState>("state-updated", (event) => {
    state = event.payload;
    normalizeLoadedState();
    render();
  });
  void listen<{ Titles: string[] }>("reminder-due", (event) => {
    reminderTitles = event.payload.Titles;
    render();
  });
}

void loadState();

function demoState(): AppState {
  const taskOne = emptyTask();
  taskOne.Title = "5月做完简历";
  taskOne.DueDate = localIsoFromParts(todayDateInput(), "18", "30");
  const taskTwo = emptyTask();
  taskTwo.Title = "水声学分会投稿截止6.15";
  taskTwo.Priority = "high";
  taskTwo.ReminderAt = localIsoFromParts(todayDateInput(), "09", "05");
  const taskThree = emptyTask();
  taskThree.Title = "六月底前航天一院提前批投递简历";
  taskThree.Note = "准备材料和版本确认";
  return {
    Tasks: [taskOne, taskTwo, taskThree],
    AutoStartEnabled: false,
    AutoStartHidden: true,
    TopMost: true,
    Opacity: DEFAULT_OPACITY,
    HasWindowPosition: false,
    WindowLeft: 0,
    WindowTop: 0,
  };
}
