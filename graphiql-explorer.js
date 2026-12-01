/*
 * GraphiQL on the API explorer page (graphql/explorer.mdx).
 *
 * Mintlify injects every .js file on every page, so this script does nothing
 * until a page renders <div id="graphiql-explorer" />. Only then does it load
 * React, ReactDOM and GraphiQL (pinned, with SRI) from jsDelivr. It mounts once
 * per element and unmounts when Mintlify's client-side navigation removes it.
 *
 * The API key lives only in GraphiQL's headers editor: GraphiQL gets an
 * in-memory storage, so nothing it holds (headers, tabs, history, theme)
 * reaches localStorage or sessionStorage, and it is dropped on unmount.
 *
 * GraphiQL is MIT licensed; Aditi approved it for developers.drpn.ai only
 * (DAR-DOCS-015, 2026-12-01).
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || window.__darpanGraphiqlExplorer) return;
  window.__darpanGraphiqlExplorer = true;

  var MOUNT_ID = 'graphiql-explorer';
  var DEFAULT_BASE = 'https://api.drpn.ai';
  var CDN = 'https://cdn.jsdelivr.net/npm/';
  var REACT = {
    url: CDN + 'react@18.3.1/umd/react.production.min.js',
    sri: 'sha384-DGyLxAyjq0f9SPpVevD6IgztCFlnMF6oW/XQGmfe+IsZ8TqEiDrcHkMLKI6fiB/Z',
  };
  var REACT_DOM = {
    url: CDN + 'react-dom@18.3.1/umd/react-dom.production.min.js',
    sri: 'sha384-gTGxhz21lVGYNMcdJOyq01Edg0jhn/c22nsx0kyqP0TxaV5WVdsSH1fSDUf5YJj1',
  };
  var GRAPHIQL = {
    url: CDN + 'graphiql@4.1.2/graphiql.min.js',
    sri: 'sha384-9XdHu7ajgGJziD4J1zNBKQ842Q/+zZfDv+ib1eMhZWBH6hPAs806x+Jbcf0yNO6B',
  };
  var GRAPHIQL_CSS = {
    url: CDN + 'graphiql@4.1.2/graphiql.min.css',
    sri: 'sha384-1el1QShFBnnXTx9x/Cprg82hZWKt0ry29OAYIXt05swbi0KcZDFoj0CWguMpopJr',
  };

  var DEFAULT_QUERY = [
    '# Key in Headers, audit code in Variables.',
    'query Morning($audit: String!) {',
    '  auditReport(audit: $audit) {',
    '    report { date period }',
    '    health { complete summary sources { system read reason affects } }',
    '    summary { open newToday fixedToday oldestOpen { id statement ageDays } }',
    '  }',
    '}',
    '',
  ].join('\n');
  var DEFAULT_VARIABLES = '{\n  "audit": "your-audit-code"\n}';
  var DEFAULT_HEADERS = '{\n  "Authorization": "Bearer YOUR_DGQL_KEY"\n}';

  var libs = null; // Promise<{ React, ReactDOM, GraphiQL }>, loaded once per page load
  var current = null; // the mounted explorer, if any

  function loadScript(asset) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = asset.url;
      s.integrity = asset.sri;
      s.crossOrigin = 'anonymous';
      s.referrerPolicy = 'no-referrer';
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Could not load ' + asset.url)); };
      document.head.appendChild(s);
    });
  }

  // The UMD builds write window.React, window.ReactDOM and window.GraphiQL.
  // Keep our copies and put back whatever the page had, so Mintlify's own
  // React never sees them.
  function loadLibs() {
    if (!libs) {
      var names = ['React', 'ReactDOM', 'GraphiQL'];
      var had = {};
      names.forEach(function (n) { had[n] = Object.prototype.hasOwnProperty.call(window, n) ? { v: window[n] } : null; });
      libs = loadScript(REACT)
        .then(function () { return loadScript(REACT_DOM); })
        .then(function () { return loadScript(GRAPHIQL); })
        .then(function () {
          return { React: window.React, ReactDOM: window.ReactDOM, GraphiQL: window.GraphiQL };
        })
        .finally(function () {
          names.forEach(function (n) {
            if (had[n]) window[n] = had[n].v;
            else delete window[n];
          });
        });
      libs.catch(function () { libs = null; });
    }
    return libs;
  }

  function loadCss() {
    return new Promise(function (resolve, reject) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = GRAPHIQL_CSS.url;
      link.integrity = GRAPHIQL_CSS.sri;
      link.crossOrigin = 'anonymous';
      link.referrerPolicy = 'no-referrer';
      link.setAttribute('data-graphiql-explorer', '');
      link.onload = function () { resolve(link); };
      link.onerror = function () { link.remove(); reject(new Error('Could not load ' + GRAPHIQL_CSS.url)); };
      document.head.appendChild(link);
    });
  }

  // A Storage-shaped object that forgets everything when the explorer unmounts.
  function memoryStorage() {
    var data = new Map();
    return {
      getItem: function (k) { return data.has(k) ? data.get(k) : null; },
      setItem: function (k, v) { data.set(k, String(v)); },
      removeItem: function (k) { data.delete(k); },
      clear: function () { data.clear(); },
      key: function (i) { return Array.from(data.keys())[i] || null; },
      get length() { return data.size; },
    };
  }

  // https only, except a local instance on localhost.
  function normaliseBase(value) {
    var u;
    try { u = new URL(String(value).trim()); } catch (e) { return null; }
    var local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return u.origin + u.pathname.replace(/\/+$/, '');
  }

  function makeFetcher(base) {
    return function (params, opts) {
      var headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      var extra = (opts && opts.headers) || {};
      Object.keys(extra).forEach(function (k) { headers[k] = String(extra[k]); });
      return fetch(base + '/rest/s1/graphql/public', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(params),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      }).then(
        function (res) {
          return res.text().then(function (text) {
            try { return JSON.parse(text); } catch (e) {
              return { errors: [{ message: 'HTTP ' + res.status + ' from ' + base + ': ' + text.slice(0, 300) }] };
            }
          });
        },
        function () {
          return { errors: [{ message: 'The request did not reach ' + base + '. Check the address; a self-hosted instance must allow https://developers.drpn.ai as a public API origin.' }] };
        }
      );
    };
  }

  function loadSchema(base, GraphiQL) {
    return fetch(base + '/rest/s1/graphql/sdl', { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (body) {
        if (!body || typeof body.sdl !== 'string') throw new Error('no sdl in the answer');
        return GraphiQL.GraphQL.buildSchema(body.sdl);
      });
  }

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (text) node.textContent = text;
    return node;
  }

  function mount(target) {
    var m = {
      target: target,
      alive: true,
      base: DEFAULT_BASE,
      schema: null,
      storage: memoryStorage(),
      fetcher: makeFetcher(DEFAULT_BASE),
      root: null,
      link: null,
      themeObserver: null,
      seq: 0,
    };
    current = m;

    var shell = el('div', { class: 'gqx-shell' });
    var form = el('form', { class: 'gqx-bar' });
    var label = el('label', { for: 'gqx-base' }, 'API base URL');
    var input = el('input', { id: 'gqx-base', type: 'url', value: DEFAULT_BASE, spellcheck: 'false', autocomplete: 'off' });
    var button = el('button', { type: 'submit' }, 'Use');
    var status = el('span', { class: 'gqx-status', role: 'status' }, 'Loading GraphiQL…');
    form.appendChild(label);
    form.appendChild(input);
    form.appendChild(button);
    form.appendChild(status);
    var host = el('div', { class: 'gqx-host' });
    shell.appendChild(form);
    shell.appendChild(host);
    target.appendChild(shell);
    m.shell = shell;
    m.host = host;

    function setStatus(text, bad) {
      status.textContent = text;
      status.classList.toggle('gqx-bad', !!bad);
    }

    function render() {
      if (!m.alive || !m.root) return;
      var dark = document.documentElement.classList.contains('dark');
      m.root.render(m.lib.React.createElement(m.lib.GraphiQL, {
        fetcher: m.fetcher,
        schema: m.schema,
        storage: m.storage,
        shouldPersistHeaders: false,
        isHeadersEditorEnabled: true,
        defaultEditorToolsVisibility: 'headers',
        defaultQuery: DEFAULT_QUERY,
        defaultHeaders: DEFAULT_HEADERS,
        // GraphiQL 4 has no defaultVariables; a constant `variables` only seeds the editor.
        variables: DEFAULT_VARIABLES,
        forcedTheme: dark ? 'dark' : 'light',
      }));
    }

    function useBase(base) {
      var seq = ++m.seq;
      m.base = base;
      m.fetcher = makeFetcher(base);
      setStatus('Loading the schema from ' + base + '…');
      return loadSchema(base, m.lib.GraphiQL).then(
        function (schema) {
          if (!m.alive || seq !== m.seq) return;
          m.schema = schema;
          setStatus('Schema from ' + base + '. Your key stays in this tab.');
          render();
        },
        function (err) {
          if (!m.alive || seq !== m.seq) return;
          m.schema = null;
          setStatus('Could not read the schema from ' + base + ' (' + err.message + '). Autocomplete is off; queries still go to that host.', true);
          render();
        }
      );
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!m.lib) return;
      var base = normaliseBase(input.value);
      if (!base) {
        setStatus('Enter an https:// address, such as https://api.drpn.ai.', true);
        return;
      }
      input.value = base;
      useBase(base);
    });

    Promise.all([loadLibs(), loadCss()]).then(
      function (res) {
        if (!m.alive) { res[1].remove(); return; }
        m.lib = res[0];
        m.link = res[1];
        m.root = m.lib.ReactDOM.createRoot(host);
        m.themeObserver = new MutationObserver(render);
        m.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        render();
        useBase(m.base);
      },
      function (err) {
        if (m.alive) setStatus(err.message + '. Reload the page to try again.', true);
      }
    );
  }

  function unmount() {
    var m = current;
    current = null;
    if (!m) return;
    m.alive = false;
    m.seq++;
    if (m.themeObserver) m.themeObserver.disconnect();
    if (m.root) {
      try { m.root.unmount(); } catch (e) { /* already gone with its element */ }
    }
    if (m.link) m.link.remove();
    if (m.shell) m.shell.remove();
    if (m.storage) m.storage.clear();
    // GraphiQL marks <body> with its theme and CodeMirror leaves popups there.
    document.body.classList.remove('graphiql-light', 'graphiql-dark');
    document.querySelectorAll('.CodeMirror-hints, .CodeMirror-info, .CodeMirror-lint-tooltip, .CodeMirror-jump-token').forEach(function (n) {
      if (!n.closest('#' + MOUNT_ID)) n.remove();
    });
  }

  function sync() {
    var target = document.getElementById(MOUNT_ID);
    if (current && (current.target !== target || !current.target.isConnected || !current.shell.isConnected)) unmount();
    if (target && !current) mount(target);
  }

  var queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; sync(); }, 50);
  }

  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
  sync();
})();
