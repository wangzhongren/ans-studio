async function prepare() {
  const bridge = window.projectApproval;
  const details = await bridge.details();
  if (!details) return;
  document.documentElement.lang = details.locale;
  const deny = document.getElementById('deny');
  const allow = document.getElementById('allow');
  const close = document.getElementById('close');
  document.getElementById('heading').textContent = details.heading;
  document.getElementById('directory-label').textContent = details.directoryLabel;
  document.getElementById('directory').textContent = details.directory;
  document.getElementById('runtime-label').textContent = details.runtimeLabel;
  document.getElementById('runtime').textContent = details.runtime;
  for (const id of ['scope', 'duration']) {
    if (!details[id]) continue;
    const text = document.getElementById(id);
    text.textContent = details[id];
    text.hidden = false;
  }
  deny.textContent = details.deny;
  allow.textContent = details.allow;
  close.setAttribute('aria-label', details.close);
  deny.addEventListener('click', () => bridge.decide(false));
  allow.addEventListener('click', () => bridge.decide(true));
  close.addEventListener('click', () => bridge.decide(false));
  deny.focus();
  bridge.ready();
}

void prepare().catch(() => window.projectApproval?.decide(false));
