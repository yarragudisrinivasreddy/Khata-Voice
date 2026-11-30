import test from "node:test";
import assert from "node:assert/strict";
import { Ledger, MemoryStorage, formatINR } from "../public/js/ledger.js";

test("record, balance and Indian formatting", () => {
  const l = new Ledger(new MemoryStorage());
  l.record("Ramesh", "credit", 250);
  l.record("ramesh", "credit", 100);
  l.record("Ramesh", "payment", 50);
  assert.equal(l.balance("Ramesh"), 300);
  assert.equal(l.names().length, 1, "names are case-insensitive");
  assert.equal(formatINR(125000), "₹1,25,000");
  assert.equal(formatINR(1250), "₹1,250");
});

test("validation rejects bad amounts and types", () => {
  const l = new Ledger(new MemoryStorage());
  assert.throws(() => l.record("A", "credit", 0));
  assert.throws(() => l.record("A", "credit", -5));
  assert.throws(() => l.record("A", "credit", NaN));
  assert.throws(() => l.record("A", "credit", 1e9));
  assert.throws(() => l.record("A", "refund", 10));
  assert.throws(() => l.addCustomer("   "));
});

test("undo removes the most recent entry across customers", () => {
  const l = new Ledger(new MemoryStorage());
  l.record("A", "credit", 10);
  l.record("B", "credit", 20);
  const u = l.undoLast();
  assert.equal(u.name, "B");
  assert.equal(l.balance("B"), 0);
  assert.equal(l.balance("A"), 10);
  l.undoLast();
  assert.equal(l.undoLast(), null);
});

test("today's summary only counts entries since local midnight", () => {
  let now = new Date(2026, 10, 29, 15, 0, 0).getTime();
  const l = new Ledger(new MemoryStorage(), () => now);
  l.record("A", "credit", 100);
  now += 1000;
  l.record("A", "payment", 40);
  const day = now;
  now += 86_400_000;
  l.record("A", "credit", 7);
  assert.deepEqual(l.summary(day), { credit: 100, payment: 40, count: 2 });
  assert.deepEqual(l.summary(now), { credit: 7, payment: 0, count: 1 });
});

test("data survives a reload through the storage adapter", () => {
  const store = new MemoryStorage();
  const a = new Ledger(store);
  a.record("Ramesh", "credit", 250);
  const b = new Ledger(store);
  assert.equal(b.balance("Ramesh"), 250);
  b.record("Ramesh", "credit", 1);
  assert.equal(new Ledger(store).recent(1)[0].id, 2, "ids keep counting after reload");
});

test("demo data seeds once and reset does not reseed", () => {
  const store = new MemoryStorage();
  const l = new Ledger(store);
  assert.equal(l.seedDemo(), true);
  assert.equal(l.seedDemo(), false);
  assert.equal(l.balance("Ramesh"), 350);
  assert.equal(l.balance("Lakshmi"), 0);
  l.reset();
  assert.equal(new Ledger(store).seedDemo(), false);
  assert.equal(new Ledger(store).names().length, 0);
  assert.equal(l.seedDemo(true), true, "forced demo load works after reset");
});

test("list sorts by amount owed", () => {
  const l = new Ledger(new MemoryStorage());
  l.seedDemo();
  assert.equal(l.list()[0].name, "Rakesh");
});
