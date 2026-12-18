// ============================================================
// RBTC 教練行事曆 Widget — GAS 後端
// ============================================================

// ▼▼▼ 設定區 ▼▼▼
const TZ = 'Asia/Taipei';

// 每位教練的預設工作時段
// default 為可申請範圍，regularStart 之前的開始時間需協調。手動班表優先。
// overrides: { JS_weekday: [開始時, 結束時] }  0=週日, 1=週一 … 6=週六
// 若當天有全日「休」事件，整天封鎖（Victor 週日除外）
const COACH_SHIFTS = {
  Victor: { default: [11, 23], overrides: { 0: [9, 12] } }, // 週日 09-12
  Apo:    { default: [12, 23], regularStart: 14, overrides: {} },
  Morgan: { default: [12, 23], regularStart: 14, overrides: {} },
  Adam:   { default: [9,  17], overrides: {} },
  Rick:   { default: [12, 21], overrides: {} },
  Verna:  { default: [12, 21], overrides: {} }
};

const COACHES = {
  Victor: {
    calId:  'd19afa6761b939a9ff45acd5f4a9dc1f42238a1d338d3530a7c1a05970baf6a9@group.calendar.google.com',
    color:  '#039BE5',
    chatId: '8070387925'
  },
  Apo: {
    calId:  'dcd0d704b901e65b875f149dfe8e31dea56ab72e32788927d462030640a77f1a@group.calendar.google.com',
    color:  '#F6BF26',
    chatId: '7690324930'
  },
  Morgan: {
    calId:  '138c489f2d7c44a5fbd64d8c57dc547b697cd04a563f5a705189af86154e8661@group.calendar.google.com',
    color:  '#8E24AA',
    chatId: '8128986259'
  },
  Adam: {
    calId:  '82e49fc86f03a950244618bffd72a1f68f6e65f9362ea0e1c9a7b6dfbc2bc82b@group.calendar.google.com',
    color:  '#D50000',
    chatId: ''  // 待補
  },
  Rick: {
    calId:  '0d50ea30e88a99dc14346921ecd6a777c1d1ccd55c7e92dd36d670197bde43ea@group.calendar.google.com',
    color:  '#616161',
    chatId: '5023002298'
  },
  Verna: {
    calId:  '08a8dc28276cd20019d57850bee4b70a864493f8caf7e27973acf6927523ffc5@group.calendar.google.com',
    color:  '#E67C73',
    chatId: '8648923419'
  }
};

const EVENTS_CACHE_SECONDS = 45;

// ▲▲▲ 設定區結束 ▲▲▲


// ============================================================
// 主入口
// ============================================================
function output(data, callback) {
  const json = JSON.stringify(data);
  if (callback && /^rbtcCb_[a-zA-Z0-9_]{1,80}$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const p = e.parameter || {};
  const week = Number(p.week || 0);
  let result = { status: 'error', code: 'invalid' };
  if (p.action === 'receipt' && validId(p.id)) {
    const value = PropertiesService.getScriptProperties().getProperty('trial:' + p.id);
    result = value ? receipt(p.id, JSON.parse(value)) : { status: 'unknown' };
  } else if (Number.isInteger(week) && week >= 0 && week <= 3) {
    if (p.action === 'availability') {
      const coaches = {};
      const monday = weekStart(week);
      for (const name of Object.keys(COACHES)) {
        const data = getCoachEvents(name, week);
        // 舊頁面會拒收含有新代碼的整週課表。
        coaches[name] = data.error || data.weekStart !== monday.getTime() ? null : buildGrid(data, p.flex === '1');
      }
      result = { weekStart: monday.getTime(), coaches };
    } else if ((!p.action || p.action === 'events') && isCoach(p.coach)) {
      result = getCoachEvents(p.coach, week);
    }
  }
  return output(result, p.callback);
}

function doPost(e) {
  try {
    return output(handleBooking(e.parameter || {}));
  } catch (_) {
    return output({status:'unknown'});
  }
}

function isCoach(name) {
  return Object.prototype.hasOwnProperty.call(COACHES, name);
}

function weekStart(offset) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (d.getDay() + 6) % 7 + offset * 7);
  return d;
}

// ============================================================
// 讀取教練行事曆
// ============================================================
function getCoachEvents(coachName, weekOffset, fresh) {
  const coach      = COACHES[coachName];
  const shiftConf  = COACH_SHIFTS[coachName];
  if (!coach) return { error: '找不到教練：' + coachName, events: [] };

  try {
    const monday = weekStart(weekOffset);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    const weekKey = Utilities.formatDate(monday, TZ, 'yyyyMMdd');
    const cacheKey = `events:v2:${coachName}:${weekOffset}:${weekKey}`;
    let cache = null;
    try {
      cache = CacheService.getScriptCache();
      const cached = !fresh && cache.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch (cacheErr) {
      Logger.log('events cache read skipped: ' + cacheErr.message);
    }

    const cal = CalendarApp.getCalendarById(coach.calId);
    if (!cal) return { error: '無法存取行事曆', events: [] };

    const allEvents = cal.getEvents(monday, sunday);

    // 一般課程（有時間的事件）
    const events = allEvents
      .filter(ev => !ev.isAllDayEvent())
      .map(ev => ({
        start: ev.getStartTime().getTime(),
        end:   ev.getEndTime().getTime()
      }));

    // 全日「14-23」「班表 14-23」「上班 14:00-23:00」事件 → 當日班表覆蓋
    const shiftOverrides = {};

    allEvents
      .filter(ev => ev.isAllDayEvent())
      .forEach(ev => {
        const shift = parseShiftOverride(ev.getTitle());
        if (!shift) return;

        eventDayIndexes(ev, monday).forEach(di => {
          shiftOverrides[String(di)] = shift;
        });
      });

    // 全日「休」事件 → 排休。若同日有班表覆蓋，班表覆蓋優先。
    // Victor 週日的「休」視為 09:00-12:00，沿用 COACH_SHIFTS 的週日設定。
    // 連續全天事件的結束日為 exclusive，因此要展開涵蓋到的每一天。
    const dayOffSet = new Set();
    allEvents
      .filter(ev => ev.isAllDayEvent() && ev.getTitle().includes('休'))
      .forEach(ev => {
        eventDayIndexes(ev, monday).forEach(di => {
          const isVictorSunday = coachName === 'Victor' && di === 6;
          if (!isVictorSunday && shiftOverrides[String(di)] === undefined) {
            dayOffSet.add(di);
          }
        });
      });
    const dayOffs = Array.from(dayOffSet).sort((a, b) => a - b);

    // 計算每天班別（由 COACH_SHIFTS 決定，排休日跳過）
    const shifts = {};
    const flexibleUntil = {};
    for (let di = 0; di < 7; di++) {
      if (dayOffs.includes(di)) continue;

      const jsDay = (di + 1) % 7; // di:0=Mon..6=Sun → jsDay:1=Mon..0=Sun

      if (!shiftConf) continue;
      const shiftHours = (shiftOverrides[String(di)] !== undefined)
        ? shiftOverrides[String(di)]
        : (shiftConf.overrides[jsDay] !== undefined)
        ? shiftConf.overrides[jsDay]
        : shiftConf.default;

      shifts[String(di)] = shiftHours;
      if (shiftConf.regularStart && !shiftOverrides[di]) {
        flexibleUntil[di] = shiftConf.regularStart;
      }
    }

    const result = {
      coach:     coachName,
      color:     coach.color,
      weekStart: monday.getTime(),
      events,
      dayOffs,
      shifts,
      flexibleUntil
    };

    try {
      if (cache) cache.put(cacheKey, JSON.stringify(result), EVENTS_CACHE_SECONDS);
    } catch (cacheErr) {
      Logger.log('events cache write skipped: ' + cacheErr.message);
    }
    return result;

  } catch (err) {
    Logger.log('getCoachEvents error: ' + err.message);
    return { error: err.message, events: [] };
  }
}

function eventDayIndexes(ev, monday) {
  const startStr = Utilities.formatDate(ev.getStartTime(), TZ, 'yyyy-MM-dd');
  const endStr = Utilities.formatDate(ev.getEndTime(), TZ, 'yyyy-MM-dd');
  const indexes = [];

  for (let di = 0; di < 7; di++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + di);
    const dayStr = Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
    if (dayStr >= startStr && dayStr < endStr) indexes.push(di);
  }
  return indexes;
}

function parseShiftOverride(title) {
  const text = String(title || '')
    .trim()
    .replace(/[：]/g, ':')
    .replace(/[－–—~～]/g, '-');

  const match = text.match(/^(?:班表|上班|shift)?\s*(\d{1,2})(?::?([0-5]\d))?\s*-\s*(\d{1,2})(?::?([0-5]\d))?\s*$/i);
  if (!match) return null;

  const start = parseTimeToHour(match[1], match[2] || '00');
  const end = parseTimeToHour(match[3], match[4] || '00');
  if (start === null || end === null || start >= end) return null;

  return [start, end];
}

function parseTimeToHour(hourText, minuteText) {
  const hour = parseInt(hourText, 10);
  const minute = parseInt(minuteText, 10);
  if (hour < 0 || hour > 24 || minute < 0 || minute >= 60) return null;
  if (hour === 24 && minute !== 0) return null;
  return hour + minute / 60;
}


// Weekly grid in Taipei time. Each cell describes a potential 60-minute start.
// F free, T tentative, B busy, O off, N outside shift, P past, L daily limit, S too short.
const DAY_MS = 86400000;
const HALF_HOUR = 1800000;

function buildGrid(data, showFlexible = true) {
  const now = Date.now();
  return Array.from({length:7}, (_, day) => {
    const midnight = data.weekStart + day * DAY_MS;
    const shift = data.shifts[day];
    if (!shift || data.dayOffs.includes(day)) return 'O'.repeat(28);
    const events = data.events.filter(ev => ev.end > midnight && ev.start < midnight + DAY_MS);
    const full = data.coach === 'Victor' && events.filter(ev => ev.start >= midnight).length >= 8;
    let row = '';
    for (let slot = 0; slot < 28; slot++) {
      const hour = 9 + slot / 2;
      const t = midnight + hour * 3600000;
      const busy = n => events.some(ev => ev.start < t + n * HALF_HOUR && ev.end > t);
      if (busy(1)) row += 'B';
      else if (hour < shift[0] || hour >= shift[1]) row += 'N';
      else if (t <= now) row += 'P';
      else if (full) row += 'L';
      else if (hour + 1 > Math.min(23, shift[1]) || busy(2)) row += 'S';
      else if (showFlexible && hour < data.flexibleUntil?.[day]) row += 'T';
      else row += 'F';
    }
    return row;
  });
}

function checkStart(coach, start) {
  const delta = start - weekStart(0).getTime();
  const week = Math.floor(delta / (7 * DAY_MS));
  const day = Math.floor(delta / DAY_MS) % 7;
  const slot = (delta % DAY_MS) / HALF_HOUR - 18;
  if (week < 0 || week > 3 || start <= Date.now() || !Number.isInteger(slot) || slot < 0 || slot > 26) return 'unavailable';
  const data = getCoachEvents(coach, week, true);
  if (data.error || data.weekStart + day * DAY_MS + (slot + 18) * HALF_HOUR !== start) return 'calendar';
  const state = buildGrid(data)[day][slot];
  if (state === 'T') return 'flexible';
  return state === 'F' ? 'regular' : 'unavailable';
}

function validId(id) {
  return /^[a-f0-9]{32}$/.test(String(id || ''));
}

function bookingInput(p) {
  if (!validId(p.id) || !['book','match'].includes(p.action)) return null;
  const match = p.action === 'match';
  const limits = {name:60, phone:30, lineId:180, coach:16, notes:400};
  if (match) limits.preference = 600;
  else Object.assign(limits, {start:13, injury:2, injuryDetail:180, strength:2, exercise:2, exDetail:180, goal:240});
  const v = {action:p.action};
  for (const k of Object.keys(limits)) {
    const field = String(p[k] || '').trim();
    if (field.length > limits[k]) return null;
    v[k] = field.replace(/[\r\n]+/g, ' ');
  }
  if (!v.name || (v.coach && !isCoach(v.coach))) return null;
  if (v.phone && !/^\+?[\d ()-]+$/.test(v.phone)) return null;
  if (v.phone && v.phone.replace(/\D/g,'').length < 8) return null;
  if (match) return (v.lineId || v.phone) && v.preference ? v : null;
  return v.phone && v.lineId && v.coach && /^\d{13}$/.test(v.start) ? v : null;
}

function messageFor(v, id, flexible) {
  const match = v.action === 'match';
  const heading = flexible ? '體驗課｜彈性預約待協調' :
    (match ? '🙋 體驗課｜請協調時段' : '📅 體驗課｜預約申請');
  const lines = [
    heading + ' #' + id.slice(0,8),
    '姓名：' + v.name, '電話：' + (v.phone || '未留'), 'LINE：' + (v.lineId || '未留')
  ];
  if (match) {
    lines.push('偏好教練：' + (v.coach || '皆可'), '希望時間：' + v.preference,
      '能調整時間的教練請先在群組回覆接洽，再聯絡客人。');
  } else {
    lines.push('教練：' + v.coach, '時間：' + Utilities.formatDate(new Date(Number(v.start)), TZ, 'yyyy/MM/dd HH:mm') + '（60 分鐘）',
      '舊傷／痠痛：' + (v.injury === '有' ? '有 ' + v.injuryDetail : '無'),
      '肌力訓練經驗：' + v.strength, '運動習慣：' + (v.exercise === '有' ? '有 ' + v.exDetail : '無'),
      '目標：' + (v.goal || '未填寫'));
  }
  if (v.notes) lines.push('備註：' + v.notes);
  return lines.join('\n');
}

// An interrupted request may already have reached Telegram. Only retry explicit rejections.
function sendTelegram(token, target, text) {
  try {
    const response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method:'post', contentType:'application/json', muteHttpExceptions:true,
      payload:JSON.stringify({chat_id:target, text, disable_web_page_preview:true})
    });
    const data = JSON.parse(response.getContentText());
    if (data.ok === false) return 'failed';
    const msg = data.result;
    return response.getResponseCode() === 200 && data.ok === true && msg &&
      Number.isInteger(msg.message_id) && msg.message_id > 0 && msg.chat &&
      String(msg.chat.id) === String(target) ? 'sent' : 'unknown';
  } catch (_) {
    return 'unknown';
  }
}

function receipt(id, r) {
  let status = 'unknown';
  if (r.group === 'sent') status = ['sent','skip'].includes(r.coach) ? 'ok' : 'partial';
  else if (r.group === 'failed') status = 'error';
  return {id, status, group:r.group, coach:r.coach};
}

function handleBooking(p) {
  const v = bookingInput(p);
  if (!v) return {status:'error',code:'invalid'};
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('TG_BOT_TOKEN');
  const group = props.getProperty('TG_GROUP_CHAT_ID');
  if (!token || !group) return {status:'error',code:'config'};
  const target = v.action === 'book' && COACHES[v.coach].chatId;
  const key = 'trial:' + p.id;
  const hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, JSON.stringify(v), Utilities.Charset.UTF_8));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return {status:'unknown'};
  try {
    const saved = props.getProperty(key);
    const r = saved ? JSON.parse(saved) : {time:Date.now(), hash, group:'failed',
      coach:target && target !== group ? 'failed' : 'skip'};
    if (r.hash !== hash) return {status:'error',code:'conflict'};
    if (r.group === 'unknown' || (r.group === 'sent' && r.coach !== 'failed')) return receipt(p.id, r);
    if (r.group !== 'sent' && v.action === 'book') {
      const state = checkStart(v.coach, Number(v.start));
      if (state !== 'regular' && state !== 'flexible') return {status:'error',code:state};
      r.flexible = state === 'flexible';
      if (p.flex !== undefined && (p.flex === '1') !== r.flexible) {
        return {status:'error',code:'shiftChanged'};
      }
    }
    if (!saved) {
      // Keep only a digest and delivery states. No contact or health data in receipts.
      const entries = props.getProperties();
      for (const k of Object.keys(entries)) {
        if (/^trial:[a-f0-9]{32}$/.test(k) && JSON.parse(entries[k]).time < Date.now() - 7 * DAY_MS) props.deleteProperty(k);
      }
    }
    const text = messageFor(v, p.id, r.flexible);
    function deliver(channel, dest) {
      r[channel] = 'unknown';
      props.setProperty(key, JSON.stringify(r));
      r[channel] = sendTelegram(token, dest, text);
      props.setProperty(key, JSON.stringify(r));
      if (r[channel] !== 'sent') Logger.log('trial ' + p.id.slice(0,8) + ' ' + channel + ' ' + r[channel]);
    }
    if (r.group === 'failed') deliver('group', group);
    if (r.group === 'sent' && r.coach === 'failed') deliver('coach', target);
    return receipt(p.id, r);
  } finally {
    lock.releaseLock();
  }
}
