import test from "node:test";
import assert from "node:assert/strict";
import { parseBill, priceLines, checkRules, propose, applyStock, reorderDrafts, receiptText, freshStock } from "../public/js/billing.js";
import { Trials, nextTarget } from "../public/js/trials.js";

test("parses itemised bills in English, Hindi and Telugu mixes", () => {
  assert.deepEqual(parseBill("Ramesh khata 2 kilo rice, 1 oil packet"), { customer: "Ramesh", lines: [{ itemId: "rice", qty: 2 }, { itemId: "oil", qty: 1 }] });
  assert.deepEqual(parseBill("Ramesh ko do kilo chawal aur ek tel").lines, [{ itemId: "rice", qty: 2 }, { itemId: "oil", qty: 1 }]);
  assert.deepEqual(parseBill("Suresh half kilo cheeni").lines, [{ itemId: "sugar", qty: 0.5 }]);
  assert.equal(parseBill("Lakshmi ki rendu kilo biyyam").lines[0].qty, 2);
  assert.equal(parseBill("Ramesh ki 250 baki"), null);
});

test("prices come from the catalogue and bad lines are refused", () => {
  assert.equal(priceLines([{ itemId: "rice", qty: 2, price: 1 }, { itemId: "oil", qty: 1 }]).total, 270);
  assert.throws(() => priceLines([{ item: "gold", qty: 1 }]), /not in catalogue/);
  assert.throws(() => priceLines([{ itemId: "rice", qty: -1 }]), /Quantity/);
  assert.throws(() => priceLines([]), /1 to 20/);
});

test("rules flag large amounts, credit limit, repeats and short stock", () => {
  const now = 1_000_000;
  const flags = checkRules({ type: "credit", amount: 6000, name: "A", balance: 0, recent: [{ name: "a", type: "credit", amount: 6000, ts: now - 1000 }] }, now);
  assert.equal(flags.length, 3);
  assert.deepEqual(checkRules({ type: "payment", amount: 100, name: "A" }), []);
  assert.match(checkRules({ type: "credit", amount: 10, name: "A", lines: [{ itemId: "oil", name: "Oil", unit: "packet", qty: 99 }], stock: freshStock() })[0], /in stock/);
});

test("propose never trusts a caller amount for bills and asks when unclear", () => {
  const ctx = { customers: [{ name: "Ramesh", balance: 350 }] };
  const p = propose({ action: "bill", customer: "ramesh", amount: 1, lines: [{ itemId: "rice", qty: 2 }] }, ctx);
  assert.equal(p.amount, 120);
  assert.equal(p.customer, "Ramesh");
  assert.equal(propose({ action: "entry", customer: null, amount: 5 }, ctx).kind, "clarify");
  assert.equal(propose({ action: "entry", customer: "Ramesh" }, ctx).kind, "clarify");
  assert.equal(propose({ action: "delete_all", customer: "Ramesh", amount: 5 }, ctx).kind, "clarify");
});

test("stock, reorder drafts and receipts", () => {
  const stock = applyStock(freshStock(), [{ itemId: "oil", qty: 5 }]);
  assert.equal(stock.oil, 7);
  const [order] = reorderDrafts(stock);
  assert.equal(order.supplier, "Lakshmi Distributors");
  assert.match(order.text, /Oil packet: 24 packet/);
  assert.equal(reorderDrafts(freshStock()).length, 0);
  assert.match(receiptText({ customer: "Ramesh", type: "credit", amount: 120, balance: 470 }), /Balance due: ₹470/);
});

test("accuracy trials report only what was measured", () => {
  const t = new Trials(null);
  assert.match(t.report(), /lips: not tested/);
  t.add("lips", "yes", "yes"); t.add("lips", "no", "yes"); t.add("lips", "no", null);
  assert.deepEqual(t.stats("lips"), { total: 3, correct: 1, wrong: 1, rejected: 1, accuracy: 33.3 });
  assert.equal(nextTarget(["yes", "no"], t.rows, "lips", () => 0), "yes");
});
