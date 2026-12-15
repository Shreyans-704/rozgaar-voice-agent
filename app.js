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

  var $ = function (id) { return document.getElementById(id); };
  var statusEl = $('status'), transcriptEl = $('transcript');

  function setStatus(msg) { statusEl.textContent = msg; }

  function setState(text, mode) {
    var dot = $('stateDot'), avatar = $('avatar');
    if ($('stateText')) $('stateText').textContent = text;
    if (dot) dot.className = 'dot' + (mode === 'rec' ? ' rec' : mode ? ' live' : '');
    if (avatar) avatar.className = 'avatar' + (mode === 'speaking' ? ' speaking' : mode === 'rec' ? ' listening' : '');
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
      if (session && session.step !== 'done' && !listening) $('micBtn').click();
    }, 350);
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
      saveLead();
      setState('Call complete', '');
      setStatus('Call complete. Lead saved below — copy the WhatsApp summary or download the JSON.');
      $('micBtn').disabled = true;
    } else {
      setStatus(out.guardrail
        ? 'Guardrail triggered: sensitive question noted for a human. Continue the call.'
        : 'Listening for the next answer… press Speak or type.');
    }
  }

  function startCall() {
    session = L.createSession(null, ($('bizInput') && $('bizInput').value) || '');
    transcriptEl.innerHTML = '';
    renderLead();
    $('micBtn').disabled = false;
    setStatus('Call started. The agent is speaking — then press Speak and answer.');
    agentSays(L.promptFor(session));
  }

  function setupRecognition() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('Speech recognition is not available in this browser. Use Chrome, or type answers below.');
      $('micBtn').disabled = true;
      return null;
    }
    var rec = new SR();
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = function (event) {
      var finalText = '', interim = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        else interim += event.results[i][0].transcript;
      }
      if (interim) setStatus('Hearing: ' + interim);
      if (finalText.trim()) callerSays(finalText.trim());
    };
    rec.onerror = function (event) {
      listening = false;
      $('micBtn').classList.remove('listening');
      $('micBtn').textContent = 'Speak';
      if (event.error === 'not-allowed') {
        var box = $('autoListen');
        if (box) box.checked = false; // never auto-retry a denied mic
        setState('Ready', session ? 'live' : '');
        setStatus('Microphone is blocked, so auto-listen is off. Allow mic access in the browser, or type / use demo answers below.');
      } else if (event.error === 'network') {
        var box2 = $('autoListen');
        if (box2) box2.checked = false;
        setState('Ready', session ? 'live' : '');
        setStatus('Speech recognition could not reach the network, so auto-listen is off. Check your connection and press Speak, or type your answer.');
      } else if (event.error === 'no-speech') {
        setStatus('No speech heard. Press Speak and try again, closer to the mic.');
      } else {
        setStatus('Speech recognition error: ' + event.error + '. You can type instead.');
      }
    };
    rec.onend = function () {
      listening = false;
      $('micBtn').classList.remove('listening');
      $('micBtn').textContent = 'Speak';
    };
    return rec;
  }

  $('startBtn').addEventListener('click', startCall);
  $('resetBtn').addEventListener('click', function () {
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    session = null;
    transcriptEl.innerHTML = '';
    renderLead();
    $('micBtn').disabled = true;
    setState('Ready', '');
    setStatus('Press Start call. The agent will greet you in Hindi, then listen for your answer.');
  });
  $('micBtn').addEventListener('click', function () {
    if (micMuted) {
      setStatus('Mic is muted. Press Unmute mic to speak, or type your answer.');
      return;
    }
    if (!session) startCall();
    if (!recognition) recognition = setupRecognition();
    if (!recognition) return;
    if (listening) { recognition.stop(); return; }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    recognition.lang = $('langSelect').value;
    try {
      recognition.start();
      listening = true;
      $('micBtn').classList.add('listening');
      $('micBtn').textContent = 'Stop listening';
      setStatus('Listening… speak now.'); setState('Listening', 'rec');
    } catch (e) {
      setStatus('Could not start the mic. Wait a second and press Speak again.');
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

  $('muteBtn').addEventListener('click', function () {
    micMuted = !micMuted;
    var btn = $('muteBtn');
    btn.textContent = micMuted ? 'Unmute mic' : 'Mute mic';
    btn.setAttribute('aria-pressed', micMuted ? 'true' : 'false');
    btn.classList.toggle('mic', micMuted);
    btn.classList.toggle('listening', micMuted);
    if (micMuted) {
      if (recognition && listening) recognition.stop();
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      setState('Muted', '');
      setStatus('Mic muted. The agent will not listen or speak. Press Unmute mic to continue, or type your answer.');
    } else {
      setState(session ? 'Ready' : 'Ready', session ? 'live' : '');
      setStatus(session
        ? 'Mic unmuted. Press Speak and answer.'
        : 'Mic unmuted. Press Start call.');
    }
  });

  renderLead();
  renderSaved();
})();
