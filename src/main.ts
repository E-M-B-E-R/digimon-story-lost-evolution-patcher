import { cleanSelection, defaultSelection, FEATURES, type Feature, type Selection } from './patcher/features';
import type { Reply, Request } from './patcher/worker';
import PatchWorker from './patcher/worker?worker&inline';

const OUTPUT_NAME = 'Digimon Story - Lost Evolution Enhanced.nds';
const STORAGE_KEY = 'lost-evolution-patcher.selection';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const romInput = $<HTMLInputElement>('rom');
const drop = $('drop');
const patchButton = $<HTMLButtonElement>('patch');
const download = $<HTMLAnchorElement>('download');

// --- worker -----------------------------------------------------------------
type Task = Request extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;
const worker = new PatchWorker();
const waiting = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();
let nextId = 1;

function ask(task: Task): Promise<Reply> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker.postMessage({ ...task, id });
  });
}
worker.onmessage = (event: MessageEvent<Reply>) => {
  const reply = event.data;
  const task = waiting.get(reply.id);
  waiting.delete(reply.id);
  if (reply.type === 'error') task?.reject(new Error(reply.message));
  else task?.resolve(reply);
};
worker.onerror = () => {
  for (const task of waiting.values()) task.reject(new Error('The patcher stopped working. Reload the page and try again.'));
  waiting.clear();
};

// --- state ------------------------------------------------------------------
let selection = loadSelection();
let romReady = false;
let busy = false;
let loads = 0;
let resultUrl: string | undefined;

function loadSelection(): Selection {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return cleanSelection(JSON.parse(saved));
  } catch {
    // no storage or damaged settings: use the defaults
  }
  return defaultSelection();
}

function saveSelection(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // the choice is just not remembered
  }
}

function show(id: string, text: string, kind: 'info' | 'ok' | 'error' = 'info'): void {
  const el = $(id);
  el.textContent = text;
  el.className = `message ${kind}`;
  el.hidden = !text;
}

function clearResult(): void {
  if (resultUrl) URL.revokeObjectURL(resultUrl);
  resultUrl = undefined;
  download.removeAttribute('href');
  $('result').hidden = true;
  show('patch-status', '');
}

function refresh(): void {
  const count = Object.keys(selection).length;
  patchButton.disabled = busy || !romReady || !count;
  $('patch-hint').textContent = !romReady
    ? 'Choose your ROM first.'
    : !count
      ? 'Select at least one enhancement.'
      : `${count} ${count === 1 ? 'enhancement' : 'enhancements'} selected. Your original file is not changed.`;
}

// --- features ---------------------------------------------------------------
const controls = new Map<string, { box: HTMLInputElement; amount?: HTMLSelectElement }>();

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function featureRow(f: Feature): HTMLElement {
  const row = element('div', 'feature');
  const box = element('input');
  box.type = 'checkbox';
  box.id = `feature-${f.id}`;
  const label = element('label', 'feature-name', f.name);
  label.htmlFor = box.id;
  const text = element('div', 'feature-text');
  text.id = `${box.id}-text`;
  text.append(element('p', '', f.description));
  if (f.note) text.append(element('p', 'note', f.note));
  box.setAttribute('aria-describedby', text.id);
  row.append(box, label);

  let amount: HTMLSelectElement | undefined;
  if (f.multipliers) {
    amount = element('select');
    amount.setAttribute('aria-label', `${f.name}: multiplier`);
    for (const m of f.multipliers) amount.add(new Option(`${m}x`, String(m)));
    amount.value = String(f.defaultMultiplier);
    row.append(amount);
  }
  row.append(text);

  const update = () => {
    if (box.checked) selection[f.id] = amount ? Number(amount.value) : true;
    else delete selection[f.id];
    changed();
  };
  box.addEventListener('change', update);
  amount?.addEventListener('change', () => {
    box.checked = true;
    update();
  });
  controls.set(f.id, { box, amount });
  return row;
}

function changed(): void {
  saveSelection();
  clearResult();
  refresh();
}

function showSelection(): void {
  for (const f of FEATURES) {
    const { box, amount } = controls.get(f.id)!;
    const value = selection[f.id];
    box.checked = value !== undefined;
    if (amount && typeof value === 'number') amount.value = String(value);
  }
}

for (const group of new Set(FEATURES.map((f) => f.group))) {
  const set = element('fieldset');
  set.append(element('legend', '', group), ...FEATURES.filter((f) => f.group === group).map(featureRow));
  $('features').append(set);
}

function choose(next: Selection): void {
  selection = next;
  showSelection();
  changed();
}
$('defaults').addEventListener('click', () => choose(defaultSelection()));
$('none').addEventListener('click', () => choose({}));
// keeps the multipliers that are set
$('all').addEventListener('click', () =>
  choose(Object.fromEntries(FEATURES.map((f) => [f.id, f.multipliers ? Number(controls.get(f.id)!.amount!.value) : true]))),
);

// --- ROM --------------------------------------------------------------------
async function loadRom(file: File): Promise<void> {
  const load = ++loads;
  romReady = false;
  clearResult();
  refresh();
  $('rom-name').textContent = file.name;
  $('rom-name').hidden = false;
  show('rom-status', 'Checking the ROM…');
  let problem: string | undefined;
  try {
    const reply = await ask({ type: 'load', file });
    if (reply.type === 'loaded') problem = reply.problem;
  } catch (e) {
    problem = (e as Error).message;
  }
  if (load !== loads) return; // another file was chosen meanwhile
  romReady = !problem;
  show('rom-status', problem ?? 'This is the right ROM. It is ready to patch.', problem ? 'error' : 'ok');
  refresh();
}

romInput.addEventListener('change', () => {
  const file = romInput.files?.[0];
  if (file) void loadRom(file);
  romInput.value = ''; // so that the same file can be chosen again
});

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
// anywhere on the page: a file dropped beside the box must not make the browser leave the page
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.add('over');
});
window.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) drop.classList.remove('over');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.remove('over');
  const file = e.dataTransfer?.files[0];
  if (file && !busy) void loadRom(file);
});

// --- patch ------------------------------------------------------------------
patchButton.addEventListener('click', async () => {
  clearResult();
  busy = true;
  romInput.disabled = true;
  $('features').inert = true;
  document.querySelectorAll<HTMLButtonElement>('.presets button').forEach((b) => (b.disabled = true));
  refresh();
  show('patch-status', 'Patching…');
  try {
    const reply = await ask({ type: 'patch', selection });
    if (reply.type === 'patched') {
      resultUrl = URL.createObjectURL(new Blob([reply.data], { type: 'application/octet-stream' }));
      download.href = resultUrl;
      download.download = OUTPUT_NAME;
      $('hash').textContent = `SHA-1: ${reply.sha1}`;
      $('result').hidden = false;
      show('patch-status', `Done. Your download is “${OUTPUT_NAME}”.`, 'ok');
      download.click();
    }
  } catch (e) {
    show('patch-status', `Patching failed: ${(e as Error).message}`, 'error');
  } finally {
    busy = false;
    romInput.disabled = false;
    $('features').inert = false;
    document.querySelectorAll<HTMLButtonElement>('.presets button').forEach((b) => (b.disabled = false));
    refresh();
  }
});

showSelection();
refresh();
