const test = require('node:test');
const assert = require('node:assert');
const L = require('../logic.js');

function run(answers) {
  const s = L.createSession(new Date('2026-12-15T00:00:00Z'));
  let out;
  for (const a of answers) out = L.handleAnswer(s, a);
  return { session: s, out };
}

test('happy path collects a complete lead', () => {
  const { session, out } = run([
    'Mera naam Ramesh Kumar hai',
    '98765 43210',
    'Dubai jana hai',
    'welder ka kaam',
    'paanch saal ka experience hai',
    'haan passport bana hua hai',
    'shaam ko 7 baje',
    'haan sahi hai'
  ]);
  assert.strictEqual(out.done, true);
  assert.strictEqual(session.lead.name, 'Ramesh Kumar');
  assert.strictEqual(session.lead.phone, '9876543210');
  assert.strictEqual(session.lead.country, 'UAE / Dubai');
  assert.strictEqual(session.lead.job, 'Construction (welder)');
  assert.strictEqual(session.lead.experience, '5 years');
  assert.strictEqual(session.lead.passport, 'Yes');
  assert.strictEqual(L.completeness(session.lead), 100);
});

test('spoken digit words become a phone number', () => {
  assert.strictEqual(
    L.extractPhone('nau aath saat chhe paanch chaar teen do ek shunya'),
    '9876543210'
  );
  assert.strictEqual(L.extractPhone('+91 98765 43210'), '9876543210');
  assert.strictEqual(L.isValidIndianMobile('9876543210'), true);
  assert.strictEqual(L.isValidIndianMobile('1234567890'), false);
});

test('bad phone retries once, then flags instead of looping forever', () => {
  const s = L.createSession();
  L.handleAnswer(s, 'Ramesh');
  const r1 = L.handleAnswer(s, '12345');
  assert.match(r1.reply, /10 digit/);
  const r2 = L.handleAnswer(s, '999');
  assert.strictEqual(s.step, 'country');
  assert.ok(s.lead.incompleteFields.includes('phone'));
  assert.strictEqual(s.lead.humanCallbackNeeded, true);
  assert.ok(r2.reply.length > 0);
});

test('salary question triggers guardrail and does not advance the flow', () => {
  const s = L.createSession();
  L.handleAnswer(s, 'Ramesh Kumar');
  const before = s.step;
  const r = L.handleAnswer(s, 'salary kitna milega, visa pakka hai kya?');
  assert.strictEqual(r.guardrail, true);
  assert.strictEqual(s.step, before);
  assert.strictEqual(s.lead.humanCallbackNeeded, true);
  assert.strictEqual(s.lead.sensitiveQuestions.length, 1);
  assert.match(r.reply, /callback/);
});

test('fresher and no-passport answers are understood', () => {
  assert.strictEqual(L.extractExperience('main freshar hoon, experience nahi hai'), 'Fresher (no experience)');
  assert.strictEqual(L.extractPassport('nahi, passport nahi bana'), 'No');
  assert.strictEqual(L.extractPassport('apply kiya hai, process mein hai'), 'Applied / in process');
});

test('whatsapp summary carries the human-callback flag', () => {
  const { session } = run([
    'Ramesh Kumar', '9876543210', 'Qatar', 'driver', 'do saal', 'haan', 'subah 10 baje', 'haan'
  ]);
  const text = L.whatsappSummary(session.lead);
  assert.match(text, /Qatar/);
  assert.match(text, /Driver \/ Delivery \(driver\)/);
  assert.doesNotMatch(text, /Human callback needed/);
});

test('business name is configurable for any consultancy', () => {
  const s = L.createSession(null, 'Sharma Overseas');
  assert.match(L.promptFor(s), /Sharma Overseas ki enquiry line/);
  const generic = L.createSession();
  assert.match(L.promptFor(generic), /overseas job enquiry line/);
});

test('callback time is normalized', () => {
  assert.strictEqual(L.normalizeCallback('shaam ko 7 baje'), '7:00 PM (evening)');
  assert.strictEqual(L.normalizeCallback('subah 10 baje'), '10:00 AM (morning)');
});
