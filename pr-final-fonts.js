'use strict';
// Verifikasi font mask: hidden set dibaca LANGSUNG dari halaman (bukan replika).
const { chromium } = require('patchright');
const spoof = require('./src/fingerprint-spoof');

const COLLECT = (fonts) => `
  window.__RESULT = null;
  setTimeout(() => {
    try {
      const checked = ${JSON.stringify(fonts)}.map(f => f + '=' + document.fonts.check('12px "' + f + '"'));
      window.__RESULT = JSON.stringify(checked);
    } catch (e) { window.__RESULT = 'ERR:' + e.message; }
  }, 800);
`;

async function run(cfg, fonts) {
  const b = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const c = await b.newContext();
  let script = spoof.initScript(cfg, { includeHardwareWebgl: true });
  script = script.replace(
    "const origCheck = document.fonts.check.bind(document.fonts);",
    "window.__fontHidden = [...hidden].join('|'); const origCheck = document.fonts.check.bind(document.fonts);"
  );
  await c.addInitScript(script);
  await c.addInitScript(COLLECT(fonts));
  const p = await c.newPage();
  await p.goto('https://example.com', { timeout: 25000 });
  let out = null, hid = '';
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const cdpc = await c.newCDPSession(p);
    const r = await cdpc.send('Runtime.evaluate', { expression: 'window.__RESULT', returnByValue: true });
    const h = await cdpc.send('Runtime.evaluate', { expression: 'window.__fontHidden || ""', returnByValue: true });
    out = r.result.value; hid = h.result.value;
    if (out) break;
  }
  await b.close();
  return { checked: JSON.parse(out), hidden: hid ? hid.split('|') : [] };
}

(async () => {
  const cfgA = spoof.spoofConfigFor({ id: 501, name: 'akunA', email: 'a@x' });
  const cfgB = spoof.spoofConfigFor({ id: 999, name: 'akunB', email: 'b@x' });
  const poolFonts = ['Arial','Calibri','Cambria','Candara','Comic Sans MS','Consolas','Constantia','Corbel','Courier New','Ebrima','Franklin Gothic','Gabriola','Georgia','Impact','Ink Free','Javanese Script','Jokerman','Juice ITC','Kartika','Khmer UI','Lao UI','Leelawadee UI','Lucida Console','Lucida Sans','MS Gothic','MS PGothic','MV Boli','Malgun Gothic','Marlett','Microsoft Himalaya','Microsoft JhengHei','Microsoft Sans Serif','Microsoft Yi B','MingLiU','Mongolian Baiti','Monotype Corsiva','Myanmar Text','NSimSun','Nirmala UI','Nyala','Palatino Linotype','Papyrus','Perpetua','PMingLiU','Plantagenet Cherokee','Raavi','Rockwell','Segoe Print','Segoe Script','Segoe UI','Segoe UI Emoji','Segoe UI Historic','Shonar Bangla','Sylfaen','SimSun','Symbol','Tahoma','Times New Roman','Traditional Arabic','Trebuchet MS','Tunga','Verdana','Vrinda','Webdings','Wingdings','Yu Gothic'];
  const testFonts = poolFonts; // uji SEMUA font di pool

  const ra = await run(cfgA, testFonts);
  const rb = await run(cfgB, testFonts);

  const parse = (arr) => { const o = {}; arr.forEach((s) => { const [f, v] = s.split('='); o[f.toLowerCase()] = v; }); return o; };
  const oa = parse(ra.checked), ob = parse(rb.checked);
  const hiddenA = ra.hidden, hiddenB = rb.hidden;

  const check = (hidden, o) => {
    let badHidden = testFonts.filter((f) => hidden.includes(f.toLowerCase()) && o[f.toLowerCase()] !== 'false');
    let badShown = testFonts.filter((f) => !hidden.includes(f.toLowerCase()) && o[f.toLowerCase()] === 'false');
    return { ok: badHidden.length === 0 && badShown.length === 0, badHidden, badShown };
  };
  const a = check(hiddenA, oa), b = check(hiddenB, ob);

  console.log('A hidden (' + hiddenA.length + '):', hiddenA.join(', '));
  console.log('A SALAH-hidden:', a.badHidden.length ? a.badHidden.join(', ') : 'tidak ada');
  console.log('A SALAH-tampil:', a.badShown.length ? a.badShown.join(', ') : 'tidak ada');
  console.log('B hidden (' + hiddenB.length + '):', hiddenB.join(', '));
  console.log('B SALAH-hidden:', b.badHidden.length ? b.badHidden.join(', ') : 'tidak ada');
  console.log('B SALAH-tampil:', b.badShown.length ? b.badShown.join(', ') : 'tidak ada');
  console.log('FONT MASK = ', a.ok && b.ok ? 'BERFUNGSI SEMPURNA' : 'ADA PROBLEM');
  process.exit(0);
})().catch((e) => { console.error('E:', e.message); process.exit(1); });
