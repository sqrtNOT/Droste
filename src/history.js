/** Undo and redo as pairs of functions, bounded by the memory they hold. */
export class History {
  constructor(limit = 400 * 1024 * 1024) {
    this.limit = limit;
    this.clear();
  }

  clear() {
    this.past = [];
    this.future = [];
  }

  push(entry) {
    this.past.push(entry);
    this.future.length = 0;
    if (this.past.length < 2) return;
    let total = this.past.reduce((n, e) => n + (e.bytes || 0), 0);
    while (total > this.limit && this.past.length > 1) total -= this.past.shift().bytes || 0;
  }

  /** Treat everything recorded while `run` executes as a single step. */
  group(run) {
    const from = this.past.length;
    const { limit } = this;
    this.limit = Infinity; // forgetting old steps halfway would move `from`
    try {
      run();
    } finally {
      this.limit = limit;
    }
    const steps = this.past.splice(from);
    if (steps.length === 0) return;
    this.push({
      bytes: steps.reduce((n, e) => n + (e.bytes || 0), 0),
      undo: () => [...steps].reverse().forEach((e) => e.undo()),
      redo: () => steps.forEach((e) => e.redo()),
    });
  }

  /** Take back one step, wherever it is by now, and forget it. */
  withdraw(entry) {
    this.past = this.past.filter((e) => e !== entry);
    entry.undo();
  }

  undo() {
    const entry = this.past.pop();
    if (!entry) return false;
    this.future.push(entry);
    entry.undo();
    return true;
  }

  redo() {
    const entry = this.future.pop();
    if (!entry) return false;
    this.past.push(entry);
    entry.redo();
    return true;
  }
}
