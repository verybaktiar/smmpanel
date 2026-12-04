// Tap lewat sendevent (level kernel /dev/input/eventN) — bukan `input tap`.
// TikTok menolak tap sintetis dari `input tap` di feed setelah beberapa saat;
// event mentah dari device touchscreen asli tidak melewati filter itu.
const { execFileSync } = require('child_process');
require('dotenv').config();

const ADB = process.env.ADB_PATH || 'C:/platform-tools/platform-tools/adb.exe';

function sh(args) {
  const joined = Array.isArray(args) ? args.join(' ') : args;
  return execFileSync(ADB, ['-s', '72d1b9490221', 'shell', joined], {
    encoding: 'utf8', timeout: 20000,
  }).trim();
}

// event7 = touchscreen asli (INPUT_PROP_DIRECT, ABS_MT_*, max x 1079 y 2339)
const DEV = '/dev/input/event7';

function ev(type, code, value) {
  return `sendevent ${DEV} ${type} ${code} ${value}`;
}

function tap(x, y, holdMs = 90) {
  const seq = [
    ev(3, 47, 0),      // ABS_MT_SLOT 0
    ev(3, 57, 777),    // ABS_MT_TRACKING_ID
    ev(3, 53, x),      // ABS_MT_POSITION_X
    ev(3, 54, y),      // ABS_MT_POSITION_Y
    ev(3, 58, 50),     // ABS_MT_PRESSURE
    ev(1, 330, 1),     // BTN_TOUCH down
    ev(0, 0, 0),       // SYN_REPORT
    `sleep ${(holdMs / 1000).toFixed(3)}`,
    ev(3, 58, 0),      // pressure 0
    ev(3, 57, 0xFFFFFFFF > 0 ? 4294967295 : 0), // tracking id -1 (unsigned)
    ev(1, 330, 0),     // BTN_TOUCH up
    ev(0, 0, 0),
  ];
  sh(seq.join('; '));
}

module.exports = { tap, sh, DEV };
