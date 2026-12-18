// ============================================================
// RBTC 教練行事曆 Widget — 前端邏輯
// ============================================================

const GAS_URL = 'https://script.google.com/macros/s/AKfycbwLjltlY_ueiQqmix6CFMvsRhuKHLZqM1xk4jZMxvLQSDVb5QXe32Y1X2UBg5SzdskJ/exec';
const router = RBTC_COACH_ROUTER;
const names = router.coachOrder;
const coaches = router.coaches;
const $ = id => document.getElementById(id);
const dayMs = 86400000;
const half = 1800000;
const weekdays = '一二三四五六日';
const periods = ['上午','下午','晚上'];
const periodOf = slot => slot < 6 ? 0 : slot < 18 ? 1 : 2;
const indices = n => Array.from({ length:n }, (_, i) => i);
const dayIds = indices(7);
const weekLabels = ['本週','下週','第 3 週','第 4 週'];
const weekIds = indices(weekLabels.length);
const times = indices(27);
const isBookable = state => state === 'F' || state === 'T';
const days = new Set(), hours = new Set();
let week = 0, monday, request = 0, mode, currentCoach;
let weekData = [];
let loadedBase, refreshAt = 0;
const inFlight = new Map();
let selection, sending = false, lastFocus;
const attempts = new Map();

function startOfWeek() {
  const local = new Date(Date.now() + 8 * 3600000);
  return Math.floor(local.getTime() / dayMs) * dayMs - 8 * 3600000 - ((local.getUTCDay()+6)%7)*dayMs;
}
const start = (d,s) => monday + d*dayMs + (18+s)*half;
const time = s => String(9 + Math.floor(s/2)).padStart(2,'0') + (s%2 ? ':30' : ':00');
function date(d) {
  const local = new Date(monday + d*dayMs + 8*3600000);
  return (local.getUTCMonth()+1) + '/' + local.getUTCDate();
}
// 各教練空檔以本週一為第 0 天，跨週的日期與預約時間使用相同的天數。
const dayTitle = d => date(d) + '（週' + weekdays[d % 7] + '）';
const viewWeek = () => mode === 'coach' ? 0 : week;
const slotState = (name,d,s) => weekData[viewWeek() + Math.floor(d / 7)]?.[name]?.[d % 7][s];
const selected = (set, key) => !set.size || set.has(key);
const toggle = (set, key) => set.has(key) ? set.delete(key) : set.add(key);

function jsonp(params) {
  return new Promise((resolve,reject) => {
    const callback = 'rbtcCb_' + crypto.getRandomValues(new Uint32Array(4)).join('_');
    const script = document.createElement('script');
    function finish(data) {
      clearTimeout(timer);
      script.remove();
      delete window[callback];
      data ? resolve(data) : reject(new Error('no response'));
    }
    const timer = setTimeout(() => finish(), 22000);
    window[callback] = finish;
    script.onerror = () => finish();
    script.src = GAS_URL + '?' + new URLSearchParams({...params,callback});
    document.head.appendChild(script);
  });
}

async function fetchWeek(offset, expectedMonday) {
  const grids = {};
  try {
    const result = await jsonp({action:'availability', week:offset, flex:'1'});
    if (result.weekStart !== expectedMonday || !result.coaches) return grids;
    for (const name of names) {
      const rows = result.coaches[name];
      if (Array.isArray(rows) && rows.length === 7 && rows.every(row => typeof row === 'string' && /^[FTBONPLS]{28}$/.test(row))) grids[name] = rows;
    }
  } catch (_) {
    return {};
  }
  return grids;
}

function loadWeek(reuse = false) {
  const id = ++request;
  const base = startOfWeek();
  const acrossWeeks = mode === 'coach';
  monday = base + viewWeek()*7*dayMs;
  if (!acrossWeeks) {
    for (const d of days) {
      if (start(d,26) <= Date.now()) days.delete(d);
    }
  }
  $('week-label').textContent = acrossWeeks
    ? '本週起四週　' + date(0) + ' – ' + date(27)
    : weekLabels[week] + '　' + date(0) + ' – ' + date(6);
  $('btn-prev').hidden = $('btn-next').hidden = acrossWeeks;
  $('btn-prev').disabled = week === 0;
  $('btn-next').disabled = week === 3;
  if (!reuse || base !== loadedBase || Date.now() >= refreshAt) {
    weekData = [];
    loadedBase = base;
    refreshAt = Date.now() + 45000;
  }
  const pending = (acrossWeeks ? weekIds : [week]).filter(i => !weekData[i]);
  render();

  // 同時最多查兩週，切換檢視時沿用正在查詢的同一週。
  async function loadNext() {
    while (pending.length && id === request) {
      const offset = pending.shift();
      const expected = base + offset*7*dayMs;
      if (!inFlight.has(expected)) {
        inFlight.set(expected, fetchWeek(offset, expected).finally(() => inFlight.delete(expected)));
      }
      const grids = await inFlight.get(expected);
      if (id !== request) return;
      weekData[offset] = grids;
      if (acrossWeeks) renderCoachResults();
      else render();
    }
  }
  loadNext();
  if (acrossWeeks) loadNext();
}

function renderFilters() {
  const acrossWeeks = mode === 'coach';
  $('day-heading').textContent = acrossWeeks ? '選擇星期' : '選擇日期';
  $('days').innerHTML = dayIds.map(d => {
    const label = '週' + weekdays[d];
    const number = acrossWeeks ? '' : `<b>${String(date(d).split('/')[1]).padStart(2,'0')}</b>`;
    const disabled = !acrossWeeks && start(d,26)<=Date.now();
    return `<button data-day="${d}" aria-pressed="${days.has(d)}" ${disabled?'disabled':''} aria-label="${acrossWeeks?label:dayTitle(d)}">${label}${number}</button>`;
  }).join('');
  const partial = periods.some((_,p)=>{
    const block = times.filter(s=>periodOf(s)===p);
    return block.some(s=>hours.has(s)) && !block.every(s=>hours.has(s));
  });
  const icons = [
    '<path d="M2 18h20M5 21h14M6 15a6 6 0 0 1 12 0M12 3v3M3.5 7.5l2 2m13 0 2-2M1 15h2m18 0h2"/>',
    '<circle cx="12" cy="12" r="5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/>',
    '<path d="M20.5 15.5A9 9 0 0 1 8.5 3.6a9.2 9.2 0 1 0 12 11.9ZM17 2v6m-3-3h6"/>'
  ];
  $('periods').innerHTML = periods.map((label,p) => {
    const on = times.filter(s=>periodOf(s)===p).every(s=>hours.has(s));
    return `<button data-period="${p}" aria-pressed="${on}"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[p]}</svg>${label}<small>${['09–12','12–18','18–23'][p]}</small></button>`;
  }).join('') + `<button id="more" aria-expanded="${!$('exact').hidden}">${partial ? '已選 '+hours.size+' 個' : '指定時間'}<span aria-hidden="true">${$('exact').hidden?'＋':'−'}</span></button>`;
  $('exact').innerHTML = '<p>勾選方便的開始時間，可複選</p>' + times.map(s=>
    `<button data-time="${s}" aria-pressed="${hours.has(s)}">${time(s)}</button>`).join('');
  $('clear').disabled = !hours.size && !days.size;
}

function avatar(name) {
  return `<span class="portrait"><img class="avatar" alt="" loading="lazy" src="https://weida6610.github.io/coach-cards/photos/${name}_norm.jpg"></span>`;
}

function slotButton(name,d,s) {
  const flexible = slotState(name,d,s) === 'T';
  const label = `${name} ${dayTitle(d)} ${time(s)} 至 ${time(s+2)}`;
  return `<button class="slot${flexible?' flex-slot':''}" data-book="${name}" data-d="${d}" data-s="${s}"
    aria-label="${label}${flexible?' 彈性預約待協調':''}">${time(s)}${flexible?'<small>彈性待協調</small>':''}</button>`;
}

function row(name,d,slots,byCoach) {
  const label = byCoach ? dayTitle(d) : avatar(name) + '<strong>' + name + '</strong>';
  return `<div class="slot-row"><div class="row-label">${label}</div><div class="slots">${slots.map(s=>slotButton(name,d,s)).join('')}</div></div>`;
}

// Suggest nearby starts without changing the times that will be sent to the team.
function alternatives(now) {
  const choices = [];
  const distance = (set,value) => set.size ? Math.min(...Array.from(set,x=>Math.abs(x-value))) : 0;
  for (const d of dayIds) {
    for (const s of times) {
      if (start(d,s) <= now) continue;
      const name = names.find(n => isBookable(slotState(n,d,s)));
      if (name) choices.push({name,d,s,score:distance(days,d)*48+distance(hours,s)});
    }
  }
  if (!choices.length) return '';
  // Keep the three closest starts, then use the same coach order as the main list.
  const nearby = choices.sort((a,b)=>a.score-b.score).slice(0,3)
    .sort((a,b)=>names.indexOf(a.name)-names.indexOf(b.name) || a.d-b.d || a.s-b.s);
  return '<section class="group nearby"><h3>時間可以調整的話，也可以選</h3>' +
    nearby.map(({name,d,s})=>`<div>${dayTitle(d)}　${name} ${slotButton(name,d,s)}</div>`).join('') + '</section>';
}

function matchingDates(name, offset, now) {
  const dates = [];
  for (const weekday of dayIds) {
    if (!selected(days,weekday)) continue;
    const d = offset*7 + weekday;
    const slots = times.filter(s => selected(hours,s) && start(d,s)>now && isBookable(slotState(name,d,s)));
    if (slots.length) dates.push({d,slots});
  }
  return dates;
}

function coachWeekHtml(name, {offset, dates}) {
  const range = date(offset*7) + ' – ' + date(offset*7+6);
  return `<h3 class="coach-week">${weekLabels[offset]}　${range}</h3>` +
    dates.map(o => row(name,o.d,o.slots,true)).join('');
}

function renderCoachResults() {
  const now = Date.now();
  const loaded = weekIds.filter(i => weekData[i]);
  const pending = loaded.length < weekIds.length;
  const failed = loaded.filter(i => names.some(name => !weekData[i][name]));
  $('loading').innerHTML = failed.length
    ? `${failed.map(i=>weekLabels[i]).join('、')} 的課表未完整載入。<button data-retry>重新載入</button>`
    : '';
  $('coach-progress').textContent = pending ? `查詢中（${loaded.length}/4 週）` : '點選教練查看時段';

  for (const name of names) {
    const group = $('coach-' + name);
    const missing = loaded.some(i => !weekData[i][name]);
    const matches = loaded.filter(i => weekData[i][name])
      .map(offset => ({offset,dates:matchingDates(name,offset,now)}))
      .filter(item => item.dates.length);
    const first = matches[0];
    let label, content;
    if (first) {
      const {d, slots} = first.dates[0];
      const earliest = weekIds.slice(0,first.offset).every(i => weekData[i]?.[name]);
      const flex = slotState(name,d,slots[0]) === 'T';
      label = `${earliest?'最快':'已查到'} ${dayTitle(d)} ${time(slots[0])}${flex?' （待協調）':''}`;
      content = coachWeekHtml(name,first);
      if (matches.length > 1) {
        const more = matches.slice(1).map(item => coachWeekHtml(name,item)).join('');
        content += `<details class="later-weeks"><summary>查看更多空檔</summary>${more}</details>`;
      }
    } else {
      label = pending ? '正在查詢空檔…' : missing ? '課表未完整載入' : '近期無符合時段';
      content = pending ? '' : `<button class="ask" data-match="${name}">請協調其他時間 →</button>`;
    }
    if (missing && first) content += '<p class="week-warning">部分週次尚未載入</p>';
    // 保留使用者已展開的教練與後續週次。
    group.querySelector('.earliest').textContent = label;
    const body = group.querySelector('.coach-dates');
    const expanded = body.querySelector('.later-weeks')?.open;
    body.innerHTML = content;
    const later = body.querySelector('.later-weeks');
    if (later && expanded) later.open = true;
  }
}

function listHtml(grids) {
  const now = Date.now();
  const grouped = names.filter(n=>grids[n]).map(name => ({name,dates:matchingDates(name,0,now)}));
  const found = grouped.filter(o=>o.dates.length);
  const missing = names.length !== grouped.length;
  const empty = !found.length ? `<div class="empty"><h2>${missing?'已載入的課表中沒有符合的時段':'這週沒有符合的時段'}</h2>
    <p>可以換個時間，或請教練協調您方便的時段。</p>
    ${week<3?'<button data-next>看下一週</button>':''}<button data-match>留下時間需求</button></div>` : '';
  const suggestions = found.length ? '' : alternatives(now);
  const summary = found.length ? `<h2 class="summary">${found.length} 位教練可預約 <small>點選時間申請體驗</small></h2>` : '';
  return summary + empty + suggestions + dayIds.map(d=>{
    const rows = found.map(o=>({name:o.name, slots:o.dates.find(a=>a.d===d)?.slots})).filter(o=>o.slots);
    return rows.length ? `<section class="group"><h3><b>${date(d)}</b>週${weekdays[d]} <span>${rows.length} 位教練</span></h3>
      ${rows.map(o=>row(o.name,d,o.slots,false)).join('')}</section>` : '';
  }).join('');
}

function gridHtml() {
  const rows = weekData[week][currentCoach];
  if (!rows) return '';
  const classes = {F:'free',T:'flex',B:'busy',O:'dayoff',P:'past',S:'short',L:'full',N:'nonwork'};
  let html = '<div class="grid-container"><div class="grid-cell time-header"></div>';
  for (const d of dayIds) html += `<div class="grid-cell day-header">週${weekdays[d]}<br>${date(d)}${rows[d][0]==='O'?'<br>排休':''}</div>`;
  const now = Date.now();
  let count = 0;
  for (const s of indices(28)) {
    const line = s%2 ? 'half' : 'hour';
    html += `<div class="grid-cell time-label ${line}-mark">${time(s)}</div>`;
    for (const d of dayIds) {
      const state = start(d,s)<=now ? 'P' : rows[d][s];
      const style = `class="grid-cell ${classes[state]}-cell ${line}-row"`;
      if (state === 'P' || s===27) {
        html += `<div ${style}></div>`;
        continue;
      }
      const bookable = isBookable(state);
      if (bookable) count++;
      const label = state === 'T' ? '彈性預約待協調' : bookable ? '預約' : '詢問其他安排';
      const text = state === 'T' ? '彈性' : bookable ? '＋' : '';
      html += `<button ${style} ${bookable?'data-book':'data-match'}="${currentCoach}" data-d="${d}" data-s="${s}" aria-label="${dayTitle(d)} ${time(s)} ${label}">${text}</button>`;
    }
  }
  return (count ? '' : '<p class="empty">這位教練本週暫無空檔。<button data-mode="time">查看其他教練</button></p>') + html + '</div>';
}

function render() {
  const personal = mode==='grid';
  const grids = weekData[week];
  $('filters').hidden = personal;
  $('coach-switcher').hidden = !personal;
  $('personal').hidden = !personal || !grids?.[currentCoach];
  $('victor-pricing').hidden = currentCoach!=='Victor';
  $('results').hidden = personal;
  document.querySelectorAll('#modes button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
  $('coach-switcher').innerHTML = names.map(name=>
    `<button class="coach-chip" data-coach="${name}" aria-pressed="${name===currentCoach}">${name}</button>`).join('');
  if (!personal) renderFilters();
  $('calendar-grid').innerHTML = grids && personal ? gridHtml() : '';
  $('flex-legend').hidden = !$('calendar-grid').querySelector('.flex-cell');
  if (mode === 'coach') {
    $('need').hidden = false;
    if (!$('coach-progress')) {
      $('results').innerHTML = '<h2 class="summary">各教練最快空檔 <small id="coach-progress" role="status"></small></h2>' +
        names.map(name => `<details class="group" id="coach-${name}">
          <summary>${avatar(name)}<b>${name}</b><span class="earliest"></span></summary>
          <div class="coach-dates"></div></details>`).join('');
    }
    renderCoachResults();
    return;
  }
  $('results').innerHTML = grids && !personal && Object.keys(grids).length ? listHtml(grids) : '';
  $('need').hidden = !personal && Boolean($('results').querySelector('.empty'));
  if (!grids) {
    $('loading').textContent = '正在查詢教練課表…';
    return;
  }
  const missing = (personal?[currentCoach]:names).filter(n=>!grids[n]);
  $('loading').innerHTML = missing.length ? (missing.length===names.length?'課表暫時無法載入':missing.join('、') + ' 的課表尚未載入') + '，請稍後再試。<button data-retry>重新載入</button>' : '';
}

function navigate(next, name, push=true) {
  const reload = !mode || (next === 'coach') !== (mode === 'coach');
  mode = next;
  if (name) currentCoach = name;
  const personal = mode==='grid';
  document.title = (personal ? coaches[currentCoach].label+'｜' : '') + 'RBTC 體驗課預約';
  document.querySelector('link[rel="canonical"]').href = personal ? router.canonicalUrl(currentCoach) : 'https://schedule.rbtctw.com/';
  if (push && location.protocol!=='file:') {
    const url = new URL(location.href);
    url.search = ''; url.hash = '';
    if (personal) url.searchParams.set('coach',currentCoach);
    if (mode==='coach') url.searchParams.set('view','coach');
    history.pushState({},'',url);
  }
  if (reload) loadWeek(true);
  else render();
}

function readRoute() {
  const route = router.resolveFromLocation(location);
  const specified = route.source !== 'default' && !route.invalidToken;
  navigate(specified ? 'grid' : new URLSearchParams(location.search).get('view')==='coach'?'coach':'time',route.coach,false);
}

function changeWeek(delta) {
  if (week+delta<0 || week+delta>3) return;
  week+=delta;
  days.clear();
  loadWeek();
}

$('widget').addEventListener('click',e=>{
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const a = b.dataset;
  if (a.mode) return navigate(a.mode);
  if (a.coach) return navigate('grid',a.coach);
  if (b.id==='btn-prev') return changeWeek(-1);
  if (b.id==='btn-next' || 'next' in a) return changeWeek(1);
  if ('retry' in a) return loadWeek();
  if ('match' in a) return openModal({match:true,name:a.match || (mode==='grid'?currentCoach:''), d:a.d, s:a.s});
  if (a.book) return openModal({name:a.book,d:+a.d,s:+a.s});
  if ('day' in a) toggle(days,+a.day);
  if ('time' in a) toggle(hours,+a.time);
  if ('period' in a) {
    const block = times.filter(s=>periodOf(s)===+a.period);
    const remove = block.every(s=>hours.has(s));
    block.forEach(s=> remove ? hours.delete(s) : hours.add(s));
  }
  if (b.id==='more') $('exact').hidden = !$('exact').hidden;
  if (b.id==='clear') {days.clear(); hours.clear(); $('exact').hidden=true;}
  render();
  if (b.id) $(b.id)?.focus({preventScroll:true});
  else for (const k of ['time','day','period']) if (k in a) document.querySelector('[data-'+k+'="'+a[k]+'"]')?.focus({preventScroll:true});
});

function preferenceFor(o) {
  if (o.d !== undefined) return dayTitle(+o.d) + ' ' + time(+o.s);
  if (mode==='grid' || (!days.size && !hours.size)) return '';
  const dates = mode === 'coach'
    ? date(0)+' – '+date(27)+' '+dayIds.filter(d=>days.has(d)).map(d=>'週'+weekdays[d]).join('、')
    : days.size ? dayIds.filter(d=>days.has(d)).map(dayTitle).join('、') : date(0)+' – '+date(6);
  const preferred = periods.map((label,p)=>{
    const block = times.filter(s=>periodOf(s)===p);
    return block.every(s=>hours.has(s)) ? label : block.filter(s=>hours.has(s)).map(time).join('、');
  }).filter(Boolean);
  return dates + ' ' + (preferred.join('、') || '時間彈性');
}

function openModal(o) {
  if (sending) return;
  lastFocus = document.activeElement;
  const match = Boolean(o.match);
  const flexible = !match && slotState(o.name,o.d,o.s) === 'T';
  const preference = preferenceFor(o);
  if (match && (!selection?.match || selection.prefill !== preference)) $('preference').value = preference;
  if (match) $('preferred').value = o.name;
  selection = {...o, flexible, prefill:preference, start:match ? null : start(o.d,o.s)};
  $('match-fields').hidden = !match;
  document.querySelectorAll('.book-only').forEach(el=>el.hidden = match);
  $('booking-error').textContent = '';
  document.querySelector('.help').hidden = true;
  $('booking-form-inner').style.display = 'block';
  $('booking-success').style.display = 'none';
  $('modal-title').textContent = flexible ? '彈性預約待協調' : match ? '請教練幫我安排' : '體驗課預約申請';
  $('flex-note').hidden = !flexible;
  if (flexible) {
    $('flex-note').textContent = `${o.name} 教練平常的上班時間為 14:00–23:00。您選的時段比上班時間早，需先與教練協調，雙方確認後才算預約成功。`;
  }
  $('modal-datetime').textContent = match?'由教練團隊協調，送出後尚未排定課程。':
    o.name+' 教練・'+dayTitle(o.d)+' '+time(o.s)+' – '+time(o.s+2)+(o.name==='Victor'?'・體驗費 NT$1,500，當日購課可折抵':'');
  $('btn-submit').textContent = flexible ? '送出彈性預約申請' : match ? '送出時間需求' : '送出預約申請';
  $('modal-overlay').classList.add('active');
  $('widget').inert = true;
  document.querySelector('.mast').inert = true;
  $('modal').scrollTop = 0;
  $('modal').focus();
}

function closeModal() {
  if (sending) return;
  $('modal-overlay').classList.remove('active');
  $('widget').inert = false;
  document.querySelector('.mast').inert = false;
  lastFocus?.focus({preventScroll:true});
}

function toggleInjury() { $('f-inj-wrap').style.display = $('f-injury').value==='有'?'block':'none'; }
function toggleExercise() { $('f-ex-wrap').style.display = $('f-exercise').value==='有'?'block':'none'; }
function toggleGoalChip(el) { el.setAttribute('aria-pressed',el.classList.toggle('selected')); }

function payload() {
  const get = id => $('f-'+id).value.trim();
  const common = {name:get('name'),phone:get('phone'),lineId:get('line'),notes:get('notes')};
  if (selection.match) return {...common,action:'match',coach:$('preferred').value,preference:$('preference').value.trim()};
  const goals = Array.from(document.querySelectorAll('.goal-chip.selected'),c=>c.dataset.value);
  if (get('goal-other')) goals.push(get('goal-other'));
  return {...common,action:'book',coach:selection.name,start:String(selection.start),
    flex:selection.flexible?'1':'0',
    injury:get('injury'), injuryDetail:get('injury')==='有'?get('inj-detail'):'',
    strength:get('strength'),exercise:get('exercise'),exDetail:get('exercise')==='有'?get('ex-detail'):'',
    goal:goals.join('、')};
}

function problem(message,help=true) {
  $('booking-error').textContent = message;
  document.querySelector('.help').hidden = !help;
  $('btn-submit').scrollIntoView({block:'nearest'});
}

async function postBooking(data) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),25000);
  try {
    const r = await fetch(GAS_URL,{method:'POST',body:new URLSearchParams(data),signal:controller.signal});
    if (!r.ok) throw new Error('http');
    const result = await r.json();
    if (result.status==='error' && result.code) return result;
    if (result.id!==data.id) throw new Error('receipt');
    return result;
  } catch (_) {
    // An interrupted redirect may still have completed. This read never sends a message.
    return await jsonp({action:'receipt',id:data.id}).catch(()=>null);
  } finally {
    clearTimeout(timer);
  }
}

async function submitBooking() {
  if (sending || !selection) return;
  const data = payload();
  const match = selection.match;
  if (!data.name || (match ? !data.phone && !data.lineId : !data.phone || !data.lineId))
    return problem(match?'請填姓名，並留下電話或 LINE。':'請填姓名、電話及 LINE ID。',false);
  if (data.phone && (!/^\+?[\d ()-]+$/.test(data.phone)||data.phone.replace(/\D/g,'').length<8))
    return problem('請確認電話號碼，至少需 8 位數字。',false);
  if (match && !data.preference) return problem('請留下方便上課的時間。',false);
  const key = JSON.stringify(data);
  if (!attempts.has(key)) attempts.set(key, Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join(''));
  data.id = attempts.get(key);
  const btn = $('btn-submit');
  const form = $('booking-form-inner');
  sending = btn.disabled = true;
  form.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=true);
  btn.textContent = '送出中，請稍候…';
  $('booking-error').textContent = '';
  document.querySelector('.help').hidden = true;
  try {
    const r = await postBooking(data);
    const valid = r?.id===data.id && r.group==='sent';
    if (valid && r.status==='ok' && ['sent','skip'].includes(r.coach)) {
      showSuccess(data);
      return;
    }
    const ref = '申請編號 #' + data.id.slice(0,8);
    if (valid && r.status==='partial') {
      btn.textContent = r.coach==='failed'?'重試教練通知':'重新查詢通知狀態';
      return problem(ref+' 已送達預約群組，教練私訊尚未確認。請透過官方 LINE 確認，無須重填。');
    }
    if (r?.code==='unavailable' || r?.code==='shiftChanged') {
      btn.textContent = '重新確認時段';
      loadWeek();
      if (r.code==='shiftChanged') return problem('教練的班表已調整，請關閉表單後重新選擇時段。已保留您填寫的資料。');
      return problem('這個時段已無法預約。請關閉表單改選時間，或請教練協調。已保留您填寫的資料。');
    }
    btn.textContent = '再試一次';
    if (r?.status==='error' && (r.code || r.id===data.id && r.group==='failed')) {
      return problem(r.code==='invalid'?'請檢查表單內容。':'申請未送達預約群組，請再試一次或聯繫官方 LINE。');
    }
    btn.textContent = '查詢或重試原申請';
    problem(ref+' 尚無法確認是否送達。請保留原資料重試，或將編號告訴官方 LINE。');
  } finally {
    sending = false;
    form.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=false);
  }
}

function showSuccess(data) {
  const match = data.action==='match';
  $('booking-form-inner').style.display='none';
  $('booking-success').style.display='block';
  $('modal-title').textContent = selection.flexible ? '已送出彈性預約申請' : match ? '已送出時間需求' : '已送出預約申請';
  document.querySelector('.success-title').textContent = match?'教練團隊已收到需求':'教練團隊已收到申請';
  document.querySelector('.success-subtitle').textContent = '申請編號 #' + data.id.slice(0,8);
  $('success-coach-line-card').style.display = match?'none':'block';
  document.querySelector('.success-line-help').textContent = '若未收到回覆，請將申請編號提供給 RBTC 官方 LINE。';
  if (match) {
    $('modal-datetime').textContent = data.preference;
    $('success-msg').textContent = '教練會評估能否調整時段，雙方確認後才算預約完成。';
  } else {
    const c = coaches[data.coach];
    $('success-msg').textContent = selection.flexible
      ? `此時段仍待協調。請加入 ${c.label} 的 LINE，雙方確認時間後才算預約完成。`
      : '請加入 '+c.label+' 的 LINE，雙方確認時間後才算預約完成。';
    $('success-coach-line-name').textContent = c.label;
    $('btn-coach-line').href = c.line.url;
    $('btn-coach-line').textContent = '加入 '+c.label+' LINE';
    $('success-coach-line-id').textContent = c.line.id?'LINE ID：'+c.line.id:'';
  }
  $('modal').scrollTop=0;
  $('modal').focus();
  selection = null;
  attempts.clear();
  document.querySelectorAll('#booking-form-inner input, #booking-form-inner textarea').forEach(el=>el.value='');
  document.querySelectorAll('#booking-form-inner select').forEach(el=>el.selectedIndex=0);
  document.querySelectorAll('.goal-chip.selected').forEach(toggleGoalChip);
  toggleInjury();
  toggleExercise();
}

for (const name of names) $('preferred').add(new Option(coaches[name].label,name));
$('btn-success-line').href = document.querySelector('.line-link').href;
$('modal-overlay').addEventListener('click',e=>{ if (e.target===$('modal-overlay')) closeModal(); });
document.addEventListener('keydown',e=>{ if (e.key==='Escape' && $('modal-overlay').classList.contains('active')) closeModal(); });
window.addEventListener('popstate',readRoute);
document.addEventListener('visibilitychange',()=>{
  if (!document.hidden && !$('modal-overlay').classList.contains('active')) {
    if (mode !== 'coach' && monday !== startOfWeek() + week*7*dayMs) days.clear();
    loadWeek();
  }
});
readRoute();
