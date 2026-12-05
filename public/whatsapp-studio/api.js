(() => {
  "use strict";
  const API_BASE = "https://professor-lido-api.waleedas044.workers.dev";
  const WEB_LOGIN = "https://nexus-lido-professor.vercel.app/login?next=%2Fwhatsapp";
  window.NEXUS_WHATSAPP_API = Object.freeze({
    base: API_BASE,
    url(path) {
      return API_BASE + "/api/whatsapp/" + String(path || "").replace(/^\/+/, "");
    },
    requireLogin() {
      try { window.top.location.replace(WEB_LOGIN); }
      catch (_) { window.location.replace(WEB_LOGIN); }
    }
  });
})();
