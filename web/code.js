// Code tab: Arduino sketch editor with syntax highlighting, verify & upload through arduino-cli.
import { S, bus, commit, api } from './state.js';
import { getDef } from '/core/library.js';
import { esc } from '/core/util.js';
import { ICON } from './icons.js';

export const BOARDS = [
  ['arduino:avr:uno', 'Arduino Uno'],
  ['arduino:avr:nano:cpu=atmega328', 'Arduino Nano'],
  ['arduino:avr:nano:cpu=atmega328old', 'Arduino Nano (old bootloader)'],
  ['arduino:avr:mega', 'Arduino Mega 2560'],
  ['arduino:avr:leonardo', 'Arduino Leonardo'],
  ['esp32:esp32:esp32', 'ESP32 Dev Module'],
  ['esp8266:esp8266:nodemcuv2', 'ESP8266 NodeMCU'],
  ['rp2040:rp2040:rpipico', 'Raspberry Pi Pico'],
];

const KW = /\b(void|int|long|float|double|char|bool|boolean|byte|unsigned|const|static|return|if|else|for|while|do|switch|case|break|continue|default|true|false|HIGH|LOW|INPUT|OUTPUT|INPUT_PULLUP|LED_BUILTIN|struct|class|new|delete|uint8_t|uint16_t|uint32_t|int8_t|int16_t|int32_t|String|auto|sizeof|volatile)\b/g;
function highlight(src) {
  let out = '';
  const re = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(^\s*#\w+[^\n]*)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)/gm;
  let last = 0, m;
  while ((m = re.exec(src))) {
    out += esc(src.slice(last, m.index));
    const t = esc(m[0]);
    if (m[1]) out += `<span class="cm">${t}</span>`;
    else if (m[2]) out += `<span class="st">${t}</span>`;
    else if (m[3]) out += `<span class="pp">${t}</span>`;
    else if (m[4]) out += `<span class="nu">${t}</span>`;
    else if (m[5]) out += KW.test(m[5]) ? `<span class="kw">${t}</span>` : `<span class="fn">${t}</span>`;
    else out += (m[6].match(KW) ? `<span class="${/^(HIGH|LOW|INPUT|OUTPUT|INPUT_PULLUP|LED_BUILTIN|true|false)$/.test(m[6]) ? 'nu' : /^(void|int|long|float|double|char|bool|boolean|byte|unsigned|uint\w+|int\d+_t|String|auto)$/.test(m[6]) ? 'ty' : 'kw'}">${t}</span>` : t);
    KW.lastIndex = 0;
    last = m.index + m[0].length;
  }
  return out + esc(src.slice(last)) + '\n';
}

export class CodeView {
  constructor(root) {
    this.root = root;
    this.timer = null;
    this.dirty = false;
    root.innerHTML = `<div class="code-bar">
        <span class="lbl">Board</span><select id="cBoard">${BOARDS.map(([f, n]) => `<option value="${f}">${n}</option>`).join('')}</select>
        <span class="lbl">Port</span><select id="cPort"><option value="">— no board found —</option></select>
        <button class="btn small" id="cRefresh" title="Look for connected boards">↻</button>
        <span class="tb-spacer" style="flex:1"></span>
        <button class="btn" id="cVerify">${ICON.verify} Verify</button>
        <button class="btn primary" id="cUpload">${ICON.upload} Upload</button>
        <a class="btn" id="cDownload" title="Download .ino">${ICON.export}</a>
      </div>
      <div class="editor" id="cEditor"><div class="gutter" id="cGutter"></div><pre id="cPre"></pre><textarea id="cText" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea></div>
      <div class="console" id="cConsole">Write your sketch above. “Verify” compiles it, “Upload” sends it to the board on the selected port (uses arduino-cli).</div>`;
    this.ta = root.querySelector('#cText');
    this.pre = root.querySelector('#cPre');
    this.gutter = root.querySelector('#cGutter');
    this.console = root.querySelector('#cConsole');
    this.board = root.querySelector('#cBoard');
    this.port = root.querySelector('#cPort');
    this.ta.addEventListener('input', () => { this.paint(); this.dirty = true; clearTimeout(this.timer); this.timer = setTimeout(() => this.save(), 700); });
    this.ta.addEventListener('keydown', e => {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); }
      if (e.key === 'Enter') {
        const s = this.ta.value.slice(0, this.ta.selectionStart);
        const indent = (s.split('\n').pop().match(/^\s*/) || [''])[0] + (/\{\s*$/.test(s) ? '  ' : '');
        e.preventDefault(); document.execCommand('insertText', false, '\n' + indent);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); this.save(); }
    });
    this.ta.addEventListener('blur', () => this.save());
    this.board.addEventListener('change', () => commit([{ op: 'setCode', fqbn: this.board.value }], 'Choose board'));
    root.querySelector('#cRefresh').addEventListener('click', () => this.refreshPorts());
    root.querySelector('#cVerify').addEventListener('click', () => this.build(false));
    root.querySelector('#cUpload').addEventListener('click', () => this.build(true));
  }

  save() {
    clearTimeout(this.timer);
    if (!this.dirty || !S.doc) return;
    this.dirty = false;
    if (this.ta.value !== S.doc.code.text) commit([{ op: 'setCode', text: this.ta.value }], 'Edit code');
  }

  paint() {
    const v = this.ta.value;
    this.pre.innerHTML = highlight(v);
    const n = v.split('\n').length;
    this.gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
    this.ta.style.height = this.pre.scrollHeight + 'px';
    this.ta.style.width = Math.max(this.pre.scrollWidth, this.root.clientWidth - 44) + 'px';
  }

  sync() {
    if (!S.doc) return;
    if (document.activeElement !== this.ta && !this.dirty && this.ta.value !== S.doc.code.text) { this.ta.value = S.doc.code.text; this.paint(); }
    const fqbn = S.doc.code.fqbn || guessBoard();
    if (![...this.board.options].some(o => o.value === fqbn)) this.board.insertAdjacentHTML('beforeend', `<option value="${esc(fqbn)}">${esc(fqbn)}</option>`);
    this.board.value = fqbn;
    this.root.querySelector('#cDownload').href = `/api/projects/${encodeURIComponent(S.id)}/export/sketch.ino`;
  }

  show() { this.sync(); this.paint(); this.refreshPorts(); setTimeout(() => this.ta.focus(), 50); }

  async refreshPorts() {
    try {
      const r = await api('arduino/ports');
      this.port.innerHTML = r.ports.length ? r.ports.map(p => `<option value="${esc(p.address)}">${esc(p.label)}${p.board ? ' — ' + esc(p.board) : ''}</option>`).join('') : `<option value="">${r.cli ? '— no board found (plug one in, then ↻) —' : '— arduino-cli not installed —'}</option>`;
      const match = r.ports.find(p => p.fqbn);
      if (match && !S.doc.code.fqbn) this.board.value = match.fqbn;
    } catch { /* offline */ }
  }

  async build(upload) {
    this.save();
    this.console.innerHTML = `<span>${upload ? 'Compiling and uploading' : 'Compiling'} for ${esc(this.board.options[this.board.selectedIndex]?.text || this.board.value)}…</span>`;
    try {
      const r = await api(`projects/${encodeURIComponent(S.id)}/${upload ? 'upload' : 'compile'}`, { body: { fqbn: this.board.value, port: this.port.value } });
      this.console.innerHTML = `<span class="${r.ok ? 'ok' : 'err'}">${r.ok ? (upload ? '✓ Uploaded!' : '✓ Compiled successfully.') : '✕ Failed'}</span>\n${esc(r.output)}`;
    } catch (e) { this.console.innerHTML = `<span class="err">✕ ${esc(e.message)}</span>`; }
    this.console.scrollTop = 1e9;
  }
}

function guessBoard() {
  for (const p of Object.values(S.doc.parts)) { const b = getDef(p.type)?.board; if (b?.fqbn) return b.fqbn; }
  return 'arduino:avr:uno';
}
