// Dump penuh layar "Pilih bahasa postingan" — SEMUA node dengan desc & bounds.
require('dotenv').config();
const farm = require('./src/adb-farm');
const DEV = '72d1b9490221';
(async () => {
  await farm.shell(DEV, ['shell', 'uiautomator', 'dump', '/sdcard/probe.xml']).catch(() => {});
  const xml = await farm.shell(DEV, ['shell', 'cat', '/sdcard/probe.xml']).catch(() => '');
  require('fs').writeFileSync('logs/probe-bahasa2.xml', String(xml || ''));
  const re = /<node[^>]*>/g;
  let m;
  const out = [];
  while ((m = re.exec(String(xml || ''))) !== null) {
    const tag = m[0];
    const g = (k) => { const r = new RegExp(k + '="([^"]*)"').exec(tag); return r ? r[1] : ''; };
    const t = g('text');
    const d = g('content-desc');
    const cls = (g('class') || '').split('.').pop();
    if (!t && !d) continue;
    out.push(`${g('clickable') === 'true' ? '[K]' : '   '} ${cls.padEnd(16)} "${t.slice(0, 50)}" desc="${d.slice(0, 30)}" ${g('bounds')}`);
  }
  console.log(out.join('\n'));
})().catch(e => console.error(e.message));
