const state = { appUser: null, connection: null, profiles: [], umTemplates: [], umCustomers: [], umCatalogCachedAt: null, umSessions: [], umReport: [], umReportAll: [], umReportRange: null, umReportLoaded: false, oldCards: [], oldCardSelection: new Set(), oldCardsRange: null, oldCardDeleteJob: null, tableViews: {}, tableVisible: {}, tablePageRows: {}, printTemplates: [], activePrintTemplateId: '', generatedUsers: [], generatedPage: 1, generatedPageSize: 50, currentBatchId: '', currentBatchPrintData: null, currentBatchStatus: null, backgroundImportStatus: null, libraryBatches: [], librarySelection: new Set(), layoutDraft: null, activeLayoutElement: 'cardNumber', previewCard: '', previewPassword: '', dragLayout: null };
const UM_GENERATE_SETTINGS_KEY_PREFIX = 'saba.umGenerateSettings.v1';
const OLD_CARD_DELETE_CHUNK_SIZE = 5;
const OLD_CARD_DELETE_STATUS_REFRESH_MS = 1500;
const BACKGROUND_IMPORT_STATUS_REFRESH_MS = 1500;
let oldCardDeleteStatusTimer = null;
let backgroundImportStatusTimer = null;

function umGenerateSettingsKey() {
  return `${UM_GENERATE_SETTINGS_KEY_PREFIX}.${state.appUser?.id || state.appUser?.email || 'anonymous'}`;
}

function firstUserManagerOption(select, preferred = '') {
  const options = [...(select?.options || [])].filter((option) => option.value);
  const value = options.some((option) => option.value === preferred) ? preferred : (options[0]?.value || '');
  if (select) select.value = value;
  return value;
}

function readUserManagerGenerateSettings() {
  try {
    const value = JSON.parse(window.localStorage.getItem(umGenerateSettingsKey()) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function defaultUserManagerGenerateSettings() {
  return {
    count: '720', customer: '', template: '', prefix: '', cardType: 'numbers', cardLength: '8',
    passwordType: 'same', passwordLength: '', comment: '', printTemplateId: '', serial: false,
    serialStart: '', date: false, custom: false, password: false, profile: false,
  };
}

function saveUserManagerGenerateSettings() {
  const form = $('#um-generate-form');
  if (!form) return;
  const settings = {
    count: form.elements.count.value, customer: form.elements.customer.value, template: form.elements.template.value,
    prefix: form.elements.prefix.value, cardType: form.elements.cardType.value, cardLength: form.elements.cardLength.value,
    passwordType: form.elements.passwordType.value, passwordLength: form.elements.passwordLength.value,
    comment: form.elements.comment.value, printTemplateId: state.activePrintTemplateId,
    serial: $('#um-print-serial').checked, serialStart: $('#um-print-serial-start').value,
    date: $('#um-print-date').checked, custom: $('#um-print-custom').checked,
    password: $('#um-print-password').checked, profile: $('#um-print-profile').checked,
  };
  try { window.localStorage.setItem(umGenerateSettingsKey(), JSON.stringify(settings)); } catch {}
}

function selectLinkedPrintTemplate(profile, preferredTemplateId = '') {
  const linked = state.printTemplates.find((template) => template.profile === profile);
  state.activePrintTemplateId = linked?.id || (state.printTemplates.some((template) => template.id === preferredTemplateId) ? preferredTemplateId : '');
}

function applyUserManagerGenerateSettings() {
  const form = $('#um-generate-form');
  if (!form) return;
  const saved = readUserManagerGenerateSettings();
  const settings = { ...defaultUserManagerGenerateSettings(), ...(saved || {}) };
  form.elements.count.value = settings.count;
  form.elements.prefix.value = settings.prefix;
  form.elements.cardType.value = settings.cardType;
  form.elements.cardLength.value = settings.cardLength;
  form.elements.passwordType.value = settings.passwordType;
  form.elements.passwordLength.value = settings.passwordLength;
  form.elements.comment.value = settings.comment;
  const customer = firstUserManagerOption(form.elements.customer, settings.customer);
  const profile = firstUserManagerOption(form.elements.template, settings.template);
  form.elements.customer.value = customer;
  form.elements.template.value = profile;
  $('#um-print-serial').checked = Boolean(settings.serial);
  $('#um-print-serial-start').value = settings.serialStart || '';
  $('#um-print-date').checked = Boolean(settings.date);
  $('#um-print-custom').checked = Boolean(settings.custom);
  $('#um-print-password').checked = Boolean(settings.password);
  $('#um-print-profile').checked = Boolean(settings.profile);
  selectLinkedPrintTemplate(profile, saved ? settings.printTemplateId : '');
  state.previewCard = '';
  updatePasswordModeControls();
  renderPrintTemplateControls();
}

const TABLE_VIEW_DEFAULTS = {
  'um-templates': { sort: 'name', direction: 1, page: 1, pageSize: 50 },
  'um-sessions': { sort: 'started', direction: -1, page: 1, pageSize: 50 },
  'um-report': { sort: 'firstLoginDate', direction: -1, page: 1, pageSize: 50 },
  'old-cards': { sort: 'creationDate', direction: 1, page: 1, pageSize: 50 },
};
const pageNames = {
  dashboard: ['SABA', 'لوحة التحكم'],
  vouchers: ['الهوتسبوت', 'إنشاء كروت'],
  profiles: ['الهوتسبوت', 'ملفات الكروت'],
  clients: ['الهوتسبوت', 'النشطين حالياً'],
  connections: ['أجهزة MikroTik', 'أجهزة MikroTik المحفوظة'],
  'um-generate': ['يوزرمنجر', 'إنشاء كروت يوزرمنجر'],
  'um-templates': ['يوزرمنجر', 'قوالب الطباعة'],
  'um-sessions': ['يوزرمنجر', 'تقارير الاستخدام'],
  'um-report': ['يوزرمنجر', 'التقارير المالية'],
  'um-old-cards': ['يوزرمنجر', 'الكروت القديمة'],
  'um-library': ['يوزرمنجر', 'الملفات المحفوظة'],
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;',
  })[character]);
}

function formatBytes(value) {
  const bytes = Number(String(value ?? 0).split('/').reduce((sum, item) => sum + Number(item || 0), 0));
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exponent).toFixed(exponent ? 1 : 0)} ${units[exponent]}`;
}

function formatQuota(value) {
  const bytes = Number(value || 0);
  return bytes > 0 ? formatBytes(bytes) : 'Unlimited';
}

const DEVICE_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
function deviceDateParts(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: DEVICE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
}
function localCalendarDate(value = new Date()) {
  const parts = deviceDateParts(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : '';
}
function localBatchName(value = new Date()) {
  const parts = deviceDateParts(value);
  return parts ? `دفعة ${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}` : 'دفعة كروت جديدة';
}
function formatDate(value) {
  try { return new Intl.DateTimeFormat(undefined, { timeZone: DEVICE_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)); } catch { return '—'; }
}

function displayRouterTime(value) {
  if (!value) return '—';
  const formatted = formatDate(value);
  return formatted === '—' ? escapeHtml(value) : formatted;
}

function emptyRow(columns, text = 'No records found.') {
  return `<tr><td class="empty" colspan="${columns}">${escapeHtml(text)}</td></tr>`;
}

let loadStatusTimer;
function setLoadStatus(text, detail = 'Please wait') {
  const status = $('#load-status');
  if (!status) return;
  clearTimeout(loadStatusTimer);
  $('#load-status-text').textContent = text;
  $('#load-status-detail').textContent = detail;
  status.hidden = false;
}

function completeLoadStatus(detail = 'Ready') {
  const status = $('#load-status');
  if (!status) return;
  $('#load-status-text').textContent = detail;
  $('#load-status-detail').textContent = 'Data is ready to view';
  loadStatusTimer = setTimeout(() => { status.hidden = true; }, 1300);
}

async function withProgress(text, action) {
  setLoadStatus(text);
  try {
    const result = await action();
    completeLoadStatus(`${text.replace(/^Loading /, '')} loaded`);
    return result;
  } catch (error) {
    setLoadStatus('Could not load data', error.message || 'Please try again');
    loadStatusTimer = setTimeout(() => { const status = $('#load-status'); if (status) status.hidden = true; }, 5500);
    throw error;
  }
}

function tableView(id) {
  if (!state.tableViews[id]) state.tableViews[id] = { search: '', filterField: '', filterValue: '', group: '', ...TABLE_VIEW_DEFAULTS[id] };
  return state.tableViews[id];
}

function isDateField(field) { return ['started', 'creationDate', 'firstLoginDate'].includes(field); }
function displayValue(value) { return value === true ? 'Enabled' : value === false ? 'Disabled' : String(value ?? '—'); }
function priceNumber(value) { return Number(String(value ?? 0).replace(/[^0-9.-]/g, '')) || 0; }
function filterValue(row, field) {
  if (field === 'price') return priceNumber(row.price).toFixed(2);
  return displayValue(row[field]);
}
function friendlyFieldName(field) { return String(field || 'value').replace(/([A-Z])/g, ' $1').replace(/^./, (character) => character.toUpperCase()); }
function comparableValue(row, field) {
  const raw = row[field];
  if (isDateField(field)) return reportCalendarDate(raw) || String(raw || '');
  if (field === 'price' || field === 'assignedUsers') return Number(raw || 0);
  return String(raw ?? '').toLocaleLowerCase();
}

function filteredTableRows(id, rows) {
  const view = tableView(id);
  const search = view.search.trim().toLocaleLowerCase();
  const filtered = rows.filter((row) => {
    if (view.filterField && view.filterValue && filterValue(row, view.filterField) !== view.filterValue) return false;
    return !search || Object.values(row).some((value) => String(value ?? '').toLocaleLowerCase().includes(search));
  });
  filtered.sort((left, right) => {
    const a = comparableValue(left, view.sort);
    const b = comparableValue(right, view.sort);
    return (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true })) * view.direction;
  });
  state.tableVisible[id] = filtered;
  return filtered;
}

function ensureTablePagination(id) {
  const root = document.querySelector(`[data-table-view="${id}"]`);
  if (!root) return null;
  let pagination = root.querySelector('[data-table-pagination]');
  if (pagination) return pagination;
  pagination = document.createElement('div');
  pagination.className = 'table-pagination';
  pagination.dataset.tablePagination = '';
  pagination.innerHTML = `<label>عدد الصفوف في الصفحة<select data-page-size><option value="30">30</option><option value="50">50</option><option value="100">100</option><option value="200">200</option></select></label><span data-page-status>لا توجد سجلات</span><div class="pagination-actions"><button class="small-button" type="button" data-page-first>الأولى</button><button class="small-button" type="button" data-page-previous>السابق</button><button class="small-button" type="button" data-page-next>التالي</button><button class="small-button" type="button" data-page-last>الأخيرة</button></div>`;
  root.append(pagination);
  const view = tableView(id);
  pagination.querySelector('[data-page-size]').value = String(view.pageSize);
  pagination.querySelector('[data-page-size]').addEventListener('change', (event) => { view.pageSize = Number(event.target.value); view.page = 1; renderTableView(id); });
  pagination.querySelector('[data-page-first]').addEventListener('click', () => { view.page = 1; renderTableView(id); });
  pagination.querySelector('[data-page-previous]').addEventListener('click', () => { view.page = Math.max(1, view.page - 1); renderTableView(id); });
  pagination.querySelector('[data-page-next]').addEventListener('click', () => { view.page += 1; renderTableView(id); });
  pagination.querySelector('[data-page-last]').addEventListener('click', () => { view.page = Number.MAX_SAFE_INTEGER; renderTableView(id); });
  return pagination;
}

function paginatedRows(id, rows) {
  const view = tableView(id);
  const pagination = ensureTablePagination(id);
  const totalPages = Math.max(1, Math.ceil(rows.length / view.pageSize));
  view.page = Math.min(Math.max(1, view.page), totalPages);
  const start = rows.length ? (view.page - 1) * view.pageSize : 0;
  const pageRows = rows.slice(start, start + view.pageSize);
  state.tablePageRows[id] = pageRows;
  if (pagination) {
    pagination.querySelector('[data-page-size]').value = String(view.pageSize);
    pagination.querySelector('[data-page-status]').textContent = rows.length ? `عرض ${start + 1}–${start + pageRows.length} من أصل ${rows.length} سجل · الصفحة ${view.page} من ${totalPages}` : 'لا توجد سجلات';
    pagination.querySelector('[data-page-first]').disabled = view.page === 1 || !rows.length;
    pagination.querySelector('[data-page-previous]').disabled = view.page === 1 || !rows.length;
    pagination.querySelector('[data-page-next]').disabled = view.page === totalPages || !rows.length;
    pagination.querySelector('[data-page-last]').disabled = view.page === totalPages || !rows.length;
  }
  return pageRows;
}

function groupedRows(id, rows, columnCount, renderRow) {
  const group = tableView(id).group;
  if (!group) return rows.map(renderRow).join('');
  let lastGroup;
  return rows.map((row) => {
    const value = displayValue(row[group]);
    const heading = value === lastGroup ? '' : `<tr class="group-row"><td colspan="${columnCount}">${escapeHtml(group.replace(/([A-Z])/g, ' $1'))}: <strong>${escapeHtml(value)}</strong></td></tr>`;
    lastGroup = value;
    return `${heading}${renderRow(row)}`;
  }).join('');
}

function updateTableFilterValues(id, rows) {
  const root = document.querySelector(`[data-table-view="${id}"]`);
  if (!root) return;
  const view = tableView(id);
  const field = root.querySelector('[data-table-filter-field]');
  const select = root.querySelector('[data-table-filter-value]');
  const button = root.querySelector('[data-table-direction]');
  field.value = view.filterField;
  const values = view.filterField ? [...new Set(rows.map((row) => filterValue(row, view.filterField)).filter((value) => value && value !== '—'))].sort((a, b) => view.filterField === 'price' ? Number(a) - Number(b) : a.localeCompare(b, undefined, { numeric: true })) : [];
  select.disabled = !view.filterField || !values.length;
  const prompt = view.filterField ? `كل قيم ${friendlyFieldName(view.filterField)}` : 'اختر نوع التصفية أولاً';
  select.innerHTML = `<option value="">${escapeHtml(prompt)}</option>${values.map((value) => `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('')}`;
  select.value = values.includes(view.filterValue) ? view.filterValue : '';
  if (!select.value) view.filterValue = '';
  button.textContent = isDateField(view.sort) ? (view.direction < 0 ? 'الأحدث أولاً' : 'الأقدم أولاً') : (view.direction < 0 ? 'ي ← أ' : 'أ ← ي');
}

function updateOldCardsProfileFilter(cards) {
  const select = $('#old-cards-profile-filter');
  if (!select) return;
  const view = tableView('old-cards');
  view.filterField = 'profile';
  const profiles = [...new Set(cards.map((card) => String(card.profile || '').trim()).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  select.innerHTML = `<option value="">كل الملفات</option>${profiles.map((profile) => `<option value="${escapeHtml(profile)}">${escapeHtml(profile)}</option>`).join('')}`;
  select.value = profiles.includes(view.filterValue) ? view.filterValue : '';
  if (!select.value) view.filterValue = '';
}

function renderTableSubSummary(id, rows) {
  const root = document.querySelector(`[data-table-view="${id}"]`);
  if (!root) return;
  let summary = root.querySelector('[data-table-sub-summary]');
  if (!summary) {
    summary = document.createElement('p');
    summary.className = 'table-sub-summary';
    summary.dataset.tableSubSummary = '';
    root.append(summary);
  }
  const view = tableView(id);
  const noun = id === 'um-sessions' ? 'session' : id === 'um-templates' ? 'template' : 'card/user';
  const selected = view.filterField && view.filterValue ? `${friendlyFieldName(view.filterField)} = ${view.filterValue}` : 'All available values';
  const total = rows.some((row) => Object.prototype.hasOwnProperty.call(row, 'price')) ? ` · Total price: ${formatPriceTotal(rows)}` : '';
  summary.textContent = `${selected}: ${rows.length} ${noun}${rows.length === 1 ? '' : 's'}${total}.`;
  summary.hidden = false;
}

function renderTableView(id) {
  if (id === 'um-templates') return renderUserManagerTemplates();
  if (id === 'um-sessions') return renderUserManagerSessions();
  if (id === 'um-report') return renderUserManagerReport();
  if (id === 'old-cards') return renderOldCards();
}

function initialiseTableViewControls() {
  $$('[data-table-view]').forEach((root) => {
    const id = root.dataset.tableView;
    const search = root.querySelector('[data-table-search]');
    const filterField = root.querySelector('[data-table-filter-field]');
    const filterValue = root.querySelector('[data-table-filter-value]');
    const group = root.querySelector('[data-table-group]');
    const sort = root.querySelector('[data-table-sort]');
    const direction = root.querySelector('[data-table-direction]');
    const clear = root.querySelector('[data-table-clear]');
    const view = tableView(id);
    if (id === 'old-cards') {
      const profile = root.querySelector('[data-old-cards-profile]');
      view.sort = 'creationDate';
      view.direction = 1;
      view.filterField = 'profile';
      profile.addEventListener('change', () => { view.filterValue = profile.value; view.page = 1; renderOldCards(); });
      return;
    }
    sort.value = view.sort;
    search.addEventListener('input', () => { view.search = search.value; renderTableView(id); });
    filterField.addEventListener('change', () => { view.filterField = filterField.value; view.filterValue = ''; renderTableView(id); });
    filterValue.addEventListener('change', () => { view.filterValue = filterValue.value; renderTableView(id); });
    group.addEventListener('change', () => { view.group = group.value; renderTableView(id); });
    sort.addEventListener('change', () => { view.sort = sort.value; renderTableView(id); });
    direction.addEventListener('click', () => { view.direction *= -1; renderTableView(id); });
    clear.addEventListener('click', () => {
      state.tableViews[id] = { search: '', filterField: '', filterValue: '', group: '', ...TABLE_VIEW_DEFAULTS[id] };
      search.value = ''; filterField.value = ''; filterValue.value = ''; group.value = ''; sort.value = TABLE_VIEW_DEFAULTS[id].sort;
      renderTableView(id);
    });
  });
}

const DEFAULT_LAYOUT_ELEMENTS = [
  { key: 'cardNumber', x: 8, y: 25, size: 22, color: '#111827', weight: '800', align: 'left', rotation: 0, visible: true },
  { key: 'password', x: 8, y: 46, size: 14, color: '#111827', weight: '600', align: 'left', rotation: 0, visible: true },
  { key: 'profile', x: 8, y: 64, size: 12, color: '#334155', weight: '500', align: 'left', rotation: 0, visible: true },
  { key: 'serial', x: 90, y: 84, size: 10, color: '#64748b', weight: '500', align: 'right', rotation: 0, visible: true },
  { key: 'date', x: 8, y: 84, size: 10, color: '#64748b', weight: '500', align: 'left', rotation: 0, visible: true },
  { key: 'customText', x: 50, y: 12, size: 12, color: '#1d4ed8', weight: '700', align: 'center', rotation: 0, visible: true },
];
const A4_PRINT_WIDTH_MM = 210;
const A4_PRINT_HEIGHT_MM = 297;
const A4_PRINT_MARGIN_MM = 2;

function printCardGeometry(layout = {}) {
  const columns = Math.max(1, Math.min(6, Math.round(Number(layout.printColumns) || 4)));
  const rows = Math.max(1, Math.min(18, Math.round(Number(layout.printRows) || 18)));
  const gap = Math.max(0, Math.min(20, Number(layout.cardSpacing) || 0));
  const width = (A4_PRINT_WIDTH_MM - A4_PRINT_MARGIN_MM * 2 - gap * (columns - 1)) / columns;
  const height = (A4_PRINT_HEIGHT_MM - A4_PRINT_MARGIN_MM * 2 - gap * (rows - 1)) / rows;
  return { width, height, aspectRatio: width / height };
}

function defaultLayoutDraft() {
  return { id: '', name: '', profile: '', customText: '', background: '#ffffff', backgroundImage: '', backgroundScale: 100, backgroundX: 50, backgroundY: 50, printColumns: 4, printRows: 18, cardSpacing: 1, showBorder: true, borderWidth: 2, borderColor: '#000000', elements: DEFAULT_LAYOUT_ELEMENTS.map((item) => ({ ...item })) };
}

function getActivePrintTemplate() {
  return state.printTemplates.find((template) => template.id === state.activePrintTemplateId) || null;
}

function getVoucherLayout() {
  return getActivePrintTemplate() || state.layoutDraft || defaultLayoutDraft();
}

function currentPrintOptions() {
  const layout = getVoucherLayout();
  return {
    serial: $('#um-print-serial')?.checked ?? false,
    serialStart: Number($('#um-print-serial-start')?.value || 1),
    date: $('#um-print-date')?.checked ?? false,
    custom: $('#um-print-custom')?.checked ?? false,
    password: $('#um-print-password')?.checked ?? false,
    profile: $('#um-print-profile')?.checked ?? false,
    rows: Number(layout.printRows) || 18,
    columns: Number(layout.printColumns) || 4,
    spacing: Number(layout.cardSpacing) || 0,
    showBorder: layout.showBorder !== false,
    borderWidth: Number(layout.borderWidth) || 2,
    borderColor: layout.borderColor || '#000000',
  };
}

const CREDENTIAL_ALPHABETS = Object.freeze({
  numbers: '23456789',
  letters: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',
  mixed: 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789',
});
function secureToken(length, type = 'mixed') {
  const alphabet = CREDENTIAL_ALPHABETS[type] || CREDENTIAL_ALPHABETS.mixed;
  const count = Math.max(1, Number(length) || 1);
  const values = new Uint32Array(count);
  crypto.getRandomValues(values);
  return [...values].map((value) => alphabet[value % alphabet.length]).join('');
}

function previewCardNumber() {
  const prefix = String($('#um-card-prefix')?.value || '').trim();
  const totalLength = Number($('#um-card-length')?.value || 10);
  const cardType = $('#um-card-type')?.value || 'mixed';
  if (!state.previewCard || state.previewCard.length !== totalLength || !state.previewCard.startsWith(prefix)) {
    state.previewCard = `${prefix}${secureToken(Math.max(4, totalLength - prefix.length), cardType)}`.slice(0, totalLength);
  }
  return state.previewCard;
}

function printableFontSize(value, fallback = 14) {
  const size = Number(value);
  return Number.isFinite(size) && size >= 0 ? size : fallback;
}

function voucherValue(key, user = {}, { useBatchPrintOptions = true, layout = getVoucherLayout() } = {}) {
  const options = useBatchPrintOptions ? currentPrintOptions() : { serial: true, serialStart: 1, date: true, custom: true, password: true, profile: true };
  const passwordType = $('#um-password-type')?.value || 'separate';
  const previewUsername = previewCardNumber();
  const previewPassword = passwordType === 'empty' ? '' : passwordType === 'same' ? previewUsername : state.previewPassword || (state.previewPassword = secureToken(Number($('#um-generate-form')?.elements.passwordLength?.value || 10)));
  const values = {
    cardNumber: user.username || previewUsername,
    password: options.password ? (Object.prototype.hasOwnProperty.call(user, 'password') ? user.password : previewPassword) : '',
    profile: options.profile ? (user.profile || $('#um-generate-template')?.value || 'Profile') : '',
    serial: options.serial ? String((options.serialStart || 1) + (user.index || 0)) : '',
    date: options.date ? localCalendarDate() : '',
    customText: options.custom ? (layout.customText || 'SABA Manager') : '',
  };
  return values[key] || '';
}

function renderVoucherCanvas(target, layout = getVoucherLayout(), user = {}) {
  if (!target) return;
  const geometry = printCardGeometry(layout);
  target.style.aspectRatio = String(geometry.aspectRatio);
  target.style.minHeight = '0';
  if (target.id === 'print-template-preview' && !layout.backgroundImage) {
    target.classList.remove('has-background-image');
    target.style.background = '#f8fafc';
    target.style.backgroundImage = '';
    target.style.backgroundSize = '';
    target.style.backgroundPosition = '';
    target.style.backgroundRepeat = '';
    target.innerHTML = '<p class="image-preview-empty">Upload a voucher background image to start the image-only preview.</p>';
    return;
  }
  target.classList.toggle('has-background-image', Boolean(layout.backgroundImage));
  target.style.background = layout.background || '#ffffff';
  target.style.backgroundImage = layout.backgroundImage ? `url("${layout.backgroundImage}")` : '';
  target.style.backgroundSize = layout.backgroundImage ? `${Math.max(10, Math.min(400, Number(layout.backgroundScale) || 100))}% auto` : '';
  target.style.backgroundPosition = layout.backgroundImage ? `${Math.max(0, Math.min(100, Number(layout.backgroundX) || 50))}% ${Math.max(0, Math.min(100, Number(layout.backgroundY) || 50))}%` : '';
  target.style.backgroundRepeat = layout.backgroundImage ? 'no-repeat' : '';
  const previewWidth = Math.max(1, target.clientWidth || 640);
  const referenceWidth = Math.max(1, geometry.width * (96 / 25.4));
  const previewScale = previewWidth / referenceWidth;
  const useBatchPrintOptions = target.id !== 'print-template-preview';
  const elements = (layout.elements || DEFAULT_LAYOUT_ELEMENTS).map((element) => {
    const value = voucherValue(element.key, user, { useBatchPrintOptions, layout });
    if (element.visible === false || !value) return '';
    const alignment = element.align || 'left';
    const transform = `translate(${alignment === 'center' ? '-50%' : alignment === 'right' ? '-100%' : '0'}, -50%) rotate(${Number(element.rotation) || 0}deg)`;
    const draggable = target.id === 'print-template-preview' ? ` data-layout-key="${escapeHtml(element.key)}" title="Drag to move ${escapeHtml(element.key)}"` : '';
    const size = printableFontSize(element.size) * previewScale;
    return `<span class="voucher-text voucher-${escapeHtml(element.key)}"${draggable} style="left:${Number(element.x) || 0}%;top:${Number(element.y) || 0}%;font-size:${size}px;color:${escapeHtml(element.color || '#111827')};font-weight:${escapeHtml(element.weight || '600')};text-align:${alignment};transform:${transform}">${escapeHtml(value)}</span>`;
  }).join('');
  target.innerHTML = `${elements}${layout.backgroundImage ? '' : '<span class="voucher-mark">SABA</span>'}`;
}

function renderLiveVoucherPreview() {
  renderVoucherCanvas($('#um-voucher-preview'));
  renderVoucherCanvas($('#print-template-preview'), state.layoutDraft || defaultLayoutDraft());
}

function downloadBlob(filename, type, content) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([content], { type }));
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function readLayoutBackgroundImage(file) {
  if (!file) return;
  const supported = ['image/png', 'image/jpeg', 'image/webp'];
  if (!supported.includes(file.type) || file.size > 2 * 1024 * 1024) {
    $('#layout-background-image').value = '';
    return toast('Choose a PNG, JPEG, or WebP background image no larger than 2 MB.', true);
  }
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
    draft.backgroundImage = String(reader.result || '');
    renderLiveVoucherPreview();
  });
  reader.readAsDataURL(file);
}

async function cloudReady() {
  await window.sabaCloud?.ready;
  if (!window.sabaCloud?.configured) throw new Error(window.sabaCloud?.configurationError || 'Cloud authentication is unavailable.');
}

async function api(url, options = {}) {
  await cloudReady();
  const headers = await window.sabaCloud.headers(options.body ? { 'Content-Type': 'application/json', ...(options.headers || {}) } : (options.headers || {}));
  const response = await fetch(window.sabaCloud.functionUrl(url), { ...options, headers });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) window.sabaCloud.setRouterSessionToken('');
    throw new Error(payload.error || `Request failed (${response.status}).`);
  }
  if (payload.data?.routerSessionToken) window.sabaCloud.setRouterSessionToken(payload.data.routerSessionToken);
  return payload.data;
}

async function downloadCloudArtifact(batchId, type) {
  await cloudReady();
  const response = await fetch(window.sabaCloud.functionUrl(`/api/userman/library/${encodeURIComponent(batchId)}/artifact/${type}`), { headers: await window.sabaCloud.headers() });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || `Download failed (${response.status}).`);
  }
  const filename = response.headers.get('content-disposition')?.match(/filename="?([^";]+)"?/i)?.[1] || `saba-batch.${type === 'script' ? 'rsc' : 'pdf'}`;
  downloadBlob(filename, response.headers.get('content-type') || 'application/octet-stream', await response.blob());
}

async function startBackgroundImport(batchId) {
  const queued = await api(`/api/userman/library/${encodeURIComponent(batchId)}/import-background`, { method: 'POST' });
  state.backgroundImportStatus = queued;
  renderBackgroundImportStatus();
  scheduleBackgroundImportStatusRefresh();
  return queued;
}
async function startOldCardDeleteInBackground(names) {
  const job = await api('/api/userman/old-cards/delete-background', { method: 'POST', body: JSON.stringify({ names }) });
  state.oldCardDeleteJob = job;
  renderOldCardDeleteStatus();
  scheduleOldCardDeleteStatusRefresh();
  return job;
}
async function resumeOldCardDeleteInBackground() {
  const job = state.oldCardDeleteJob;
  if (!job?.id) return;
  const queued = await api(`/api/userman/old-cards/delete-background/${encodeURIComponent(job.id)}/resume`, { method: 'POST' });
  state.oldCardDeleteJob = queued;
  renderOldCardDeleteStatus();
  scheduleOldCardDeleteStatusRefresh();
}
function oldCardDeletePageIsVisible() {
  return !document.hidden && $('#page-um-old-cards')?.classList.contains('active');
}
function stopOldCardDeleteStatusRefresh() {
  if (oldCardDeleteStatusTimer) window.clearTimeout(oldCardDeleteStatusTimer);
  oldCardDeleteStatusTimer = null;
}
function scheduleOldCardDeleteStatusRefresh() {
  stopOldCardDeleteStatusRefresh();
  const status = state.oldCardDeleteJob?.status;
  if (!oldCardDeletePageIsVisible() || !['queued', 'deleting'].includes(status)) return;
  oldCardDeleteStatusTimer = window.setTimeout(async () => {
    const refreshed = await refreshOldCardDeleteStatus();
    if (refreshed) scheduleOldCardDeleteStatusRefresh();
  }, OLD_CARD_DELETE_STATUS_REFRESH_MS);
}
async function refreshOldCardDeleteStatus() {
  try {
    const result = await api('/api/userman/old-cards/delete-background-status');
    state.oldCardDeleteJob = result?.job || null;
    renderOldCardDeleteStatus();
    return true;
  } catch {
    // Database-only status lookup must never prevent opening the old-card page.
    return false;
  }
}
async function acknowledgeOldCardDeleteStatus() {
  const job = state.oldCardDeleteJob;
  if (!job?.id) return;
  const updated = await api(`/api/userman/old-cards/delete-background/${encodeURIComponent(job.id)}/acknowledge`, { method: 'POST' });
  state.oldCardDeleteJob = updated;
  renderOldCardDeleteStatus();
}
function backgroundImportIsVisible() {
  return !document.hidden && !$('#app-view')?.hidden;
}
function stopBackgroundImportStatusRefresh() {
  if (backgroundImportStatusTimer) window.clearTimeout(backgroundImportStatusTimer);
  backgroundImportStatusTimer = null;
}
function scheduleBackgroundImportStatusRefresh() {
  stopBackgroundImportStatusRefresh();
  if (!backgroundImportIsVisible() || state.backgroundImportStatus?.importStatus !== 'importing') return;
  backgroundImportStatusTimer = window.setTimeout(async () => {
    const refreshed = await refreshBackgroundImportStatus();
    if (refreshed) scheduleBackgroundImportStatusRefresh();
  }, BACKGROUND_IMPORT_STATUS_REFRESH_MS);
}
async function refreshBackgroundImportStatus() {
  try {
    const result = await api('/api/userman/library/background-status');
    state.backgroundImportStatus = result?.batch || null;
    renderBackgroundImportStatus();
    return true;
  } catch {
    // This is a database-only convenience indicator. It must never block access to SABA.
    return false;
  }
}
function backgroundImportProgressText(batch) {
  const progress = batch?.importProgress || {};
  const totalUsers = Number(progress.totalUsers || batch?.count || 0);
  const completedUsers = Number(progress.completedUsers || 0);
  const totalChunks = Number(progress.totalChunks || 0);
  const completedChunks = Number(progress.completedChunks || 0);
  if (totalChunks > 0) return `${completedUsers} من ${totalUsers} كرتاً تم تأكيدها (${completedChunks} من ${totalChunks} جزءاً)`;
  return totalUsers ? `تم تأكيد ${completedUsers} من ${totalUsers} كرتاً` : 'لم يُرسل أي كرت بعد';
}
async function acknowledgeBackgroundImportStatus() {
  const batch = state.backgroundImportStatus;
  if (!batch?.id) return;
  try {
    const updated = await api(`/api/userman/library/${encodeURIComponent(batch.id)}/acknowledge-background-status`, { method: 'POST' });
    state.backgroundImportStatus = updated;
    renderBackgroundImportStatus();
  } catch (error) {
    toast(error.message || 'تعذر تسجيل مشاهدة التنويه.', true);
  }
}
function renderBackgroundImportStatus() {
  const root = $('#background-import-status');
  if (!root) return;
  const batch = state.backgroundImportStatus;
  const acknowledged = Boolean(batch?.importProgress?.noticeAcknowledgedAt);
  if (!batch || (acknowledged && batch.importStatus !== 'failed')) { root.hidden = true; root.innerHTML = ''; return; }
  let tone = 'pending';
  let title = 'تم حفظ دفعة كروت جديدة.';
  let detail = 'راجع الكروت من الملفات المحفوظة، ثم اختر الاستيراد إلى MikroTik عندما تكون جاهزاً.';
  if (batch.importStatus === 'importing') {
    tone = 'importing';
    title = batch.importProgress?.phase === 'queued' ? 'تم استلام أمر الاستيراد في الخلفية.' : 'جارٍ استيراد الكروت إلى MikroTik في الخلفية.';
    detail = `${backgroundImportProgressText(batch)}. يمكنك إغلاق الصفحة والعودة لاحقاً.`;
  } else if (batch.importStatus === 'imported') {
    tone = 'success';
    title = 'اكتمل آخر استيراد إلى MikroTik.';
    detail = `تم استيراد ${batch.importedCount || batch.count || 0} كرتاً بنجاح${batch.importedAt ? ` في ${formatDate(batch.importedAt)}` : ''}.`;
  } else if (batch.importStatus === 'failed') {
    tone = 'failed';
    title = 'توقف الاستيراد مؤقتاً ويمكن استئنافه بأمان.';
    detail = `${backgroundImportProgressText(batch)}. ${batch.importError || 'انقطع الاتصال قبل اكتمال المهمة.'}`;
  }
  const canAcknowledge = ['pending', 'imported'].includes(batch.importStatus);
  root.hidden = false;
  root.className = `import-status workspace-import-status ${tone}`;
  root.innerHTML = `<div><strong>${escapeHtml(title)}</strong><span>الدفعة: ${escapeHtml(batch.name || '—')}</span><span>${escapeHtml(detail)}</span></div><div class="workspace-import-actions">${canAcknowledge ? '<button id="acknowledge-background-import" class="small-button" type="button">تمت المشاهدة</button>' : ''}<button id="open-background-import-library" class="small-button" type="button">فتح الملفات المحفوظة</button></div>`;
  $('#acknowledge-background-import')?.addEventListener('click', acknowledgeBackgroundImportStatus);
  $('#open-background-import-library')?.addEventListener('click', () => openPage('um-library'));
}
let toastTimer;
function toast(message, error = false) {
  const element = $('#toast');
  element.textContent = message;
  element.className = `toast visible${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.className = 'toast'; }, 4300);
}

async function withBusy(button, action) {
  const original = button?.textContent;
  if (button) { button.disabled = true; button.textContent = 'جارٍ التنفيذ…'; }
  try { return await action(); }
  catch (error) { toast(error.message, true); return null; }
  finally { if (button) { button.disabled = false; button.textContent = original; } }
}

function formObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function updateProfileSelects() {
  const optionMarkup = state.profiles.length
    ? state.profiles.map((profile) => `<option value="${escapeHtml(profile.name)}">${escapeHtml(profile.name)}</option>`).join('')
    : '<option value="">No RouterOS profiles found</option>';
  $('#voucher-profile').innerHTML = optionMarkup;
  $('#batch-profile').innerHTML = optionMarkup;
}

function updateUserManagerTemplateSelect() {
  const profileSelect = $('#um-generate-template');
  const previousProfile = profileSelect.value;
  profileSelect.innerHTML = state.umTemplates.length
    ? state.umTemplates.map((template) => `<option value="${escapeHtml(template.name)}">${escapeHtml(template.displayName || template.name)} — ${escapeHtml(template.name)}</option>`).join('')
    : '<option value="">No saved User Manager profiles. Use Sync profiles & customers.</option>';
  if (state.umTemplates.some((template) => template.name === previousProfile)) profileSelect.value = previousProfile;
  const customerSelect = $('#um-generate-customer');
  if (customerSelect) {
    const previousCustomer = customerSelect.value;
    customerSelect.innerHTML = (state.umCustomers.length ? state.umCustomers : ['admin']).map((customer) => `<option value="${escapeHtml(customer)}">${escapeHtml(customer)}</option>`).join('');
    if (state.umCustomers.includes(previousCustomer)) customerSelect.value = previousCustomer;
  }
}

function setAppUser(user) {
  state.appUser = user || null;
  const label = $('#app-user-label');
  if (label) label.textContent = user?.email || '';
}

function setAuthenticatedConnection(connection, { routerConnected = true } = {}) {
  state.connection = connection;
  const router = connection.router || {};
  const version = router.version || connection.routerVersion || connection.router_version || (routerConnected ? 'إصدار غير معروف' : 'بانتظار الاتصال اليدوي');
  const userManagerMode = router.userManagerMode || connection.userManagerMode || connection.user_manager_mode;
  const mode = userManagerMode === 'legacy-v6' ? 'يوزرمنجر v6' : userManagerMode === 'v7' ? 'يوزرمنجر v7' : (routerConnected ? 'يوزرمنجر' : 'لم يتم الاتصال');
  $('#router-label').textContent = `${connection.name} · ${version} · ${mode}`;
}

function showAuthScreen({ setup = false, device = false } = {}) {
  stopBackgroundImportStatusRefresh();
  state.connection = null;
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
  $('#auth-login-screen').hidden = setup || device;
  $('#auth-setup-screen').hidden = !setup;
  $('#device-onboarding').hidden = !device;
  if (device) loadSavedConnections().catch((error) => toast(error.message, true));
}

function showLogin() {
  setAppUser(null);
  showAuthScreen();
}

function showDeviceOnboarding({ addAnother = false } = {}) {
  showAuthScreen({ device: true });
  const addDevicePanel = $('#device-onboarding .device-choice');
  const savedDevicePanel = $('#saved-device-area');
  const form = $('#connect-form');
  $('#connect-title').textContent = addAnother ? 'إضافة جهاز MikroTik آخر' : 'أضف جهاز MikroTik';
  $('#connect-description').textContent = addAnother
    ? 'أدخل بيانات الجهاز الإضافي. لن يتغير الجهاز الحالي إلا عندما تختار الاتصال بهذا الجهاز.'
    : 'أضف جهازك الأول الآن. تبقى بيانات الاتصال داخل الخادم وتُشفَّر عند حفظها.';
  if (addAnother) {
    form.reset();
    form.elements.port.value = '8728';
    form.elements.remember.checked = true;
  }
  addDevicePanel.open = addAnother;
  savedDevicePanel.open = false;
}

async function revealWorkspace(connection, { routerConnected = false, refreshSavedConnections = false } = {}) {
  if (window.innerWidth <= 980) {
    $('#app-view').classList.remove('sidebar-collapsed');
    closeMobileSidebar();
  }
  state.umReport = [];
  state.umReportAll = [];
  state.umReportRange = null;
  state.umReportLoaded = false;
  state.oldCards = [];
  state.oldCardSelection.clear();
  state.oldCardsRange = null;
  setAuthenticatedConnection(connection, { routerConnected });
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  if (refreshSavedConnections) await loadSavedConnections();
  await openPage('dashboard');
  await refreshBackgroundImportStatus();
  scheduleBackgroundImportStatusRefresh();
}

async function showApp(connection) {
  // This path runs only after an explicit router connection succeeds.
  await revealWorkspace(connection, { routerConnected: true, refreshSavedConnections: true });
}

async function showSavedWorkspaceOrOnboarding() {
  // GET /api/connections reads saved records from Supabase only; it never opens a RouterOS connection.
  const connections = await loadSavedConnections();
  if (!connections.length) return showDeviceOnboarding();
  const preferred = connections.find((connection) => connection.id === state.connection?.id) || connections[0];
  await revealWorkspace(preferred, { routerConnected: false });
}

async function loadSavedConnections() {
  const connections = await api('/api/connections');
  const select = $('#saved-connection-select');
  select.innerHTML = connections.length
    ? `<option value="">Select a saved connection</option>${connections.map((connection) => `<option value="${escapeHtml(connection.id)}">${escapeHtml(connection.name)} — ${escapeHtml(connection.host)}:${connection.port}</option>`).join('')}`
    : '<option value="">No saved connections</option>';
  $('#connect-saved').disabled = !connections.length;
  $('#delete-saved-login').disabled = !connections.length;
  if (state.connection?.id && connections.some((connection) => connection.id === state.connection.id)) select.value = state.connection.id;
  renderConnections(connections);
  return connections;
}

const GENERATE_PREVIEW_WIDTH_KEY = 'saba.generatePreviewWidth';

function applyGeneratePreviewWidth(requestedWidth) {
  const panel = $('#um-generate-preview-panel');
  const canvas = $('#um-voucher-preview');
  if (!panel || !canvas) return;
  const availableWidth = Math.floor((panel.parentElement?.getBoundingClientRect().width || 0) - 28);
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return;
  const min = Math.min(220, availableWidth);
  const max = Math.max(min, Math.min(availableWidth, window.innerWidth - 28));
  const stored = Number(window.localStorage.getItem(GENERATE_PREVIEW_WIDTH_KEY));
  const candidate = Number(requestedWidth) || stored || max;
  const width = Math.round(Math.max(min, Math.min(max, candidate)));
  const panelWidth = width + 28;
  panel.style.setProperty('--um-preview-canvas-width', `${width}px`);
  panel.style.setProperty('--um-preview-panel-width', `${panelWidth}px`);
  if (panel.classList.contains('viewport-fixed-preview')) panel.style.setProperty('--saba-preview-width', `${panelWidth}px`);
  try { window.localStorage.setItem(GENERATE_PREVIEW_WIDTH_KEY, String(width)); } catch {}
}

function initialiseGeneratePreviewResizer() {
  const handle = $('#um-preview-resize-handle');
  const canvas = $('#um-voucher-preview');
  if (!handle || !canvas) return;
  let startWidth = 0;
  let startX = 0;
  let pointerId = null;
  const pointerMove = (event) => {
    if (event.pointerId !== pointerId) return;
    const rtl = document.documentElement.dir === 'rtl';
    applyGeneratePreviewWidth(startWidth + (rtl ? startX - event.clientX : event.clientX - startX));
  };
  const pointerEnd = (event) => {
    if (event.pointerId !== pointerId) return;
    pointerId = null;
    handle.releasePointerCapture?.(event.pointerId);
    handle.classList.remove('resizing');
  };
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    pointerId = event.pointerId;
    startX = event.clientX;
    startWidth = canvas.getBoundingClientRect().width;
    handle.setPointerCapture?.(pointerId);
    handle.classList.add('resizing');
  });
  handle.addEventListener('pointermove', pointerMove);
  handle.addEventListener('pointerup', pointerEnd);
  handle.addEventListener('pointercancel', pointerEnd);
}

function syncViewportFixedPreviews() {
  const desktop = window.matchMedia('(min-width: 1081px)').matches;
  $$('.voucher-preview-panel').forEach((panel) => {
    panel.classList.remove('viewport-fixed-preview');
    panel.style.removeProperty('--saba-preview-left');
    panel.style.removeProperty('--saba-preview-width');
    const activePage = panel.closest('.page')?.classList.contains('active');
    if (!desktop || !activePage) return;
    const rect = panel.getBoundingClientRect();
    if (!rect.width) return;
    panel.style.setProperty('--saba-preview-left', `${rect.left}px`);
    panel.style.setProperty('--saba-preview-width', `${rect.width}px`);
    panel.classList.add('viewport-fixed-preview');
  });
}

function keepSingleMobileNavSection(openSection) {
  if (!openSection?.open || window.innerWidth > 980) return;
  $$('.nav-section').forEach((section) => {
    if (section !== openSection) section.removeAttribute('open');
  });
}

async function openPage(page, { fetchRouter = false } = {}) {
  if (page !== 'um-old-cards') stopOldCardDeleteStatusRefresh();
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  $$('.page').forEach((item) => item.classList.toggle('active', item.id === `page-${page}`));
  const [kicker, title] = pageNames[page];
  $('#page-kicker').textContent = kicker;
  $('#page-title').textContent = title;
  const navSection = document.querySelector(`.nav-item[data-page="${page}"]`)?.closest('details');
  if (navSection) {
    navSection.open = true;
    keepSingleMobileNavSection(navSection);
  }

  // Switching pages must never open a RouterOS API connection by itself.
  // Router data is fetched only when the user explicitly presses Refresh,
  // or uses a page-specific manual action such as Sync or Reload.
  if (fetchRouter && page === 'dashboard') await loadDashboard();
  if (fetchRouter && page === 'vouchers') await loadVouchers();
  if (fetchRouter && page === 'profiles') await loadProfiles();
  if (fetchRouter && page === 'clients') await loadClients();
  if (page === 'connections') await loadSavedConnections();
  if (page === 'um-generate' || page === 'um-templates') {
    await loadUserManagerCatalog(); // cached database catalog; no router request unless Sync is selected
    await loadPrintTemplates();
    applyUserManagerGenerateSettings();
    if (!state.layoutDraft) loadLayoutDraft();
    else { renderPrintTemplateControls(); renderLiveVoucherPreview(); }
    renderGeneratedCards();
  }
  if (page === 'um-library') await loadUserManagerLibrary(); // Supabase-only library data
  if (page === 'um-old-cards') {
    await refreshOldCardDeleteStatus(); // Supabase-only deletion-job state
    scheduleOldCardDeleteStatusRefresh();
  }
  if (page === 'um-sessions') renderUserManagerSessions();
  if (page === 'um-report') renderUserManagerReport();
  requestAnimationFrame(() => {
    syncViewportFixedPreviews();
    if (page === 'um-generate') applyGeneratePreviewWidth();
  });
}

async function loadDashboard() {
  const result = await api('/api/dashboard');
  $('#metric-active').textContent = result.counts.active;
  $('#metric-clients').textContent = result.counts.clients;
  $('#metric-vouchers').textContent = result.counts.vouchers;
  $('#metric-profiles').textContent = result.counts.profiles;
  $('#active-table').innerHTML = result.active.length ? result.active.map((item) => `<tr>
    <td>${escapeHtml(item.host || '—')}</td><td><strong>${escapeHtml(item.user)}</strong></td><td>${escapeHtml(item.uptime || '—')}</td>
    <td>${escapeHtml(item.address || '—')}</td><td><code>${escapeHtml(item.mac || '—')}</code></td><td>${escapeHtml(item.comment || '—')}</td>
    <td><div class="table-actions"><button class="small-button danger" data-action="disconnect-active" data-mac="${escapeHtml(item.mac)}">Disconnect</button></div></td>
  </tr>`).join('') : emptyRow(7, 'No active hotspot users.');
}

async function loadProfiles() {
  state.profiles = await api('/api/profiles');
  updateProfileSelects();
  $('#profile-table').innerHTML = state.profiles.length ? state.profiles.map((profile) => `<tr>
    <td><strong>${escapeHtml(profile.name)}</strong></td><td>${escapeHtml(profile.sharedUsers)}</td><td>${escapeHtml(profile.idleTimeout || '—')}</td>
    <td>${escapeHtml(profile.rateLimit || '—')}</td><td>${escapeHtml(profile.macCookieTimeout || '—')}</td><td>${escapeHtml(profile.addressList || '—')}</td>
    <td><div class="table-actions"><button class="small-button danger" data-action="delete-profile" data-name="${escapeHtml(profile.name)}">Delete</button></div></td>
  </tr>`).join('') : emptyRow(7, 'No hotspot profiles found.');
}

async function loadVouchers() {
  const [vouchers] = await Promise.all([api('/api/vouchers'), loadProfiles()]);
  $('#voucher-table').innerHTML = vouchers.length ? vouchers.map((voucher) => `<tr>
    <td><strong>${escapeHtml(voucher.name)}</strong></td><td>${escapeHtml(voucher.profile || '—')}</td><td>${escapeHtml(voucher.limitUptime || 'Unlimited')}</td>
    <td>${formatQuota(voucher.limitBytes)}</td><td>${formatBytes(voucher.bytesIn)} / ${formatBytes(voucher.bytesOut)}</td><td>${escapeHtml(voucher.comment || '—')}</td>
    <td><div class="table-actions"><button class="small-button" data-action="qr-voucher" data-name="${escapeHtml(voucher.name)}">QR</button><button class="small-button danger" data-action="delete-voucher" data-name="${escapeHtml(voucher.name)}">Delete</button></div></td>
  </tr>`).join('') : emptyRow(7, 'No vouchers found.');
}

async function loadClients() {
  const clients = await api('/api/clients');
  $('#client-table').innerHTML = clients.length ? clients.map((client) => `<tr>
    <td>${escapeHtml(client.comment || '—')}</td><td><strong>${escapeHtml(client.username || '—')}</strong></td><td>${escapeHtml(client.address || '—')}</td><td><code>${escapeHtml(client.mac)}</code></td>
    <td>${escapeHtml(client.uptime || '—')}</td><td><span class="badge ${client.authorized === 'true' ? '' : 'offline'}">${client.authorized === 'true' ? 'Authorized' : 'Offline'}</span></td><td>${escapeHtml(client.server || '—')}</td>
    <td><div class="table-actions"><button class="small-button danger" data-action="remove-client" data-mac="${escapeHtml(client.mac)}">Remove</button></div></td>
  </tr>`).join('') : emptyRow(8, 'No hotspot clients found.');
}

function renderUserManagerCatalogStatus(source = 'cache') {
  const text = state.umCatalogCachedAt
    ? `${state.umTemplates.length} profile${state.umTemplates.length === 1 ? '' : 's'} and ${state.umCustomers.length || 1} customer${(state.umCustomers.length || 1) === 1 ? '' : 's'} saved locally · last sync ${formatDate(state.umCatalogCachedAt)}${source === 'router' ? ' · refreshed from MikroTik' : ''}`
    : 'Profiles and customers have not been synced yet.';
  ['#um-catalog-status', '#um-catalog-status-template'].forEach((selector) => { const target = $(selector); if (target) target.textContent = text; });
}

async function loadUserManagerCatalog({ sync = false } = {}) {
  const url = sync ? '/api/userman/catalog/sync' : '/api/userman/catalog';
  const method = sync ? 'POST' : 'GET';
  const catalog = await withProgress(sync ? 'Synchronizing User Manager profiles and customers from MikroTik…' : 'Loading saved User Manager profiles and customers…', () => api(url, { method }));
  state.umTemplates = catalog.profiles || [];
  state.umCustomers = catalog.customers || ['admin'];
  state.umCatalogCachedAt = catalog.cachedAt || null;
  updateUserManagerTemplateSelect();
  renderUserManagerCatalogStatus(catalog.source);
  if ($('#print-template-profile')) renderPrintTemplateControls();
  return catalog;
}

async function loadPrintTemplates() {
  state.printTemplates = await api('/api/print-templates');
  if (state.activePrintTemplateId && !state.printTemplates.some((template) => template.id === state.activePrintTemplateId)) state.activePrintTemplateId = '';
  renderPrintTemplateControls();
  return state.printTemplates;
}

function renderPrintTemplateControls() {
  const activeSelect = $('#um-active-print-template');
  const profileSelect = $('#print-template-profile');
  if (activeSelect) {
    activeSelect.innerHTML = `<option value="">Default voucher layout</option>${state.printTemplates.map((template) => `<option value="${escapeHtml(template.id)}">${escapeHtml(template.name)}${template.profile ? ` · ${escapeHtml(template.profile)}` : ''}</option>`).join('')}`;
    activeSelect.value = state.activePrintTemplateId;
  }
  if (profileSelect) {
    const selected = state.layoutDraft?.profile || '';
    profileSelect.innerHTML = `<option value="">No linked profile</option>${state.umTemplates.map((template) => `<option value="${escapeHtml(template.name)}">${escapeHtml(template.displayName || template.name)}</option>`).join('')}`;
    profileSelect.value = selected;
  }
  const list = $('#print-template-list');
  if (list) {
    list.innerHTML = state.printTemplates.length ? state.printTemplates.map((template) => `<article class="saved-layout ${template.id === state.activePrintTemplateId ? 'selected' : ''}"><div><strong>${escapeHtml(template.name)}</strong><p>${template.profile ? `Profile: ${escapeHtml(template.profile)}` : 'Any User Manager profile'} · ${template.elements.length} elements</p></div><div class="table-actions"><button class="small-button" type="button" data-action="use-print-template" data-id="${escapeHtml(template.id)}">Use</button><button class="small-button" type="button" data-action="edit-print-template" data-id="${escapeHtml(template.id)}">Edit</button><button class="small-button danger" type="button" data-action="delete-print-template" data-id="${escapeHtml(template.id)}">Delete</button></div></article>`).join('') : '<p class="empty-copy">No saved print template yet. Use the editor above to create the first layout.</p>';
  }
  renderLiveVoucherPreview();
}

function selectedLayoutElement() {
  const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
  let element = draft.elements.find((item) => item.key === state.activeLayoutElement);
  if (!element) {
    element = { ...DEFAULT_LAYOUT_ELEMENTS.find((item) => item.key === state.activeLayoutElement) || DEFAULT_LAYOUT_ELEMENTS[0] };
    draft.elements.push(element);
  }
  return element;
}

function reflectLayoutElementControls() {
  const element = selectedLayoutElement();
  $('#layout-x').value = element.x;
  $('#layout-y').value = element.y;
  $('#layout-size').value = element.size;
  $('#layout-color').value = element.color;
  $('#layout-weight').value = String(element.weight);
  $('#layout-align').value = element.align;
  $('#layout-rotation').value = element.rotation;
  $$('#layout-element-tabs [data-layout-element]').forEach((button) => button.classList.toggle('active', button.dataset.layoutElement === state.activeLayoutElement));
}

function loadLayoutDraft(template) {
  state.layoutDraft = template ? { ...template, elements: template.elements.map((item) => ({ ...item })) } : defaultLayoutDraft();
  state.activeLayoutElement = 'cardNumber';
  const form = $('#print-template-form');
  if (form) {
    form.elements.id.value = state.layoutDraft.id || '';
    form.elements.name.value = state.layoutDraft.name || '';
    form.elements.profile.value = state.layoutDraft.profile || '';
    form.elements.customText.value = state.layoutDraft.customText || '';
    form.elements.background.value = state.layoutDraft.background || '#ffffff';
    $('#layout-background-scale').value = Number(state.layoutDraft.backgroundScale) || 100;
    $('#layout-background-x').value = Number(state.layoutDraft.backgroundX) || 50;
    $('#layout-background-y').value = Number(state.layoutDraft.backgroundY) || 50;
    $('#layout-print-columns').value = Number(state.layoutDraft.printColumns) || 4;
    $('#layout-print-rows').value = Number(state.layoutDraft.printRows) || 18;
    $('#layout-card-spacing').value = Number(state.layoutDraft.cardSpacing) || 0;
    $('#layout-show-border').checked = state.layoutDraft.showBorder !== false;
    $('#layout-border-width').value = Number(state.layoutDraft.borderWidth) || 2;
    $('#layout-border-color').value = state.layoutDraft.borderColor || '#000000';
  }
  reflectLayoutElementControls();
  renderLiveVoucherPreview();
}

function startNewPrintTemplate() {
  loadLayoutDraft();
  $('#print-template-form').elements.name.focus();
}

function importProgressText(batch) {
  const progress = batch?.importProgress || {};
  const totalUsers = Number(progress.totalUsers || batch?.count || 0);
  const completedUsers = Number(progress.completedUsers || 0);
  const totalChunks = Number(progress.totalChunks || 0);
  const completedChunks = Number(progress.completedChunks || 0);
  if (totalChunks > 0) return `${completedUsers}/${totalUsers} cards confirmed across ${completedChunks}/${totalChunks} router chunks`;
  return totalUsers ? `0/${totalUsers} cards confirmed` : 'No card has been sent yet';
}

function importStatusDetails(batch) {
  if (!batch) return { tone: 'pending', title: 'Import status: waiting for a saved batch.', detail: 'Create and save a local batch first; no card is sent to MikroTik before you choose Import.' };
  if (batch.importStatus === 'importing') {
    const phase = String(batch.importProgress?.phase || '');
    return { tone: 'importing', title: phase === 'queued' ? 'حالة الاستيراد: تم وضع الدفعة في الخلفية.' : 'حالة الاستيراد: جارٍ إرسال الكروت إلى MikroTik في الخلفية.', detail: `${importProgressText(batch)}. يُحفظ كل جزء مؤكد تلقائياً؛ يمكنك إغلاق الصفحة والعودة لاحقاً لمراجعة الحالة.` };
  }
  if (batch.importStatus === 'imported') return { tone: 'success', title: `Import successful: ${batch.importedCount || batch.count || 0} card(s) created on MikroTik.`, detail: batch.importedAt ? `Completed ${formatDate(batch.importedAt)}. This batch is locked to prevent duplicate cards.` : 'This batch is locked to prevent duplicate cards.' };
  if (batch.importStatus === 'failed') return { tone: 'failed', title: 'Import paused: the saved batch can safely resume.', detail: `${importProgressText(batch)}. ${batch.importError || 'The router or connection interrupted the import.'} Select Import again to resume from the last confirmed router chunk.` };
  return { tone: 'pending', title: 'Import status: ready for review.', detail: 'The PDF and script are safely stored locally. Select Import to create these cards on MikroTik.' };
}

function renderCurrentBatchImportStatus() {
  const root = $('#um-import-status');
  if (!root) return;
  const saved = state.currentBatchStatus || state.libraryBatches.find((batch) => batch.id === state.currentBatchId);
  const status = importStatusDetails(saved);
  root.className = `import-status ${status.tone}`;
  root.innerHTML = `<strong>${escapeHtml(status.title)}</strong><span>${escapeHtml(status.detail)}</span>`;
}

function renderGeneratedCards() {
  const cards = state.generatedUsers;
  const totalPages = Math.max(1, Math.ceil(cards.length / state.generatedPageSize));
  state.generatedPage = Math.min(state.generatedPage, totalPages);
  const start = (state.generatedPage - 1) * state.generatedPageSize;
  const rows = cards.slice(start, start + state.generatedPageSize);
  $('#um-generated-table').innerHTML = rows.length ? rows.map((user, index) => `<tr><td><strong>${escapeHtml(user.username)}</strong></td><td>${escapeHtml(user.password)}</td><td>${escapeHtml(user.profile)}</td><td>${escapeHtml(user.customer || '—')}</td><td>${escapeHtml(user.comment || '—')}</td></tr>`).join('') : emptyRow(5, 'لم يتم إنشاء أي كروت في هذه الجلسة.');
  $('#um-batch-title').textContent = `الكروت المنشأة (${cards.length})`;
  $('#um-batch-summary').textContent = cards.length ? `عرض ${start + 1}–${Math.min(start + rows.length, cards.length)} من أصل ${cards.length} كرت يوزرمنجر منشأ.` : 'أنشئ كروت للمراجعة أو الحفظ أو الاستيراد لاحقاً.';
  const pagination = $('#um-batch-pagination');
  pagination.hidden = cards.length <= state.generatedPageSize;
  pagination.innerHTML = cards.length > state.generatedPageSize ? `<label>عدد الصفوف في الصفحة <select id="um-batch-page-size"><option value="30" ${state.generatedPageSize === 30 ? 'selected' : ''}>30</option><option value="50" ${state.generatedPageSize === 50 ? 'selected' : ''}>50</option><option value="100" ${state.generatedPageSize === 100 ? 'selected' : ''}>100</option><option value="200" ${state.generatedPageSize === 200 ? 'selected' : ''}>200</option></select></label><span>الصفحة ${state.generatedPage} من ${totalPages}</span><button class="small-button" type="button" data-generated-page="1" ${state.generatedPage === 1 ? 'disabled' : ''}>الأولى</button><button class="small-button" type="button" data-generated-page="${state.generatedPage - 1}" ${state.generatedPage === 1 ? 'disabled' : ''}>السابق</button><button class="small-button" type="button" data-generated-page="${state.generatedPage + 1}" ${state.generatedPage === totalPages ? 'disabled' : ''}>التالي</button><button class="small-button" type="button" data-generated-page="${totalPages}" ${state.generatedPage === totalPages ? 'disabled' : ''}>الأخيرة</button>` : '';
  ['#open-current-library-batch', '#export-um-txt', '#export-um-csv', '#export-um-script'].forEach((selector) => { $(selector).disabled = !cards.length; });
  $('#save-um-pdf').disabled = !cards.length || !state.currentBatchId;
  const importButton = $('#import-current-batch');
  importButton.disabled = !cards.length || !state.currentBatchId || state.currentBatchStatus?.importStatus === 'imported' || state.currentBatchStatus?.importStatus === 'importing';
  importButton.textContent = state.currentBatchStatus?.importStatus === 'failed' && Number(state.currentBatchStatus?.importProgress?.completedChunks || 0) > 0 ? 'استئناف الاستيراد إلى MikroTik' : 'استيراد إلى MikroTik';
  renderCurrentBatchImportStatus();
}

function exportGeneratedTxt() {
  if (!state.generatedUsers.length) return toast('أنشئ كرتاً واحداً على الأقل أولاً.', true);
  const content = state.generatedUsers.map((user) => [user.username || '', user.password || '', user.profile || ''].join('\t')).join('\r\n');
  downloadBlob('saba-manager-cards.txt', 'text/plain;charset=utf-8', content);
}

function exportGeneratedCsv() {
  if (!state.generatedUsers.length) return toast('أنشئ كرتاً واحداً على الأقل أولاً.', true);
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const rows = [['اسم المستخدم', 'كلمة السر', 'اسم البروفايل'], ...state.generatedUsers.map((user) => [user.username || '', user.password || '', user.profile || ''])];
  downloadBlob('saba-manager-cards.csv', 'text/csv;charset=utf-8', `\ufeff${rows.map((row) => row.map(quote).join(',')).join('\r\n')}`);
}

function exportGeneratedScript() {
  if (!state.generatedUsers.length) return toast('أنشئ كرتاً واحداً على الأقل أولاً.', true);
  const legacy = Number(state.connection?.router?.majorVersion) === 6;
  const safe = (value) => String(value || '').replaceAll('"', '\\"');
  const content = ['# Generated by SABA Manager', `# RouterOS ${legacy ? 'v6 User Manager' : 'v7 User Manager'}`];
  state.generatedUsers.forEach((user) => {
    if (legacy) {
      content.push(`/tool user-manager user add customer="${safe(user.customer || 'admin')}" username="${safe(user.username)}" password="${safe(user.password)}" disabled=no shared-users=1 comment="${safe(user.comment)}"`);
      content.push(`/tool user-manager user create-and-activate-profile customer="${safe(user.customer || 'admin')}" profile="${safe(user.profile)}" numbers="${safe(user.username)}"`);
    } else {
      content.push(`/user-manager user add name="${safe(user.username)}" password="${safe(user.password)}" disabled=no comment="${safe(user.comment)}"`);
      content.push(`/user-manager user-profile add user="${safe(user.username)}" profile="${safe(user.profile)}"`);
    }
  });
  downloadBlob('saba-manager-cards.rsc', 'text/plain', `${content.join('\r\n')}\r\n`);
}

function boundedPdfNumber(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

function cssPixelsToPdfPoints(value, fallback = 14) {
  const cssPixels = Number(value);
  const safePixels = Number.isFinite(cssPixels) && cssPixels >= 0 ? cssPixels : fallback;
  return Math.max(0.01, safePixels * 72 / 96);
}

function pdfVoucherValues(batch, template, user, index) {
  const options = batch.printOptions || {};
  return {
    cardNumber: user.username || '',
    password: options.password === false ? '' : (user.password || ''),
    profile: options.profile === false ? '' : (user.profile || batch.profile || ''),
    serial: options.serial === false ? '' : String((Number(options.serialStart) || 1) + index),
    date: options.date === false ? '' : (/^\d{4}-\d{2}-\d{2}$/.test(String(options.createdLocalDate || '')) ? String(options.createdLocalDate) : localCalendarDate()),
    customText: options.custom ? (template.customText || '') : '',
  };
}

function pdfFileName(batch) {
  const safe = String(batch.name || batch.profile || 'saba-cards').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'saba-cards';
  return `${safe}.pdf`;
}

function downloadPdfFile(pdf, filename) {
  downloadBlob(filename, 'application/pdf', pdf.output('blob'));
}

function localSaveDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function mergedPdfFileName(batches) {
  const profiles = batches.map((batch) => String(batch.profile || 'بدون بروفايل').trim().replace(/[\\/:*?"<>|]/g, '-')).filter(Boolean);
  return `${profiles.join(' - ')} - ${localSaveDate()}.pdf`;
}

async function imageDataForPdf(source) {
  const value = String(source || '');
  if (!value) return '';
  if (value.startsWith('data:image/')) return value;
  const response = await fetch(value);
  if (!response.ok) throw new Error('تعذر قراءة صورة خلفية قالب الطباعة.');
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر تحويل صورة الخلفية لملف PDF.'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(blob);
  });
}

function imageFormatForPdf(dataUrl) {
  const match = String(dataUrl).match(/^data:image\/(png|jpeg|jpg|webp)/i);
  return match ? (match[1].toUpperCase() === 'JPG' ? 'JPEG' : match[1].toUpperCase()) : 'PNG';
}

function createPdfDocument() {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) throw new Error('مكتبة إنشاء PDF لم تكتمل تحميلها. حدّث الصفحة ثم أعد المحاولة.');
  return new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
}

async function appendBatchToPdf(pdf, batch, users, template, startOnNewPage = false) {
  const columns = Math.round(boundedPdfNumber(template.printColumns, 4, 1, 6));
  const rows = Math.round(boundedPdfNumber(template.printRows, 18, 1, 18));
  const gap = boundedPdfNumber(template.cardSpacing, 1, 0, 20);
  const margin = 2;
  const cardWidth = (210 - margin * 2 - gap * (columns - 1)) / columns;
  const cardHeight = (297 - margin * 2 - gap * (rows - 1)) / rows;
  const perPage = columns * rows;
  let backgroundImage = '';
  try { backgroundImage = await imageDataForPdf(template.backgroundImage); } catch { backgroundImage = ''; }
  let imageProperties = null;
  try { if (backgroundImage) imageProperties = pdf.getImageProperties(backgroundImage); } catch { backgroundImage = ''; }
  const backgroundFormat = imageFormatForPdf(backgroundImage);
  users.forEach((user, index) => {
    if ((startOnNewPage && index === 0) || (index > 0 && index % perPage === 0)) pdf.addPage();
    const col = index % columns;
    const row = Math.floor((index % perPage) / columns);
    const x = margin + col * (cardWidth + gap);
    const y = margin + row * (cardHeight + gap);
    pdf.setFillColor(template.background || '#ffffff');
    pdf.rect(x, y, cardWidth, cardHeight, 'F');
    if (backgroundImage && imageProperties) {
      const scale = boundedPdfNumber(template.backgroundScale, 100, 10, 400) / 100;
      const imageWidth = cardWidth * scale;
      const imageHeight = imageWidth * (imageProperties.height / imageProperties.width);
      const imageX = x + (cardWidth - imageWidth) * boundedPdfNumber(template.backgroundX, 50, 0, 100) / 100;
      const imageY = y + (cardHeight - imageHeight) * boundedPdfNumber(template.backgroundY, 50, 0, 100) / 100;
      pdf.addImage(backgroundImage, backgroundFormat, imageX, imageY, imageWidth, imageHeight);
    }
    if (template.showBorder !== false) {
      pdf.setDrawColor(template.borderColor || '#000000');
      pdf.setLineWidth(Math.max(0.1, boundedPdfNumber(template.borderWidth, 2, 0, 12) * 0.265));
      pdf.rect(x, y, cardWidth, cardHeight);
    }
    const values = pdfVoucherValues(batch, template, user, index);
    (template.elements || DEFAULT_LAYOUT_ELEMENTS).forEach((element) => {
      const value = values[element.key];
      if (element.visible === false || !value) return;
      const align = ['left', 'center', 'right'].includes(element.align) ? element.align : 'left';
      const size = cssPixelsToPdfPoints(element.size);
      const textX = x + cardWidth * boundedPdfNumber(element.x, 0, 0, 100) / 100;
      const textY = y + cardHeight * boundedPdfNumber(element.y, 0, 0, 100) / 100 + size * 0.3528 * 0.36;
      pdf.setTextColor(element.color || '#111827');
      pdf.setFont('helvetica', Number(element.weight) >= 700 ? 'bold' : 'normal');
      pdf.setFontSize(size);
      pdf.text(String(value), textX, textY, { align, angle: boundedPdfNumber(element.rotation, 0, -180, 180) });
    });
  });
}

async function createBatchPdf(batch, users, template) {
  const pdf = createPdfDocument();
  await appendBatchToPdf(pdf, batch, users, template);
  return pdf;
}

function clonePdfTemplate(template = defaultLayoutDraft()) {
  return { ...template, elements: (template.elements || DEFAULT_LAYOUT_ELEMENTS).map((element) => ({ ...element })) };
}

function rememberCurrentBatchPdfData(batch, users) {
  const template = getActivePrintTemplate() || defaultLayoutDraft();
  state.currentBatchPrintData = {
    batch: { ...batch, printOptions: { ...(batch.printOptions || currentPrintOptions()) } },
    users: users.map((user) => ({ username: user.username || '', password: user.password || '', profile: user.profile || batch.profile || '' })),
    template: clonePdfTemplate(template),
  };
}

async function saveCurrentBatchPdf() {
  const data = state.currentBatchPrintData;
  if (!data?.users?.length) return toast('أنشئ الكروت أولاً قبل حفظ ملف PDF.', true);
  const pdf = await createBatchPdf(data.batch, data.users, data.template);
  downloadPdfFile(pdf, pdfFileName(data.batch));
}

async function saveLibraryBatchPdf(batchId) {
  const data = await api(`/api/userman/library/${encodeURIComponent(batchId)}/print-data`);
  const pdf = await createBatchPdf(data.batch, data.users, data.template || defaultLayoutDraft());
  downloadPdfFile(pdf, pdfFileName(data.batch));
}

async function saveSelectedLibraryBatchesPdf() {
  const ids = state.libraryBatches.filter((batch) => state.librarySelection.has(batch.id)).map((batch) => batch.id);
  if (ids.length < 2) return toast('حدد ملفين أو أكثر لحفظ ملف PDF مدموج.', true);
  const pdf = createPdfDocument();
  for (let index = 0; index < ids.length; index += 1) {
    const data = await api(`/api/userman/library/${encodeURIComponent(ids[index])}/print-data`);
    await appendBatchToPdf(pdf, data.batch, data.users, data.template || defaultLayoutDraft(), index > 0);
  }
  const selectedBatches = state.libraryBatches.filter((batch) => state.librarySelection.has(batch.id));
  downloadPdfFile(pdf, mergedPdfFileName(selectedBatches));
}

function generateLocalUserManagerBatch(input) {
  const count = Number(input.count);
  const cardLength = Number(input.cardLength);
  const passwordLength = Number(input.passwordLength);
  const cardType = String(input.cardType || 'mixed');
  const passwordType = String(input.passwordType || 'separate');
  const prefix = String(input.prefix || '').trim();
  if (!Number.isInteger(count) || count < 1 || count > 2000) throw new Error('Choose between 1 and 2,000 cards.');
  if (!Number.isInteger(cardLength) || cardLength < 8 || cardLength > 24) throw new Error('Card number length must be between 8 and 24 characters.');
  if (!['numbers', 'letters', 'mixed'].includes(cardType)) throw new Error('Choose numbers only, letters only, or mixed card characters.');
  if (!['empty', 'same', 'separate'].includes(passwordType)) throw new Error('Choose an empty, same-username, or separate password mode.');
  if (passwordType === 'separate' && (!Number.isInteger(passwordLength) || passwordLength < 8 || passwordLength > 32)) throw new Error('Password length must be between 8 and 32 characters for separate passwords.');
  const prefixPattern = cardType === 'numbers' ? /^\d*$/ : cardType === 'letters' ? /^[A-Za-z]*$/ : /^[A-Za-z0-9]*$/;
  if (!prefixPattern.test(prefix) || prefix.length > cardLength - 4) throw new Error(`The optional prefix must match the selected ${cardType} card type and leave at least four random characters.`);
  if (!input.template) throw new Error('Select a cached User Manager profile before generating.');
  const usernames = new Set();
  const users = [];
  while (users.length < count) {
    const username = `${prefix}${secureToken(cardLength - prefix.length, cardType)}`;
    if (usernames.has(username)) continue;
    usernames.add(username);
    const password = passwordType === 'empty' ? '' : passwordType === 'same' ? username : secureToken(passwordLength, 'mixed');
    users.push({ username, password, profile: input.template, customer: input.customer || 'admin', comment: input.comment || '' });
  }
  return users;
}

async function saveGeneratedBatchToLibrary(input, users) {
  const saved = await api('/api/userman/library', {
    method: 'POST',
    body: JSON.stringify({
      name: input.name || localBatchName(), profile: input.template, customer: input.customer || 'admin', comment: input.comment || '',
      users: users.map(({ username, password }) => ({ username, password })),
      printTemplateId: state.activePrintTemplateId,
      printOptions: { ...currentPrintOptions(), cardPrefix: String(input.prefix || '').trim(), createdLocalDate: localCalendarDate() },
    }),
  });
  state.currentBatchId = saved.id;
  state.currentBatchStatus = saved;
  state.backgroundImportStatus = saved;
  renderBackgroundImportStatus();
  scheduleBackgroundImportStatusRefresh();
  rememberCurrentBatchPdfData(saved, users);
  renderCurrentBatchImportStatus();
  return saved;
}

async function loadUserManagerLibrary() {
  state.libraryBatches = await withProgress('جارٍ تحميل الملفات المحفوظة…', () => api('/api/userman/library'));
  if (state.currentBatchId) state.currentBatchStatus = state.libraryBatches.find((batch) => batch.id === state.currentBatchId) || state.currentBatchStatus;
  const latestBackgroundBatch = state.libraryBatches.find((batch) => ['pending', 'importing', 'failed', 'imported'].includes(batch.importStatus));
  if (latestBackgroundBatch) state.backgroundImportStatus = latestBackgroundBatch;
  renderBackgroundImportStatus();
  scheduleBackgroundImportStatusRefresh();
  state.librarySelection = new Set([...state.librarySelection].filter((id) => state.libraryBatches.some((batch) => batch.id === id)));
  renderCurrentBatchImportStatus();
  renderUserManagerLibrary();
  return state.libraryBatches;
}

function updateLibrarySelectionControls() {
  const selected = state.librarySelection.size;
  const all = state.libraryBatches.length > 0 && selected === state.libraryBatches.length;
  const selectAll = $('#select-all-library-batches');
  const deleteButton = $('#delete-selected-library-batches');
  const mergePdfButton = $('#download-selected-library-pdf');
  if (selectAll) { selectAll.disabled = !state.libraryBatches.length; selectAll.checked = all; selectAll.indeterminate = selected > 0 && !all; }
  if (deleteButton) deleteButton.disabled = selected === 0;
  if (mergePdfButton) mergePdfButton.disabled = selected < 2;
  const status = $('#um-library-selection-status');
  if (status) status.textContent = selected ? `تم تحديد ${selected} ملف${selected === 1 ? '' : 'ات'}.` : 'لم يتم تحديد أي ملف.';
}

function renderUserManagerLibrary() {
  const root = $('#um-library-table');
  if (!root) return;
  root.innerHTML = state.libraryBatches.length ? state.libraryBatches.map((batch) => `<tr>
    <td><input class="library-batch-select" type="checkbox" data-batch-id="${escapeHtml(batch.id)}" aria-label="تحديد الدفعة ${escapeHtml(batch.name)}" ${state.librarySelection.has(batch.id) ? 'checked' : ''}></td>
    <td><strong>${escapeHtml(batch.name)}</strong><br><small>${escapeHtml(batch.comment || 'لا يوجد تعليق')}</small></td>
    <td>${escapeHtml(formatDate(batch.createdAt))}</td><td>${escapeHtml(batch.count)}</td>
    <td>${escapeHtml(batch.profile)}<br><small>${escapeHtml(batch.customer)}</small></td>
    <td>${batch.printOptions?.cardPrefix ? `<strong class="library-card-prefix">${escapeHtml(batch.printOptions.cardPrefix)}</strong><br><small>تسبق الجزء العشوائي</small>` : '<small>بدون بادئة</small>'}</td>
    <td><span class="badge ${batch.importStatus === 'imported' ? '' : batch.importStatus === 'failed' ? 'danger' : 'offline'}">${batch.importStatus === 'imported' ? `تم الاستيراد (${batch.importedCount})` : batch.importStatus === 'importing' ? `جارٍ الاستيراد ${importProgressText(batch)}` : batch.importStatus === 'failed' ? `متوقف مؤقتاً ${importProgressText(batch)}` : 'بانتظار المراجعة'}</span>${batch.importStatus === 'failed' && batch.importError ? `<br><small>${escapeHtml(batch.importError)}</small>` : ''}</td>
    <td><div class="table-actions"><button class="small-button" data-action="download-library-pdf" data-id="${escapeHtml(batch.id)}">PDF</button><button class="small-button" data-action="download-library-script" data-id="${escapeHtml(batch.id)}">حفظ السكربت</button><button class="small-button" data-action="import-library-batch" data-id="${escapeHtml(batch.id)}" ${batch.importStatus === 'imported' || batch.importStatus === 'importing' ? 'disabled' : ''}>${batch.importStatus === 'failed' && Number(batch.importProgress?.completedChunks || 0) > 0 ? 'استئناف الاستيراد' : 'استيراد إلى MikroTik'}</button><button class="small-button danger" data-action="delete-library-batch" data-id="${escapeHtml(batch.id)}">حذف</button></div></td>
  </tr>`).join('') : emptyRow(8, 'لا توجد دفعات محفوظة لهذا الجهاز. أنشئ كروت محلياً أولاً.');
  updateLibrarySelectionControls();
}

async function loadUserManagerSessions() {
  state.umSessions = await withProgress('جارٍ تحميل تقارير الاستخدام من MikroTik…', () => api('/api/userman/sessions'));
  renderUserManagerSessions();
  return state.umSessions;
}

function renderUserManagerSessions() {
  updateTableFilterValues('um-sessions', state.umSessions);
  const sessions = filteredTableRows('um-sessions', state.umSessions);
  const pageSessions = paginatedRows('um-sessions', sessions);
  renderTableSubSummary('um-sessions', sessions);
  $('#um-session-table').innerHTML = pageSessions.length ? groupedRows('um-sessions', pageSessions, 7, (session) => `<tr>
    <td><strong>${escapeHtml(session.username || '—')}</strong></td><td>${displayRouterTime(session.started)}</td><td>${displayRouterTime(session.ended)}</td>
    <td>${escapeHtml(session.nasPortId || '—')}</td><td>${escapeHtml(session.uptime || '—')}</td><td>${formatBytes(session.download)} ↓ / ${formatBytes(session.upload)} ↑</td>
    <td><span class="badge ${session.active ? '' : 'offline'}">${session.active ? 'Active' : escapeHtml(session.status || 'Closed')}</span></td>
  </tr>`) : emptyRow(7, state.umSessions.length ? 'لا توجد تقارير استخدام تطابق العرض المختار.' : 'لا توجد تقارير استخدام مسجلة في يوزرمنجر.');
}

function oldCardDeleteProgressText(job) {
  const progress = job?.progress || {};
  const total = Number(progress.totalCards || 0);
  const completed = Number(progress.completedCards || 0);
  const deleted = Number(progress.deletedCount || 0);
  const missing = Number(progress.missingCount || 0);
  const chunks = Number(progress.totalChunks || 0);
  const completedChunks = Number(progress.completedChunks || 0);
  const base = total ? `${completed} من ${total} كرتاً تمت معالجتها (${completedChunks} من ${chunks} أجزاء)` : 'بانتظار بدء المهمة';
  return `${base} · حُذف ${deleted}${missing ? ` · ${missing} لم تعد موجودة` : ''}`;
}
function renderOldCardDeleteStatus() {
  const root = $('#old-card-delete-status');
  if (!root) return;
  const job = state.oldCardDeleteJob;
  const acknowledged = Boolean(job?.progress?.noticeAcknowledgedAt);
  if (!job || (acknowledged && job.status === 'completed')) { root.hidden = true; root.innerHTML = ''; return; }
  let tone = 'pending';
  let title = 'تم حفظ مهمة حذف الكروت القديمة.';
  let detail = oldCardDeleteProgressText(job);
  if (job.status === 'deleting') { tone = 'importing'; title = 'جارٍ حذف الكروت القديمة من MikroTik في الخلفية.'; detail = `${oldCardDeleteProgressText(job)}. يمكنك إغلاق الصفحة والعودة لاحقاً.`; }
  if (job.status === 'failed') { tone = 'failed'; title = 'توقف حذف الكروت مؤقتاً ويمكن استئنافه بأمان.'; detail = `${oldCardDeleteProgressText(job)}. ${job.error || 'انقطع الاتصال قبل اكتمال المهمة.'}`; }
  if (job.status === 'completed') { tone = 'success'; title = 'اكتمل حذف الكروت القديمة.'; detail = `${oldCardDeleteProgressText(job)}${job.completedAt ? ` في ${formatDate(job.completedAt)}` : ''}. اضغط تحديث الكروت لرؤية القائمة الحالية.`; }
  root.hidden = false;
  root.className = `import-status old-card-delete-status ${tone}`;
  root.innerHTML = `<div><strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail)}</span></div><div class="workspace-import-actions">${job.status === 'failed' ? '<button id="resume-old-card-delete" class="small-button" type="button">استئناف الحذف</button>' : ''}${job.status === 'completed' ? '<button id="acknowledge-old-card-delete" class="small-button" type="button">تمت المشاهدة</button>' : ''}<button id="refresh-old-cards-after-delete" class="small-button" type="button">تحديث الكروت</button></div>`;
  $('#acknowledge-old-card-delete')?.addEventListener('click', async () => {
    try { await acknowledgeOldCardDeleteStatus(); }
    catch (error) { toast(error.message || 'تعذر تسجيل مشاهدة التنويه.', true); }
  });
  $('#resume-old-card-delete')?.addEventListener('click', async () => {
    try { await resumeOldCardDeleteInBackground(); toast('تمت إعادة وضع حذف الكروت في الخلفية. يمكنك إغلاق الصفحة والعودة لاحقاً.'); }
    catch (error) { toast(error.message || 'تعذر استئناف حذف الكروت.', true); }
  });
  $('#refresh-old-cards-after-delete')?.addEventListener('click', async (event) => {
    const cards = await withBusy(event.currentTarget, () => loadOldCards());
    if (cards) toast(`تم تحديث قائمة الكروت: ${cards.length} كرتاً.`);
  });
}

function updateOldCardsSelectionControls() {
  const selectedCount = state.oldCardSelection.size;
  $('#delete-selected-old-cards').disabled = selectedCount === 0;
  $('#delete-selected-old-cards').textContent = selectedCount ? `Delete ${selectedCount} selected card${selectedCount === 1 ? '' : 's'}` : 'Delete selected cards';
  const selectAll = $('#select-all-old-cards');
  const visibleCards = state.tablePageRows?.['old-cards'] || state.oldCards;
  const visibleSelected = visibleCards.filter((card) => state.oldCardSelection.has(card.username)).length;
  selectAll.disabled = !visibleCards.length;
  selectAll.checked = visibleCards.length > 0 && visibleSelected === visibleCards.length;
  selectAll.indeterminate = visibleSelected > 0 && visibleSelected < visibleCards.length;
}

function renderOldCards() {
  const view = tableView('old-cards');
  view.sort = 'creationDate';
  view.direction = 1;
  view.group = '';
  updateOldCardsProfileFilter(state.oldCards);
  const cards = filteredTableRows('old-cards', state.oldCards);
  const pageCards = paginatedRows('old-cards', cards);
  const table = $('#old-cards-table');
  table.innerHTML = pageCards.length ? groupedRows('old-cards', pageCards, 6, (card) => `<tr>
    <td><input class="old-card-select" type="checkbox" data-card-name="${escapeHtml(card.username)}" aria-label="Select ${escapeHtml(card.username)}" ${state.oldCardSelection.has(card.username) ? 'checked' : ''}></td>
    <td><strong>${escapeHtml(card.username)}</strong></td><td>${escapeHtml(card.creationDate || 'Unknown')}</td><td>${escapeHtml(card.profile || '—')}</td>
    <td>${escapeHtml(card.comment || '—')}</td><td><span class="badge ${card.disabled ? 'offline' : ''}">${card.disabled ? 'Disabled' : 'Enabled'}</span></td>
  </tr>`) : emptyRow(6, state.oldCards.length ? 'لا توجد كروت تطابق ملف يوزرمنجر المختار.' : 'لا توجد كروت يوزرمنجر قديمة.');
  $('#old-cards-summary').textContent = `عدد الكروت الظاهرة: ${cards.length} · مرتبة من الأقدم إلى الأحدث.`;
  updateOldCardsSelectionControls();
}

async function loadOldCards(range = {}) {
  const query = new URLSearchParams(range).toString();
  state.oldCards = await withProgress('Loading old cards from MikroTik…', () => api(`/api/userman/old-cards${query ? `?${query}` : ''}`));
  state.oldCardsRange = range.from && range.to ? { ...range } : null;
  state.oldCardSelection.clear();
  renderOldCards();
  return state.oldCards;
}

function reportCalendarDate(value) {
  const raw = String(value || '').trim();
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const legacyMatch = raw.match(/^([a-z]{3})\/(\d{1,2})\/(\d{4})/i);
  if (legacyMatch) {
    const months = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
    const month = months[legacyMatch[1].toLowerCase()];
    if (month) return `${legacyMatch[3]}-${month}-${legacyMatch[2].padStart(2, '0')}`;
  }
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : '';
}

function formatPriceTotal(rows) {
  return rows.reduce((total, row) => total + (Number(String(row.price ?? 0).replace(/[^0-9.-]/g, '')) || 0), 0).toFixed(2);
}

function buildNasDeviceReport(rows = state.umReport) {
  const devices = new Map();
  for (const row of rows) {
    const nasPortId = String(row.nasPortId || '').trim() || 'غير محدد';
    const username = String(row.username || '').trim() || '—';
    const price = Number(String(row.price ?? 0).replace(/[^0-9.-]/g, '')) || 0;
    if (!devices.has(nasPortId)) devices.set(nasPortId, { nasPortId, cards: new Map() });
    const device = devices.get(nasPortId);
    // The same card can appear in more than one raw session row; count it once.
    if (!device.cards.has(username)) device.cards.set(username, price);
  }
  return [...devices.values()].map((device) => {
    const cardNumbers = [...device.cards.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const amount = [...device.cards.values()].reduce((total, price) => total + price, 0);
    return { nasPortId: device.nasPortId, cardNumbers, cardCount: cardNumbers.length, amount };
  }).sort((a, b) => b.amount - a.amount || b.cardCount - a.cardCount || a.nasPortId.localeCompare(b.nasPortId));
}

function showNasDeviceReport() {
  const devices = buildNasDeviceReport();
  if (!devices.length) return toast('حمّل التقارير المالية أولاً، ثم افتح تقرير أجهزة البث.', true);
  const totalCards = devices.reduce((total, device) => total + device.cardCount, 0);
  const totalAmount = devices.reduce((total, device) => total + device.amount, 0).toFixed(2);
  $('#dialog-content').innerHTML = `<div class="batch-result nas-report-result"><p class="eyebrow">التقارير المالية</p><h2>تقرير أجهزة البث</h2><p>يعرض هذا التقرير ${devices.length} جهاز بث و${totalCards} كرتاً مستخدماً بإجمالي مبلغ ${totalAmount}، مرتباً من الأعلى إلى الأقل.</p><div class="table-wrap"><table><thead><tr><th>أجهزة البث</th><th>عدد الكروت</th><th>إجمالي المبلغ</th></tr></thead><tbody>${devices.map((device) => `<tr><td><strong>${escapeHtml(device.nasPortId)}</strong></td><td>${device.cardCount}</td><td><strong>${device.amount.toFixed(2)}</strong></td></tr>`).join('')}</tbody></table></div></div>`;
  $('#qr-dialog').showModal();
}

function renderUserManagerReport() {
  updateTableFilterValues('um-report', state.umReport);
  const rows = filteredTableRows('um-report', state.umReport);
  const pageRows = paginatedRows('um-report', rows);
  renderTableSubSummary('um-report', rows);
  const emptyMessage = state.umReport.length
    ? 'لا توجد سجلات من التقارير المالية تطابق العرض المختار.'
    : state.umReportRange
      ? 'لا توجد سجلات من التقارير المالية ضمن فترة التاريخ المختارة.'
      : state.umReportLoaded
        ? 'لم يرجع الراوتر أي سجلات للتقارير المالية.'
        : 'لم يتم تحميل التقارير المالية بعد. اختر «إعادة تحميل التقارير المالية من MikroTik» عند الحاجة.';
  $('#um-report-table').innerHTML = pageRows.length ? groupedRows('um-report', pageRows, 5, (row) => `<tr>
    <td>${displayRouterTime(row.firstLoginDate)}</td><td><strong>${escapeHtml(row.username)}</strong></td><td>${escapeHtml(row.price)}</td><td>${escapeHtml(row.profile)}</td><td>${escapeHtml(row.nasPortId)}</td>
  </tr>`) : emptyRow(5, emptyMessage);
  const rangeText = state.umReportRange ? `من ${state.umReportRange.from} إلى ${state.umReportRange.to}` : 'من كل التواريخ المحمّلة';
  $('#um-report-summary').textContent = `عرض ${rows.length} سجل من التقارير المالية ${rangeText}.`;
  $('#um-report-count').textContent = rows.length;
  $('#um-report-price').textContent = formatPriceTotal(rows);
  $('#um-report-count-detail').textContent = state.umReportRange ? 'فترة التاريخ والعرض المختاران' : 'كل البيانات المحمّلة والعرض الحالي';
  $('#um-report-price-detail').textContent = rows.length ? 'إجمالي أسعار ملفات الكروت الظاهرة' : 'لا يوجد مبلغ ظاهر في التقرير';
  $('#download-um-report').disabled = !rows.length;
  const nasReportButton = $('#nas-report-button');
  if (nasReportButton) nasReportButton.disabled = !state.umReportLoaded || !state.umReport.length;
}

function analyseUserManagerReport(range = {}) {
  state.umReportRange = range.from && range.to ? { ...range } : null;
  state.umReport = state.umReportRange
    ? state.umReportAll.filter((row) => {
      const date = reportCalendarDate(row.firstLoginDate);
      return date && date >= state.umReportRange.from && date <= state.umReportRange.to;
    })
    : [...state.umReportAll];
  renderUserManagerReport();
  return state.umReport;
}

async function loadUserManagerReport() {
  state.umReportAll = await withProgress('جارٍ تحميل التقارير المالية من MikroTik…', () => api('/api/userman/report'));
  state.umReportLoaded = true;
  return analyseUserManagerReport();
}

function downloadUserManagerReport() {
  const rows = state.tableVisible['um-report'] || state.umReport;
  if (!rows.length) return toast('Show at least one report row before downloading.', true);
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const content = [
    ['First login date', 'Username', 'Price', 'Profile', 'NAS port ID'],
    ...rows.map((row) => [row.firstLoginDate, row.username, row.price, row.profile, row.nasPortId]),
  ].map((row) => row.map(quote).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  link.download = state.umReportRange
    ? `saba-manager-report-${state.umReportRange.from}-to-${state.umReportRange.to}.csv`
    : 'saba-manager-report-all-loaded-records.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

function renderConnections(connections) {
  const table = $('#connection-table');
  if (!table) return;
  table.innerHTML = connections.length ? connections.map((connection) => `<tr>
    <td><strong>${escapeHtml(connection.name)}</strong></td><td>${escapeHtml(connection.host)}</td><td>${escapeHtml(connection.port)}</td>
    <td>${connection.tls ? 'TLS' : 'Plain API'}</td><td>${formatDate(connection.updatedAt)}</td>
    <td><div class="table-actions"><button class="small-button" data-action="connect-saved" data-id="${escapeHtml(connection.id)}">Connect</button><button class="small-button danger" data-action="delete-connection" data-id="${escapeHtml(connection.id)}">Delete</button></div></td>
  </tr>`).join('') : emptyRow(6, 'No saved connections.');
}

async function useSavedConnection(id, button) {
  const result = await withBusy(button, () => api(`/api/auth/connect-saved/${encodeURIComponent(id)}`, { method: 'POST' }));
  if (result) {
    toast(`Connected to ${result.identity}.`);
    await showApp(result.connection);
  }
}

async function deleteConnection(id) {
  if (!confirm('هل تريد حذف جهاز MikroTik المحفوظ؟ سيتم حذف كلمة المرور المشفّرة المحفوظة لهذا الجهاز.')) return;
  try { await api(`/api/connections/${encodeURIComponent(id)}`, { method: 'DELETE' }); await loadSavedConnections(); toast('Saved connection deleted.'); }
  catch (error) { toast(error.message, true); }
}

function showQr(data) {
  $('#dialog-content').innerHTML = `<div class="qr-content"><p class="eyebrow">HOTSPOT LOGIN</p><h2>Voucher QR code</h2><p>Scan to open the configured hotspot login page.</p><img src="${data.qrDataUrl}" alt="QR code for voucher ${escapeHtml(data.name)}"><div class="credentials"><div><span>Username</span><strong>${escapeHtml(data.name)}</strong></div><div><span>Password</span><strong>${escapeHtml(data.password)}</strong></div><div><span>Uptime limit</span><strong>${escapeHtml(data.limitUptime || 'Unlimited')}</strong></div><div><span>Data limit</span><strong>${formatQuota(data.limitBytes)}</strong></div></div></div>`;
  $('#qr-dialog').showModal();
}

function showBatch(vouchers) {
  $('#dialog-content').innerHTML = `<div class="batch-result"><p class="eyebrow">BATCH COMPLETE</p><h2>${vouchers.length} vouchers created</h2><p>Copy or store these credentials now; passwords are not listed in the general voucher table.</p><table><thead><tr><th>Username</th><th>Password</th></tr></thead><tbody>${vouchers.map((voucher) => `<tr><td><strong>${escapeHtml(voucher.name)}</strong></td><td>${escapeHtml(voucher.password)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#qr-dialog').showModal();
}

function showUserManagerBatch(users) {
  $('#dialog-content').innerHTML = `<div class="batch-result"><p class="eyebrow">USER MANAGER BATCH COMPLETE</p><h2>${users.length} RADIUS users created</h2><p>Copy or store these credentials now. They are not retained by this browser application.</p><table><thead><tr><th>Username</th><th>Password</th><th>Template</th></tr></thead><tbody>${users.map((user) => `<tr><td><strong>${escapeHtml(user.username)}</strong></td><td>${escapeHtml(user.password)}</td><td>${escapeHtml(user.profile)}</td></tr>`).join('')}</tbody></table></div>`;
  $('#qr-dialog').showModal();
}

function clearSignupConfirmation() {
  const notice = $('#signup-confirmation');
  if (!notice) return;
  notice.textContent = '';
  notice.hidden = true;
}

$('#open-signup').addEventListener('click', () => { clearSignupConfirmation(); showAuthScreen({ setup: true }); });
$('#back-to-login').addEventListener('click', () => { clearSignupConfirmation(); showLogin(); });

function readSignupCredentials(form) {
  const email = String(form.elements.email.value || '').trim();
  const password = String(form.elements.password.value || '');
  const confirmPassword = String(form.elements.confirmPassword.value || '');
  if (!email) { form.elements.email.focus(); toast('أدخل البريد الإلكتروني.', true); return null; }
  if (!form.elements.email.validity.valid) { form.elements.email.focus(); toast('أدخل بريداً إلكترونياً صحيحاً.', true); return null; }
  if (password.length < 12) { form.elements.password.focus(); toast('يجب أن تتكون كلمة المرور من 12 حرفاً على الأقل.', true); return null; }
  if (password !== confirmPassword) { form.elements.confirmPassword.focus(); toast('كلمتا المرور غير متطابقتين.', true); return null; }
  return { email, password };
}

$('#app-setup-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const credentials = readSignupCredentials(form);
  if (!credentials) return;
  const button = form.querySelector('button[type="submit"]');
  const result = await withBusy(button, async () => {
    await cloudReady();
    try { return await window.sabaCloud.signUp(credentials.email, credentials.password); }
    catch { throw new Error('تعذر إنشاء الحساب. تأكد من البيانات ثم حاول مرة أخرى.'); }
  });
  if (!result) return;
  if (result.existingOrObfuscated) {
    toast('تعذر إنشاء الحساب بهذه البيانات. إن كان لديك حساب، استخدم تسجيل الدخول أو بريداً إلكترونياً آخر.', true);
    return;
  }
  if (result.requiresEmailConfirmation) {
    form.reset();
    const notice = $('#signup-confirmation');
    notice.textContent = `تم إنشاء الحساب. افتح رسالة التحقق المرسلة إلى ${credentials.email}، ثم اضغط رابط التأكيد للعودة إلى SABA وتسجيل الدخول.`;
    notice.hidden = false;
    toast('تم إرسال رسالة تحقق إلى بريدك الإلكتروني.');
  } else { setAppUser(result.user); form.reset(); showDeviceOnboarding(); }
});

$('#app-login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const result = await withBusy(button, async () => {
    await cloudReady();
    return window.sabaCloud.signIn(form.elements.email.value, form.elements.password.value);
  });
  if (result) { setAppUser(result); form.reset(); await showSavedWorkspaceOrOnboarding(); }
});

$('#open-add-router').addEventListener('click', () => showDeviceOnboarding({ addAnother: true }));

$('#connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const data = formObject(event.currentTarget);
  data.remember = event.currentTarget.elements.remember.checked;
  data.tls = event.currentTarget.elements.tls.checked;
  const result = await withBusy(button, () => api('/api/auth/connect', { method: 'POST', body: JSON.stringify(data) }));
  if (result) { toast(`Connected to ${result.identity}.`); await showApp(result.connection); }
});

$('#connect-saved').addEventListener('click', (event) => {
  const id = $('#saved-connection-select').value;
  if (!id) return toast('Choose a saved connection first.', true);
  useSavedConnection(id, event.currentTarget);
});

$('#delete-saved-login').addEventListener('click', () => {
  const id = $('#saved-connection-select').value;
  if (!id) return toast('Choose a saved connection first.', true);
  deleteConnection(id);
});

$('#disconnect-router-button').addEventListener('click', async () => {
  await openPage('connections');
  closeMobileSidebar();
  toast('اختر جهازاً محفوظاً ثم اضغط اتصال، أو أضف جهازاً جديداً.');
});

$('#logout-button').addEventListener('click', async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); await window.sabaCloud.signOut(); showLogin(); toast('تم تسجيل الخروج بأمان.'); }
  catch (error) { toast(error.message, true); }
});

$('#sidebar-toggle').addEventListener('click', () => {
  $('#app-view').classList.toggle('sidebar-collapsed');
  requestAnimationFrame(syncViewportFixedPreviews);
});
function closeMobileSidebar() {
  $('#app-view').classList.remove('sidebar-open');
  document.body.classList.remove('mobile-menu-open');
  $('#mobile-nav-toggle').setAttribute('aria-expanded', 'false');
}

function toggleMobileSidebar() {
  const shell = $('#app-view');
  if (window.innerWidth <= 980) shell.classList.remove('sidebar-collapsed');
  const isOpen = shell.classList.toggle('sidebar-open');
  document.body.classList.toggle('mobile-menu-open', isOpen);
  $('#mobile-nav-toggle').setAttribute('aria-expanded', String(isOpen));
}

window.addEventListener('resize', () => {
  syncViewportFixedPreviews();
  applyGeneratePreviewWidth();
  if (window.innerWidth > 980) closeMobileSidebar();
});
$('#mobile-nav-toggle').addEventListener('click', toggleMobileSidebar);
$('#mobile-nav-backdrop').addEventListener('click', closeMobileSidebar);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMobileSidebar();
});
$$('.nav-item').forEach((item) => item.addEventListener('click', closeMobileSidebar));
$$('.nav-section').forEach((section) => section.addEventListener('toggle', () => keepSingleMobileNavSection(section)));

$('#refresh-button').addEventListener('click', (event) => {
  if (!window.sabaCloud.routerSessionToken()) {
    toast('اتصل بجهاز MikroTik أولاً من صفحة أجهزة MikroTik، ثم حدّث البيانات يدوياً.', true);
    return;
  }
  return withBusy(event.currentTarget, () => openPage($('.nav-item.active').dataset.page, { fetchRouter: true }));
});
$$('.nav-item').forEach((item) => item.addEventListener('click', () => openPage(item.dataset.page).catch((error) => toast(error.message, true))));

$('#voucher-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const result = await withBusy(button, () => api('/api/vouchers', { method: 'POST', body: JSON.stringify(formObject(event.currentTarget)) }));
  if (result) { event.currentTarget.reset(); toast(`Voucher ${result.name} created.`); await loadVouchers(); }
});

$('#batch-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const data = formObject(event.currentTarget);
  data.samePassword = data.samePassword === 'true';
  const result = await withBusy(button, () => api('/api/vouchers/batch', { method: 'POST', body: JSON.stringify(data) }));
  if (result) { showBatch(result); await loadVouchers(); toast(`${result.length} vouchers created.`); }
});

$('#profile-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const result = await withBusy(button, () => api('/api/profiles', { method: 'POST', body: JSON.stringify(formObject(event.currentTarget)) }));
  if (result) { event.currentTarget.reset(); toast(`Profile ${result.name} created.`); await loadProfiles(); }
});

$('#um-generate-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const data = formObject(event.currentTarget);
  const result = await withBusy(button, async () => {
    const users = generateLocalUserManagerBatch(data);
    const saved = await saveGeneratedBatchToLibrary(data, users);
    return { users, saved };
  });
  if (result) {
    saveUserManagerGenerateSettings();
    state.generatedUsers = result.users;
    state.generatedPage = 1;
    renderGeneratedCards();
    toast(`${result.users.length} unpredictable cards generated locally. Their PDF and import script are saved in UM Library; nothing was sent to MikroTik.`);
  }
});

$('#print-template-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const form = event.currentTarget;
  const draft = state.layoutDraft || defaultLayoutDraft();
  draft.id = form.elements.id.value;
  draft.name = form.elements.name.value;
  draft.profile = form.elements.profile.value;
  draft.customText = form.elements.customText.value;
  draft.background = form.elements.background.value;
  const payload = { ...draft, elements: draft.elements.map((item) => ({ ...item })) };
  if (!String(payload.backgroundImage || '').startsWith('data:image/')) delete payload.backgroundImage;
  const target = draft.id ? `/api/print-templates/${encodeURIComponent(draft.id)}` : '/api/print-templates';
  const result = await withBusy(button, () => api(target, { method: draft.id ? 'PUT' : 'POST', body: JSON.stringify(payload) }));
  if (result) {
    state.activePrintTemplateId = result.id;
    await loadPrintTemplates();
    startNewPrintTemplate();
    toast(`تم حفظ قالب الطباعة «${result.name}». المحرر جاهز الآن لإنشاء قالب جديد مستقل.`);
  }
});

$('#new-print-template').addEventListener('click', () => {
  startNewPrintTemplate();
  toast('المحرر جاهز لقالب طباعة جديد. لن يتغير أي قالب محفوظ إلا عند اختيار «تعديل».');
});

$('#um-generate-template').addEventListener('change', (event) => {
  selectLinkedPrintTemplate(event.currentTarget.value);
  renderPrintTemplateControls();
  saveUserManagerGenerateSettings();
});

$('#um-active-print-template').addEventListener('change', (event) => {
  state.activePrintTemplateId = event.currentTarget.value;
  renderPrintTemplateControls();
  saveUserManagerGenerateSettings();
});

$('#layout-element-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-layout-element]');
  if (!button) return;
  state.activeLayoutElement = button.dataset.layoutElement;
  reflectLayoutElementControls();
  renderLiveVoucherPreview();
});

['layout-x', 'layout-y', 'layout-size', 'layout-color', 'layout-weight', 'layout-align', 'layout-rotation'].forEach((id) => {
  $(`#${id}`).addEventListener('input', () => {
    const element = selectedLayoutElement();
    element.x = Number($('#layout-x').value);
    element.y = Number($('#layout-y').value);
    element.size = Number($('#layout-size').value);
    element.color = $('#layout-color').value;
    element.weight = $('#layout-weight').value;
    element.align = $('#layout-align').value;
    element.rotation = Number($('#layout-rotation').value);
    renderLiveVoucherPreview();
  });
});
$('#layout-background-image').addEventListener('change', (event) => readLayoutBackgroundImage(event.currentTarget.files[0]));
$('#clear-layout-background-image').addEventListener('click', () => {
  const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
  draft.backgroundImage = '';
  $('#layout-background-image').value = '';
  renderLiveVoucherPreview();
});
['layout-background-scale', 'layout-background-x', 'layout-background-y', 'layout-print-columns', 'layout-print-rows', 'layout-card-spacing', 'layout-border-width', 'layout-border-color'].forEach((id) => {
  $(`#${id}`).addEventListener('input', () => {
    const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
    draft.backgroundScale = Number($('#layout-background-scale').value);
    draft.backgroundX = Number($('#layout-background-x').value);
    draft.backgroundY = Number($('#layout-background-y').value);
    draft.printColumns = Number($('#layout-print-columns').value);
    draft.printRows = Number($('#layout-print-rows').value);
    draft.cardSpacing = Number($('#layout-card-spacing').value);
    draft.borderWidth = Number($('#layout-border-width').value);
    draft.borderColor = $('#layout-border-color').value;
    renderLiveVoucherPreview();
  });
});
$('#layout-show-border').addEventListener('change', () => {
  const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
  draft.showBorder = $('#layout-show-border').checked;
  renderLiveVoucherPreview();
});

['name', 'profile', 'customText', 'background'].forEach((name) => {
  $('#print-template-form').elements[name].addEventListener('input', (event) => {
    const draft = state.layoutDraft || (state.layoutDraft = defaultLayoutDraft());
    draft[name] = event.currentTarget.value;
    renderLiveVoucherPreview();
  });
  if (name === 'profile') $('#print-template-form').elements[name].addEventListener('change', (event) => {
    state.layoutDraft.profile = event.currentTarget.value;
    renderLiveVoucherPreview();
  });
});

['um-card-prefix', 'um-card-length', 'um-card-type', 'um-print-serial', 'um-print-serial-start', 'um-print-date', 'um-print-custom', 'um-print-password', 'um-print-profile'].forEach((id) => {
  $(`#${id}`).addEventListener('input', () => { if (['um-card-prefix', 'um-card-length', 'um-card-type'].includes(id)) state.previewCard = ''; renderLiveVoucherPreview(); });
  $(`#${id}`).addEventListener('change', () => { if (['um-card-prefix', 'um-card-length', 'um-card-type'].includes(id)) state.previewCard = ''; renderLiveVoucherPreview(); });
});
function updatePasswordModeControls() {
  const separate = $('#um-password-type').value === 'separate';
  $('#um-password-length').disabled = !separate;
  $('#um-password-length-field').hidden = !separate;
  state.previewPassword = '';
  renderLiveVoucherPreview();
}
$('#um-generate-form').elements.passwordLength.addEventListener('input', () => { state.previewPassword = ''; saveUserManagerGenerateSettings(); renderLiveVoucherPreview(); });
$('#um-password-type').addEventListener('change', () => { updatePasswordModeControls(); saveUserManagerGenerateSettings(); });
['count', 'customer', 'template', 'prefix', 'cardType', 'cardLength', 'comment'].forEach((name) => {
  $('#um-generate-form').elements[name].addEventListener('input', saveUserManagerGenerateSettings);
  $('#um-generate-form').elements[name].addEventListener('change', saveUserManagerGenerateSettings);
});
['um-print-serial', 'um-print-serial-start', 'um-print-date', 'um-print-custom', 'um-print-password', 'um-print-profile'].forEach((id) => {
  $(`#${id}`).addEventListener('input', saveUserManagerGenerateSettings);
  $(`#${id}`).addEventListener('change', saveUserManagerGenerateSettings);
});
updatePasswordModeControls();

$('#um-batch-pagination').addEventListener('click', (event) => {
  const button = event.target.closest('[data-generated-page]');
  if (!button) return;
  state.generatedPage = Number(button.dataset.generatedPage);
  renderGeneratedCards();
});

$('#um-batch-pagination').addEventListener('change', (event) => {
  if (event.target.id !== 'um-batch-page-size') return;
  state.generatedPageSize = Number(event.target.value);
  state.generatedPage = 1;
  renderGeneratedCards();
});

$('#import-current-batch').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  const resuming = state.currentBatchStatus?.importStatus === 'failed' && Number(state.currentBatchStatus?.importProgress?.completedChunks || 0) > 0;
  const prompt = resuming ? `هل تريد استئناف الاستيراد المحفوظ من ${importProgressText(state.currentBatchStatus)}؟ لن تتكرر الكروت التي تم استيرادها سابقاً.` : `هل تريد استيراد ${state.generatedUsers.length} كرتاً تمت مراجعتها في هذه الدفعة إلى MikroTik الآن؟ سيؤدي ذلك إلى إنشاء حسابات يوزرمنجر.`;
  if (!state.currentBatchId || !confirm(prompt)) return;
  button.disabled = true;
  try {
    const queued = await startBackgroundImport(state.currentBatchId);
    state.currentBatchStatus = queued;
    state.libraryBatches = state.libraryBatches.map((item) => item.id === queued.id ? queued : item);
    renderGeneratedCards();
    renderUserManagerLibrary();
    toast('بدأ استيراد الكروت في الخلفية. يمكنك إغلاق الصفحة والعودة لاحقاً لمراجعة الحالة.');
  } catch (error) {
    toast(error.message || 'تعذر بدء الاستيراد الخلفي إلى MikroTik.', true);
  } finally {
    button.disabled = false;
  }
});
$('#open-current-library-batch').addEventListener('click', async () => { await openPage('um-library'); });
$('#refresh-um-library').addEventListener('click', (event) => withBusy(event.currentTarget, loadUserManagerLibrary));
$('#download-selected-library-pdf').addEventListener('click', async (event) => {
  const count = state.librarySelection.size;
  if (count < 2) return toast('حدد ملفين أو أكثر لحفظ ملف PDF مدموج.', true);
  try {
    await withBusy(event.currentTarget, saveSelectedLibraryBatchesPdf);
    toast(`تم حفظ ${count} ملفات في ملف PDF واحد.`);
  } catch (error) {
    toast(error.message || 'تعذر تجهيز ملف PDF المدموج.', true);
  }
});

$('#delete-selected-library-batches').addEventListener('click', async (event) => {
  const ids = [...state.librarySelection];
  if (!ids.length) return toast('حدد ملفاً واحداً على الأقل قبل الحذف.', true);
  if (!confirm(`هل تريد حذف ${ids.length} ملف${ids.length === 1 ? '' : 'ات'} محفوظ${ids.length === 1 ? '' : 'ة'}؟ سيُحذف ملف الطباعة والسكربت المرتبطان بكل دفعة، ولن تُحذف الكروت التي سبق استيرادها إلى MikroTik.`)) return;
  const deleted = [];
  const failed = [];
  await withBusy(event.currentTarget, async () => {
    for (const id of ids) {
      try {
        await api(`/api/userman/library/${encodeURIComponent(id)}`, { method: 'DELETE' });
        deleted.push(id);
      } catch (error) {
        failed.push(error.message || 'تعذر حذف أحد الملفات.');
      }
    }
  });
  state.librarySelection = new Set([...state.librarySelection].filter((id) => !deleted.includes(id)));
  await loadUserManagerLibrary();
  if (failed.length) return toast(`تم حذف ${deleted.length} ملف${deleted.length === 1 ? '' : 'ات'}، وتعذر حذف ${failed.length} ملف${failed.length === 1 ? '' : 'ات'}.`, true);
  toast(`تم حذف ${deleted.length} ملف${deleted.length === 1 ? '' : 'ات'} محفوظ${deleted.length === 1 ? '' : 'ة'}.`);
});
$('#export-um-txt').addEventListener('click', exportGeneratedTxt);
$('#export-um-csv').addEventListener('click', exportGeneratedCsv);
$('#export-um-script').addEventListener('click', exportGeneratedScript);
$('#save-um-pdf').addEventListener('click', saveCurrentBatchPdf);

$('#print-template-preview').addEventListener('pointerdown', (event) => {
  const item = event.target.closest('[data-layout-key]');
  if (!item) return;
  const canvas = $('#print-template-preview');
  state.activeLayoutElement = item.dataset.layoutKey;
  const element = selectedLayoutElement();
  state.dragLayout = { pointerId: event.pointerId, canvas, element };
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add('dragging');
  event.preventDefault();
});
$('#print-template-preview').addEventListener('pointermove', (event) => {
  const drag = state.dragLayout;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const bounds = drag.canvas.getBoundingClientRect();
  drag.element.x = Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100));
  drag.element.y = Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100));
  reflectLayoutElementControls();
  renderLiveVoucherPreview();
});
['pointerup', 'pointercancel'].forEach((type) => $('#print-template-preview').addEventListener(type, (event) => {
  if (!state.dragLayout || state.dragLayout.pointerId !== event.pointerId) return;
  $('#print-template-preview').classList.remove('dragging');
  state.dragLayout = null;
}));

$('#old-cards-filter-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  const range = formObject(event.currentTarget);
  if (Boolean(range.from) !== Boolean(range.to)) return toast('Choose both From date and To date, or leave both blank to load all cards.', true);
  const cards = await withBusy(button, () => loadOldCards(range));
  if (cards) toast(`${cards.length} User Manager card${cards.length === 1 ? '' : 's'} loaded.`);
});

$('#delete-selected-old-cards').addEventListener('click', async (event) => {
  const names = [...state.oldCardSelection];
  if (!names.length) return toast('حدد كرتاً واحداً على الأقل قبل الحذف.', true);
  if (!confirm(`هل تريد حذف ${names.length} كرتاً محدداً من يوزرمنجر؟ سيبدأ الحذف في الخلفية ولا يمكن التراجع عن الكروت التي تم تأكيد حذفها.`)) return;
  const button = event.currentTarget;
  const job = await withBusy(button, () => startOldCardDeleteInBackground(names));
  if (!job) return;
  state.oldCardSelection.clear();
  renderOldCards();
  toast('بدأ حذف الكروت في الخلفية. يمكنك إغلاق الصفحة والعودة لاحقاً لمراجعة الحالة.');
});

$('#select-all-old-cards').addEventListener('change', (event) => {
  const visibleCards = state.tablePageRows?.['old-cards'] || state.oldCards;
  if (event.currentTarget.checked) visibleCards.forEach((card) => state.oldCardSelection.add(card.username));
  else visibleCards.forEach((card) => state.oldCardSelection.delete(card.username));
  renderOldCards();
});

$('#um-report-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const range = formObject(event.currentTarget);
  if (Boolean(range.from) !== Boolean(range.to)) return toast('Choose both From date and To date, or leave both blank to analyse all loaded rows.', true);
  const result = analyseUserManagerReport(range);
  toast(`${result.length} User Manager user${result.length === 1 ? '' : 's'} shown from local analysis.`);
});

$('#reload-um-report').addEventListener('click', async (event) => {
  const rows = await withBusy(event.currentTarget, loadUserManagerReport);
  if (rows) toast(`${rows.length} User Manager report row${rows.length === 1 ? '' : 's'} loaded from MikroTik.`);
});

$('#download-um-report').addEventListener('click', downloadUserManagerReport);
$('#nas-report-button').addEventListener('click', showNasDeviceReport);
$('#close-dialog').addEventListener('click', () => $('#qr-dialog').close());
initialiseTableViewControls();

document.addEventListener('change', (event) => {
  if (event.target.matches('.library-batch-select')) {
    const id = event.target.dataset.batchId;
    if (event.target.checked) state.librarySelection.add(id); else state.librarySelection.delete(id);
    updateLibrarySelectionControls();
    return;
  }
  if (event.target.matches('#select-all-library-batches')) {
    state.librarySelection = event.target.checked ? new Set(state.libraryBatches.map((batch) => batch.id)) : new Set();
    renderUserManagerLibrary();
    return;
  }
  if (!event.target.matches('.old-card-select')) return;
  const name = event.target.dataset.cardName;
  if (event.target.checked) state.oldCardSelection.add(name); else state.oldCardSelection.delete(name);
  updateOldCardsSelectionControls();
});

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, name, mac, id } = button.dataset;
  try {
    if (action === 'disconnect-active') {
      if (!confirm(`هل تريد فصل المستخدم النشط ذو العنوان ${mac}؟`)) return;
      await withBusy(button, () => api(`/api/active/${encodeURIComponent(mac)}`, { method: 'DELETE' }));
      await loadDashboard(); toast('Active hotspot session disconnected.');
    }
    if (action === 'delete-voucher') {
      if (!confirm(`هل تريد حذف الكرت ${name}؟ لا يمكن التراجع عن هذا الإجراء.`)) return;
      await withBusy(button, () => api(`/api/vouchers/${encodeURIComponent(name)}`, { method: 'DELETE' }));
      await loadVouchers(); toast(`Voucher ${name} deleted.`);
    }
    if (action === 'qr-voucher') {
      const data = await withBusy(button, () => api(`/api/vouchers/${encodeURIComponent(name)}/qr`));
      if (data) showQr(data);
    }
    if (action === 'delete-profile') {
      if (!confirm(`هل تريد حذف ملف الكروت ${name}؟ قد يرفض الراوتر الحذف إذا كان الملف مستخدماً.`)) return;
      await withBusy(button, () => api(`/api/profiles/${encodeURIComponent(name)}`, { method: 'DELETE' }));
      await loadProfiles(); toast(`Profile ${name} deleted.`);
    }
    if (action === 'remove-client') {
      if (!confirm(`هل تريد حذف العميل ${mac} وفصل جلسته النشطة؟`)) return;
      await withBusy(button, () => api(`/api/clients/${encodeURIComponent(mac)}`, { method: 'DELETE' }));
      await loadClients(); toast(`Client ${mac} removed.`);
    }
    if (action === 'sync-um-catalog') {
      const catalog = await withBusy(button, () => loadUserManagerCatalog({ sync: true }));
      if (catalog) toast(`Saved ${catalog.profiles.length} User Manager profile${catalog.profiles.length === 1 ? '' : 's'} and ${catalog.customers.length} customer${catalog.customers.length === 1 ? '' : 's'} locally.`);
    }
    if (action === 'download-library-pdf') await saveLibraryBatchPdf(id);
    if (action === 'download-library-script') await downloadCloudArtifact(id, 'script');
    if (action === 'import-library-batch') {
      const batch = state.libraryBatches.find((item) => item.id === id);
      const resuming = batch?.importStatus === 'failed' && Number(batch?.importProgress?.completedChunks || 0) > 0;
      const prompt = resuming ? `هل تريد استئناف الدفعة «${batch?.name || 'الحالية'}» من ${importProgressText(batch)}؟ لن تتكرر الكروت التي تم استيرادها سابقاً.` : `هل تريد استيراد ${batch?.count} كرتاً تمت مراجعتها من الدفعة «${batch?.name}» إلى MikroTik الآن؟ سيؤدي ذلك إلى إنشاء حسابات يوزرمنجر ولا يمكن التراجع عنه من هنا.`;
      if (!batch || !confirm(prompt)) return;
      button.disabled = true;
      try {
        const queued = await startBackgroundImport(id);
        state.libraryBatches = state.libraryBatches.map((item) => item.id === id ? queued : item);
        if (state.currentBatchId === id) state.currentBatchStatus = queued;
        renderUserManagerLibrary();
        renderCurrentBatchImportStatus();
        toast('بدأ استيراد الدفعة في الخلفية. يمكنك إغلاق الصفحة والعودة لاحقاً لمراجعة الحالة.');
      } catch (error) {
        toast(error.message || 'تعذر بدء الاستيراد الخلفي إلى MikroTik.', true);
      }
    }
    if (action === 'delete-library-batch') {
      const batch = state.libraryBatches.find((item) => item.id === id);
      if (!batch || !confirm(`هل تريد حذف الدفعة المحفوظة «${batch.name}» وملف الطباعة والسكربت الخاصين بها؟ لن تُحذف الكروت التي تم استيرادها سابقاً إلى MikroTik.`)) return;
      await withBusy(button, () => api(`/api/userman/library/${encodeURIComponent(id)}`, { method: 'DELETE' }));
      await loadUserManagerLibrary();
      toast('Saved batch and artifacts removed from the local library.');
    }
    if (action === 'use-print-template') {
      state.activePrintTemplateId = id;
      renderPrintTemplateControls();
      toast('Print template selected for the voucher preview and next print job.');
    }
    if (action === 'edit-print-template') {
      const template = state.printTemplates.find((item) => item.id === id);
      if (!template) return toast('This print template is no longer available.', true);
      state.activePrintTemplateId = id;
      loadLayoutDraft(template);
      renderPrintTemplateControls();
      toast(`Editing print template ${template.name}.`);
    }
    if (action === 'delete-print-template') {
      const template = state.printTemplates.find((item) => item.id === id);
      if (!template || !confirm(`هل تريد حذف قالب الطباعة «${template.name}»؟ لا يمكن استعادة هذا القالب بعد الحذف.`)) return;
      await withBusy(button, () => api(`/api/print-templates/${encodeURIComponent(id)}`, { method: 'DELETE' }));
      if (state.activePrintTemplateId === id) state.activePrintTemplateId = '';
      if (state.layoutDraft?.id === id) loadLayoutDraft();
      await loadPrintTemplates();
      toast(`Print template ${template.name} deleted.`);
    }
    if (action === 'connect-saved') await useSavedConnection(id, button);
    if (action === 'delete-connection') await deleteConnection(id);
  } catch (error) { toast(error.message, true); }
});

initialiseGeneratePreviewResizer();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopOldCardDeleteStatusRefresh();
    stopBackgroundImportStatusRefresh();
  } else {
    scheduleOldCardDeleteStatusRefresh();
    scheduleBackgroundImportStatusRefresh();
  }
});
(async function initialize() {
  try {
    await cloudReady();
    const user = await window.sabaCloud.currentUser();
    if (!user) return showLogin();
    setAppUser(user);
    const status = await api('/api/auth/status');
    if (status.connection) return showApp(status.connection);
    return showSavedWorkspaceOrOnboarding();
  } catch (error) { showLogin(); toast(error.message, true); }
}());
