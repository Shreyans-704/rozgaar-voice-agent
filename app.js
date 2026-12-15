/*
 * Voice layer + UI. All conversation decisions live in logic.js;
 * this file only moves audio/text in and out and renders state.
 */
(function () {
  'use strict';
  var L = window.AgentLogic;
  var session = null;
  var recognition = null;
  var listening = false;
  var micMuted = false;
  var wantListening = false; // true while a call is live and mic should stay open
  var liveBubble = null;
  var networkRetries = 0;

  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('status'), transcriptEl = $('transcript');

  function setStatus(msg) { statusEl.textContent = msg; }

  function setState(text, mode) {
    var dot = $('stateDot'), avatar = $('avatar');
    if ($('stateText')) $('stateText').textContent = text;
    if (dot) dot.className = 'dot' + (mode === 'rec' ? ' rec' : mode ? ' live' : '');
    if (avatar) avatar.className = 'avatar' + (mode === 'speaking' ? ' speaking' : mode === 'rec' ? ' listening' : '');
  }

  function renderMic() {
    var btn = $('micBtn'); if (!btn) return;
    var on = $('micOnIcon'), off = $('micOffIcon'), label = $('micLabel');
    if (on) on.style.display = micMuted ? 'none' : '';
    if (off) off.style.display = micMuted ? '' : 'none';
    btn.classList.toggle('muted', micMuted);
    btn.classList.toggle('listening', listening && !micMuted);
    btn.setAttribute('aria-pressed', micMuted ? 'true' : 'false');
    btn.setAttribute('aria-label', micMuted ? 'Microphone muted. Click to unmute.' : 'Microphone on. Click to mute.');
    btn.title = micMuted ? 'Unmute microphone' : 'Mute microphone';
    if (label) label.textContent = micMuted ? 'Mic muted' : (listening ? 'Listening…' : 'Mic on');
  }

  function setMuted(muted) {
    micMuted = muted;
    if (muted) {
      wantListening = false;
      clearLiveBubble();
      if (recognition && listening) recognition.stop();
      listening = false;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      setState('Muted', '');
      setStatus('Mic muted. The agent will not listen or speak. Click the mic icon to unmute, or type your answer.');
    } else {
      setState('Ready', session ? 'live' : '');
      setStatus(session ? 'Mic on. Listening for your answer…' : 'Mic on. Press Start call.');
    }
    renderMic();
  }

  var STEP_LABELS = [['name','Name'],['phone','Phone'],['country','Country'],['job','Job'],
    ['experience','Experience'],['passport','Passport'],['callback','Callback'],['confirm','Confirm']];
  function renderSteps() {
    var ol = $('steps'); if (!ol) return;
    ol.innerHTML = '';
    var order = STEP_LABELS.map(function (p) { return p[0]; });
    var cur = session ? order.indexOf(session.step) : -1;
    if (session && session.step === 'done') cur = order.length;
    STEP_LABELS.forEach(function (pair, i) {
      var li = document.createElement('li');
      li.textContent = pair[1];
      if (i < cur) li.className = 'done';
      else if (i === cur) li.className = 'current';
      ol.appendChild(li);
    });
  }

  function addMsg(who, text) {
    var div = document.createElement('div');
    div.className = 'msg ' + who;
    var label = document.createElement('span');
    label.className = 'who';
    label.textContent = who === 'agent' ? 'Agent' : 'Caller';
    div.appendChild(label);
    div.appendChild(document.createTextNode(text));
    transcriptEl.appendChild(div);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }

  function speak(text) {
    if (micMuted) { setState('Muted', ''); return; }
    if (!('speechSynthesis' in window)) { maybeAutoListen(); return; }
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'hi-IN';
    u.rate = 0.98;
    var voices = window.speechSynthesis.getVoices();
    var hindi = voices.filter(function (v) { return v.lang && v.lang.toLowerCase().indexOf('hi') === 0; })[0];
    if (hindi) u.voice = hindi;
    setState('Speaking', 'speaking');
    u.onend = function () {
      setState('Ready', session ? 'live' : '');
      maybeAutoListen();
    };
    u.onerror = function () { setState('Ready', session ? 'live' : ''); maybeAutoListen(); };
    window.speechSynthesis.speak(u);
  }

  var FIELDS = [
    ['name', 'Name'], ['phone', 'Phone'], ['country', 'Country'],
    ['job', 'Job type'], ['experience', 'Experience'],
    ['passport', 'Passport'], ['callback', 'Callback']
  ];

  function renderLead() {
    var lead = session ? session.lead : {};
    var dl = $('leadFields');
    dl.innerHTML = '';
    FIELDS.forEach(function (pair) {
      var dt = document.createElement('dt'); dt.textContent = pair[1];
      var dd = document.createElement('dd');
      dd.textContent = lead[pair[0]] || '—';
      if (!lead[pair[0]]) dd.className = 'empty';
      dl.appendChild(dt); dl.appendChild(dd);
    });
    $('completeness').textContent = L.completeness(lead) + '% complete';
    if ($('progressBar')) $('progressBar').style.width = L.completeness(lead) + '%';
    renderSteps();

    var flags = $('flags');
    flags.innerHTML = '';
    function flag(text) {
      var d = document.createElement('div');
      d.className = 'flag'; d.textContent = text; flags.appendChild(d);
    }
    if (lead.humanCallbackNeeded) flag('⚠ Human callback needed');
    (lead.sensitiveQuestions || []).forEach(function (q) {
      flag('Caller asked (human must answer): “' + q + '”');
    });
    if (lead.incompleteFields && lead.incompleteFields.length) {
      flag('Confirm on callback: ' + lead.incompleteFields.join(', '));
    }
  }

  function renderSaved() {
    var leads = [];
    try { leads = JSON.parse(localStorage.getItem('rozgaarVoiceLeads') || '[]'); } catch (e) { leads = []; }
    var ul = $('savedLeads');
    ul.innerHTML = '';
    if (!leads.length) {
      var li = document.createElement('li');
      li.textContent = 'No saved leads yet. Finish a call and the lead is saved here.';
      ul.appendChild(li);
      return;
    }
    leads.slice().reverse().forEach(function (lead) {
      var li = document.createElement('li');
      li.innerHTML = '<strong></strong>'; li.querySelector('strong').textContent = lead.name || 'Unknown'; li.appendChild(document.createTextNode(' · ' + (lead.phone || 'no phone') +
        ' · ' + (lead.country || '-') + ' · ' + (lead.job || '-') +
        (lead.humanCallbackNeeded ? ' · human callback' : '') +
        (lead.createdAt ? ' · ' + new Date(lead.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')));
      ul.appendChild(li);
    });
  }

  function saveLead() {
    var leads = [];
    try { leads = JSON.parse(localStorage.getItem('rozgaarVoiceLeads') || '[]'); } catch (e) { leads = []; }
    leads.push(session.lead);
    localStorage.setItem('rozgaarVoiceLeads', JSON.stringify(leads));
    renderSaved();
  }

  function maybeAutoListen() {
    var box = $('autoListen');
    if (!box || !box.checked) return;
    if (!session || session.step === 'done' || listening || micMuted) return;
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) return;
    setTimeout(function () {
      if (session && session.step !== 'done' && !listening && !micMuted) startListening();
    }, 350);
  }

  function showLiveBubble(text) {
    if (!liveBubble) {
      liveBubble = document.createElement('div');
      liveBubble.className = 'msg caller live';
      var label = document.createElement('span');
      label.className = 'who';
      label.textContent = 'Caller (hearing…)';
      liveBubble.appendChild(label);
      liveBubble.appendChild(document.createElement('span'));
      transcriptEl.appendChild(liveBubble);
    }
    liveBubble.lastChild.textContent = text;
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
  }
  function clearLiveBubble() {
    if (liveBubble && liveBubble.parentNode) liveBubble.parentNode.removeChild(liveBubble);
    liveBubble = null;
  }

  function agentSays(text) {
    addMsg('agent', text);
    speak(text);
  }

  function callerSays(text) {
    if (!session) startCall();
    addMsg('caller', text);
    var out = L.handleAnswer(session, text);
    renderLead();
    agentSays(out.reply);
    if (out.done) {
      wantListening = false;
      clearLiveBubble();
      if (recognition && listening) recognition.stop();
      saveLead();
      setState('Call complete', '');
      setStatus('Call complete. Lead saved below — copy the WhatsApp summary or download the JSON.');
      $('micBtn').disabled = false; // mic toggle always clickable
    } else {
      setStatus(out.guardrail
        ? 'Guardrail triggered: sensitive question noted for a human. Continue the call.'
        : 'Listening for the next answer… click the mic icon or type.');
    }
  }

  function startCall() {
    session = L.createSession(null, ($('bizInput') && $('bizInput').value) || '');
    transcriptEl.innerHTML = '';
    renderLead();
    $('micBtn').disabled = false;
    setStatus('Call started. The agent is speaking — then answer when the mic opens.');
    agentSays(L.promptFor(session));
  }

  function setupRecognition() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('Speech recognition is not available in this browser. Use Chrome, or type answers below.');
      $('micBtn').disabled = false; // mic toggle always clickable
      return null;
    }
    var rec = new SR();
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onresult = function (event) {
      var finalText = '', interim = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      if (interim.trim()) {
        showLiveBubble(interim.trim());
        setStatus('Hearing: ' + interim.trim());
      }
      if (finalText.trim()) {
        clearLiveBubble();
        callerSays(finalText.trim());
      }
    };
    rec.onerror = function (event) {
      listening = false;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') wantListening = false;
      renderMic();
      if (event.error === 'not-allowed') {
        var box = $('autoListen');
        if (box) box.checked = false; // never auto-retry a denied mic
        setState('Ready', session ? 'live' : '');
        setStatus('Microphone is blocked, so auto-listen is off. Allow mic access in the browser, or type / use demo answers below.');
      } else if (event.error === 'network') {
        // Chrome's speech service is unreachable. Retry once in en-IN
        // (hi-IN sometimes fails where en-IN works), then stop cleanly.
        if (networkRetries < 1 && $('langSelect').value === 'hi-IN') {
          networkRetries++;
          $('langSelect').value = 'en-IN';
          wantListening = true;
          setStatus('Hindi speech service unreachable, retrying in English (India)… speak again.');
          setTimeout(function () { if (!micMuted) startListening(); }, 600);
        } else {
          wantListening = false;
          var box2 = $('autoListen');
          if (box2) box2.checked = false;
          setState('Ready', session ? 'live' : '');
          setStatus('Chrome speech service is unreachable on this network/browser. Use Google Chrome with VPN off, or switch to mobile hotspot, then click the mic icon. Typing works meanwhile.');
        }
      } else if (event.error === 'no-speech') {
        setStatus('No speech heard. Click the mic icon and try again, closer to the mic.');
      } else {
        setStatus('Speech recognition error: ' + event.error + '. You can type instead.');
      }
    };
    rec.onend = function () {
      listening = false;
      renderMic();
      // Chrome ends recognition after pauses; reopen it while the call is
      // live and the mic is not muted, so speech keeps landing in chat.
      if (wantListening && !micMuted && session && session.step !== 'done') {
        setTimeout(function () {
          if (wantListening && !micMuted && !listening) startListening();
        }, 350);
      }
    };
    return rec;
  }

  $('startBtn').addEventListener('click', startCall);
  $('resetBtn').addEventListener('click', function () {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    wantListening = false;
    clearLiveBubble();
    if (recognition && listening) recognition.stop();
    session = null;
    transcriptEl.innerHTML = '';
    renderLead();
    $('micBtn').disabled = false; // mic toggle always clickable
    setState('Ready', '');
    setStatus('Press Start call. The agent will greet you in Hindi, then listen for your answer.');
  });
  function startListening() {
    if (micMuted) return;
    wantListening = true;
    if (listening) return;
    if (!session) startCall();
    if (!recognition) recognition = setupRecognition();
    if (!recognition) return;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    recognition.lang = $('langSelect').value;
    try {
      recognition.start();
      listening = true;
      renderMic();
      setStatus('Listening… speak now.');
      setState('Listening', 'rec');
    } catch (e) {
      setStatus('Could not start the mic. Wait a second and click the mic icon again.');
    }
  }

  $('micBtn').addEventListener('click', function () {
    if (micMuted) {
      setMuted(false);
      if (session && session.step !== 'done') startListening();
    } else {
      setMuted(true);
    }
  });
  $('sendBtn').addEventListener('click', function () {
    var v = $('typeInput').value.trim();
    if (!v) return;
    $('typeInput').value = '';
    callerSays(v);
  });
  $('typeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('sendBtn').click();
  });
  document.querySelectorAll('[data-sample]').forEach(function (btn) {
    btn.addEventListener('click', function () { callerSays(btn.getAttribute('data-sample')); });
  });
  $('copyBtn').addEventListener('click', function () {
    if (!session) { setStatus('Start a call first.'); return; }
    var text = L.whatsappSummary(session.lead);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setStatus('WhatsApp summary copied.');
      }, function () { window.prompt('Copy the summary:', text); });
    } else {
      window.prompt('Copy the summary:', text);
    }
  });
  $('downloadBtn').addEventListener('click', function () {
    if (!session) { setStatus('Start a call first.'); return; }
    var blob = new Blob([JSON.stringify(session.lead, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rozgaar-lead-' + (session.lead.phone || 'unknown') + '.json';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  renderMic();
  renderLead();
  renderSaved();
})();
