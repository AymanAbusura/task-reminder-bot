require('dotenv').config();
const { Telegraf, Markup } = require('telegraf');
const cron = require('node-cron');
const fs   = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN;

const DATA_FILE = path.join(__dirname, 'data', 'tasks.json');

function loadData() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify({}));
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}
function saveData(data) { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }
function getUserData(uid) {
  const data = loadData();
  if (!data[uid]) { data[uid] = { tasks: [], completedTasks: [] }; saveData(data); }
  return data[uid];
}
function saveUserData(uid, ud) { const d = loadData(); d[uid] = ud; saveData(d); }
function generateId() { return Date.now().toString(36) + Math.random().toString(36).substr(2,5); }

const P_EMOJI = { high: '🔴', medium: '🟡', low: '🟢' };
const P_LABEL = { high: 'Высокий', medium: 'Средний', low: 'Низкий' };
const C_EMOJI = { work: '💼', personal: '👤', shopping: '🛒', health: '💪', other: '📌' };
const C_LABEL = { work: 'Работа', personal: 'Личное', shopping: 'Покупки', health: 'Здоровье', other: 'Другое' };

function parseDate(str) {
  const m = str.match(/^(\d{2})[-.](\d{2})[-.](\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}
function toDisplay(iso) {
  if (!iso) return null;
  const [y,m,d] = iso.split('-');
  return `${d}-${m}-${y}`;
}
function formatDeadline(iso) {
  if (!iso) return '📅 Без срока';
  const diff = Math.floor((new Date(iso+'T00:00:00') - new Date().setHours(0,0,0,0)) / 86400000);
  const shown = toDisplay(iso);
  if (diff < 0)  return `⚠️ ПРОСРОЧЕНО (${shown})`;
  if (diff === 0) return `🚨 СЕГОДНЯ (${shown})`;
  if (diff === 1) return `⏰ ЗАВТРА (${shown})`;
  return `📅 ${shown} (через ${diff} дн.)`;
}
function formatTask(t, i) {
  return (
    `${i}. ${P_EMOJI[t.priority]||'📌'} ${C_EMOJI[t.category]||'📌'} *${t.title}*\n` +
    (t.description ? `   📝 ${t.description}\n` : '') +
    `   ${formatDeadline(t.deadline)}\n` +
    `   🏷 ${C_LABEL[t.category]||t.category} | ID: \`${t.id}\``
  );
}

const MAIN_MENU_KB = Markup.inlineKeyboard([
  [
    Markup.button.callback('➕ Добавить задачу',    'menu_add'),
    Markup.button.callback('⚡ Добавить несколько', 'menu_batch'),
  ],
  [
    Markup.button.callback('📋 Все задачи',   'menu_list'),
    Markup.button.callback('🚨 На сегодня',   'menu_today'),
  ],
  [
    Markup.button.callback('⚠️ Просроченные', 'menu_overdue'),
    Markup.button.callback('📊 Статистика',   'menu_stats'),
  ],
  [
    Markup.button.callback('🏷 По категории', 'menu_category'),
    Markup.button.callback('❓ Помощь',       'menu_help'),
  ],
]);

const CATEGORY_KB = Markup.inlineKeyboard([
  [
    Markup.button.callback('💼 Работа',   'cat_work'),
    Markup.button.callback('👤 Личное',   'cat_personal'),
    Markup.button.callback('🛒 Покупки',  'cat_shopping'),
  ],
  [
    Markup.button.callback('💪 Здоровье', 'cat_health'),
    Markup.button.callback('📌 Другое',   'cat_other'),
  ],
  [Markup.button.callback('🏠 Главное меню', 'back_home')],
]);

const PRIORITY_KB = Markup.inlineKeyboard([
  [
    Markup.button.callback('🔴 Высокий', 'priority_high'),
    Markup.button.callback('🟡 Средний', 'priority_medium'),
    Markup.button.callback('🟢 Низкий',  'priority_low'),
  ],
  [Markup.button.callback('❌ Отменить', 'cancel_add')],
]);

function skipKb(cancelBtn = true) {
  const rows = [[Markup.button.callback('⏭ Пропустить', 'skip_step')]];
  if (cancelBtn) rows.push([Markup.button.callback('❌ Отменить', 'cancel_add')]);
  return Markup.inlineKeyboard(rows);
}

const HOME_KB = Markup.inlineKeyboard([[Markup.button.callback('🏠 Главное меню', 'back_home')]]);

const S = {};

const bot = new Telegraf(BOT_TOKEN);

async function sendMenu(ctx, text) {
  const msg = text || '🏠 *Главное меню*\n\nВыбери действие:';
  try {
    await ctx.editMessageText(msg, { parse_mode: 'Markdown', ...MAIN_MENU_KB });
  } catch {
    await ctx.reply(msg, { parse_mode: 'Markdown', ...MAIN_MENU_KB });
  }
}

bot.start(async (ctx) => {
  const name = ctx.from.first_name;
  await ctx.reply(
    `💜 *Привет, ${name}!*\n\nЯ твой личный планировщик задач 🌸\nПомогу не забыть ни одно важное дело!`,
    { parse_mode: 'Markdown' }
  );
  await ctx.reply('🏠 *Главное меню*\n\nВыбери действие:', { parse_mode: 'Markdown', ...MAIN_MENU_KB });
});

bot.action('back_home', async (ctx) => {
  await ctx.answerCbQuery();
  await sendMenu(ctx);
});

bot.action('menu_help', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.editMessageText(
    `*📚 Как пользоваться ботом*\n\n` +
    `*➕ Добавить задачу* — пошаговое добавление с кнопками\n` +
    `*⚡ Добавить несколько* — список задач одним сообщением\n` +
    `*📋 Все задачи* — список всех активных задач\n` +
    `*🚨 На сегодня* — задачи с дедлайном сегодня\n` +
    `*⚠️ Просроченные* — пропущенные дедлайны\n` +
    `*📊 Статистика* — твой прогресс\n` +
    `*🏷 По категории* — фильтр по теме\n\n` +
    `📅 *Формат даты:* ДД-ММ-ГГГГ\n` +
    `Например: \`26-02-2026\``,
    { parse_mode: 'Markdown', ...HOME_KB }
  );
});

// ==================== ДОБАВИТЬ ОДНУ ЗАДАЧУ ====================
async function startAdd(ctx) {
  S[ctx.from.id] = { step: 'title', mode: 'single' };
  const text = '✨ *Новая задача — Шаг 1 из 4*\n\n📝 Напиши название задачи:';
  try {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отменить', 'cancel_add')]]) });
  } catch {
    await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отменить', 'cancel_add')]]) });
  }
}

bot.action('menu_add', async (ctx) => { await ctx.answerCbQuery(); await startAdd(ctx); });
bot.command('add', startAdd);

// ==================== ДОБАВИТЬ НЕСКОЛЬКО (BATCH) ====================
async function startBatch(ctx) {
  S[ctx.from.id] = { step: 'batch', mode: 'batch' };
  const text =
    `⚡ *Добавить несколько задач сразу*\n\n` +
    `Напиши каждую задачу с новой строки.\n` +
    `Можно добавить приоритет 🔴🟡🟢 и дату прямо в строке:\n\n` +
    `\`Позвонить маме\`\n` +
    `\`Купить продукты 🟢 25-03-2026\`\n` +
    `\`Сдать отчёт 🔴 28-02-2026\`\n` +
    `\`Записаться к врачу 🟡\`\n\n` +
    `Дата в формате ДД-ММ-ГГГГ (необязательно)`;
  try {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отменить', 'cancel_add')]]) });
  } catch {
    await ctx.reply(text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard([[Markup.button.callback('❌ Отменить', 'cancel_add')]]) });
  }
}

bot.action('menu_batch', async (ctx) => { await ctx.answerCbQuery(); await startBatch(ctx); });
bot.command('quick',  startBatch);

// ==================== СПИСОК ЗАДАЧ ====================
async function showList(ctx) {
  const ud    = getUserData(ctx.from.id);
  const tasks = ud.tasks;
  if (!tasks.length) {
    const empty = '📭 *Задач пока нет!*\n\nНажми «➕ Добавить задачу»';
    try { await ctx.editMessageText(empty, { parse_mode: 'Markdown', ...HOME_KB }); }
    catch { await ctx.reply(empty, { parse_mode: 'Markdown', ...HOME_KB }); }
    return;
  }
  const sorted = [...tasks].sort((a,b) => {
    const ad = a.deadline ? new Date(a.deadline) : new Date('9999-12-31');
    const bd = b.deadline ? new Date(b.deadline) : new Date('9999-12-31');
    return ad - bd;
  });
  const lines = sorted.map((t,i) => formatTask(t, i+1)).join('\n\n');
  const taskBtns = sorted.map(t => [
    Markup.button.callback(`✅  ${t.title.substring(0,22)}`, `done_${t.id}`),
    Markup.button.callback('💤', `snooze_${t.id}`),
    Markup.button.callback('🗑', `del_${t.id}`),
  ]);
  const kb = Markup.inlineKeyboard([...taskBtns, [Markup.button.callback('🏠 Главное меню', 'back_home')]]);
  const txt = `📋 *Мои задачи (${tasks.length})*\n\n${lines}`;
  try { await ctx.editMessageText(txt, { parse_mode: 'Markdown', ...kb }); }
  catch { await ctx.reply(txt, { parse_mode: 'Markdown', ...kb }); }
}

bot.action('menu_list', async (ctx) => { await ctx.answerCbQuery(); await showList(ctx); });
bot.command('list', showList);

// ==================== СЕГОДНЯ ====================
async function showToday(ctx) {
  const today = new Date().toISOString().split('T')[0];
  const ud    = getUserData(ctx.from.id);
  const tasks = ud.tasks.filter(t => t.deadline === today);
  if (!tasks.length) {
    const msg = '🎉 *На сегодня задач нет!*\n\nОтличный день ☀️';
    try { await ctx.editMessageText(msg, { parse_mode: 'Markdown', ...HOME_KB }); }
    catch { await ctx.reply(msg, { parse_mode: 'Markdown', ...HOME_KB }); }
    return;
  }
  const lines   = tasks.map((t,i) => formatTask(t, i+1)).join('\n\n');
  const taskBtns = tasks.map(t => [
    Markup.button.callback(`✅  ${t.title.substring(0,28)}`, `done_${t.id}`),
    Markup.button.callback('🗑', `del_${t.id}`),
  ]);
  const kb  = Markup.inlineKeyboard([...taskBtns, [Markup.button.callback('🏠 Главное меню', 'back_home')]]);
  const txt = `🚨 *Задачи на сегодня (${tasks.length})*\n\n${lines}`;
  try { await ctx.editMessageText(txt, { parse_mode: 'Markdown', ...kb }); }
  catch { await ctx.reply(txt, { parse_mode: 'Markdown', ...kb }); }
}

bot.action('menu_today', async (ctx) => { await ctx.answerCbQuery(); await showToday(ctx); });
bot.command('today', showToday);

// ==================== ПРОСРОЧЕННЫЕ ====================
async function showOverdue(ctx) {
  const today = new Date().toISOString().split('T')[0];
  const ud    = getUserData(ctx.from.id);
  const tasks = ud.tasks.filter(t => t.deadline && t.deadline < today);
  if (!tasks.length) {
    const msg = '✅ *Просроченных задач нет!*\n\nТак держать 💪';
    try { await ctx.editMessageText(msg, { parse_mode: 'Markdown', ...HOME_KB }); }
    catch { await ctx.reply(msg, { parse_mode: 'Markdown', ...HOME_KB }); }
    return;
  }
  const lines   = tasks.map((t,i) => formatTask(t, i+1)).join('\n\n');
  const taskBtns = tasks.map(t => [
    Markup.button.callback(`✅  ${t.title.substring(0,22)}`, `done_${t.id}`),
    Markup.button.callback('💤 Отложить', `snooze_${t.id}`),
    Markup.button.callback('🗑', `del_${t.id}`),
  ]);
  const kb  = Markup.inlineKeyboard([...taskBtns, [Markup.button.callback('🏠 Главное меню', 'back_home')]]);
  const txt = `⚠️ *Просроченные задачи (${tasks.length})*\n\n${lines}`;
  try { await ctx.editMessageText(txt, { parse_mode: 'Markdown', ...kb }); }
  catch { await ctx.reply(txt, { parse_mode: 'Markdown', ...kb }); }
}

bot.action('menu_overdue', async (ctx) => { await ctx.answerCbQuery(); await showOverdue(ctx); });
bot.command('overdue', showOverdue);

// ==================== ПО КАТЕГОРИИ ====================
bot.action('menu_category', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.editMessageText('🏷 *Выбери категорию:*', { parse_mode: 'Markdown', ...CATEGORY_KB });
});

['work','personal','shopping','health','other'].forEach(cat => {
  bot.action(`view_${cat}`, async (ctx) => {
    await ctx.answerCbQuery();
    const ud    = getUserData(ctx.from.id);
    const tasks = ud.tasks.filter(t => t.category === cat);
    if (!tasks.length) {
      return ctx.editMessageText(
        `📭 В категории «${C_LABEL[cat]}» задач нет`,
        Markup.inlineKeyboard([
          [Markup.button.callback('← Назад', 'menu_category')],
          [Markup.button.callback('🏠 Главное меню', 'back_home')],
        ])
      );
    }
    const lines   = tasks.map((t,i) => formatTask(t, i+1)).join('\n\n');
    const taskBtns = tasks.map(t => [
      Markup.button.callback(`✅  ${t.title.substring(0,25)}`, `done_${t.id}`),
      Markup.button.callback('🗑', `del_${t.id}`),
    ]);
    const kb = Markup.inlineKeyboard([
      ...taskBtns,
      [Markup.button.callback('← Назад', 'menu_category')],
      [Markup.button.callback('🏠 Главное меню', 'back_home')],
    ]);
    await ctx.editMessageText(
      `${C_EMOJI[cat]} *${C_LABEL[cat]} (${tasks.length})*\n\n${lines}`,
      { parse_mode: 'Markdown', ...kb }
    );
  });
});

const CATEGORY_VIEW_KB = Markup.inlineKeyboard([
  [
    Markup.button.callback('💼 Работа',   'view_work'),
    Markup.button.callback('👤 Личное',   'view_personal'),
    Markup.button.callback('🛒 Покупки',  'view_shopping'),
  ],
  [
    Markup.button.callback('💪 Здоровье', 'view_health'),
    Markup.button.callback('📌 Другое',   'view_other'),
  ],
  [Markup.button.callback('🏠 Главное меню', 'back_home')],
]);

bot.action('menu_category', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.editMessageText('🏷 *Выбери категорию:*', { parse_mode: 'Markdown', ...CATEGORY_VIEW_KB });
});

// ==================== СТАТИСТИКА ====================
async function showStats(ctx) {
  const ud      = getUserData(ctx.from.id);
  const pending = ud.tasks.length;
  const done    = ud.completedTasks.length;
  const today   = new Date().toISOString().split('T')[0];
  const overdue  = ud.tasks.filter(t => t.deadline && t.deadline < today).length;
  const dueToday = ud.tasks.filter(t => t.deadline === today).length;
  const high     = ud.tasks.filter(t => t.priority === 'high').length;
  const weekAgo  = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
  const doneWeek = ud.completedTasks.filter(t => t.completedAt && new Date(t.completedAt) >= weekAgo).length;
  const total = pending + done;
  const rate  = total > 0 ? Math.round((done / total) * 100) : 0;
  let mood = '🌱 Только начинаем!';
  if (rate >= 80) mood = '🏆 Ты мастер продуктивности!';
  else if (rate >= 60) mood = '🚀 Отличный прогресс!';
  else if (rate >= 40) mood = '💪 Хороший темп!';
  else if (done > 0)   mood = '✨ Хорошее начало, молодец!';

  const txt =
    `📊 *Моя статистика*\n\n` +
    `📋 Активных задач: *${pending}*\n` +
    `✅ Всего выполнено: *${done}*\n` +
    `🏆 За эту неделю: *${doneWeek}*\n` +
    `🚨 На сегодня: *${dueToday}*\n` +
    `⚠️ Просрочено: *${overdue}*\n` +
    `🔴 Высокий приоритет: *${high}*\n` +
    `📈 Выполнено: *${rate}%*\n\n` +
    mood;
  try { await ctx.editMessageText(txt, { parse_mode: 'Markdown', ...HOME_KB }); }
  catch { await ctx.reply(txt, { parse_mode: 'Markdown', ...HOME_KB }); }
}

bot.action('menu_stats', async (ctx) => { await ctx.answerCbQuery(); await showStats(ctx); });
bot.command('stats', showStats);

// ==================== ДЕЙСТВИЯ НА ЗАДАЧИ: ✅ выполнить, 🗑 удалить, 💤 отложить ====================
bot.action(/^done_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const ud = getUserData(ctx.from.id);
  const idx = ud.tasks.findIndex(t => t.id === id);
  if (idx === -1) return;
  const [task] = ud.tasks.splice(idx, 1);
  task.completedAt = new Date().toISOString();
  ud.completedTasks.push(task);
  saveUserData(ctx.from.id, ud);
  const praises = ['Умница! 🌟','Вот это продуктивность! 🚀','Ты справилась! 💜','Горжусь тобой! 🏆','Ещё одна победа! ✨','Ты просто супер! 🦸‍♀️'];
  const praise  = praises[Math.floor(Math.random() * praises.length)];
  await ctx.editMessageText(
    `✅ *Выполнено:* ${task.title}\n\n${praise}\n\nЧто дальше?`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [Markup.button.callback('📋 Все задачи', 'menu_list')],
      [Markup.button.callback('🏠 Главное меню', 'back_home')],
    ])}
  );
});

bot.action(/^del_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const id = ctx.match[1];
  const ud = getUserData(ctx.from.id);
  const task = ud.tasks.find(t => t.id === id);
  if (!task) return;
  await ctx.editMessageText(
    `🗑 Удалить задачу?\n\n*${task.title}*`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [
        Markup.button.callback('✅ Да, удалить',  `confirm_del_${id}`),
        Markup.button.callback('❌ Нет, отмена',  'cancel_del'),
      ]
    ])}
  );
});

bot.action(/^confirm_del_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const id  = ctx.match[1];
  const ud  = getUserData(ctx.from.id);
  const idx = ud.tasks.findIndex(t => t.id === id);
  if (idx === -1) return;
  const [task] = ud.tasks.splice(idx, 1);
  saveUserData(ctx.from.id, ud);
  await ctx.editMessageText(
    `🗑 Удалено: «${task.title}»\n\nЧто дальше?`,
    Markup.inlineKeyboard([
      [Markup.button.callback('📋 Все задачи',   'menu_list')],
      [Markup.button.callback('🏠 Главное меню', 'back_home')],
    ])
  );
});

bot.action('cancel_del', async (ctx) => {
  await ctx.answerCbQuery('Отменено');
  await showList(ctx);
});

bot.action(/^snooze_(.+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const id   = ctx.match[1];
  const ud   = getUserData(ctx.from.id);
  const task = ud.tasks.find(t => t.id === id);
  if (!task) return;
  await ctx.editMessageText(
    `💤 Отложить задачу?\n\n*${task.title}*\n\nНа сколько дней?`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [
        Markup.button.callback('+1 день',    `snooze_do_${id}_1`),
        Markup.button.callback('+2 дня',     `snooze_do_${id}_2`),
        Markup.button.callback('+3 дня',     `snooze_do_${id}_3`),
        Markup.button.callback('+1 неделя',  `snooze_do_${id}_7`),
      ],
      [Markup.button.callback('❌ Отмена', 'cancel_del')],
    ])}
  );
});

bot.action(/^snooze_do_(.+)_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const id   = ctx.match[1];
  const days = parseInt(ctx.match[2]);
  const ud   = getUserData(ctx.from.id);
  const task = ud.tasks.find(t => t.id === id);
  if (!task) return;
  const base = task.deadline ? new Date(task.deadline+'T00:00:00') : new Date();
  base.setDate(base.getDate() + days);
  task.deadline = base.toISOString().split('T')[0];
  saveUserData(ctx.from.id, ud);
  await ctx.editMessageText(
    `💤 *Задача отложена!*\n\n«${task.title}»\nНовый срок: *${toDisplay(task.deadline)}*\n\nЧто дальше?`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [Markup.button.callback('📋 Все задачи',   'menu_list')],
      [Markup.button.callback('🏠 Главное меню', 'back_home')],
    ])}
  );
});

// ==================== ПОШАГОВОЕ ДОБАВЛЕНИЕ — управление через кнопки шагов ====================
bot.action('cancel_add', async (ctx) => {
  await ctx.answerCbQuery();
  delete S[ctx.from.id];
  await sendMenu(ctx, '❌ *Добавление отменено.*\n\nГлавное меню:');
});

bot.action('skip_step', async (ctx) => {
  await ctx.answerCbQuery();
  const uid   = ctx.from.id;
  const state = S[uid];
  if (!state) return;

  if (state.step === 'description') {
    state.description = '';
    state.step = 'deadline';
    await ctx.editMessageText(
      '✨ *Шаг 3 из 4 — Срок выполнения*\n\n📅 Напиши дату в формате *ДД-ММ-ГГГГ*\nНапример: `26-02-2026`\nИли пропусти:',
      { parse_mode: 'Markdown', ...skipKb() }
    );
  } else if (state.step === 'deadline') {
    state.deadline = null;
    state.step = 'priority';
    await ctx.editMessageText(
      '✨ *Шаг 4 из 4 — Приоритет*\n\nВыбери важность задачи:',
      { parse_mode: 'Markdown', ...PRIORITY_KB }
    );
  }
});

['high','medium','low'].forEach(level => {
  bot.action(`priority_${level}`, async (ctx) => {
    await ctx.answerCbQuery();
    const uid   = ctx.from.id;
    const state = S[uid];
    if (!state || state.step !== 'priority') return;
    state.priority = level;
    state.step     = 'category';
    await ctx.editMessageText(
      `✨ *Почти готово! Выбери категорию:*\n\nПриоритет: ${P_EMOJI[level]} ${P_LABEL[level]}`,
      { parse_mode: 'Markdown', ...CATEGORY_KB }
    );
  });
});

['work','personal','shopping','health','other'].forEach(cat => {
  bot.action(`cat_${cat}`, async (ctx) => {
    await ctx.answerCbQuery();
    const uid   = ctx.from.id;
    const state = S[uid];
    if (!state || state.step !== 'category') return;

    const task = {
      id: generateId(),
      title:       state.title,
      description: state.description || '',
      deadline:    state.deadline || null,
      priority:    state.priority,
      category:    cat,
      createdAt:   new Date().toISOString(),
    };
    const ud = getUserData(uid);
    ud.tasks.push(task);
    saveUserData(uid, ud);
    delete S[uid];

    await ctx.editMessageText(
      `✅ *Задача добавлена!* 🎉\n\n` +
      `${P_EMOJI[task.priority]} ${C_EMOJI[cat]} *${task.title}*\n` +
      (task.description ? `📝 ${task.description}\n` : '') +
      `${formatDeadline(task.deadline)}\n` +
      `🏷 ${C_LABEL[cat]}`,
      { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
        [
          Markup.button.callback('➕ Добавить ещё', 'menu_add'),
          Markup.button.callback('📋 Все задачи',   'menu_list'),
        ],
        [Markup.button.callback('🏠 Главное меню', 'back_home')],
      ])}
    );
  });
});

// ==================== ОБРАБОТКА ТЕКСТОВЫХ СООБЩЕНИЙ (ввод шагов) ====================
bot.on('text', async (ctx, next) => {
  const uid   = ctx.from.id;
  const state = S[uid];
  const text  = ctx.message.text.trim();
  if (!state) return next();

  if (state.mode === 'batch') {
    delete S[uid];
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
    const added = [];

    for (const line of lines) {
      let title    = line;
      let priority = 'medium';
      let deadline = null;

      for (const [emoji, val] of [['🔴','high'],['🟡','medium'],['🟢','low']]) {
        if (title.includes(emoji)) {
          priority = val;
          title    = title.replace(emoji, '').trim();
          break;
        }
      }
      const dateMatch = title.match(/(\d{2}[-.]\d{2}[-.]\d{4})/);
      if (dateMatch) {
        const parsed = parseDate(dateMatch[1].replace(/\./g, '-'));
        if (parsed) { deadline = parsed; title = title.replace(dateMatch[1], '').trim(); }
      }
      title = title.replace(/\s+/g, ' ').trim();
      if (!title) continue;

      const task = { id: generateId(), title, description: '', deadline, priority, category: 'other', createdAt: new Date().toISOString() };
      const ud   = getUserData(uid);
      ud.tasks.push(task);
      saveUserData(uid, ud);
      added.push(task);
    }

    if (!added.length) {
      await ctx.reply('⚠️ Не удалось распознать задачи. Попробуй ещё раз.');
      return;
    }
    let msg = `✅ *Добавлено задач: ${added.length}* 🎉\n\n`;
    added.forEach((t, i) => {
      msg += `${i+1}. ${P_EMOJI[t.priority]} *${t.title}*`;
      if (t.deadline) msg += ` — ${toDisplay(t.deadline)}`;
      msg += '\n';
    });
    await ctx.reply(msg, { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [
        Markup.button.callback('⚡ Добавить ещё',  'menu_batch'),
        Markup.button.callback('📋 Все задачи',    'menu_list'),
      ],
      [Markup.button.callback('🏠 Главное меню', 'back_home')],
    ])});
    return;
  }

  if (state.step === 'title') {
    state.title = text;
    state.step  = 'description';
    await ctx.reply(
      '✨ *Шаг 2 из 4 — Описание*\n\n📝 Добавь описание или пропусти:',
      { parse_mode: 'Markdown', ...skipKb() }
    );
    return;
  }

  if (state.step === 'description') {
    state.description = text;
    state.step = 'deadline';
    await ctx.reply(
      '✨ *Шаг 3 из 4 — Срок выполнения*\n\n📅 Напиши дату в формате *ДД-ММ-ГГГГ*\nНапример: `26-02-2026`\nИли пропусти:',
      { parse_mode: 'Markdown', ...skipKb() }
    );
    return;
  }

  if (state.step === 'deadline') {
    const parsed = parseDate(text.replace(/\./g, '-'));
    if (!parsed) {
      await ctx.reply(
        '⚠️ Неверный формат! Используй *ДД-ММ-ГГГГ*\nНапример: `26-02-2026`',
        { parse_mode: 'Markdown', ...skipKb() }
      );
      return;
    }
    state.deadline = parsed;
    state.step     = 'priority';
    await ctx.reply(
      '✨ *Шаг 4 из 4 — Приоритет*\n\nВыбери важность задачи:',
      { parse_mode: 'Markdown', ...PRIORITY_KB }
    );
    return;
  }

  return next();
});

// ==================== CRON — НАПОМИНАНИЯ ====================
cron.schedule('0 9 * * *', () => {
  const data  = loadData();
  const today = new Date().toISOString().split('T')[0];
  for (const [uid, ud] of Object.entries(data)) {
    const todayT  = ud.tasks.filter(t => t.deadline === today);
    const overdue = ud.tasks.filter(t => t.deadline && t.deadline < today);
    if (!todayT.length && !overdue.length) continue;
    let msg = `☀️ *Доброе утро! Твой план на день:*\n\n`;
    if (overdue.length) {
      msg += `⚠️ *Просроченные (${overdue.length}):*\n`;
      overdue.forEach(t => { msg += `${P_EMOJI[t.priority]} ${t.title} — ${toDisplay(t.deadline)}\n`; });
      msg += '\n';
    }
    if (todayT.length) {
      msg += `🚨 *На сегодня (${todayT.length}):*\n`;
      todayT.forEach(t => { msg += `${P_EMOJI[t.priority]} ${t.title}\n`; });
    }
    msg += `\nУ тебя всё получится! 💜`;
    bot.telegram.sendMessage(uid, msg, { parse_mode: 'Markdown' }).catch(() => {});
  }
});

cron.schedule('0 18 * * *', () => {
  const data   = loadData();
  const tmr    = new Date(); tmr.setDate(tmr.getDate() + 1);
  const tmrStr = tmr.toISOString().split('T')[0];
  for (const [uid, ud] of Object.entries(data)) {
    const urgent = ud.tasks.filter(t => t.deadline === tmrStr && t.priority === 'high');
    if (!urgent.length) continue;
    let msg = `🌆 *Вечернее напоминание!*\n\nЗавтра дедлайн 🔴:\n\n`;
    urgent.forEach(t => { msg += `• ${t.title}\n`; });
    msg += `\nПодготовься заранее! 💪`;
    bot.telegram.sendMessage(uid, msg, { parse_mode: 'Markdown' }).catch(() => {});
  }
});

// ==================== ЗАПУСК ====================
bot.launch().then(() => {
  console.log('💜 Бот запущен!');
  console.log('⏰ Напоминания: 09:00 и 18:00');
  console.log('🛑 Ctrl+C для остановки');
});

// ==================== KEEP-ALIVE для Render.com ====================
const http = require('http');
const PORT = process.env.PORT || 10000;
http.createServer((req, res) => res.end('Bot is running!')).listen(PORT, () => {
  console.log(`🌐 Keep-alive server on port ${PORT}`);
});

process.once('SIGINT',  () => { console.log('\n👋 Остановлен.'); bot.stop('SIGINT'); });
process.once('SIGTERM', () => bot.stop('SIGTERM'));