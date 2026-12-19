const upload = document.querySelector('#upload');
const versions = document.querySelector('#versions');
const loading = document.querySelector('#loading');
const message = document.querySelector('#message');
const search = document.querySelector('#search');
const years = document.querySelector('#years');
const status = document.querySelector('#status');
const refreshButton = document.querySelector('#refresh');
let rows = [];
let busy = false;

async function api(route, options, id) {
  const params = new URLSearchParams({ route });
  if (id) params.set('id', id);
  const response = await fetch(`/api/documents?${params}`, options);
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === 'string' ? error.detail : 'The document request failed.');
  }
  if (response.status !== 204) return response.json();
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function versionKey(row) {
  const course = row.course.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
  return JSON.stringify([course, row.academic_year]);
}

function card(row, latest) {
  const item = element('article');
  const about = element('div');
  const link = element('a', row.title);
  link.href = `/curriculum/files/${row.id}.pdf`;
  link.target = '_blank';
  link.rel = 'noreferrer';
  about.append(element('h3', row.course), element('p', `${row.academic_year} · Version ${row.id}`), link);
  const review = element('div', '', 'review');
  const label = row.status[0].toUpperCase() + row.status.slice(1);
  review.append(element('span', label, `badge ${row.status}`));
  const actions = element('div', '', 'actions');
  if (latest) {
    about.append(element('p', 'Latest upload', 'hint'));
    const revision = element('button', 'Upload revision', 'secondary');
    revision.type = 'button';
    revision.onclick = () => {
      upload.elements.namedItem('course').value = row.course;
      upload.elements.namedItem('year').value = row.academic_year;
      document.querySelector('#upload-heading').scrollIntoView({ block: 'center' });
      upload.elements.namedItem('file').focus({ preventScroll: true });
    };
    actions.append(revision);
  }
  if (row.status === 'unverified') {
    for (const [decision, text] of [['verified', 'Verify'], ['rejected', 'Reject']]) {
      const button = element('button', text, decision === 'rejected' ? 'reject' : '');
      button.type = 'button';
      button.onclick = () => {
        if (decision === 'rejected' && !window.confirm(`Reject version ${row.id} of "${row.course}"?`)) return;
        update(button, async () => {
          const body = new FormData();
          body.set('decision', decision);
          await api('review', { method: 'POST', body }, row.id);
        }, `Version ${row.id} ${decision}.`);
      };
      actions.append(button);
    }
  }
  review.append(actions);
  item.append(about, review);
  return item;
}

function render() {
  const terms = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const latest = new Map();
  const filtered = rows.filter(row => {
    const key = versionKey(row);
    if (!latest.has(key)) latest.set(key, row.id);
    const haystack = `${row.course} ${row.title}`.toLowerCase();
    return (!years.value || row.academic_year === years.value) &&
      (!status.value || row.status === status.value) &&
      terms.every(term => haystack.includes(term));
  });
  versions.replaceChildren(...filtered.map(row => card(row, latest.get(versionKey(row)) === row.id)));
  loading.textContent = !rows.length ? 'No documents uploaded yet.' :
    !filtered.length ? 'No documents match those filters.' : `Showing ${filtered.length} of ${rows.length} versions.`;
}

async function refresh() {
  rows = await api('versions');
  const selectedYear = years.value;
  const choices = [...new Set(rows.map(row => row.academic_year))].sort().reverse();
  years.replaceChildren(new Option('All years', ''), ...choices.map(year => new Option(year, year)));
  if (choices.includes(selectedYear)) years.value = selectedYear;
  render();
}

function showMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}

async function loadLibrary() {
  if (busy) return;
  busy = true;
  refreshButton.disabled = true;
  try {
    await refresh();
  } catch (error) {
    if (!rows.length) loading.textContent = 'Could not load documents. Try Refresh.';
    showMessage(error.message, true);
  } finally {
    refreshButton.disabled = false;
    busy = false;
  }
}

async function update(button, action, success) {
  if (busy) return;
  busy = true;
  button.disabled = true;
  showMessage('Saving…');
  try {
    await action();
    showMessage(success);
    await refresh();
  } catch (error) {
    showMessage(error.message, true);
  } finally {
    busy = false;
    button.disabled = false;
  }
}

upload.addEventListener('submit', event => {
  event.preventDefault();
  const body = new FormData(upload);
  if (body.get('file').size > 4 * 1024 * 1024) {
    showMessage('Choose a PDF no larger than 4 MiB.', true);
    return;
  }
  update(upload.querySelector('button'), async () => {
    await api('upload', { method: 'POST', body });
    upload.reset();
  }, 'PDF uploaded. Local TruthEngine can now sync it.');
});

search.addEventListener('input', render);
years.addEventListener('change', render);
status.addEventListener('change', render);
refreshButton.addEventListener('click', loadLibrary);
loadLibrary();
