// The page's own view of what a person can choose, for `host/element.js`: the same choices as the menu
// in a headset, made of ordinary form controls. It is fetched the first time someone asks for it.
import * as abi from './abi.js';
import { settings } from './settings.js';

const STYLE = `
dialog {
  box-sizing: border-box; width: min(440px, calc(100vw - 24px)); max-height: calc(100dvh - 24px); overflow: auto; padding: 24px 28px;
  border: 0; border-radius: 28px; color: #f3e6da; font: 500 17px/1.4 var(--bxr-font, system-ui, sans-serif); color-scheme: dark;
  background: linear-gradient(168deg, rgb(255 214 206 / 0.2), rgb(255 214 206 / 0.05) 22%, transparent 23%) no-repeat, #2b0309;
  box-shadow: inset 0 1px 0 rgb(255 200 190 / 0.4), inset 0 -10px 30px rgb(0 0 0 / 0.45), 0 24px 70px rgb(0 0 0 / 0.6);
}
dialog::backdrop { background: rgb(22 0 2 / 0.55); }
dialog[open] { animation: rise 0.25s cubic-bezier(0.2, 0.9, 0.3, 1.15); }
@keyframes rise { from { opacity: 0; translate: 0 14px; scale: 0.97; } }
h2 { margin: 0 0 14px; font-size: 28px; line-height: 1.1; }
h2:focus { outline: none; }
fieldset { border: 0; margin: 0 0 14px; padding: 0; }
legend, .row > :first-child { padding: 0; margin: 0 0 8px; color: #dfb9ad; font-size: 15px; }
.set { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
.set label { position: relative; display: grid; place-items: center; min-height: 48px; border-radius: 18px; cursor: pointer; text-align: center; }
.set input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.set label { background: linear-gradient(rgb(255 190 180 / 0.34), rgb(255 190 180 / 0.04) 38%, transparent 40%), #7d0610; box-shadow: inset 0 0 0 1px rgb(255 120 110 / 0.22); }
.set label:hover { filter: brightness(1.18); }
.set label:has(:checked) { background: linear-gradient(rgb(255 225 215 / 0.55), rgb(255 200 190 / 0.1) 38%, transparent 40%), #d3121f; font-weight: 700; color: #fff; }
label:has(:focus-visible), input[type='range']:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
.row { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0 12px; min-height: 44px; }
.row > :first-child { margin: 0; color: inherit; font-size: inherit; }
input[type='range'] {
  appearance: none; width: 100%; height: 40px; margin: -6px 0 0; grid-column: 1 / -1; cursor: pointer; border-radius: 20px;
  background: linear-gradient(#d3121f, #d3121f) 0 50% / calc(14px + (100% - 28px) * var(--at, 0)) 10px no-repeat, linear-gradient(#120002, #120002) 0 50% / 100% 10px no-repeat;
}
::-webkit-slider-thumb { appearance: none; width: 28px; height: 28px; border-radius: 50%; background: radial-gradient(circle at 38% 30%, #ffc9c2 0 14%, #e3202c 34%, #a80c18); }
::-moz-range-thumb { width: 28px; height: 28px; border: 0; border-radius: 50%; background: radial-gradient(circle at 38% 30%, #ffc9c2 0 14%, #e3202c 34%, #a80c18); }
input[type='checkbox'] { width: 28px; height: 28px; margin: 0; accent-color: #d3121f; cursor: pointer; }
output { color: #dfb9ad; font-variant-numeric: tabular-nums; }
p { margin: 8px 0 0; color: #dfb9ad; font-size: 15px; text-wrap: pretty; }
.end { display: flex; justify-content: space-between; gap: 12px; margin-top: 16px; }
.end button { font: inherit; font-weight: 700; min-height: 48px; padding: 0 22px; border: 0; border-radius: 18px; cursor: pointer; background: transparent; color: #f3e6da; box-shadow: inset 0 0 0 1px rgb(243 230 218 / 0.35); }
.end button.main { background: linear-gradient(rgb(255 225 215 / 0.5), transparent 42%), #d3121f; color: #fff; box-shadow: none; }
.end button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { dialog[open] { animation: none; } }
`;

/** `options` in the order of their values, or as pairs of a label and its value. */
const set = (choice, name, options) => `<fieldset><legend>${name}</legend><div class="set">${options.map((o, i) => (Array.isArray(o) ? o : [o, i])).map(([label, value]) => `<label><input type="radio" name="c${choice}" data-choice="${choice}" value="${value}"><span>${label}</span></label>`).join('')}</div></fieldset>`;
const tick = (choice, name) => `<label class="row"><span>${name}</span><input type="checkbox" data-choice="${choice}"></label>`;
// An <output> inside the <label> would take the label for itself.
const slide = (choice, name, low, high, step) => `<div class="row"><label for="c${choice}">${name}</label><output for="c${choice}" data-of="${choice}"></output><input type="range" id="c${choice}" data-choice="${choice}" min="${low}" max="${high}" step="${step}"></div>`;

const MARKUP = `
<form method="dialog">
  <h2 tabindex="-1" autofocus>Settings</h2>
  ${set(abi.CHOICE_QUALITY, 'Picture', ['Auto', 'Smooth', 'Balanced', 'Sharp'])}
  ${slide(abi.CHOICE_VOLUME, 'Volume', 0, 1, 0.05)}
  ${set(abi.CHOICE_MOVEMENT, 'Moving in a headset', ['Both', 'Walk', 'Teleport'])}
  ${set(abi.CHOICE_TURNING, 'Turning', [['Smooth', 2], ['30° steps', 0], ['45° steps', 1]])}
  ${slide(abi.CHOICE_WALK_SPEED, 'Walking speed', 0.8, 4, 0.2)}
  ${tick(abi.CHOICE_DARKEN, 'Darken the edges while walking')}
  ${tick(abi.CHOICE_RUN_BY_HAND, 'Swing your arms to run')}
  <p>These are kept on this device, for every world here. In a headset, turn your left wrist to your face to find them again.</p>
  <div class="end"><button type="button" class="reset">Start afresh</button><button class="main">Done</button></div>
</form>`;

const says = { [abi.CHOICE_VOLUME]: (v) => `${Math.round(v * 100)}%`, [abi.CHOICE_WALK_SPEED]: (v) => `${v.toFixed(1)} m/s` };

let sheet = null;

/** Puts the dialog in a shadow root, closed. Open it with `showModal()`. */
export function createChoices(root) {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
  }
  const holder = document.createElement('div');
  const inner = holder.attachShadow({ mode: 'open' });
  inner.adoptedStyleSheets = [sheet];
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Settings');
  dialog.innerHTML = MARKUP;
  inner.append(dialog);
  root.append(holder);

  const show = () => {
    for (const input of dialog.querySelectorAll('[data-choice]')) {
      const value = settings.values[input.dataset.choice];
      if (input.type === 'radio') input.checked = Number(input.value) === value;
      else if (input.type === 'checkbox') input.checked = value !== 0;
      else {
        input.value = value;
        input.style.setProperty('--at', (value - input.min) / (input.max - input.min));
      }
    }
    for (const output of dialog.querySelectorAll('[data-of]')) output.textContent = says[output.dataset.of](settings.values[output.dataset.of]);
  };
  dialog.addEventListener('input', ({ target }) => {
    settings.choose(Number(target.dataset.choice), target.type === 'checkbox' ? Number(target.checked) : Number(target.value));
  });
  dialog.querySelector('.reset').onclick = () => settings.reset();
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  // What is typed and dragged here isn't meant for the world behind it.
  for (const kind of ['keydown', 'keyup', 'pointerdown', 'wheel']) dialog.addEventListener(kind, (event) => event.stopPropagation(), { passive: true });
  settings.addEventListener('change', show);
  show();
  return dialog;
}
