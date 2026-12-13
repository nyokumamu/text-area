(function () {
  'use strict';
  var LANG = 'ja-JP';
  var textarea = document.getElementById('memo');

  // URLから本文を復元（#memo= を優先。旧 ?memo= は #memo= に置き換える）
  var hashMemo = new URLSearchParams(window.location.hash.slice(1)).get('memo');
  var queryMemo = new URLSearchParams(window.location.search).get('memo');
  var memo = hashMemo || queryMemo;
  if (memo) {
    var restored = LZString.decompressFromEncodedURIComponent(memo);
    if (restored) textarea.value = restored;
  }
  if (queryMemo !== null) {
    history.replaceState(null, '', window.location.pathname + (memo ? '#memo=' + memo : ''));
  }

  // 書きかけをタブ単位で一時保存（リロード・タブ休止からの復帰用）。
  // 書いていたときと同じURLで開いたときだけ戻す。新しいタブ・ロゴクリックではまっさら
  var DRAFT_KEY = 'draft';
  function saveDraft() {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ hash: window.location.hash, text: textarea.value }));
    } catch (e) {}
  }
  // 戻すのはリロード・戻る/進む・ブラウザ再起動時の復元のときだけ。
  // ブックマークやURL入力で開いたとき（navigate）はURLの中身だけで始める
  var nav = performance.getEntriesByType('navigation')[0];
  var navType = nav ? nav.type : 'navigate';
  try {
    if (navType === 'navigate') throw 0;
    var draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY));
    if (draft && draft.hash === window.location.hash) textarea.value = draft.text;
  } catch (e) {}
  textarea.addEventListener('input', saveDraft);

  // 同じタブで別のURL化メモを開いたとき（# 以降だけ変わるので再読み込みされない）
  window.addEventListener('hashchange', function () {
    var m = new URLSearchParams(window.location.hash.slice(1)).get('memo');
    textarea.value = (m && LZString.decompressFromEncodedURIComponent(m)) || '';
    saveDraft();
  });

  // ロゴでまっさらにする
  document.getElementById('home').addEventListener('click', function () {
    try { sessionStorage.removeItem(DRAFT_KEY); } catch (e) {}
  });

  // ブックマーク用にURL化（# 以降はサーバーに送られない）
  document.getElementById('generate-link').addEventListener('click', function () {
    var compressed = LZString.compressToEncodedURIComponent(textarea.value);
    history.replaceState(null, '', window.location.pathname + '#memo=' + compressed);
    saveDraft();
  });

  // ローカルに保存
  var dl = document.getElementById('download');
  var dlMsg = document.getElementById('download-msg');
  dl.addEventListener('click', function () {
    var name = document.getElementById('filename').value || 'memo.txt';
    var url = URL.createObjectURL(new Blob([textarea.value], { type: 'text/plain' }));
    dl.setAttribute('download', name);
    dl.setAttribute('href', url);
    dlMsg.textContent = '保存しました';
    setTimeout(function () { dlMsg.textContent = ''; URL.revokeObjectURL(url); }, 2000);
  });

  // 音声文字起こし（端末内認識のみ。クラウド認識は使わない）
  var toggle = document.getElementById('speech-toggle');
  var statusEl = document.getElementById('speech-status');
  var interimEl = document.getElementById('speech-interim');
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var recognition = null;
  var listening = false;
  var ready = false;

  function disable(msg) {
    ready = false;
    toggle.disabled = true;
    toggle.textContent = '🎤 文字起こし: 使用不可';
    statusEl.textContent = msg;
  }

  var supported = !!SR &&
    typeof SR.available === 'function' &&
    typeof SR.install === 'function' &&
    ('processLocally' in SR.prototype);
  if (!supported) {
    disable('この環境では端末内の音声認識が使えないため、文字起こしは無効です（デスクトップ版 Chrome の最新版が必要です）。');
    return;
  }

  function setListening(on) {
    listening = on;
    toggle.textContent = on ? '🎤 文字起こし: オン' : '🎤 文字起こし: オフ';
    toggle.classList.toggle('btn-danger', on);
    toggle.classList.toggle('btn-outline-danger', !on);
    if (!on) interimEl.textContent = '';
  }

  // 日本語の文字に隣接する半角スペースだけ消す（英単語どうしの間は残す）
  var JA = '[\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef]';
  var JA_SPACE = new RegExp('(?<=' + JA + ') +| +(?=' + JA + ')', 'g');
  function tidy(text) {
    return text.replace(JA_SPACE, '');
  }

  // 確定した区切りの末尾に「。」と改行を付ける
  function finalize(text) {
    text = tidy(text).trim();
    if (!text) return '';
    if (!/[。、！？!?]$/.test(text)) text += '。';
    return text + '\n';
  }

  function insertAtCursor(text) {
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end');
    textarea.dispatchEvent(new Event('input'));
  }

  function createRecognition() {
    var r = new SR();
    r.processLocally = true;
    if (r.processLocally !== true) return null;
    r.lang = LANG;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = function (event) {
      var interim = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var res = event.results[i];
        if (res.isFinal) { var t = finalize(res[0].transcript); if (t) insertAtCursor(t); }
        else interim += tidy(res[0].transcript);
      }
      interimEl.textContent = interim;
    };
    r.onend = function () {
      if (listening && r.processLocally === true) {
        try { r.start(); } catch (e) { setListening(false); }
      }
    };
    r.onerror = function (event) {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      setListening(false);
      if (event.error === 'not-allowed') {
        statusEl.textContent = 'マイクの使用が許可されていません。';
      } else {
        statusEl.textContent = '端末内認識が使えなくなったため停止しました（' + event.error + '）。';
        checkAvailability();
      }
    };
    return r;
  }

  function checkAvailability() {
    return SR.available({ langs: [LANG], processLocally: true }).then(function (s) {
      if (s === 'available') {
        ready = true;
        toggle.disabled = false;
        statusEl.textContent = '';
        setListening(false);
      } else if (s === 'downloadable') {
        ready = false;
        toggle.disabled = false;
        toggle.textContent = '日本語の音声認識データをダウンロード（初回のみ・約60MB）';
        statusEl.textContent = '';
      } else if (s === 'downloading') {
        disable('日本語の音声認識データをダウンロード中です…');
        setTimeout(checkAvailability, 3000);
      } else {
        disable('この端末・ブラウザでは日本語の端末内認識が使えないため、文字起こしは無効です。');
      }
    }).catch(function () {
      disable('端末内認識の確認に失敗したため、文字起こしは無効です。');
    });
  }

  toggle.addEventListener('click', function () {
    if (!ready) {
      disable('日本語の音声認識データをダウンロード中です…');
      SR.install({ langs: [LANG], processLocally: true }).then(function (ok) {
        if (!ok) { disable('日本語データのダウンロードに失敗しました。ページを再読み込みすると再試行できます。'); return; }
        checkAvailability();
      }).catch(function () { disable('日本語データのダウンロードに失敗しました。ページを再読み込みすると再試行できます。'); });
      // install() が完了を返さないことがあるため、状態の再確認も並行して行う
      setTimeout(checkAvailability, 3000);
      return;
    }
    if (listening) {
      setListening(false);
      recognition.stop();
      return;
    }
    if (!recognition) recognition = createRecognition();
    if (!recognition) { disable('端末内認識を有効にできないため、文字起こしは無効です。'); return; }
    SR.available({ langs: [LANG], processLocally: true }).then(function (s) {
      if (s !== 'available') { checkAvailability(); return; }
      setListening(true);
      try { recognition.start(); } catch (e) { setListening(false); }
    }).catch(checkAvailability);
  });

  checkAvailability();
})();
