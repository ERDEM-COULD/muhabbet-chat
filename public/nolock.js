/* Uygulama kilidi kapalı: kilit ekranını gizle ve ayarlardaki kilit sekmesini kaldır. */
(function () {
  'use strict';
  var st = document.createElement('style');
  st.textContent = '#lockScreen{display:none!important}';
  document.head.appendChild(st);

  function clean() {
    var tabs = document.getElementById('settingsTabs');
    if (!tabs) return;
    var b = tabs.querySelector('[data-stab="lock"]');
    if (b) b.remove();
  }

  var mo = new MutationObserver(clean);
  mo.observe(document.documentElement, { childList: true, subtree: true });
  clean();
})();
