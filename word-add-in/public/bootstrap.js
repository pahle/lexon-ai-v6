/* Lexon F19 two-stage bootstrap. Keep this file ES5-compatible: it must run
   far enough in legacy Office webviews to fail closed before the React bundle. */
(function () {
  'use strict';
  function unsupported(reason) {
    var root = document.getElementById('root');
    if (!root) return;
    root.innerHTML =
      '<main style="font-family:system-ui,sans-serif;padding:24px;line-height:1.45">' +
      '<h1 style="font-size:18px;margin:0 0 8px">Lexon cannot run in this Word version</h1>' +
      '<p style="font-size:13px;margin:0">This Office runtime does not provide the secure browser capabilities required by Lexon (' +
      reason +
      '). No sign-in or document access was attempted.</p></main>';
  }
  function has(name) {
    return typeof window[name] !== 'undefined';
  }
  function requirementsSupported() {
    var office = window.Office;
    if (typeof office === 'undefined' || !office.context) return false;
    var req = office.context.requirements;
    if (!req || typeof req.isSetSupported !== 'function') return false;
    try {
      return (
        !!req.isSetSupported('DialogApi', '1.1') &&
        !!req.isSetSupported('WordApi', '1.1')
      );
    } catch (error) {
      void error;
      return false;
    }
  }
  function compatible() {
    if (window.__LEXON_ADDIN_TEST_HOOK__) return null;
    if (
      !has('Promise') ||
      !has('fetch') ||
      !has('ReadableStream') ||
      !has('AbortController')
    )
      return 'streaming fetch';
    if (!window.crypto || typeof window.crypto.getRandomValues !== 'function')
      return 'crypto.getRandomValues';
    try {
      if (!window.sessionStorage) return 'sessionStorage';
      window.sessionStorage.setItem('lexon.bootstrap', '1');
      window.sessionStorage.removeItem('lexon.bootstrap');
    } catch (error) {
      void error;
      return 'sessionStorage';
    }
    if (!requirementsSupported()) return 'DialogApi 1.1 or WordApi 1.1';
    return null;
  }
  function start() {
    var missing = compatible();
    if (missing) {
      unsupported(missing);
      return;
    }
    var script = document.createElement('script');
    script.src = 'taskpane.js';
    script.defer = true;
    script.addEventListener('error', function () {
      unsupported('application bundle');
    });
    document.head.appendChild(script);
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', start);
  else start();
})();
