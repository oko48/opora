/* Опора — логика приложения. Без зависимостей, всё хранится в localStorage. */
'use strict';

/* ---------- Замок по коду (v3) ---------- */
// В исходниках лежит только SHA-256 от `код + ':' + соль`, самого кода здесь нет.
const LOCK_SALT = 'opora.salt.v1';
const LOCK_DIGEST = 'e1fb39f20f3b262d082682741ca559df246b21517a96b4328f1655476d7c9d77';
const UNLOCK_KEY = 'opora.unlocked';
let appStarted = false;
let unlockedMem = false; // запасной вариант, если sessionStorage недоступен
let earlyInstallPrompt = null; // beforeinstallprompt может прийти, пока экран заблокирован
window.addEventListener('beforeinstallprompt', (e) => {
  if (appStarted) return;
  e.preventDefault();
  earlyInstallPrompt = e;
});

function isUnlocked() {
  try { if (sessionStorage.getItem(UNLOCK_KEY) === '1') return true; } catch (e) { /* пусто */ }
  return unlockedMem;
}
async function sha256hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}
function lockScreen() {
  document.body.classList.add('locked');
  document.getElementById('lock').hidden = false;
  const inp = document.getElementById('lock-pin');
  inp.value = '';
  document.getElementById('lock-msg').textContent = '';
  setTimeout(() => inp.focus(), 50);
}
function unlockScreen() {
  document.getElementById('lock').hidden = true;
  document.body.classList.remove('locked');
  if (!appStarted) { appStarted = true; startApp(); }
}
function lockFail(msg) {
  const form = document.getElementById('lock-form');
  document.getElementById('lock-pin').value = '';
  document.getElementById('lock-msg').textContent = msg;
  form.classList.remove('shake');
  void form.offsetWidth; // перезапуск анимации
  form.classList.add('shake');
  if (navigator.vibrate) navigator.vibrate(120);
  document.getElementById('lock-pin').focus();
}
let lockBusy = false;
document.getElementById('lock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (lockBusy) return;
  const pin = document.getElementById('lock-pin').value.trim();
  if (!pin) return;
  if (!(window.crypto && crypto.subtle)) { lockFail('Нужно HTTPS-соединение'); return; }
  lockBusy = true;
  let ok = false;
  try { ok = (await sha256hex(pin + ':' + LOCK_SALT)) === LOCK_DIGEST; } catch (err) { ok = false; }
  lockBusy = false;
  if (!ok) { lockFail('Неверный код'); return; }
  unlockedMem = true;
  try { sessionStorage.setItem(UNLOCK_KEY, '1'); } catch (err) { /* останется только в памяти */ }
  unlockScreen();
});
document.getElementById('lock-form').addEventListener('animationend', (e) => e.currentTarget.classList.remove('shake'));
// Возврат из фона: если сессия закрыта — снова замок
document.addEventListener('visibilitychange', () => { if (!document.hidden && !isUnlocked()) lockScreen(); });

function startApp() {
  const KEY = 'opora.v1';
  const TIMER_KEY = 'opora.timer';
  // Чек-лист дня: каждый пункт привязан к части суток
  const CHECKS = [
    { id: 'planDay', title: 'Запланировал день: знаю свои 3 задачи', phase: 'morning' },
    { id: 'eatFrog', title: 'Начал день с главной задачи', phase: 'morning' },
    { id: 'focus60', title: 'Блок фокуса 60+ минут', phase: 'day' },
    { id: 'notifOff', title: 'Работал без уведомлений', phase: 'day' },
    { id: 'dayReview', title: 'Провёл анализ дня', phase: 'evening' },
    { id: 'closeDay', title: 'Закрыл день — в голове пусто', phase: 'evening' }
  ];
  const PHASE_ORDER = { morning: 0, day: 1, evening: 2 };
  const GREETINGS = {
    morning: { title: 'Доброе утро ☀', hint: 'Загляни в план на сегодня' },
    day: { title: 'Добрый день', hint: 'Самое время для блока фокуса' },
    evening: { title: 'Добрый вечер 🌆', hint: 'Удели 3 минуты анализу дня' },
    night: { title: 'Ночь 🌙', hint: 'Пора отдыхать — завтра новый день' }
  };
  const DURATIONS = [60, 75, 90];
  let deferredPrompt = null; // событие beforeinstallprompt

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  /* ---------- Даты (локальные, не UTC) ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
  const todayKey = () => ymd(new Date());
  const tomorrowKey = () => ymd(addDays(new Date(), 1));
  const weekStartKey = () => ymd(mondayOf(new Date()));
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const human = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

  /* ---------- Части суток (по локальному getHours) ---------- */
  // morning 05–12, day 12–18, evening 18–23, night 23–05
  function phaseOf(h) {
    if (h >= 5 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'day';
    if (h >= 18 && h < 23) return 'evening';
    return 'night';
  }
  // Позиция текущего момента на шкале фаз дня: ночь до 5:00 — всё впереди, после 23:00 — всё позади
  function phaseRank(d) {
    const h = d.getHours(), p = phaseOf(h);
    if (p === 'night') return h >= 23 ? 3 : -1;
    return PHASE_ORDER[p];
  }

  /* ---------- Утилиты ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  };
  let toastTimer = 0;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  /* ---------- Хранилище ---------- */
  function emptyState() {
    return { version: 1, days: {}, inbox: [], reviews: [], settings: { targetFocusMinutes: 90 } };
  }
  function normalize(s) {
    const base = emptyState();
    if (!s || typeof s !== 'object') return base;
    return {
      version: 1,
      days: s.days && typeof s.days === 'object' ? s.days : {},
      inbox: Array.isArray(s.inbox) ? s.inbox : [],
      reviews: Array.isArray(s.reviews) ? s.reviews : [],
      settings: Object.assign(base.settings, s.settings || {})
    };
  }
  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return emptyState(); }
  }
  let state = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { toast('Не удалось сохранить данные'); }
  }
  // Создаёт запись дня, если её нет, и дополняет недостающие поля
  function day(key) {
    let d = state.days[key];
    if (!d) d = state.days[key] = {};
    if (!Array.isArray(d.plan)) d.plan = [];
    if (!Array.isArray(d.planDone)) d.planDone = [];
    if (!d.checklist) d.checklist = {};
    CHECKS.forEach((c) => { if (typeof d.checklist[c.id] !== 'boolean') d.checklist[c.id] = false; });
    if (typeof d.focusSeconds !== 'number') d.focusSeconds = 0;
    if (!Array.isArray(d.inboxRefs)) d.inboxRefs = [];
    return d;
  }
  // Чтение без создания записи
  const peekDay = (key) => state.days[key] || null;
  const checkCount = (d) => (d && d.checklist ? CHECKS.filter((c) => d.checklist[c.id]).length : 0);

  /* ---------- Навигация ---------- */
  let currentTab = 'today';
  function showTab(tab) {
    currentTab = tab;
    $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + tab; });
    $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $('#title').textContent = $('#view-' + tab).dataset.title;
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- Экран «Сегодня» ---------- */
  function renderToday() {
    const key = todayKey();
    const d = peekDay(key) || { checklist: {}, plan: [], planDone: [], focusSeconds: 0 };
    const fmin = Math.floor((d.focusSeconds || 0) / 60);
    const now = new Date();

    // Приветствие и подсказка по текущей части суток
    const g = GREETINGS[phaseOf(now.getHours())];
    $('#greeting').innerHTML = `<p class="greet">${esc(g.title)}</p><p class="muted">${esc(g.hint)}</p>`;

    // Сортировка: сначала текущая фаза, затем будущие, затем прошедшие (порядок внутри группы — как в CHECKS)
    const rank = phaseRank(now);
    const group = (c) => {
      const p = PHASE_ORDER[c.phase];
      return p === rank ? 0 : p > rank ? 1 : 2;
    };
    const items = CHECKS.map((c, i) => ({ c, i, g: group(c) }))
      .sort((a, b) => a.g - b.g || a.i - b.i);
    const reviewSaved = !!d.review;

    $('#checklist').innerHTML = items.map(({ c, g: grp }) => {
      const on = !!(d.checklist && d.checklist[c.id]);
      let sub = '';
      if (c.id === 'focus60') sub = `<span class="sub">Сегодня в фокусе: ${fmin} мин${fmin >= 60 ? '' : ' · отметится сам после 60'}</span>`;
      if (c.id === 'dayReview') sub = `<span class="sub">${reviewSaved ? 'Сохранён · нажми, чтобы изменить' : 'Нажми, чтобы заполнить'}</span>`;
      // Вечером (с 18:00) подсвечиваем анализ дня, пока он не сохранён
      const attn = c.id === 'dayReview' && !reviewSaved && now.getHours() >= 18;
      const cls = 'check' + (on ? ' on' : '') + (grp === 2 ? ' past' : '') + (attn ? ' attn' : '');
      return `<button class="${cls}" data-action="check" data-id="${c.id}" aria-pressed="${on}">
        <span class="box"></span><span class="txt">${esc(c.title)}${sub}</span></button>`;
    }).join('');

    const tasks = (d.plan || []).map((t, i) => ({ t, i })).filter((x) => x.t && x.t.trim());
    $('#today-plan').innerHTML = tasks.length
      ? `<div class="tasks">${tasks.map(({ t, i }) => {
          const on = !!(d.planDone && d.planDone[i]);
          return `<button class="check${on ? ' on' : ''}${i === 0 ? ' main' : ''}" data-action="task" data-i="${i}" aria-pressed="${on}">
            <span class="box"></span><span class="txt">${esc(t)}${i === 0 ? '<span class="tag">главная</span>' : ''}</span></button>`;
        }).join('')}</div>`
      : '<div class="empty">Запиши план с вечера — во вкладке «План».</div>';

    // Приоритеты недели из последнего обзора
    const r = state.reviews.find((x) => x.weekStart === weekStartKey());
    const pr = r ? (r.priorities || []).filter(Boolean) : [];
    $('#week-priorities').innerHTML = pr.length
      ? `<h2>Приоритеты недели</h2><div class="card"><ol>${pr.map((p) => `<li>${esc(p)}</li>`).join('')}</ol></div>`
      : '';

    updateFocusButton();
  }

  function toggleCheck(id) {
    const d = day(todayKey());
    d.checklist[id] = !d.checklist[id];
    save(); render();
  }
  function toggleTask(i) {
    const d = day(todayKey());
    while (d.planDone.length < 3) d.planDone.push(null);
    d.planDone[i] = !d.planDone[i];
    save(); render();
  }

  /* ---------- Анализ дня ---------- */
  // Дата фиксируется при открытии, чтобы сохранение после полуночи попало в нужный день
  let dayReviewKey = null;
  function openDayReview() {
    dayReviewKey = todayKey();
    const d = peekDay(dayReviewKey);
    const r = (d && d.review) || {};
    const f = $('#dayreview-form');
    f.elements.done.value = r.done || '';
    f.elements.failed.value = r.failed || '';
    // Автоподстановка первого шага: первая задача из плана на завтра
    let next = r.tomorrow || '';
    if (!next) {
      const t = peekDay(ymd(addDays(parseYmd(dayReviewKey), 1)));
      next = (t && Array.isArray(t.plan) && t.plan.find((x) => x && x.trim())) || '';
    }
    f.elements.tomorrow.value = next;
    const dt = parseYmd(dayReviewKey);
    $('#dayreview-date').textContent = `${WDAYS[dt.getDay()]}, ${human(dt)}`;
    $('#dayreview-modal').hidden = false;
    f.elements.done.focus();
  }
  function closeDayReview() { $('#dayreview-modal').hidden = true; dayReviewKey = null; }
  function saveDayReview() {
    const f = $('#dayreview-form');
    const rec = {
      done: f.elements.done.value.trim(),
      failed: f.elements.failed.value.trim(),
      tomorrow: f.elements.tomorrow.value.trim(),
      at: new Date().toISOString()
    };
    if (!rec.done && !rec.failed && !rec.tomorrow) { toast('Заполни хотя бы одно поле'); return; }
    const d = day(dayReviewKey || todayKey());
    d.review = rec;
    d.checklist.dayReview = true;
    save();
    closeDayReview();
    render();
    toast('Анализ дня сохранён');
  }

  /* ---------- Таймер фокуса ---------- */
  // Состояние таймера живёт отдельно, чтобы пережить перезагрузку и уход со страницы
  // status: idle | running | paused | done
  function loadTimer() {
    try {
      const t = JSON.parse(localStorage.getItem(TIMER_KEY));
      if (t && t.status) return t;
    } catch (e) { /* пусто */ }
    return null;
  }
  let timer = loadTimer() || freshTimer();
  function freshTimer() {
    const m = DURATIONS.includes(state.settings.targetFocusMinutes) ? state.settings.targetFocusMinutes : 90;
    return { status: 'idle', duration: m * 60, endsAt: 0, remainingMs: m * 60000 };
  }
  function saveTimer() { localStorage.setItem(TIMER_KEY, JSON.stringify(timer)); }
  function remainingMs() {
    if (timer.status === 'running') return Math.max(0, timer.endsAt - Date.now());
    if (timer.status === 'done') return 0;
    return timer.remainingMs;
  }
  const fmt = (ms) => {
    const s = Math.ceil(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };

  // Звук через WebAudio: контекст создаём по жесту пользователя
  let audioCtx = null;
  function unlockAudio() {
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { audioCtx = null; }
  }
  function beep() {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const t0 = audioCtx.currentTime;
      [0, 0.35, 0.7].forEach((off, k) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = 'sine';
        o.frequency.value = k === 2 ? 1046 : 784;
        g.gain.setValueAtTime(0.0001, t0 + off);
        g.gain.exponentialRampToValueAtTime(0.3, t0 + off + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.3);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + off);
        o.stop(t0 + off + 0.32);
      });
    } catch (e) { /* без звука */ }
  }

  // Засчитать прошедшее время в focusSeconds сегодняшнего дня
  function credit(seconds) {
    if (seconds <= 0) return;
    const d = day(todayKey());
    d.focusSeconds += seconds;
    if (d.focusSeconds >= 3600) d.checklist.focus60 = true;
    save();
  }
  function startTimer() {
    unlockAudio();
    timer.endsAt = Date.now() + timer.remainingMs;
    timer.status = 'running';
    saveTimer(); renderTimer();
  }
  function pauseTimer() {
    timer.remainingMs = Math.max(0, timer.endsAt - Date.now());
    timer.status = 'paused';
    saveTimer(); renderTimer();
  }
  function resetTimer() {
    timer = freshTimer();
    saveTimer(); renderTimer(); render();
  }
  function finishTimer(natural) {
    const elapsed = natural ? timer.duration : Math.round((timer.duration * 1000 - remainingMs()) / 1000);
    credit(elapsed);
    timer.status = 'done';
    timer.remainingMs = 0;
    saveTimer();
    if (natural) {
      if (navigator.vibrate) navigator.vibrate([400, 200, 400, 200, 400]);
      beep();
      toast('Блок фокуса завершён. Отличная работа!');
    } else {
      toast(`Засчитано ${Math.floor(elapsed / 60)} мин фокуса`);
    }
    renderTimer(); render();
  }
  function setDuration(min) {
    if (timer.status === 'running' || timer.status === 'paused') return;
    state.settings.targetFocusMinutes = min;
    save();
    timer = freshTimer();
    saveTimer(); renderTimer();
  }
  // Каждую секунду и при возврате на вкладку пересчитываем по endsAt
  function tick() {
    if (timer.status === 'running' && Date.now() >= timer.endsAt) finishTimer(true);
    else if (!$('#focus-overlay').hidden) renderTimer();
    updateFocusButton();
    checkDayChange();
  }
  function renderTimer() {
    const ms = remainingMs();
    const el = $('#focus-time');
    el.textContent = timer.status === 'done' ? 'Готово' : fmt(ms);
    el.classList.toggle('done', timer.status === 'done');
    const pct = timer.status === 'done' ? 100 : 100 * (1 - ms / (timer.duration * 1000));
    $('#focus-bar').style.width = pct.toFixed(2) + '%';
    const busy = timer.status === 'running' || timer.status === 'paused';
    $('#focus-durations').hidden = busy;
    $$('#focus-durations .chip').forEach((b) => b.classList.toggle('sel', Number(b.dataset.dur) * 60 === timer.duration));
    const tg = $('#focus-toggle');
    tg.textContent = timer.status === 'running' ? 'Пауза' : timer.status === 'paused' ? 'Продолжить' : timer.status === 'done' ? 'Ещё блок' : 'Старт';
    $('#focus-finish').hidden = !busy;
    $('#focus-label').textContent = timer.status === 'running' ? 'Фокус. Телефон — в сторону.'
      : timer.status === 'paused' ? 'Пауза' : timer.status === 'done' ? 'Блок завершён' : 'Блок фокуса';
    const d = peekDay(todayKey());
    $('#focus-today').textContent = `Сегодня в фокусе: ${Math.floor(((d && d.focusSeconds) || 0) / 60)} мин`;
  }
  function updateFocusButton() {
    const b = $('#focus-open');
    if (timer.status === 'running') b.textContent = `⏱ Фокус · ${fmt(remainingMs())}`;
    else if (timer.status === 'paused') b.textContent = `⏸ Фокус на паузе · ${fmt(remainingMs())}`;
    else b.textContent = '⏱ Фокус';
  }
  function openFocus() {
    if (timer.status === 'done') { timer = freshTimer(); saveTimer(); }
    $('#focus-overlay').hidden = false;
    renderTimer();
  }

  /* ---------- Входящее ---------- */
  function renderInbox() {
    const open = state.inbox.filter((x) => !x.doneAt).sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
    const done = state.inbox.filter((x) => x.doneAt).sort((a, b) => (b.doneAt > a.doneAt ? 1 : -1));
    $('#inbox-counter').innerHTML = open.length
      ? `Неразобрано: <b>${open.length}</b>`
      : 'Неразобрано: <b>0</b>';
    $('#inbox-list').innerHTML = open.length
      ? open.map((x) => itemHtml(x, false)).join('')
      : '<li class="empty">Пусто. Записывай сюда всё, что отвлекает, — и возвращайся к делу.</li>';
    const arch = $('#inbox-archive');
    arch.hidden = !done.length;
    if (done.length) {
      const wasOpen = arch.open;
      arch.innerHTML = `<summary>Архив (${done.length})</summary><ul class="list">${done.slice(0, 50).map((x) => itemHtml(x, true)).join('')}</ul>`;
      arch.open = wasOpen;
    }
  }
  function itemHtml(x, archived) {
    const dt = new Date(archived ? x.doneAt : x.createdAt);
    const meta = `${archived ? 'выполнено' : 'добавлено'} ${human(dt)}, ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
    return `<li class="item"><span class="txt">${esc(x.text)}<span class="meta">${meta}</span></span>
      ${archived ? '' : `<button class="btn icon" data-action="inbox-done" data-id="${esc(x.id)}" title="Выполнено" aria-label="Выполнено">✕</button>`}
      <button class="btn icon danger" data-action="inbox-del" data-id="${esc(x.id)}" title="Удалить" aria-label="Удалить">🗑</button></li>`;
  }
  function addInbox(text) {
    text = text.trim();
    if (!text) return false;
    const item = { id: uid(), text, createdAt: new Date().toISOString(), doneAt: null };
    state.inbox.push(item);
    day(todayKey()).inboxRefs.push(item.id);
    save(); render();
    return true;
  }
  function inboxDone(id) {
    const x = state.inbox.find((i) => i.id === id);
    if (x) { x.doneAt = new Date().toISOString(); save(); render(); }
  }
  function inboxDel(id) {
    state.inbox = state.inbox.filter((i) => i.id !== id);
    Object.values(state.days).forEach((d) => {
      if (Array.isArray(d.inboxRefs)) d.inboxRefs = d.inboxRefs.filter((r) => r !== id);
    });
    save(); render();
  }

  /* ---------- План на завтра ---------- */
  const planSaved = () => {
    const d = peekDay(tomorrowKey());
    return !!(d && Array.isArray(d.plan) && d.plan.some((t) => t && t.trim()));
  };
  let planFormDirty = false;
  function renderPlan() {
    const saved = planSaved();
    const st = $('#plan-status');
    const tm = addDays(new Date(), 1);
    st.textContent = `${WDAYS[tm.getDay()]}, ${human(tm)} — план ${saved ? 'сохранён ✓' : 'не сохранён'}`;
    st.className = 'status' + (saved ? ' ok' : '');
    if (!planFormDirty) {
      const d = peekDay(tomorrowKey());
      const f = $('#plan-form');
      [0, 1, 2].forEach((i) => { f.elements['p' + i].value = (d && d.plan && d.plan[i]) || ''; });
    }
    const open = state.inbox.filter((x) => !x.doneAt).sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1)).slice(0, 8);
    $('#plan-inbox').innerHTML = open.length
      ? `<h2>Из входящего</h2><p class="label">Нажми, чтобы подставить в свободное поле</p>
         <div class="chips">${open.map((x) => `<button class="btn chip" data-action="plan-pick" data-text="${esc(x.text)}">${esc(x.text)}</button>`).join('')}</div>`
      : '';
  }
  function savePlan() {
    const f = $('#plan-form');
    const plan = [0, 1, 2].map((i) => f.elements['p' + i].value.trim());
    if (!plan.some(Boolean)) { toast('Впиши хотя бы главную задачу'); return; }
    const d = day(tomorrowKey());
    const prev = d.plan.slice();
    const prevDone = d.planDone.slice();
    d.plan = plan;
    // Сохраняем отметки для задач, текст которых не менялся
    d.planDone = plan.map((t, i) => (t ? (prev[i] === t && prevDone[i] ? true : false) : null));
    planFormDirty = false;
    save(); render();
    toast('План на завтра сохранён');
  }
  function planPick(text) {
    const f = $('#plan-form');
    const slot = [0, 1, 2].map((i) => f.elements['p' + i]).find((el) => !el.value.trim());
    if (!slot) { toast('Все три поля заняты'); return; }
    slot.value = text;
    planFormDirty = true;
  }

  /* ---------- Еженедельный обзор ---------- */
  const reviewDone = () => state.reviews.some((r) => r.weekStart === weekStartKey() && r.done);
  function renderReview() {
    const isSunday = new Date().getDay() === 0;
    const done = reviewDone();
    $('#review-hint').innerHTML = isSunday && !done
      ? '<div class="hint">Сегодня воскресенье — хорошее время подвести итоги недели. Это займёт 10 минут.</div>'
      : '';
    $('#review-open').textContent = done ? 'Изменить обзор этой недели' : 'Пройти обзор';
    $('#review-open').hidden = !$('#review-form').hidden;

    const list = state.reviews.slice().sort((a, b) => (b.weekStart > a.weekStart ? 1 : -1));
    $('#review-list').innerHTML = list.length
      ? list.slice(0, 12).map((r) => {
          const s = parseYmd(r.weekStart), e = addDays(s, 6);
          const pr = (r.priorities || []).filter(Boolean);
          return `<div class="card review-card"><h3>${human(s)} — ${human(e)}</h3>
            ${r.what ? `<p class="label">Сделал</p><p>${esc(r.what)}</p>` : ''}
            ${r.failed ? `<p class="label">Сорвалось</p><p>${esc(r.failed)}</p>` : ''}
            ${r.change ? `<p class="label">Изменю</p><p>${esc(r.change)}</p>` : ''}
            ${pr.length ? `<p class="label">Приоритеты</p><ol>${pr.map((p) => `<li>${esc(p)}</li>`).join('')}</ol>` : ''}
          </div>`;
        }).join('')
      : '<div class="empty">Обзоров пока нет. Первый — в ближайшее воскресенье.</div>';
  }
  function openReview() {
    const f = $('#review-form');
    const r = state.reviews.find((x) => x.weekStart === weekStartKey()) || {};
    f.elements.what.value = r.what || '';
    f.elements.failed.value = r.failed || '';
    f.elements.change.value = r.change || '';
    [0, 1, 2].forEach((i) => { f.elements['pr' + i].value = (r.priorities && r.priorities[i]) || ''; });
    const s = mondayOf(new Date());
    $('#review-week').textContent = `Неделя ${human(s)} — ${human(addDays(s, 6))}`;
    f.hidden = false;
    renderReview();
    f.elements.what.focus();
  }
  function closeReview() { $('#review-form').hidden = true; renderReview(); }
  function saveReview() {
    const f = $('#review-form');
    const rec = {
      weekStart: weekStartKey(),
      done: true,
      what: f.elements.what.value.trim(),
      failed: f.elements.failed.value.trim(),
      change: f.elements.change.value.trim(),
      priorities: [0, 1, 2].map((i) => f.elements['pr' + i].value.trim())
    };
    state.reviews = state.reviews.filter((r) => r.weekStart !== rec.weekStart);
    state.reviews.push(rec);
    save();
    $('#review-form').hidden = true;
    render();
    toast('Обзор недели сохранён');
  }

  /* ---------- Правильный день (статичная карта) ---------- */
  // check — пункт чек-листа (отметка + статус); act — действие: focus | review | tab:<имя>
  const DAY_MAP = [
    { phase: 'morning', title: '🌅 Утро', hours: '05–12', items: [
      { t: 'Проснулся без телефона первые 15 минут' },
      { t: 'Посмотрел план на сегодня (3 задачи)', check: 'planDay' },
      { t: 'Первое действие — главная задача', check: 'eatFrog' },
      { t: 'Уведомления на «Не беспокоить»', check: 'notifOff' }
    ] },
    { phase: 'day', title: '☀️ День', hours: '12–18', items: [
      { t: 'Блок фокуса 60–90 минут', act: 'focus', status: 'focus60' },
      { t: 'Обед + 10 минут прогулки/движения' },
      { t: 'Входящее разобрано в 17:30' }
    ] },
    { phase: 'evening', title: '🌆 Вечер', hours: '18–23', items: [
      { t: 'Анализ дня: 3 вопроса', act: 'review', status: 'dayReview' },
      { t: 'План на завтра: 3 задачи', act: 'tab:plan', status: 'plan' },
      { t: 'Закрыл день — в голове пусто', check: 'closeDay' }
    ] },
    { phase: 'night', title: '🌙 Ночь', hours: '23–05', items: [
      { t: 'Отбой до 24:00' }
    ] }
  ];
  function renderDayMap() {
    const cur = phaseOf(new Date().getHours());
    const d = peekDay(todayKey());
    const isDone = (id) => (id === 'plan' ? planSaved() : !!(d && d.checklist && d.checklist[id]));
    $('#daymap').innerHTML = DAY_MAP.map((ph) => `
      <div class="card phase${ph.phase === cur ? ' current' : ''}">
        <h3>${esc(ph.title)} <span class="muted small">${ph.hours}</span>${ph.phase === cur ? '<span class="tag">сейчас</span>' : ''}</h3>
        <ul class="phase-list">${ph.items.map((it) => {
          const key = it.check || it.status;
          if (!key) return `<li class="pi">${esc(it.t)}</li>`;
          const done = isDone(key);
          const attrs = it.check ? `data-action="daymap-check" data-id="${it.check}"` : `data-action="daymap-act" data-act="${it.act}"`;
          return `<li><button class="pi link${done ? ' done' : ''}" ${attrs}>
            <span class="txt">${esc(it.t)}</span>${done ? '<span class="ok">✓ сегодня</span>' : '<span class="arrow">→</span>'}</button></li>`;
        }).join('')}</ul>
      </div>`).join('');
  }
  function dayMapAct(act) {
    if (act === 'focus') openFocus();
    else if (act === 'review') openDayReview();
    else if (act.startsWith('tab:')) showTab(act.slice(4));
  }

  /* ---------- Статистика ---------- */
  function streaks() {
    const good = (key) => checkCount(peekDay(key)) >= 3;
    const now = new Date();
    // Текущая серия: сегодняшний день ещё идёт, поэтому если он не набран — считаем со вчера
    let cur = 0;
    let d = good(ymd(now)) ? now : addDays(now, -1);
    while (good(ymd(d))) { cur++; d = addDays(d, -1); }
    // Рекорд: проходим от самого раннего дня до сегодня
    let best = 0, run = 0;
    const keys = Object.keys(state.days).sort();
    if (keys.length) {
      for (let x = parseYmd(keys[0]); x <= now; x = addDays(x, 1)) {
        if (good(ymd(x))) { run++; best = Math.max(best, run); } else run = 0;
      }
    }
    return { cur, best: Math.max(best, cur) };
  }
  function renderStats() {
    const { cur, best } = streaks();
    const now = new Date();
    const tk = ymd(now);
    // Фокус за текущую неделю (с понедельника)
    let weekSec = 0;
    for (let x = mondayOf(now); x <= now; x = addDays(x, 1)) {
      const d = peekDay(ymd(x));
      weekSec += (d && d.focusSeconds) || 0;
    }
    const hours = (weekSec / 3600).toFixed(1).replace('.', ',');
    const open = state.inbox.filter((x) => !x.doneAt).length;
    const cells = [];
    for (let i = 27; i >= 0; i--) {
      const x = addDays(now, -i), k = ymd(x);
      const n = checkCount(peekDay(k));
      cells.push(`<i class="l${n}${k === tk ? ' today' : ''}" title="${human(x)}: ${n} из ${CHECKS.length}"></i>`);
    }
    $('#stats').innerHTML = `
      <div class="stats-grid">
        <div class="stat"><b>${cur}</b><span>${plural(cur, 'день', 'дня', 'дней')} подряд с 3+ пунктами</span></div>
        <div class="stat"><b>${best}</b><span>рекордная серия</span></div>
        <div class="stat"><b>${hours} ч</b><span>фокуса на этой неделе</span></div>
        <div class="stat"><b>${open}</b><span>неразобрано во входящем</span></div>
      </div>
      <h2>Последние 28 дней</h2>
      <div class="card"><div class="heat">${cells.join('')}</div>
        <div class="legend">меньше ${CHECKS.map((_, i) => `<i class="l${i}"></i>`).join('')}<i class="l${CHECKS.length}"></i> больше</div>
      </div>`;

    // История анализов дня: последние 10
    const hist = Object.keys(state.days)
      .filter((k) => state.days[k] && state.days[k].review)
      .sort().reverse().slice(0, 10);
    $('#day-reviews').innerHTML = `<h2>Анализы дня</h2>` + (hist.length
      ? `<ul class="list">${hist.map((k) => {
          const r = state.days[k].review;
          return `<li class="item"><span class="txt"><span class="meta">${human(parseYmd(k))}</span>${r.done ? esc(r.done) : '<span class="muted">—</span>'}</span></li>`;
        }).join('')}</ul>`
      : '<div class="empty">Анализов пока нет. Первый — сегодня вечером.</div>');
    $('#install-btn').hidden = !deferredPrompt;
  }

  /* ---------- Экспорт / импорт ---------- */
  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `opora-${todayKey()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function importData(file) {
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        if (!data || data.version !== 1) throw new Error('bad');
        if (!confirm('Заменить текущие данные импортированными?')) return;
        state = normalize(data); save(); render(); toast('Данные загружены');
      } catch (e) { toast('Файл не похож на экспорт «Опоры»'); }
    };
    r.readAsText(file);
  }

  /* ---------- Общий рендер ---------- */
  let lastDay = todayKey();
  let lastPhase = phaseOf(new Date().getHours());
  let lastEvening = new Date().getHours() >= 18;
  function checkDayChange() {
    const k = todayKey();
    const now = new Date();
    const p = phaseOf(now.getHours()), ev = now.getHours() >= 18;
    if (k !== lastDay) { lastDay = k; lastPhase = p; lastEvening = ev; planFormDirty = false; render(); }
    else if (p !== lastPhase || ev !== lastEvening) { lastPhase = p; lastEvening = ev; render(); } // смена части суток
  }
  function render() {
    const now = new Date();
    $('#date').textContent = `${WDAYS[now.getDay()]}, ${human(now)}`;
    if (currentTab === 'today') renderToday();
    else if (currentTab === 'inbox') renderInbox();
    else if (currentTab === 'plan') renderPlan();
    else if (currentTab === 'review') renderReview();
    else if (currentTab === 'stats') renderStats();
    else if (currentTab === 'day') renderDayMap();
    // Индикаторы на вкладках
    const open = state.inbox.filter((x) => !x.doneAt).length;
    const b = $('#badge-inbox');
    b.hidden = !open; b.textContent = open > 99 ? '99+' : String(open);
    $('#dot-review').hidden = !(now.getDay() === 0 && !reviewDone());
    $('#dot-plan').hidden = !(now.getHours() >= 18 && !planSaved());
  }

  /* ---------- События ---------- */
  document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) { showTab(tabBtn.dataset.tab); return; }
    const durBtn = e.target.closest('[data-dur]');
    if (durBtn) { setDuration(Number(durBtn.dataset.dur)); return; }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    switch (a) {
      case 'check':
        if (el.dataset.id === 'dayReview') openDayReview();
        else toggleCheck(el.dataset.id);
        break;
      case 'dayreview-cancel': closeDayReview(); break;
      case 'daymap-check': {
        const id = el.dataset.id;
        toggleCheck(id);
        const d = peekDay(todayKey());
        toast(d && d.checklist[id] ? 'Отмечено в чек-листе' : 'Отметка снята');
        break;
      }
      case 'daymap-act': dayMapAct(el.dataset.act); break;
      case 'task': toggleTask(Number(el.dataset.i)); break;
      case 'focus-open': openFocus(); break;
      case 'focus-close': $('#focus-overlay').hidden = true; render(); break;
      case 'focus-toggle':
        if (timer.status === 'running') pauseTimer();
        else if (timer.status === 'done') { timer = freshTimer(); startTimer(); }
        else startTimer();
        break;
      case 'focus-reset':
        if (timer.status === 'running' || timer.status === 'paused') {
          if (!confirm('Сбросить таймер? Время этого блока не засчитается.')) break;
        }
        resetTimer(); break;
      case 'focus-finish': finishTimer(false); break;
      case 'inbox-done': inboxDone(el.dataset.id); break;
      case 'inbox-del': inboxDel(el.dataset.id); break;
      case 'plan-pick': planPick(el.dataset.text); break;
      case 'review-open': openReview(); break;
      case 'review-cancel': closeReview(); break;
      case 'install': doInstall(); break;
      case 'export': exportData(); break;
    }
  });
  $('#inbox-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#inbox-input');
    if (addInbox(inp.value)) inp.value = '';
    inp.focus();
  });
  $('#plan-form').addEventListener('input', () => { planFormDirty = true; });
  $('#plan-form').addEventListener('submit', (e) => { e.preventDefault(); savePlan(); });
  $('#review-form').addEventListener('submit', (e) => { e.preventDefault(); saveReview(); });
  $('#dayreview-form').addEventListener('submit', (e) => { e.preventDefault(); saveDayReview(); });
  // Клик по затемнённому фону закрывает модалку анализа
  $('#dayreview-modal').addEventListener('click', (e) => { if (e.target.id === 'dayreview-modal') closeDayReview(); });
  $('#import-file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importData(f);
    e.target.value = '';
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#dayreview-modal').hidden) closeDayReview();
    else if (!$('#focus-overlay').hidden) { $('#focus-overlay').hidden = true; render(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  window.addEventListener('focus', tick);
  // Синхронизация между вкладками браузера
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) { state = load(); render(); }
    if (e.key === TIMER_KEY) { timer = loadTimer() || freshTimer(); renderTimer(); updateFocusButton(); }
  });
  setInterval(tick, 1000);

  /* ---------- PWA ---------- */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    if (currentTab === 'stats') renderStats();
  });
  window.addEventListener('appinstalled', () => { deferredPrompt = null; toast('Опора установлена'); render(); });
  async function doInstall() {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch (e) { /* пусто */ }
    deferredPrompt = null;
    render();
  }
  if (earlyInstallPrompt) { deferredPrompt = earlyInstallPrompt; earlyInstallPrompt = null; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // startApp вызывается после ввода кода — событие load к этому моменту уже прошло
    const reg = () => navigator.serviceWorker.register('sw.js').catch(() => { /* офлайн-режим недоступен */ });
    if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
  }

  /* ---------- Старт ---------- */
  tick();
  render();
}

/* ---------- Гейт: приложение стартует только после разблокировки ---------- */
if (isUnlocked()) unlockScreen(); else lockScreen();
