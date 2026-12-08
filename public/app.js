const $ = id => document.getElementById(id);
const reportForm = $('report-form');
const authForm = $('auth-form');
let photo = null;
let photoVersion = 0;
let gpsVersion = 0;
let coords = null;
let email = null;
let signingUp = false;
let source = null;
let refreshTimer;
let reports = [];
let refreshVersion = 0;
const statuses = ['New', 'In progress', 'Resolved'];

function feedback(id, msg = '', error = false) {
  $(id).textContent = msg;
  $(id).classList.toggle('error', error);
}

async function api(path, method = 'GET', body) {
  const response = await fetch('/api/' + path, {
    method,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

async function usePhoto(file) {
  if (!file) return;
  const version = ++photoVersion;
  const submit = reportForm.querySelector('[type=submit]');
  submit.disabled = true;
  feedback('report-status', 'Preparing photo…');
  try {
    if (file.size > 24 * 1024 * 1024) throw new Error('Choose a photo under 24 MB.');
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    if (version !== photoVersion) return;
    photo = canvas.toDataURL('image/jpeg', .87);
    $('preview').src = photo;
    $('preview').hidden = false;
    $('capture-hint').hidden = true;
    $('photo-name').textContent = file.name;
    feedback('report-status');
  } catch (error) {
    if (version === photoVersion) feedback('report-status', error.message + ' Try a JPEG, PNG or WebP image.', true);
  } finally {
    if (version === photoVersion) submit.disabled = false;
  }
}

for (const id of ['camera', 'browse']) $(id).addEventListener('change', event => {
  usePhoto(event.target.files[0]);
  event.target.value = '';
});
$('drop').addEventListener('dragover', event => event.preventDefault());
$('drop').addEventListener('drop', event => {
  event.preventDefault();
  if (!reportForm.querySelector('[type=submit]').disabled) usePhoto(event.dataTransfer.files[0]);
});
$('gps').addEventListener('click', () => {
  const button = $('gps');
  const version = ++gpsVersion;
  if (coords) {
    coords = null;
    button.textContent = '⌖ Add my GPS location';
    feedback('gps-status', 'GPS coordinates removed.');
    return;
  }
  if (!navigator.geolocation) return feedback('gps-status', 'GPS is unavailable. You can enter the location above.', true);
  button.disabled = true;
  feedback('gps-status', 'Finding your location…');
  navigator.geolocation.getCurrentPosition(({ coords: position }) => {
    if (version !== gpsVersion) return;
    coords = { lat: position.latitude, lon: position.longitude };
    feedback('gps-status', `GPS attached · ±${Math.round(position.accuracy)} m`);
    button.textContent = 'Remove GPS location';
    button.disabled = false;
  }, () => {
    if (version !== gpsVersion) return;
    feedback('gps-status', 'GPS unavailable. You can enter the location above.', true);
    button.disabled = false;
  }, { timeout: 10000, enableHighAccuracy: true });
});
reportForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!photo) return feedback('report-status', 'Take or choose a photo to continue.', true);
  const button = reportForm.querySelector('[type=submit]');
  if (button.disabled) return;
  const inputs = [$('camera'), $('browse'), $('gps')];
  inputs.forEach(input => { input.disabled = true; });
  button.disabled = true;
  feedback('report-status', 'Sending report…');
  try {
    const data = await api('reports', 'POST', { ...Object.fromEntries(new FormData(reportForm)), photo, ...coords });
    reportForm.reset();
    photo = coords = null;
    gpsVersion++;
    $('preview').hidden = true;
    $('preview').removeAttribute('src');
    $('capture-hint').hidden = false;
    $('photo-name').textContent = 'JPEG, PNG or WebP';
    $('gps').textContent = '⌖ Add my GPS location';
    feedback('gps-status');
    feedback('report-status', `Report #${data.id} received. Thank you.`);
  } catch (error) { feedback('report-status', error.message, true); }
  finally {
    inputs.forEach(input => { input.disabled = false; });
    button.disabled = false;
  }
});

$('toggle-auth').addEventListener('click', () => {
  signingUp = !signingUp;
  const label = signingUp ? 'Create staff account' : 'Sign in';
  $('auth-title').textContent = $('auth-submit').textContent = label;
  $('toggle-auth').textContent = signingUp ? 'Back to sign in' : 'Create a staff account';
  $('invite-field').hidden = !signingUp;
  authForm.elements.invite.disabled = !signingUp;
  authForm.elements.invite.required = signingUp;
  authForm.elements.password.autocomplete = signingUp ? 'new-password' : 'current-password';
  feedback('auth-status');
});
authForm.addEventListener('submit', async event => {
  event.preventDefault();
  const controls = [$('auth-submit'), $('toggle-auth')];
  controls.forEach(control => { control.disabled = true; });
  try {
    const session = await api(signingUp ? 'signup' : 'login', 'POST', Object.fromEntries(new FormData(authForm)));
    email = session.email;
    authForm.reset();
    if (signingUp) {
      $('toggle-auth').disabled = false;
      $('toggle-auth').click();
    }
    feedback('auth-status');
    showRoute();
  } catch (error) { feedback('auth-status', error.message, true); }
  finally { controls.forEach(control => { control.disabled = false; }); }
});
$('logout').addEventListener('click', async () => {
  try {
    await api('logout', 'POST');
    email = null;
    showRoute();
  } catch (error) {
    if (error.status === 401) { email = null; showRoute(); }
    else feedback('dash-status', error.message, true);
  }
});

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (className) element.className = className;
  return element;
}

function card(report) {
  const article = node('article', undefined, 'card');
  const url = `/api/reports/${report.id}/photo`;
  const link = node('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  const image = node('img');
  image.src = url;
  image.alt = `Damage photo for report ${report.id}`;
  image.loading = 'lazy';
  link.append(image);
  const info = node('div', undefined, 'card-info');
  const time = node('time', new Date(report.created).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }));
  time.dateTime = report.created;
  info.append(node('p', `#${report.id} / ${report.category}`, 'eyebrow'), node('h2', report.area), node('p', report.location), time);
  if (report.lat !== null) info.append(node('p', `GPS ${report.lat.toFixed(5)}, ${report.lon.toFixed(5)}`, 'card-meta'));
  if (report.note) info.append(node('p', report.note));
  const label = node('label', 'Report status');
  const select = node('select');
  for (const status of statuses) select.append(new Option(status));
  select.value = report.status;
  select.addEventListener('change', async () => {
    select.disabled = true;
    try {
      await api(`reports/${report.id}`, 'PATCH', { status: select.value });
      await refresh();
    } catch (error) {
      select.value = report.status;
      feedback('dash-status', error.message, true);
    } finally { select.disabled = false; }
  });
  label.append(select);
  info.append(label);
  article.append(link, info);
  return article;
}

function render() {
  $('stats').replaceChildren(...['Total', ...statuses].map(status => {
    const stat = node('div', undefined, 'stat');
    stat.append(node('strong', status === 'Total' ? reports.length : reports.filter(report => report.status === status).length), node('span', status));
    return stat;
  }));
  const area = $('area-filter').value;
  const status = $('status-filter').value;
  const filtered = reports.filter(report => (!area || area === report.area) && (!status || status === report.status));
  $('feed').replaceChildren(...(filtered.length ? filtered.map(card) : [node('p', 'No reports match this view.', 'empty')]));
}

async function refresh() {
  const version = ++refreshVersion;
  try {
    const data = await api('reports');
    if (version !== refreshVersion || !email || $('staff').hidden) return;
    feedback('dash-status');
    if (JSON.stringify(data) !== JSON.stringify(reports) || !$('feed').children.length) {
      reports = data;
      render();
    }
  } catch (error) {
    if (version !== refreshVersion) return;
    if (error.status === 401) { email = null; showRoute(); }
    else feedback('dash-status', error.message, true);
  }
}

function showRoute() {
  const staff = location.hash === '#staff';
  $('staff').hidden = !staff;
  $('report').hidden = staff;
  $('report-tab').toggleAttribute('aria-current', !staff);
  $('admin-tab').toggleAttribute('aria-current', staff);
  $('auth-wrap').hidden = Boolean(email);
  $('dashboard').hidden = !email;
  if ((!staff || !email) && source) {
    source.close();
    source = null;
    clearInterval(refreshTimer);
    refreshVersion++;
    reports = [];
    $('feed').replaceChildren();
    $('stats').replaceChildren();
  }
  if (staff && email && !source) {
    $('staff-email').textContent = email;
    $('connection').textContent = 'CONNECTING';
    source = new EventSource('/api/events');
    source.onopen = () => { $('connection').textContent = '● LIVE UPDATES'; };
    source.onerror = () => { $('connection').textContent = 'RECONNECTING · AUTO-REFRESH ENABLED'; };
    source.addEventListener('reports', refresh);
    refreshTimer = setInterval(refresh, 10000);
    refresh();
  }
}
for (const option of reportForm.elements.area.options) if (option.value) $('area-filter').append(new Option(option.value));
for (const id of ['area-filter', 'status-filter']) $(id).addEventListener('change', render);
addEventListener('hashchange', showRoute);
showRoute();
api('session').then(session => { email = session.email; showRoute(); }).catch(error => feedback('auth-status', error.message, true));

const canvas = $('radar');
function radar() {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const x = width * .57;
  const y = height * .52;
  const radius = Math.min(width, height) * .39;
  ctx.strokeStyle = '#2b3724';
  ctx.beginPath();
  for (let i = 0; i < width; i += 16) { ctx.moveTo(i, 0); ctx.lineTo(i, height); }
  for (let i = 0; i < height; i += 16) { ctx.moveTo(0, i); ctx.lineTo(width, i); }
  ctx.stroke();
  ctx.strokeStyle = '#587040';
  for (const size of [.25, .5, .75, 1]) {
    ctx.beginPath(); ctx.arc(x, y, radius * size, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x - radius * 1.3, y); ctx.lineTo(x + radius * 1.3, y);
  ctx.moveTo(x, y - radius * 1.15); ctx.lineTo(x, y + radius * 1.15);
  ctx.stroke();
  const sweep = ctx.createConicGradient(-1.23, x, y);
  sweep.addColorStop(0, '#a7f82f00');
  sweep.addColorStop(.82, '#a7f82f00');
  sweep.addColorStop(1, '#a7f82f55');
  ctx.fillStyle = sweep;
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill();
  for (const [dx, dy] of [[.35, -.48], [-.55, -.12], [.29, .52]]) {
    ctx.fillStyle = '#dfff46';
    ctx.fillRect(x + dx * radius - 2, y + dy * radius - 2, 5, 5);
    ctx.strokeStyle = '#9ab938';
    ctx.strokeRect(x + dx * radius - 7, y + dy * radius - 7, 15, 15);
  }
}
new ResizeObserver(radar).observe(canvas);
