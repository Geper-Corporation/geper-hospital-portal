// What SOMA shows while an answer is on its way.
//
// - While the model is only thinking, a light word changes every few seconds
//   ("Unzipping the helix…", "Gepering…").
// - A real step (reading the patient file, searching ClinVar) is always shown
//   in plain words, exactly as the server names it: staff must know what SOMA
//   is reading. Finished steps stay listed underneath with a tick.
// - On a slow computer a short note says SOMA is still working.
// - When the answer is done, `finish()` gives "Worked for 14s · 2 lookups".

export const WORDS = [
  'Gepering', 'Unzipping the helix', 'Pairing the bases', 'Reading the codons', 'Splicing it together',
  'Transcribing', 'Folding the answer', 'Pipetting ideas', 'Spinning it down', 'Running the gel',
  'Checking the controls', 'Weighing the evidence', 'Connecting the dots', 'Cross-checking',
  'Putting it in plain words',
];
const GENERIC = new Set(['Thinking', '']);
const WORD_SECONDS = 2.6;
const SLOW_NOTES = [
  [90, 'Taking longer than usual. A long question takes time; press Stop to cancel.'],
  [20, 'Still working. The model runs on this computer.'],
];

function shuffled(list, random) {
  const copy = list.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function elapsed(seconds) {
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function summary(seconds, steps) {
  const parts = [`Worked for ${elapsed(seconds)}`];
  if (steps) parts.push(`${steps} ${steps === 1 ? 'lookup' : 'lookups'}`);
  return parts.join(' · ');
}

export function createThinking(h, { now = () => Date.now(), random = Math.random } = {}) {
  const started = now();
  let words = shuffled(WORDS, random);
  let wordIndex = 0;
  let step = null;          // the real step running now, in the server's words
  const done = [];          // real steps already finished
  let lastWordAt = started;

  const label = h('span', { class: 'thinking-word' });
  const clock = h('span', { class: 'thinking-clock' });
  const trail = h('ul', { class: 'thinking-steps', hidden: true });
  const note = h('p', { class: 'thinking-note', hidden: true });
  const el = h('div', { class: 'msg-status' }, h('div', { class: 'thinking-line' }, label, clock), trail, note);

  function show(text, playful) {
    const value = playful ? `${text}…` : text;
    if (label.textContent === value) return;
    label.textContent = value;
    label.dataset.kind = playful ? 'word' : 'step';
    label.classList.remove('swap');
    void label.offsetWidth;  // restart the fade
    label.classList.add('swap');
  }

  function drawTrail() {
    trail.replaceChildren(...done.map((text) => h('li', null, text)));
    trail.hidden = !done.length;
  }

  function tick() {
    const seconds = Math.round((now() - started) / 1000);
    clock.textContent = seconds >= 5 ? elapsed(seconds) : '';
    if (!step && (now() - lastWordAt) / 1000 >= WORD_SECONDS) {
      lastWordAt = now();
      wordIndex += 1;
      if (wordIndex >= words.length) { words = shuffled(WORDS, random); wordIndex = 0; }
      show(words[wordIndex], true);
    }
    const slow = SLOW_NOTES.find(([after]) => seconds >= after);
    note.hidden = !slow;
    if (slow) note.textContent = slow[1];
  }

  function setStatus(text) {
    text = (text || '').trim();
    if (step && step !== text) { done.push(step); drawTrail(); }
    if (GENERIC.has(text)) {
      step = null;
      lastWordAt = now();
      show(words[wordIndex], true);
    } else {
      step = text;
      show(text, false);
    }
    tick();
  }

  show(words[0], true);
  tick();
  const timer = setInterval(tick, 500);

  return {
    el,
    setStatus,
    /** Stops the clock. Returns the line shown under the finished answer. */
    finish() {
      clearInterval(timer);
      const steps = done.length + (step && step !== 'Stopping' ? 1 : 0);
      return summary(Math.max(1, Math.round((now() - started) / 1000)), steps);
    },
  };
}
