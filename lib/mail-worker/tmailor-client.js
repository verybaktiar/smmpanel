'use strict';
// Satu pintu pemilihan jalur tmailor. Sopir dan server tidak perlu tahu jalur
// mana yang aktif; cukup panggil createTmailorClient() dan pakai kontrak yang
// sama (createInbox, listMessages, getMessage, waitForOtp).
const cfg = require('./tmailor-config');

function createTmailorClient(opts) {
  opts = opts || {};
  const mode = String(opts.mode || cfg.mode()).toLowerCase();
  if (mode === 'web') {
    const { TmailorWebClient } = require('./tmailor-web');
    return new TmailorWebClient(opts);
  }
  const { TmailorClient } = require('./tmailor');
  return new TmailorClient(opts);
}

module.exports = { createTmailorClient };
