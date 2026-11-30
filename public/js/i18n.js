// Spoken and on-screen replies in English, Hindi and Telugu. Amounts are passed in as ready-made strings.

export const LANGS = {
  "te-IN": { code: "te", label: "Telugu" },
  "hi-IN": { code: "hi", label: "Hindi" },
  "en-IN": { code: "en", label: "English" },
};

export function langCode(tag) {
  return (LANGS[tag] || LANGS["en-IN"]).code;
}

const typeWord = {
  en: { credit: "credit", payment: "payment" },
  hi: { credit: "उधार", payment: "जमा" },
  te: { credit: "బాకీ", payment: "జమ" },
};

const M = {
  en: {
    confirm: (n, a, t) => `${n}, ${a} ${typeWord.en[t]}. Correct?`,
    confirmNew: (n, a, t) => `New customer ${n}, ${a} ${typeWord.en[t]}. Correct?`,
    large: (n, a) => `That is a large amount: ${a} for ${n}. Please confirm again.`,
    pick: (c) => `Which customer: ${c}?`,
    needAmount: (n) => `How much for ${n}?`,
    needName: () => "Which customer?",
    saved: (n, bal, t) => (t === "credit" ? `Saved. ${n} now owes ${bal}.` : `Saved. ${n} now owes ${bal}.`),
    clear: (n) => `Saved. ${n} has nothing pending.`,
    advance: (n, a) => `Saved. ${n} has paid ${a} in advance.`,
    balance: (n, bal) => `${n} owes ${bal}.`,
    balanceZero: (n) => `${n} has nothing pending.`,
    unknownCustomer: (n) => `I do not have a customer called ${n}.`,
    summary: (c, p, k) => (k ? `Today: ${c} credit given and ${p} received, in ${k} entries.` : "No entries today yet."),
    undone: (n, a) => `Removed the last entry: ${n}, ${a}.`,
    nothingToUndo: () => "There is nothing to undo.",
    cancelled: () => "Cancelled.",
    notUnderstood: () => "Sorry, I did not catch that. Try: Ramesh, 250, credit.",
    noisy: () => "It is too loud or unclear. Try silent mode: mouth the words.",
  },
  hi: {
    confirm: (n, a, t) => `${n}, ${a} ${typeWord.hi[t]}. सही है?`,
    confirmNew: (n, a, t) => `नया ग्राहक ${n}, ${a} ${typeWord.hi[t]}. सही है?`,
    large: (n, a) => `यह बड़ी रकम है: ${n} के लिए ${a}. कृपया फिर से पुष्टि करें।`,
    pick: (c) => `कौन सा ग्राहक: ${c}?`,
    needAmount: (n) => `${n} के लिए कितना?`,
    needName: () => "कौन सा ग्राहक?",
    saved: (n, bal) => `सेव हो गया। ${n} का ${bal} बाकी है।`,
    clear: (n) => `सेव हो गया। ${n} का कुछ बाकी नहीं है।`,
    advance: (n, a) => `सेव हो गया। ${n} ने ${a} एडवांस दिए हैं।`,
    balance: (n, bal) => `${n} का ${bal} बाकी है।`,
    balanceZero: (n) => `${n} का कुछ बाकी नहीं है।`,
    unknownCustomer: (n) => `${n} नाम का कोई ग्राहक नहीं है।`,
    summary: (c, p, k) => (k ? `आज ${c} उधार दिया और ${p} मिले, ${k} एंट्री।` : "आज अभी तक कोई एंट्री नहीं।"),
    undone: (n, a) => `आखिरी एंट्री हटाई: ${n}, ${a}।`,
    nothingToUndo: () => "हटाने के लिए कुछ नहीं है।",
    cancelled: () => "रद्द किया।",
    notUnderstood: () => "माफ़ कीजिए, समझ नहीं आया। बोलिए: रमेश, 250, उधार।",
    noisy: () => "शोर ज़्यादा है। साइलेंट मोड में होंठ हिलाकर बोलिए।",
  },
  te: {
    confirm: (n, a, t) => `${n}, ${a} ${typeWord.te[t]}. సరైనదేనా?`,
    confirmNew: (n, a, t) => `కొత్త కస్టమర్ ${n}, ${a} ${typeWord.te[t]}. సరైనదేనా?`,
    large: (n, a) => `ఇది పెద్ద మొత్తం: ${n} కి ${a}. దయచేసి మళ్లీ నిర్ధారించండి.`,
    pick: (c) => `ఏ కస్టమర్: ${c}?`,
    needAmount: (n) => `${n} కి ఎంత?`,
    needName: () => "ఏ కస్టమర్?",
    saved: (n, bal) => `సేవ్ అయింది. ${n} కి ${bal} బాకీ ఉంది.`,
    clear: (n) => `సేవ్ అయింది. ${n} కి బాకీ లేదు.`,
    advance: (n, a) => `సేవ్ అయింది. ${n} ${a} ముందే ఇచ్చారు.`,
    balance: (n, bal) => `${n} కి ${bal} బాకీ ఉంది.`,
    balanceZero: (n) => `${n} కి బాకీ లేదు.`,
    unknownCustomer: (n) => `${n} అనే కస్టమర్ లేరు.`,
    summary: (c, p, k) => (k ? `ఈ రోజు ${c} బాకీ ఇచ్చారు, ${p} వచ్చాయి, ${k} ఎంట్రీలు.` : "ఈ రోజు ఇంకా ఎంట్రీలు లేవు."),
    undone: (n, a) => `చివరి ఎంట్రీ తీసేశాను: ${n}, ${a}.`,
    nothingToUndo: () => "తీసేయడానికి ఏమీ లేదు.",
    cancelled: () => "రద్దు చేశాను.",
    notUnderstood: () => "క్షమించండి, అర్థం కాలేదు. ఇలా చెప్పండి: రమేష్, 250, బాకీ.",
    noisy: () => "శబ్దం ఎక్కువగా ఉంది. సైలెంట్ మోడ్‌లో పెదవులు కదిలించండి.",
  },
};

/** Look up a reply function for a language code (en, hi, te). Falls back to English. */
export function say(code, key, ...args) {
  const table = M[code] || M.en;
  const fn = table[key] || M.en[key];
  return fn(...args);
}
