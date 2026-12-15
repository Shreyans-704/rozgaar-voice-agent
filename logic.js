/*
 * Rozgaar voice enquiry agent - conversation logic.
 *
 * Design choice (the important part):
 * The lead fields are collected by a deterministic state machine, not by an
 * LLM. A model is good at conversation and bad at being the source of truth
 * for a phone number. So every field below is extracted and validated by
 * code, retries are bounded, and anything the agent must never promise
 * (job, visa, salary, fees, timeline) is intercepted before it can answer.
 *
 * This file has no DOM and no network calls, so it runs in the browser
 * and under `node --test` unchanged.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AgentLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STEPS = ['name', 'phone', 'country', 'job', 'experience', 'passport', 'callback', 'confirm', 'done'];

  var PROMPTS = {
    name: null, // built from the configured business name
    phone: 'Dhanyavaad. Aapka mobile number bata dijiye, taaki hamari team aapko callback kar sake. Number dheere dheere boliye.',
    country: 'Aap kis country mein kaam karna chahte hain? Jaise Dubai, Qatar, Saudi, Kuwait, Oman ya Bahrain.',
    job: 'Aap kis type ka kaam dhoondh rahe hain? Jaise construction, driver, hotel, hospital, warehouse ya maintenance.',
    experience: 'Is kaam mein aapka kitne saal ka experience hai? Agar experience nahi hai, toh bol dijiye fresher hoon.',
    passport: 'Kya aapka passport bana hua hai? Haan ya na mein bata dijiye.',
    callback: 'Hamari team aapko kab call kare? Subah, dopahar ya shaam, aur kis time ke aas paas?',
    confirm: null, // built from the lead
    done: 'Ho gaya. Aapki details hamari team tak pahunch jayengi aur woh aapko callback karke aage ki jaankari denge. Dhanyavaad.'
  };

  var COUNTRIES = [
    ['UAE / Dubai', ['dubai', 'uae', 'abu dhabi', 'sharjah', 'emirates', 'दुबई']],
    ['Qatar', ['qatar', 'doha', 'कतर', 'क़तर']],
    ['Saudi Arabia', ['saudi', 'riyadh', 'jeddah', 'dammam', 'सऊदी']],
    ['Kuwait', ['kuwait', 'कुवैत']],
    ['Oman', ['oman', 'muscat', 'ओमान']],
    ['Bahrain', ['bahrain', 'बहरैन']],
    ['Mauritius', ['mauritius', 'मॉरीशस']],
    ['Russia / CIS', ['russia', 'रूस']]
  ];

  var JOBS = [
    ['Construction', ['construction', 'mason', 'carpenter', 'welder', 'welding', 'scaffolding', 'rigger', 'rigging', 'labour', 'labor', 'helper', 'मिस्त्री', 'वेल्डर']],
    ['Driver / Delivery', ['driver', 'driving', 'delivery', 'truck', 'ड्राइवर']],
    ['Hospitality / Hotel', ['hotel', 'hospitality', 'cook', 'chef', 'waiter', 'housekeeping', 'kitchen', 'होटल']],
    ['Healthcare', ['hospital', 'nurse', 'nursing', 'medical', 'healthcare', 'अस्पताल']],
    ['Maintenance', ['maintenance', 'electrician', 'plumber', 'mechanic', 'ac technician', 'technician', 'fitter', 'इलेक्ट्रीशियन']],
    ['Logistics / Warehouse', ['warehouse', 'logistics', 'storekeeper', 'packing', 'गोदाम']],
    ['Oil & Gas', ['oil', 'gas', 'petroleum']],
    ['Retail', ['retail', 'sales', 'shop', 'store']],
    ['IT / Office', ['computer', 'office', 'data entry', 'accountant']]
  ];

  // Words a caller might use for digits, English + Hinglish + Hindi script.
  var DIGIT_WORDS = {
    zero: '0', oh: '0', o: '0', one: '1', two: '2', three: '3', four: '4',
    five: '5', six: '6', seven: '7', eight: '8', nine: '9',
    ek: '1', do: '2', teen: '3', char: '4', chaar: '4', paanch: '5', panch: '5',
    chhe: '6', chhah: '6', saat: '7', aath: '8', nau: '9', shunya: '0',
    '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
    '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
  };

  var SENSITIVE = [
    'salary', 'tankhwah', 'tankha', 'pay kitna', 'kitna milega', 'package',
    'visa pakka', 'visa guarantee', 'guarantee', 'pakka milega', 'job pakki',
    'fees', 'fee kitni', 'paisa kitna', 'charges', 'cost kitna',
    'kitne din', 'kab bhejoge', 'kab jaunga', 'kab jayenge', 'process kitna time',
    'वेतन', 'तनख्वाह', 'फीस', 'गारंटी'
  ];

  function normalize(text) {
    return String(text || '').toLowerCase().replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function extractPhone(text) {
    var raw = String(text || '');
    var digits = '';
    // Spoken digit words first, in order, mixed with literal digits.
    var tokens = normalize(raw).split(' ');
    tokens.forEach(function (tok) {
      if (/^\d+$/.test(tok)) digits += tok;
      else if (DIGIT_WORDS[tok]) digits += DIGIT_WORDS[tok];
      else {
        // e.g. "98765" glued to a word, or Devanagari digits inside a token
        var inner = tok.replace(/[^\d०-९]/g, '');
        if (inner) {
          inner.split('').forEach(function (ch) { digits += DIGIT_WORDS[ch] || ch; });
        }
      }
    });
    if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
    return digits;
  }

  function isValidIndianMobile(digits) {
    return /^[6-9]\d{9}$/.test(digits || '');
  }

  function matchList(text, list) {
    var t = ' ' + normalize(text) + ' ';
    for (var i = 0; i < list.length; i++) {
      var aliases = list[i][1];
      for (var j = 0; j < aliases.length; j++) {
        if (t.indexOf(aliases[j]) !== -1) return list[i][0];
      }
    }
    return null;
  }

  function extractExperience(text) {
    var t = normalize(text);
    if (/(fresh|no experience|experience nahi|nahi hai|zero|0)/.test(t) && !/\d/.test(t)) {
      return 'Fresher (no experience)';
    }
    var m = t.match(/(\d+)\s*(saal|sal|year|years|yr)/) || t.match(/^(\d+)$/);
    if (m) return m[1] + ' years';
    var words = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    for (var w in words) {
      if (new RegExp('\\b' + w + '\\b\\s*(saal|sal|year)').test(t)) return words[w] + ' years';
    }
    return null;
  }

  function extractPassport(text) {
    var t = normalize(text);
    if (/(nahi|nahin|no|not|bana nahi|apply kiya|process)/.test(t)) {
      if (/apply|process/.test(t)) return 'Applied / in process';
      return 'No';
    }
    if (/(haan|han|yes|hai|bana hua|ready)/.test(t)) return 'Yes';
    return null;
  }

  function normalizeCallback(text) {
    var t = normalize(text);
    var m = t.match(/(\d{1,2})(?::(\d{2}))?\s*(baje|pm|am)?/);
    var part = /shaam|sham|evening/.test(t) ? 'evening'
      : /subah|morning/.test(t) ? 'morning'
      : /dopahar|afternoon/.test(t) ? 'afternoon'
      : /raat|night/.test(t) ? 'night' : '';
    if (!m) return text;
    var hour = parseInt(m[1], 10);
    var min = m[2] || '00';
    var suffix = '';
    if (/pm/.test(t) || ((part === 'evening' || part === 'night') && hour < 12)) suffix = 'PM';
    else if (/am/.test(t) || part === 'morning') suffix = 'AM';
    else if (part === 'afternoon' && hour < 12) suffix = 'PM';
    var label = hour + ':' + min + (suffix ? ' ' + suffix : '');
    return part ? label + ' (' + part + ')' : label;
  }

  function isSensitive(text) {
    var t = normalize(text);
    return SENSITIVE.some(function (s) { return t.indexOf(s) !== -1; });
  }

  function cleanName(text) {
    var t = String(text || '').trim()
      .replace(/^(mera naam|my name is|i am|main|mein)\s+/i, '')
      .replace(/\s+(hai|hoon|hu)$/i, '')
      .trim();
    if (!t) return null;
    return t.split(' ').map(function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  }

  function createSession(now, businessName) {
    return {
      step: 'name',
      retries: 0,
      lead: {
        name: '', phone: '', country: '', job: '', experience: '',
        passport: '', callback: '', humanCallbackNeeded: false,
        sensitiveQuestions: [], incompleteFields: [],
        businessName: (businessName || '').trim(),
        createdAt: (now || new Date()).toISOString()
      },
      transcript: []
    };
  }

  function summaryLine(lead) {
    return 'Naam ' + (lead.name || '-') + ', number ' + (lead.phone || '-') +
      ', country ' + (lead.country || '-') + ', kaam ' + (lead.job || '-') +
      ', experience ' + (lead.experience || '-') + ', passport ' + (lead.passport || '-') +
      ', callback ' + (lead.callback || '-');
  }

  function promptFor(session) {
    if (session.step === 'name') {
      var biz = session.lead.businessName;
      return 'Namaste, main ' + (biz ? biz + ' ki' : 'overseas job') +
        ' enquiry line se bol raha hoon. Aapka naam kya hai?';
    }
    if (session.step === 'confirm') {
      return 'Main aapki details dohra deta hoon. ' + summaryLine(session.lead) +
        '. Kya yeh sahi hai? Haan ya na boliye.';
    }
    return PROMPTS[session.step];
  }

  function advance(session) {
    var i = STEPS.indexOf(session.step);
    session.step = STEPS[Math.min(i + 1, STEPS.length - 1)];
    session.retries = 0;
  }

  /*
   * Feed one caller utterance. Returns { reply, done, lead }.
   * The caller (UI) speaks `reply` and renders `lead` live.
   */
  function handleAnswer(session, rawText) {
    var text = String(rawText || '').trim();
    session.transcript.push({ who: 'caller', text: text });
    var reply;

    if (!text) {
      reply = 'Maaf kijiye, mujhe sunai nahi diya. ' + promptFor(session);
      session.transcript.push({ who: 'agent', text: reply });
      return { reply: reply, done: session.step === 'done', lead: session.lead };
    }

    // Guardrail first, at any step: never promise job / visa / salary / fees.
    if (isSensitive(text) && session.step !== 'done') {
      session.lead.humanCallbackNeeded = true;
      session.lead.sensitiveQuestions.push(text);
      reply = 'Yeh jaankari main phone par pakki taur par nahi de sakta, kyunki yeh aapke experience aur company ki demand par nirbhar karti hai. ' +
        'Hamari team callback par aapko sahi jaankari degi, aur main aapka sawal unke liye note kar raha hoon. ' +
        promptFor(session);
      session.transcript.push({ who: 'agent', text: reply });
      return { reply: reply, done: false, lead: session.lead, guardrail: true };
    }

    var lead = session.lead;
    var accepted = true;
    var retryHint = '';

    switch (session.step) {
      case 'name': {
        var name = cleanName(text);
        if (name && name.length >= 2) lead.name = name;
        else { accepted = false; retryHint = 'Apna poora naam bata dijiye.'; }
        break;
      }
      case 'phone': {
        var digits = extractPhone(text);
        if (isValidIndianMobile(digits)) lead.phone = digits;
        else {
          accepted = false;
          retryHint = 'Number sahi nahi lag raha. Mobile number 10 digit ka hota hai. Ek ek digit karke dobara boliye.';
        }
        break;
      }
      case 'country': {
        var country = matchList(text, COUNTRIES);
        if (country) lead.country = country;
        else if (/(koi bhi|any|jahan|kahin bhi)/.test(normalize(text))) lead.country = 'Any / open';
        else { accepted = false; retryHint = 'Country ka naam boliye, jaise Dubai, Qatar ya Saudi.'; }
        break;
      }
      case 'job': {
        var job = matchList(text, JOBS);
        if (job) {
          var specific = text.replace(/\s*(ka kaam hai|ka kaam|kaam hai|kaam|chahiye|hai)\s*$/i, '').trim();
          lead.job = (specific && specific.toLowerCase() !== job.toLowerCase())
            ? job + ' (' + specific + ')' : job;
        }
        else if (text.length >= 3) lead.job = text; // keep caller's own words
        else { accepted = false; retryHint = 'Kis type ka kaam chahte hain, woh boliye.'; }
        break;
      }
      case 'experience': {
        var exp = extractExperience(text);
        if (exp) lead.experience = exp;
        else if (text.length >= 2) lead.experience = text;
        else { accepted = false; retryHint = 'Kitne saal ka experience hai, woh boliye.'; }
        break;
      }
      case 'passport': {
        var pp = extractPassport(text);
        if (pp) lead.passport = pp;
        else { accepted = false; retryHint = 'Passport bana hua hai ya nahi, haan ya na boliye.'; }
        break;
      }
      case 'callback': {
        if (text.length >= 2) lead.callback = normalizeCallback(text);
        else { accepted = false; retryHint = 'Callback ka time bata dijiye, subah dopahar ya shaam.'; }
        break;
      }
      case 'confirm': {
        var t = normalize(text);
        if (/(nahi|nahin|no|galat|wrong)/.test(t)) {
          lead.humanCallbackNeeded = true;
          reply = 'Theek hai, maine note kar liya hai ki kuch details sudharni hain. Hamari team callback par aapke saath confirm kar legi. ' + PROMPTS.done;
          session.step = 'done';
          session.transcript.push({ who: 'agent', text: reply });
          return { reply: reply, done: true, lead: lead };
        }
        if (/(haan|han|yes|sahi|correct|theek)/.test(t)) {
          session.step = 'done';
          reply = PROMPTS.done;
          session.transcript.push({ who: 'agent', text: reply });
          return { reply: reply, done: true, lead: lead };
        }
        accepted = false;
        retryHint = 'Haan ya na boliye, kya details sahi hain?';
        break;
      }
      default:
        reply = PROMPTS.done;
        session.transcript.push({ who: 'agent', text: reply });
        return { reply: reply, done: true, lead: lead };
    }

    if (!accepted) {
      session.retries += 1;
      if (session.retries >= 2) {
        // Bounded retries: never trap a caller in a loop. Keep what we have,
        // flag the field, and let a human fix it on callback.
        lead.incompleteFields.push(session.step);
        lead.humanCallbackNeeded = true;
        advance(session);
        reply = 'Koi baat nahi, yeh detail hamari team callback par confirm kar legi. ' + promptFor(session);
      } else {
        reply = retryHint;
      }
    } else {
      advance(session);
      reply = promptFor(session);
    }

    session.transcript.push({ who: 'agent', text: reply });
    return { reply: reply, done: session.step === 'done', lead: lead };
  }

  function whatsappSummary(lead) {
    var lines = [
      'New overseas job enquiry (voice agent)' + (lead.businessName ? ' for ' + lead.businessName : ''),
      'Name: ' + (lead.name || '-'),
      'Phone: ' + (lead.phone || '-'),
      'Country: ' + (lead.country || '-'),
      'Job type: ' + (lead.job || '-'),
      'Experience: ' + (lead.experience || '-'),
      'Passport: ' + (lead.passport || '-'),
      'Callback: ' + (lead.callback || '-')
    ];
    if (lead.humanCallbackNeeded) lines.push('Human callback needed: YES');
    if (lead.sensitiveQuestions && lead.sensitiveQuestions.length) {
      lines.push('Caller asked (needs human answer): ' + lead.sensitiveQuestions.join(' | '));
    }
    if (lead.incompleteFields && lead.incompleteFields.length) {
      lines.push('Confirm on callback: ' + lead.incompleteFields.join(', '));
    }
    return lines.join('\n');
  }

  function completeness(lead) {
    var fields = ['name', 'phone', 'country', 'job', 'experience', 'passport', 'callback'];
    var filled = fields.filter(function (f) { return !!lead[f]; }).length;
    return Math.round((filled / fields.length) * 100);
  }

  return {
    STEPS: STEPS, PROMPTS: PROMPTS,
    createSession: createSession, promptFor: promptFor, handleAnswer: handleAnswer,
    extractPhone: extractPhone, isValidIndianMobile: isValidIndianMobile,
    extractExperience: extractExperience, extractPassport: extractPassport,
    isSensitive: isSensitive, normalizeCallback: normalizeCallback, whatsappSummary: whatsappSummary,
    completeness: completeness, summaryLine: summaryLine
  };
});
