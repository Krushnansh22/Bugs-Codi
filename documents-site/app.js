const upload = document.querySelector('#upload');
const versions = document.querySelector('#versions');
const loading = document.querySelector('#loading');
const message = document.querySelector('#message');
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

function card(row) {
  const item = element('article');
  const about = element('div');
  const link = element('a', row.title);
  link.href = `/curriculum/files/${row.id}.pdf`;
  link.target = '_blank';
  link.rel = 'noreferrer';
  about.append(element('h3', row.course), element('p', `${row.academic_year} · Version ${row.id}`), link);
  const review = element('div');
  const label = row.status[0].toUpperCase() + row.status.slice(1);
  review.append(element('span', label, `badge ${row.status}`));
  if (row.status === 'unverified') {
    const actions = element('div', '', 'actions');
    for (const [decision, text] of [['verified', 'Verify'], ['rejected', 'Reject']]) {
      const button = element('button', text);
      button.onclick = () => update(button, async () => {
        const body = new FormData();
        body.set('decision', decision);
        await api('review', { method: 'POST', body }, row.id);
      }, `Version ${row.id} ${decision}.`);
      actions.append(button);
    }
    review.append(actions);
  }
  item.append(about, review);
  return item;
}

async function refresh() {
  const rows = await api('versions');
  versions.replaceChildren(...rows.map(card));
  loading.textContent = rows.length ? '' : 'No documents uploaded yet.';

}

function showMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}

function refreshInBackground() {
  refresh().catch(error => {
    loading.textContent = '';
    showMessage(error.message, true);
  });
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

refreshInBackground();
