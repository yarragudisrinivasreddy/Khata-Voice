import test from "node:test";
import assert from "node:assert/strict";
import { parseUtterance, classifyReply, matchCustomer, parseAmount, pickIndex, detectScript } from "../public/js/parser.js";

const P = (t) => parseUtterance(t);

test("credit entry in Hinglish", () => {
  const p = P("Ramesh ki 250 baki");
  assert.equal(p.intent, "credit");
  assert.equal(p.name, "Ramesh");
  assert.equal(p.amount, 250);
});

test("payment entries in Telugu and Hindi phrasing", () => {
  assert.deepEqual([P("Ramesh 100 icchadu").intent, P("Ramesh 100 icchadu").amount], ["payment", 100]);
  const p = P("Ramesh ne 100 diye");
  assert.equal(p.intent, "payment");
  assert.equal(p.name, "Ramesh");
});

test("balance question", () => {
  const p = P("Ramesh ki entha baki undi?");
  assert.equal(p.intent, "balance");
  assert.equal(p.name, "Ramesh");
  assert.equal(p.amount, null);
});

test("daily summary has no name", () => {
  assert.equal(P("Aaj entha udhaar ichanu?").intent, "summary");
  assert.equal(P("what is today's summary").intent, "summary");
});

test("undo", () => {
  assert.equal(P("undo").intent, "undo");
  assert.equal(P("radd karo").intent, "undo");
});

test("Telugu and Devanagari script input", () => {
  const te = P("రమేష్ కి 250 బాకీ");
  assert.equal(te.intent, "credit");
  assert.equal(te.amount, 250);
  assert.equal(te.lang, "te");
  const hi = P("रमेश का 300 उधार");
  assert.equal(hi.intent, "credit");
  assert.equal(hi.amount, 300);
  assert.equal(hi.lang, "hi");
  assert.equal(detectScript("hello"), "en");
});

test("native digits and Indian number formatting", () => {
  assert.equal(parseAmount("రమేష్ ౨౫౦"), 250);
  assert.equal(parseAmount("Ramesh 1,25,000 baki"), 125000);
  assert.equal(parseAmount("₹250"), 250);
});

test("number words in three languages", () => {
  assert.equal(parseAmount("two fifty"), 250);
  assert.equal(parseAmount("do sau pachaas"), 250);
  assert.equal(parseAmount("dhai sau"), 250);
  assert.equal(parseAmount("rendu vandala yabhai"), 250);
  assert.equal(parseAmount("five hundred"), 500);
  assert.equal(parseAmount("ek hazaar"), 1000);
  assert.equal(parseAmount("twenty five"), 25);
  assert.equal(parseAmount("2 sau"), 200);
  assert.equal(parseAmount("no numbers here"), null);
});

test("amount with a name made of number-like text still finds the digits first", () => {
  assert.equal(P("Lakshmi 80 baki").amount, 80);
});

test("yes / no replies", () => {
  for (const t of ["yes", "haan", "avunu", "అవును", "हाँ", "ok"]) assert.equal(classifyReply(t), "yes", t);
  for (const t of ["no", "nahi", "kaadu", "వద్దు", "नहीं", "cancel"]) assert.equal(classifyReply(t), "no", t);
  assert.equal(classifyReply("Ramesh 250"), null);
  assert.equal(classifyReply("yes no"), null);
});

test("pickIndex reads spoken choices", () => {
  assert.equal(pickIndex("one"), 1);
  assert.equal(pickIndex("2"), 2);
  assert.equal(pickIndex("rendu"), 2);
  assert.equal(pickIndex("hello"), null);
});

test("customer matching: exact, fuzzy, ambiguous, new", () => {
  const names = ["Ramesh", "Rakesh", "Lakshmi", "Suresh"];
  assert.deepEqual(matchCustomer("Ramesh", names), { status: "match", name: "Ramesh" });
  assert.deepEqual(matchCustomer("Rames", names), { status: "match", name: "Ramesh" });
  const amb = matchCustomer("Rajesh", names);
  assert.equal(amb.status, "ambiguous");
  assert.ok(amb.options.includes("Ramesh") && amb.options.includes("Rakesh"));
  assert.equal(matchCustomer("Venkata", names).status, "new");
  assert.equal(matchCustomer(null, names).status, "none");
});

test("empty and junk input never throws", () => {
  assert.equal(P("").intent, "unknown");
  assert.equal(P(null).intent, "unknown");
  assert.equal(P("???").intent, "unknown");
});
