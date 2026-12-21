const $ = (id) => document.getElementById(id);
const CATALOG = [
  ['Природа', '🌊 🌲 🌳 🌴 🌵 🌾 🍀 🌿 🌱 🌻 🌸 🌺 🍄 🪨 ⛰️ 🏔 🌋 🏝️ 🏜️ ❄️ ☁️ ☀️ 🌙 ⭐ 🔥 💧'],
  ['Места', '🏠 🏡 🏘️ 🏰 🏯 🏟️ 🏛️ ⛪ 🕌 🛕 🏭 🏫 🏥 🏪 🏨 🏚️ ⛺ 🏕️ 🗼 🗽'],
  ['Пути и транспорт', '🛣️ 🛤️ 🌉 🚂 🚗 🚙 🚲 🛶 ⛵ 🚢 ⚓ ✈️ 🚀 🐎 🐪'],
  ['Существа и знаки', '🐈 🐕 🐺 🐻 🐇 🦊 🦌 🐉 🐲 👑 💎 ⚔️ 🛡️ 🗝️ 📍 🚩 ❌ ◼️ ◻️']
];
const DEFAULT_PALETTE = [...new Set(window.BUILTIN_MAP.cells.flat().filter(Boolean))];
const DEFAULT_OPACITY = {'◼️': 0.25, '🌊': 0.25};

let map;
let tool = 'paint';
let lastBrushTool = 'paint';
let brush = '';
let selectedObjectId = null;
let dragging = false;
let dirty = false;
let saveTimer;
let glyphsByEmoji = new Map();

function status(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function integer(value, fallback = null) {
  if (value === '' || value === null || value === undefined) return fallback;
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

function normalize(input) {
  if (!input || typeof input !== 'object') throw new Error('В файле нет карты.');
  const width = integer(input.width), height = integer(input.height);
  if (!width || !height || width < 1 || height < 1 || width > 150 || height > 150) throw new Error('Размер карты должен быть от 1 до 150 клеток.');
  if (!Array.isArray(input.cells)) throw new Error('В карте отсутствует массив cells.');
  const cells = Array.from({length: height}, (_, y) => Array.from({length: width}, (_, x) => {
    const value = input.cells[y]?.[x];
    return typeof value === 'string' ? value : '';
  }));
  const palette = Array.isArray(input.palette)
    ? [...new Set(input.palette.filter(v => typeof v === 'string' && v))]
    : [...new Set(cells.flat().filter(Boolean))];
  const objects = Array.isArray(input.objects) ? input.objects.map((item, index) => ({
    id: String(item.id ?? `object-${index + 1}`),
    name: String(item.name ?? ''),
    emoji: String(item.emoji ?? '📍'),
    x: integer(item.x), y: integer(item.y),
    plannedX: integer(item.plannedX), plannedY: integer(item.plannedY),
    originalX: integer(item.originalX), originalY: integer(item.originalY),
    parked: Boolean(item.parked)
  })) : [];
  const opacity = {...DEFAULT_OPACITY};
  if (input.opacity && typeof input.opacity === 'object' && !Array.isArray(input.opacity)) {
    for (const [emoji, value] of Object.entries(input.opacity)) {
      if (typeof value === 'number' && Number.isFinite(value)) opacity[emoji] = Math.max(0, Math.min(1, value));
    }
  }
  const backgrounds = {};
  if (input.backgrounds && typeof input.backgrounds === 'object' && !Array.isArray(input.backgrounds)) {
    for (const [emoji, color] of Object.entries(input.backgrounds)) {
      if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) backgrounds[emoji] = color.toLowerCase();
    }
  }
  const emojiSize = Number(input.emojiSize);
  return {version: 1, name: String(input.name ?? 'Новая карта'), width, height, cells, palette, objects, opacity, backgrounds,
    emojiSize: Number.isFinite(emojiSize) && emojiSize >= 0.5 && emojiSize <= 1.4 ? emojiSize : 1};
}

function serialize() { return JSON.stringify(map, null, 2) + '\n'; }
function changed() {
  dirty = true;
  status('Есть несохранённые изменения');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem('mq-editor-draft', serialize()); } catch {} }, 300);
}
function setMap(data, message) {
  map = normalize(data);
  brush = map.palette[0] || '';
  selectedObjectId = null;
  dirty = false;
  $('map-name').value = map.name;
  $('map-width').value = map.width;
  $('map-height').value = map.height;
  $('emoji-size').value = Math.round(map.emojiSize * 100);
  $('emoji-size-value').textContent = `${$('emoji-size').value}%`;
  renderPalette(); renderObjects(); renderGrid();
  try { localStorage.setItem('mq-editor-draft', serialize()); } catch {}
  status(message);
}

function renderPalette() {
  const root = $('palette'); root.replaceChildren();
  for (const emoji of map.palette) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'emoji-button' + (emoji === brush && tool === 'paint' ? ' selected' : '');
    button.textContent = emoji; button.title = `${emoji} — выбрать кисть (правый клик — убрать из набора)`;
    button.setAttribute('aria-label', `Выбрать ${emoji}`);
    button.addEventListener('click', () => { brush = emoji; setTool('paint'); });
    button.addEventListener('contextmenu', event => { event.preventDefault(); map.palette = map.palette.filter(v => v !== emoji); if (brush === emoji) brush = map.palette[0] || ''; renderPalette(); changed(); });
    root.append(button);
  }
  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'emoji-button add-button';
  addButton.textContent = '+';
  addButton.title = 'Добавить эмодзи';
  addButton.setAttribute('aria-label', 'Добавить эмодзи');
  addButton.setAttribute('aria-controls', 'add-emoji-panel');
  addButton.setAttribute('aria-expanded', String(!$('add-emoji-panel').hidden));
  addButton.addEventListener('click', () => {
    $('add-emoji-panel').hidden = !$('add-emoji-panel').hidden;
    addButton.setAttribute('aria-expanded', String(!$('add-emoji-panel').hidden));
    if (!$('add-emoji-panel').hidden) $('emoji-input').focus();
  });
  root.append(addButton);
  renderOpacityControls();
}

function renderOpacityControls() {
  const root = $('opacity-list'); root.replaceChildren();
  const types = [...new Set([...map.palette, ...map.cells.flat().filter(Boolean), ...map.objects.map(item => item.emoji).filter(Boolean)])];
  for (const emoji of types) {
    const row = document.createElement('div'); row.className = 'opacity-row';
    const symbol = document.createElement('span'); symbol.textContent = emoji;
    symbol.style.backgroundColor = map.backgrounds[emoji] || '';
    const slider = document.createElement('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100';
    slider.value = Math.round((map.opacity[emoji] ?? 1) * 100);
    slider.setAttribute('aria-label', `Видимость ${emoji}`);
    const output = document.createElement('output'); output.textContent = `${slider.value}%`;
    slider.addEventListener('input', () => {
      map.opacity[emoji] = Number(slider.value) / 100;
      output.textContent = `${slider.value}%`;
      for (const glyph of glyphsByEmoji.get(emoji) || []) glyph.style.opacity = map.opacity[emoji];
      changed();
    });
    const color = document.createElement('input'); color.type = 'color'; color.value = map.backgrounds[emoji] || '#ffffff';
    color.setAttribute('aria-label', `Цвет фона ${emoji}`);
    const clear = document.createElement('button'); clear.type = 'button'; clear.textContent = '×';
    clear.title = `Убрать фон ${emoji}`; clear.setAttribute('aria-label', clear.title);
    clear.disabled = !map.backgrounds[emoji];
    color.addEventListener('input', () => {
      map.backgrounds[emoji] = color.value;
      symbol.style.backgroundColor = color.value;
      clear.disabled = false;
      for (const glyph of glyphsByEmoji.get(emoji) || []) glyph.parentElement.style.backgroundColor = color.value;
      changed();
    });
    clear.addEventListener('click', () => {
      delete map.backgrounds[emoji]; symbol.style.backgroundColor = ''; color.value = '#ffffff'; clear.disabled = true;
      for (const glyph of glyphsByEmoji.get(emoji) || []) glyph.parentElement.style.backgroundColor = '';
      changed();
    });
    row.append(symbol, slider, output, color, clear); root.append(row);
  }
}

function addEmoji(value) {
  const emoji = value.trim();
  if (!emoji) return;
  if (!map.palette.includes(emoji)) map.palette.push(emoji);
  brush = emoji; $('emoji-input').value = '';
  $('add-emoji-panel').hidden = true;
  setTool('paint'); changed();
}

function renderCatalog() {
  const query = $('emoji-search').value.trim().toLowerCase();
  const root = $('emoji-catalog'); root.replaceChildren();
  for (const [label, items] of CATALOG) {
    if (query && !label.toLowerCase().includes(query) && !items.includes(query)) continue;
    for (const emoji of items.split(' ')) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'emoji-button';
      button.textContent = emoji; button.title = `Добавить ${emoji}`;
      button.addEventListener('click', () => addEmoji(emoji)); root.append(button);
    }
  }
}

function setTool(next) {
  tool = next;
  if (next !== 'object') lastBrushTool = next;
  for (const name of ['paint', 'erase']) {
    $(`${name}-tool`).classList.toggle('selected', name === tool);
    $(`${name}-tool`).setAttribute('aria-pressed', String(name === tool));
  }
  renderPalette();
}

function setPanel(name) {
  if (name === 'objects') setTool('object');
  if (name === 'brush') setTool(lastBrushTool);
  for (const section of ['brush', 'objects', 'map']) {
    $(`panel-${section}`).hidden = section !== name;
    $(`tab-${section}`).setAttribute('aria-selected', String(section === name));
  }
  $('sidebar').scrollTop = 0;
}

function selectedObject() { return map.objects.find(item => item.id === selectedObjectId); }
function renderObjects() {
  const root = $('object-list'); root.replaceChildren();
  for (const item of map.objects) {
    const button = document.createElement('button'); button.type = 'button';
    button.className = 'object-item' + (item.id === selectedObjectId ? ' selected' : '');
    const emoji = document.createElement('span'); emoji.textContent = item.emoji || '📍';
    const name = document.createElement('span'); name.className = 'name'; name.textContent = item.name || 'Без названия';
    const coord = document.createElement('span'); coord.className = 'coord'; coord.textContent = item.parked ? `${item.x}:${item.y} · план` : item.x && item.y ? `${item.x}:${item.y}` : 'план';
    button.append(emoji, name, coord);
    button.addEventListener('click', () => selectObject(item.id)); root.append(button);
  }
  const item = selectedObject(); $('object-form').hidden = !item;
  if (item) {
    $('object-name').value = item.name; $('object-emoji').value = item.emoji;
    $('object-x').value = item.x ?? ''; $('object-y').value = item.y ?? '';
    $('object-planned-x').value = item.plannedX ?? ''; $('object-planned-y').value = item.plannedY ?? '';
    $('object-x').max = map.width; $('object-planned-x').max = map.width;
    $('object-y').max = map.height; $('object-planned-y').max = map.height;
  }
}
function selectObject(id) { selectedObjectId = id; setTool('object'); renderObjects(); renderGrid(); }

function setGlyph(glyph, emoji) {
  const previous = glyph.dataset.emoji;
  if (previous) glyphsByEmoji.get(previous)?.delete(glyph);
  glyph.dataset.emoji = emoji;
  glyph.textContent = emoji;
  glyph.style.opacity = map.opacity[emoji] ?? 1;
  if (glyph.parentElement?.classList.contains('cell')) glyph.parentElement.style.backgroundColor = map.backgrounds[emoji] || '';
  if (emoji) {
    if (!glyphsByEmoji.has(emoji)) glyphsByEmoji.set(emoji, new Set());
    glyphsByEmoji.get(emoji).add(glyph);
  }
}

function renderGrid() {
  const root = $('grid'); root.style.gridTemplateColumns = `repeat(${map.width}, var(--cell-size))`;
  root.style.setProperty('--cell-size', `${$('zoom').value}px`);
  root.style.setProperty('--emoji-size', map.emojiSize);
  glyphsByEmoji = new Map();
  const byCell = new Map();
  for (const item of map.objects) if (item.x && item.y && item.x <= map.width && item.y <= map.height) {
    const key = `${item.x},${item.y}`;
    if (!byCell.has(key)) byCell.set(key, []);
    byCell.get(key).push(item);
  }
  const fragment = document.createDocumentFragment();
  for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
    const cell = document.createElement('button'); cell.type = 'button'; cell.className = 'cell';
    cell.dataset.x = x; cell.dataset.y = y;
    const objects = byCell.get(`${x + 1},${y + 1}`) || [];
    const glyph = document.createElement('span'); glyph.className = 'cell-glyph';
    setGlyph(glyph, objects.length ? objects.at(-1).emoji || '📍' : map.cells[y][x]);
    cell.append(glyph);
    cell.style.backgroundColor = map.backgrounds[glyph.dataset.emoji] || '';
    if (objects.length) {
      cell.classList.add('has-object');
      if (objects.some(item => item.id === selectedObjectId)) cell.classList.add('object-selected');
      if (objects.length > 1) { const marker = document.createElement('span'); marker.className = 'marker'; marker.textContent = `+${objects.length - 1}`; cell.append(marker); }
    }
    cell.title = `${x + 1}:${y + 1}${objects.length ? ' — ' + objects.map(item => item.name).join(', ') : ''}`;
    cell.setAttribute('aria-label', cell.title); fragment.append(cell);
  }
  root.replaceChildren(fragment);
  $('map-info').textContent = `${map.name} · ${map.width} × ${map.height}`;
  renderOpacityControls();
}

function updateCell(x, y) {
  if (tool === 'object') {
    const item = selectedObject(); if (!item) { status('Сначала выберите объект', true); return; }
    item.x = x + 1; item.y = y + 1; item.parked = false; renderObjects(); renderGrid(); changed(); return;
  }
  const value = tool === 'erase' ? '' : brush;
  if (!value && tool === 'paint') return;
  if (map.cells[y][x] === value) return;
  map.cells[y][x] = value;
  const cell = $('grid').children[y * map.width + x];
  if (!cell.classList.contains('has-object')) setGlyph(cell.firstElementChild, value);
  changed();
}

async function loadUrl(value) {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Нужен адрес HTTP или HTTPS.');
  const parts = url.pathname.split('/').filter(Boolean);
  const gistId = url.hostname === 'gist.github.com' || (url.hostname === 'api.github.com' && parts[0] === 'gists')
    ? parts.at(-1) : null;
  let data;
  if (gistId) {
    if (!/^[a-f0-9]+$/i.test(gistId)) throw new Error('Некорректная ссылка на Gist.');
    const response = await fetch(`https://api.github.com/gists/${gistId}`, {headers: {'Accept': 'application/vnd.github+json'}});
    if (!response.ok) throw new Error(`Не удалось открыть Gist: HTTP ${response.status}`);
    const gist = await response.json();
    const file = Object.values(gist.files).find(item => item.filename.toLowerCase().endsWith('.json'));
    if (!file) throw new Error('В Gist нет JSON-файла.');
    const content = file.truncated ? await (await fetch(file.raw_url)).text() : file.content;
    data = JSON.parse(content);
  } else {
    const response = await fetch(url.href);
    if (!response.ok) throw new Error(`Не удалось открыть JSON: HTTP ${response.status}`);
    data = await response.json();
  }
  setMap(data, gistId ? 'Карта загружена из Gist' : 'Карта загружена по URL');
  $('map-url').value = url.href;
}

function showError(error) { status(error?.message || String(error), true); }

$('grid').addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  const cell = event.target.closest('.cell'); if (!cell) return;
  dragging = tool !== 'object'; updateCell(Number(cell.dataset.x), Number(cell.dataset.y));
  if (dragging) $('grid').setPointerCapture(event.pointerId);
});
$('grid').addEventListener('pointermove', event => {
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.cell');
  if (!target || !$('grid').contains(target)) return;
  $('cursor-info').textContent = `${Number(target.dataset.x) + 1}:${Number(target.dataset.y) + 1}`;
  if (dragging) updateCell(Number(target.dataset.x), Number(target.dataset.y));
});
window.addEventListener('pointerup', () => dragging = false);
$('grid').addEventListener('contextmenu', event => {
  const cell = event.target.closest('.cell'); if (!cell) return;
  event.preventDefault(); const previous = tool; tool = 'erase'; updateCell(Number(cell.dataset.x), Number(cell.dataset.y)); tool = previous;
});
for (const name of ['paint', 'erase']) $(`${name}-tool`).addEventListener('click', () => setTool(name));
for (const name of ['brush', 'objects', 'map']) $(`tab-${name}`).addEventListener('click', () => setPanel(name));
$('add-emoji').addEventListener('click', () => addEmoji($('emoji-input').value));
$('emoji-input').addEventListener('keydown', event => { if (event.key === 'Enter') addEmoji(event.target.value); });
$('emoji-search').addEventListener('input', renderCatalog);
$('add-object').addEventListener('click', () => {
  const item = {id: crypto.randomUUID(), name: '', emoji: '📍', x: null, y: null, plannedX: null, plannedY: null};
  map.objects.push(item); selectObject(item.id); changed(); $('object-name').focus();
});
$('object-form').addEventListener('submit', event => {
  event.preventDefault(); const item = selectedObject(); if (!item) return;
  const x = integer($('object-x').value), y = integer($('object-y').value);
  if ((x === null) !== (y === null)) { status('Укажите обе координаты объекта или оставьте обе пустыми.', true); return; }
  if (x !== null && (x < 1 || x > map.width || y < 1 || y > map.height)) { status('Координаты объекта вне карты.', true); return; }
  item.name = $('object-name').value.trim(); item.emoji = $('object-emoji').value.trim() || '📍';
  if (item.x !== x || item.y !== y) item.parked = false;
  item.x = x; item.y = y; item.plannedX = integer($('object-planned-x').value); item.plannedY = integer($('object-planned-y').value);
  renderObjects(); renderGrid(); changed();
});
$('remove-object').addEventListener('click', () => {
  map.objects = map.objects.filter(item => item.id !== selectedObjectId); selectedObjectId = null; renderObjects(); renderGrid(); changed();
});
$('map-name').addEventListener('change', event => { map.name = event.target.value.trim() || 'Новая карта'; renderGrid(); changed(); });
$('resize-map').addEventListener('click', () => {
  const width = integer($('map-width').value), height = integer($('map-height').value);
  if (!width || !height || width < 1 || height < 1 || width > 150 || height > 150) { status('Размер карты должен быть от 1 до 150.', true); return; }
  map.cells = Array.from({length: height}, (_, y) => Array.from({length: width}, (_, x) => map.cells[y]?.[x] ?? ''));
  map.width = width; map.height = height; renderObjects(); renderGrid(); changed();
});
function setZoom(size) {
  $('zoom').value = size;
  $('zoom-value').textContent = $('zoom').value;
  $('grid').style.setProperty('--cell-size', `${$('zoom').value}px`);
  $('grid').classList.toggle('compact', Number($('zoom').value) < 14);
}
$('zoom').addEventListener('input', event => setZoom(event.target.value));
$('emoji-size').addEventListener('input', event => {
  map.emojiSize = Number(event.target.value) / 100;
  $('emoji-size-value').textContent = `${event.target.value}%`;
  $('grid').style.setProperty('--emoji-size', map.emojiSize);
  changed();
});
function showGridLines(visible) {
  $('grid').classList.toggle('grid-hidden', !visible);
  $('toggle-grid').classList.toggle('selected', visible);
  $('toggle-grid').setAttribute('aria-pressed', String(visible));
  try { localStorage.setItem('mq-editor-grid-visible', String(visible)); } catch {}
}
try { showGridLines(localStorage.getItem('mq-editor-grid-visible') !== 'false'); }
catch { showGridLines(true); }
$('toggle-grid').addEventListener('click', () => showGridLines($('grid').classList.contains('grid-hidden')));
$('fit-map').addEventListener('click', () => {
  const viewport = document.querySelector('.map-scroll');
  const width = Math.max(1, viewport.clientWidth - 36);
  const height = Math.max(1, viewport.clientHeight - 36);
  const size = Math.floor(Math.min(width / map.width, height / map.height));
  setZoom(Math.max(Number($('zoom').min), Math.min(Number($('zoom').max), size)));
});
$('open-file').addEventListener('click', () => $('file-input').click());
$('file-input').addEventListener('change', async event => {
  const file = event.target.files?.[0]; if (!file) return;
  try { setMap(JSON.parse(await file.text()), `Открыт файл ${file.name}`); } catch (error) { showError(error); }
  event.target.value = '';
});
$('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([serialize()], {type: 'application/json'}));
  const link = document.createElement('a'); link.href = url;
  link.download = `${(map.name || 'map').replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-|-$/g, '') || 'map'}.json`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); dirty = false; status('JSON-файл скачан');
});
$('load-url').addEventListener('click', async () => {
  try { await loadUrl($('map-url').value); } catch (error) { showError(error); }
});
$('load-map').addEventListener('click', () => setMap(window.BUILTIN_MAP, 'Загружена наша карта'));
$('map-url').addEventListener('keydown', event => { if (event.key === 'Enter') $('load-url').click(); });
window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });

renderCatalog();
let draft = null;
let needsPaletteUpdate = false;
let needsObjectEmojiUpdate = false;
try {
  draft = localStorage.getItem('mq-editor-draft');
  needsPaletteUpdate = Boolean(draft) && localStorage.getItem('mq-editor-default-palette-v2') !== '1';
  needsObjectEmojiUpdate = Boolean(draft) && localStorage.getItem('mq-editor-object-emoji-v1') !== '1';
} catch {}
try {
  const data = draft ? JSON.parse(draft) : window.BUILTIN_MAP;
  if (needsPaletteUpdate) {
    data.palette = [...new Set([...(Array.isArray(data.palette) ? data.palette : []), ...DEFAULT_PALETTE])];
  }
  if (needsObjectEmojiUpdate && Array.isArray(data.objects)) {
    for (const source of window.BUILTIN_MAP.objects) {
      const item = data.objects.find(candidate => candidate.id === source.id);
      if (item && item.emoji === '📍' && !item.parked && item.x === source.x && item.y === source.y) {
        item.emoji = source.emoji;
      }
    }
  }
  if (draft && !data.backgrounds && data.width === window.BUILTIN_MAP.width && data.height === window.BUILTIN_MAP.height
      && data.objects?.[0]?.name === window.BUILTIN_MAP.objects[0].name) {
    data.backgrounds = {...window.BUILTIN_MAP.backgrounds};
  }
  setMap(data, needsPaletteUpdate ? 'Набор дополнен эмодзи исходной карты' : draft ? 'Восстановлен локальный черновик' : 'Загружена исходная карта');
} catch {
  setMap(window.BUILTIN_MAP, 'Загружена исходная карта');
}
try { localStorage.setItem('mq-editor-default-palette-v2', '1'); } catch {}
try { localStorage.setItem('mq-editor-object-emoji-v1', '1'); } catch {}
const params = new URLSearchParams(location.search);
const initialUrl = params.get('map') || (params.get('gist') ? `https://gist.github.com/${params.get('gist')}` : null);
if (initialUrl) {
  $('map-url').value = initialUrl;
  loadUrl(initialUrl).catch(showError);
}
