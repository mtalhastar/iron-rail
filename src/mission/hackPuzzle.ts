import { audio } from '../core/audio';

const HEX_POOL = ['7F', 'A4', '2C', '9B', 'E1', '3D', '6A', 'F0', '4E', '8C', 'B7', '19', '5D', 'C2'];
const RELAYS = [5, 4, 3, 2];
const TARGET_VOLTS = [7, 8, 9, 10, 11, 12]; // every value has guaranteed solvable subset of [5,4,3,2]

/** Interactive 3-stage CRT terminal override puzzle ("END" protocol told to John).
 *  Completed stages stay unlocked if the player aborts (Esc) to fight incoming guards. */
export class HackPuzzle {
  active = false;
  solved = false;
  onSolved?: () => void;
  onClose?: () => void;

  private stage = 0; // 0 = Hex Lock (E), 1 = Voltage Relays (N), 2 = Keyword "END" (D)
  private modal = document.getElementById('hackModal')!;
  private statusEl = document.getElementById('hackStatus')!;
  private stageBody = document.getElementById('hackBody')!;
  private threatEl = document.getElementById('hackThreat')!;
  private pills = [...document.querySelectorAll('#hackPills span')] as HTMLElement[];

  private hexGrid: string[] = [];
  private hexSeq: string[] = [];
  private hexIdx = 0;

  private targetV = 9;
  private relayOn = [false, false, false, false];

  private keywordBuf = '';

  constructor() {
    document.getElementById('hackAbort')!.addEventListener('click', e => {
      e.stopPropagation();
      this.close();
    });
    addEventListener('keydown', e => {
      if (!this.active) return;
      if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); this.close(); return; }
      if (this.stage === 2) {
        if (e.key.length === 1 && /[a-zA-Z]/.test(e.key)) {
          e.preventDefault();
          this.pressKeyLetter(e.key.toUpperCase());
        } else if (e.code === 'Backspace') {
          this.keywordBuf = this.keywordBuf.slice(0, -1);
          this.render();
        } else if (e.code === 'Enter') {
          this.submitKeyword();
        }
      }
    }, true);
    this.generate();
  }

  private generate() {
    const shuffled = [...HEX_POOL].sort(() => Math.random() - 0.5);
    this.hexGrid = shuffled.slice(0, 9);
    this.hexSeq = [...this.hexGrid].sort(() => Math.random() - 0.5).slice(0, 3);
    this.hexIdx = 0;
    this.targetV = TARGET_VOLTS[Math.floor(Math.random() * TARGET_VOLTS.length)];
    this.relayOn = [false, false, false, false];
    this.keywordBuf = '';
  }

  reset() {
    this.active = false;
    this.solved = false;
    this.stage = 0;
    this.modal.style.display = 'none';
    this.generate();
  }

  open() {
    if (this.solved || this.active) return;
    this.active = true;
    this.modal.style.display = 'flex';
    this.statusEl.textContent = 'AUTHENTICATING JOHN // OVERRIDE PROTOCOL';
    this.statusEl.className = 'hack-status';
    this.render();
  }

  close() {
    if (!this.active) return;
    this.active = false;
    this.modal.style.display = 'none';
    this.onClose?.();
  }

  setThreatText(text: string) {
    if (this.active && this.threatEl) this.threatEl.textContent = text;
  }

  private flashStatus(msg: string, bad = false) {
    this.statusEl.textContent = msg;
    this.statusEl.className = bad ? 'hack-status bad' : 'hack-status ok';
  }

  private pressHex(val: string) {
    if (this.hexSeq[this.hexIdx] === val) {
      this.hexIdx++;
      audio.tag();
      if (this.hexIdx >= this.hexSeq.length) {
        this.stage = 1;
        audio.reload('bolt');
        this.flashStatus('STAGE 1 DECRYPTED · LETTER [E] LOCKED');
      } else {
        this.flashStatus(`MATCHED ${val} (${this.hexIdx}/3)`);
      }
      this.render();
    } else {
      this.hexIdx = 0;
      audio.empty();
      this.flashStatus('CHECKSUM MISMATCH · SEQUENCE RESET', true);
      this.render();
    }
  }

  private toggleRelay(i: number) {
    this.relayOn[i] = !this.relayOn[i];
    audio.reload('in');
    const sum = RELAYS.reduce((acc, v, k) => acc + (this.relayOn[k] ? v : 0), 0);
    if (sum === this.targetV) {
      this.stage = 2;
      audio.reload('bolt');
      this.flashStatus('BUS CALIBRATED · LETTER [N] LOCKED');
    } else {
      this.flashStatus(`OUTPUT: ${sum}V / TARGET: ${this.targetV}V`);
    }
    this.render();
  }

  private pressKeyLetter(ch: string) {
    if (this.keywordBuf.length >= 3) return;
    this.keywordBuf += ch;
    audio.tag();
    this.render();
  }

  private submitKeyword() {
    if (this.keywordBuf === 'END') {
      this.solved = true;
      this.active = false;
      this.modal.style.display = 'none';
      audio.reload('bolt');
      this.onSolved?.();
    } else {
      this.keywordBuf = '';
      audio.empty();
      this.flashStatus('INVALID CODE · ENTER "END" (JOHN\'S SIGNAL)', true);
      this.render();
    }
  }

  private render() {
    const letters = ['E', 'N', 'D'];
    this.pills.forEach((p, i) => {
      p.textContent = i < this.stage ? letters[i] : i === this.stage ? '?' : '·';
      p.className = i < this.stage ? 'done' : i === this.stage ? 'cur' : '';
    });

    if (this.stage === 0) {
      const seqHtml = this.hexSeq.map((h, i) => `<b class="${i < this.hexIdx ? 'ok' : i === this.hexIdx ? 'cur' : ''}">${h}</b>`).join('<span>›</span>');
      this.stageBody.innerHTML =
        `<div class="hack-sub">STAGE 1 / 3 · SIGNAL DECRYPTION</div>` +
        `<div class="hack-hint">Match the 3 hex packets in order to unlock key <b>[E]</b></div>` +
        `<div class="hack-seq">${seqHtml}</div>` +
        `<div class="hack-grid">${this.hexGrid.map(h => `<button class="hk-cell" data-h="${h}">${h}</button>`).join('')}</div>`;
      this.stageBody.querySelectorAll('.hk-cell').forEach(btn => {
        btn.addEventListener('click', e => { e.stopPropagation(); this.pressHex((btn as HTMLElement).dataset.h!); });
      });
      return;
    }

    if (this.stage === 1) {
      const sum = RELAYS.reduce((acc, v, k) => acc + (this.relayOn[k] ? v : 0), 0);
      this.stageBody.innerHTML =
        `<div class="hack-sub">STAGE 2 / 3 · BUS RELAY CALIBRATION</div>` +
        `<div class="hack-hint">Toggle relays to match exactly <b>${this.targetV}V</b> and unlock key <b>[N]</b></div>` +
        `<div class="hack-meter"><div class="hm-val">${sum}V <span>/ ${this.targetV}V</span></div><div class="hm-bar"><i style="width:${Math.min(100, Math.round((sum / Math.max(1, this.targetV)) * 100))}%"></i></div></div>` +
        `<div class="hack-relays">${RELAYS.map((v, i) => `<button class="hk-relay${this.relayOn[i] ? ' on' : ''}" data-r="${i}"><b>R${i + 1}</b><span>+${v}V</span><small>${this.relayOn[i] ? 'ON' : 'OFF'}</small></button>`).join('')}</div>`;
      this.stageBody.querySelectorAll('.hk-relay').forEach(btn => {
        btn.addEventListener('click', e => { e.stopPropagation(); this.toggleRelay(Number((btn as HTMLElement).dataset.r)); });
      });
      return;
    }

    // Stage 2: Final termination keyword "END"
    const slots = [0, 1, 2].map(i => `<b class="${this.keywordBuf[i] ? 'filled' : ''}">${this.keywordBuf[i] ?? '_'}</b>`).join('');
    this.stageBody.innerHTML =
      `<div class="hack-sub">STAGE 3 / 3 · FINAL OVERRIDE KEYWORD</div>` +
      `<div class="hack-hint">Keys recovered: <b>E - N - [D]</b> · Enter the word told to John:</div>` +
      `<div class="hack-word">${slots}</div>` +
      `<div class="hack-keys">` +
      ['E', 'N', 'D', 'X'].map(ch => `<button class="hk-key" data-k="${ch}">${ch}</button>`).join('') +
      `<button class="hk-key clr" data-k="CLR">CLR</button>` +
      `</div>` +
      `<button class="btn hack-exec" id="hackExec">EXECUTE "END"</button>`;
    this.stageBody.querySelectorAll('.hk-key').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const k = (btn as HTMLElement).dataset.k!;
        if (k === 'CLR') { this.keywordBuf = ''; this.render(); }
        else this.pressKeyLetter(k);
      });
    });
    this.stageBody.querySelector('#hackExec')!.addEventListener('click', e => {
      e.stopPropagation();
      this.submitKeyword();
    });
  }
}
