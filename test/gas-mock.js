/* Apps Script の代わり（テストとデモ用）。シートをメモリの表で持つ */
function gasMock(sheets, props) {
  const cache = {};
  const sheet = name => {
    const rows = sheets[name];
    return {
      getName: () => name, setFrozenRows() {}, getLastRow: () => { let n = rows.length; while (n && rows[n - 1].every(v => v === '')) n--; return n; },
      getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
      appendRow: r => { rows.push(r.slice()); }, deleteRow: i => { rows.splice(i - 1, 1); },
      getRange: (r, c, h, w) => {
        const o = {
          getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => (rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
          setValues: v => { v.forEach((line, i) => { const t = rows[r - 1 + i] = rows[r - 1 + i] || []; line.forEach((x, j) => { t[c - 1 + j] = x; }); }); const m = Math.max(...rows.map(x => x.length)); rows.forEach(x => { while (x.length < m) x.push(''); }); return o; },
          clearContent: () => { for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) if (rows[r - 1 + i]) rows[r - 1 + i][c - 1 + j] = ''; return o; },
          setFontWeight: () => o, insertCheckboxes: () => o, setDataValidation: () => o
        };
        return o;
      }
    };
  };
  const rule = { requireValueInList: () => rule, setAllowInvalid: () => rule, build: () => ({}) };
  return {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] ? sheet(n) : null, insertSheet: n => { sheets[n] = []; return sheet(n); } }), newDataValidation: () => rule },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, putAll: o => Object.assign(cache, o), getAll: ks => Object.fromEntries(ks.filter(k => k in cache).map(k => [k, cache[k]])), remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { getUuid: () => Math.random().toString(16).slice(2, 10).padEnd(8, '0') + '-0', base64Encode: x => String(x), computeDigest: (a, s) => s, formatDate: (d, z, f) => { const p = new Date((gasMock.now ? gasMock.now() : +d) + 9 * 36e5).toISOString(); return f.replace('yyyy', p.slice(0, 4)).replace('MM', p.slice(5, 7)).replace('dd', p.slice(8, 10)).replace('HH', p.slice(11, 13)).replace('mm', p.slice(14, 16)); }, DigestAlgorithm: {}, Charset: {} },
    ContentService: { createTextOutput: t => ({ setMimeType: () => ({ text: t }) }), MimeType: {} },
    HtmlService: {}, GmailApp: {}, DriveApp: {}, UrlFetchApp: {}, ScriptApp: {}
  };
}
if (typeof module !== 'undefined') module.exports = gasMock;
