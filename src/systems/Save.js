const KEY = 'neon_solace_save_v1';

export const Save = {
  exists() { return !!localStorage.getItem(KEY); },
  write(data) { try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch (e) { return false; } },
  read() { try { const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : null; } catch (e) { return null; } },
  clear() { localStorage.removeItem(KEY); },
};
