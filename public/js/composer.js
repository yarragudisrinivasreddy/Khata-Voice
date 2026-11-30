// Builds a ledger command from silently mouthed words, one word at a time.
// Grammar:  <customer name> <digit> <digit> ... <add | paid>      -> entry
//           <customer name> <total>                              -> balance question

export const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
export const COMMANDS = ["add", "paid", "total", "yes", "no"];
export const MAX_DIGITS = 6;

export class Composer {
  constructor(customerNames = []) {
    this.names = customerNames;
    this.reset();
  }

  reset() { this.name = null; this.digits = ""; this.type = null; }

  setNames(names) { this.names = names; }

  /** Feed one recognised word. Returns {kind:"partial"} | {kind:"entry",...} | {kind:"balance",...} | {kind:"ignored"}. */
  push(word) {
    if (this.names.includes(word)) { this.name = word; return { kind: "partial" }; }
    if (DIGITS.includes(word)) {
      if (this.digits.length >= MAX_DIGITS) return { kind: "ignored", reason: "too many digits" };
      this.digits += word;
      return { kind: "partial" };
    }
    if (word === "total") {
      if (!this.name) return { kind: "ignored", reason: "say the customer first" };
      const r = { kind: "balance", name: this.name };
      this.reset();
      return r;
    }
    if (word === "add" || word === "paid") {
      const amount = Number(this.digits);
      if (!this.name) return { kind: "ignored", reason: "say the customer first" };
      if (!this.digits || !(amount > 0)) return { kind: "ignored", reason: "say the amount first" };
      const r = { kind: "entry", name: this.name, amount, type: word === "add" ? "credit" : "payment" };
      this.reset();
      return r;
    }
    return { kind: "ignored", reason: "not part of an entry" };
  }

  backspace() {
    if (this.digits) this.digits = this.digits.slice(0, -1);
    else if (this.type) this.type = null;
    else this.name = null;
  }

  /** Text for the screen, for example: "Ramesh · ₹25_" */
  preview() {
    const parts = [];
    parts.push(this.name || "customer?");
    parts.push(this.digits ? `₹${this.digits}…` : "amount?");
    return parts.join(" · ");
  }
}
