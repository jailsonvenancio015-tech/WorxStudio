/* ============================================================================
   1. WEBASSEMBLY IN-MEMORY ENGINE
============================================================================ */
const WasmEngine = {
  instance: null,
  memory: null,

  async init() {
    try {
      const wasmBytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x0b, 0x02, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7e, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f,
        0x03, 0x03, 0x02, 0x00, 0x01,
        0x05, 0x03, 0x01, 0x00, 0x02,
        0x07, 0x1b, 0x03, 0x06, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 0x02, 0x00,
        0x07, 0x61, 0x6e, 0x61, 0x6c, 0x79, 0x7a, 0x65, 0x00, 0x00,
        0x04, 0x68, 0x61, 0x73, 0x68, 0x00, 0x01,
        0x0a, 0x7c, 0x02,
        0x4c, 0x01, 0x05, 0x7f, 0x03, 0x40, 0x20, 0x02, 0x20, 0x01, 0x49, 0x04, 0x40,
        0x20, 0x00, 0x20, 0x02, 0x6a, 0x2d, 0x00, 0x00, 0x21, 0x06,
        0x20, 0x06, 0x41, 0x20, 0x46, 0x20, 0x06, 0x41, 0x0a, 0x46, 0x72,
        0x20, 0x06, 0x41, 0x0d, 0x46, 0x72, 0x20, 0x06, 0x41, 0x09, 0x46, 0x72,
        0x04, 0x40, 0x41, 0x00, 0x21, 0x05, 0x05,
        0x20, 0x04, 0x41, 0x01, 0x6a, 0x21, 0x04, 0x20, 0x05, 0x45, 0x04, 0x40,
        0x20, 0x03, 0x41, 0x01, 0x6a, 0x21, 0x03, 0x41, 0x01, 0x21, 0x05, 0x0b, 0x0b,
        0x20, 0x02, 0x41, 0x01, 0x6a, 0x21, 0x02, 0x0c, 0x01, 0x0b, 0x0b,
        0x20, 0x03, 0xad, 0x42, 0x20, 0x86, 0x20, 0x04, 0xad, 0x84, 0x0b,
        0x2d, 0x01, 0x02, 0x7f, 0x41, 0x81, 0x84, 0x8f, 0x08, 0x21, 0x03,
        0x03, 0x40, 0x20, 0x02, 0x20, 0x01, 0x49, 0x04, 0x40, 0x20, 0x03,
        0x20, 0x00, 0x20, 0x02, 0x6a, 0x2d, 0x00, 0x00, 0x73,
        0x41, 0x93, 0x81, 0x80, 0x08, 0x6c, 0x21, 0x03,
        0x20, 0x02, 0x41, 0x01, 0x6a, 0x21, 0x02, 0x0c, 0x01, 0x0b, 0x0b, 0x20, 0x03, 0x0b
      ]);
      const { instance } = await WebAssembly.instantiate(wasmBytes);
      this.instance = instance;
      this.memory = instance.exports.memory;
    } catch (e) {
      console.warn("WASM fallback active:", e);
    }
  },

  analyzeText(text) {
    const clean = text.replace(/<[^>]*>/g, ' ').trim();
    if (!clean) return { words: 0, chars: 0, readTime: 0, hash: 0 };

    if (this.instance && this.memory) {
      const encoder = new TextEncoder();
      const encoded = encoder.encode(clean);
      const maxBytes = this.memory.buffer.byteLength - 64;
      const slice = encoded.subarray(0, maxBytes);
      const view = new Uint8Array(this.memory.buffer, 0, slice.length);
      view.set(slice);

      const packed = this.instance.exports.analyze(0, slice.length);
      const hash = this.instance.exports.hash(0, slice.length);
      const words = Number(packed >> 32n);
      const chars = Number(packed & 0xffffffffn);
      const readTime = Math.max(1, Math.ceil(words / 200));
      return { words, chars, readTime, hash };
    }

    const words = clean.split(/\s+/).filter(Boolean).length;
    const chars = clean.replace(/\s/g, '').length;
    return { words, chars, readTime: Math.max(1, Math.ceil(words / 200)), hash: clean.length };
  }
};

/* ============================================================================
   2. INDEXEDDB PERSISTENCE ENGINE
============================================================================ */
const DB_NAME = 'NotionStudioProDB_v4';
const DB_VERSION = 1;
const STORE_NAME = 'workspaces';

const StorageEngine = {
  db: null,

  async init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => { this.db = e.target.result; resolve(this.db); };
      req.onerror = (e) => reject(e.target.error);
    });
  },

  async loadState() {
    if (!this.db) return null;
    return new Promise((resolve) => {
      const tx = this.db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get('root_state');
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => resolve(null);
    });
  },

  async saveState(stateData) {
    const dot = document.getElementById('db-status-dot');
    const txt = document.getElementById('db-status-text');
    if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0';
    if (txt) txt.textContent = 'Salvando...';

    if (!this.db) return;
    return new Promise((resolve) => {
      const tx = this.db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({ id: 'root_state', data: stateData, updatedAt: Date.now() });
      tx.oncomplete = () => {
        setTimeout(() => {
          if (dot) dot.className = 'w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0';
          if (txt) txt.textContent = 'IndexedDB • WASM';
        }, 200);
        resolve();
      };
    });
  }
};

/* ============================================================================
   3. EXPANDED MINIMALIST VECTOR ICON COLLECTIONS (NATURE, ANIMALS & SYMBOLS)
============================================================================ */
const uid = () => 'id_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36).slice(-4);

// Expanded Fine-Line Minimalist Nature & Animals SVG Collection
const NATURE_MINIMAL_ICONS = [
  // Animais Minimalistas (22 variações)
  { id: 'nat_cat', name: 'Gato Minimalista', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75Z"/></svg>' },
  { id: 'nat_dog', name: 'Cachorro Minimalista', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 5.172C10 3.782 8.423 2.679 6.5 3c-2.823.47-4.113 6.006-4 7 .08.703 1.725 1.722 3.656 1 1.261-.472 1.96-1.45 2.344-2.5"/><path d="M14.267 5.172c0-1.39 1.577-2.493 3.5-2.172 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5"/><path d="M8 14v.5"/><path d="M16 14v.5"/><path d="M11.25 16.25h1.5L12 17l-.75-.75Z"/><path d="M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444c0-1.061-.162-2.2-.493-3.309m-9.243-6.082A8.801 8.801 0 0 1 12 5c.78 0 1.5.108 2.161.306"/></svg>' },
  { id: 'nat_fox', name: 'Raposa Origami', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="4 4 9 9 15 9 20 4 19 14 12 20 5 14 4 4"/><polyline points="9 9 12 15 15 9"/><circle cx="9.5" cy="12.5" r="0.8" fill="currentColor"/><circle cx="14.5" cy="12.5" r="0.8" fill="currentColor"/></svg>' },
  { id: 'nat_owl', name: 'Coruja Sábia', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l3 2h6l3-2 1 6a7 7 0 0 1-14 0l1-6z"/><circle cx="9.5" cy="10" r="2"/><circle cx="14.5" cy="10" r="2"/><path d="M11 13l1 1.5 1-1.5"/><path d="M8 18v2m8-2v2"/></svg>' },
  { id: 'nat_wolf', name: 'Lobo Geométrico', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l3 5h8l3-5 1 8-4 6-4 4-4-4-4-6 1-8z"/><path d="M9 12h1m4 0h1"/><path d="M11 16h2"/></svg>' },
  { id: 'nat_rabbit', name: 'Coelho Minimal', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 16a3 3 0 0 1 2.24 5"/><path d="M18 12h.01"/><path d="M18 21h-8a4 4 0 0 1-4-4 7 7 0 0 1 7-7h.2L9.6 6.4a1 1 0 1 1 2.8-2.8L15.8 7h.2c3.3 0 6 2.7 6 6v1a2 2 0 0 1-2 2h-1a3 3 0 0 0-3 3"/><path d="M20 8.54V4a2 2 0 1 0-4 0v3"/><path d="M7.612 12.524a3 3 0 1 0-1.6 4.3"/></svg>' },
  { id: 'nat_bird', name: 'Pássaro Livre', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16 7h.01"/><path d="M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20"/><path d="m20 7 2 .5-2 .5"/><path d="M10 18v3"/><path d="M14 17.75V21"/><path d="M7 18a6 6 0 0 0 3.84-10.61"/></svg>' },
  { id: 'nat_swan', name: 'Cisne Elegante', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5a2 2 0 0 0-2 2c0 3 2 5 2 8H6c0 3 3 5 8 5 4 0 7-2 7-6 0-3-2-5-4-6"/><path d="M15 5h2l-1 1.5"/><path d="M4 20h16"/></svg>' },
  { id: 'nat_fish', name: 'Peixe Zen', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-3.44 6-7 6s-7.56-2.53-8.5-6Z"/><path d="M18 12v.5"/><path d="M16 17.93a9.77 9.77 0 0 1 0-11.86"/><path d="M7 10.67C7 8 5.58 5.97 2.73 5.5c-1 1.5-1 5 .23 6.5-1.24 1.5-1.24 5-.23 6.5C5.58 18.03 7 16 7 13.33"/></svg>' },
  { id: 'nat_turtle', name: 'Tartaruga Calma', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m12 10 2 4v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3a8 8 0 1 0-16 0v3a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-3l2-4h4Z"/><path d="M4.82 7.9 8 10"/><path d="M15.18 7.9 12 10"/><path d="M16.93 10H20a2 2 0 0 1 0 4H2"/></svg>' },
  { id: 'nat_butterfly', name: 'Borboleta Fina', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M12 8c-3-4-8-3-8 1 0 2.5 2 4 4 4-2 1-3 3-1 5 2 1.5 4 0 5-3"/><path d="M12 8c3-4 8-3 8 1 0 2.5-2 4-4 4 2 1 3 3 1 5-2 1.5-4 0-5-3"/></svg>' },
  { id: 'nat_bee', name: 'Abelha Minimal', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="14" rx="4" ry="5"/><path d="M8.5 13h7m-7 3h7"/><circle cx="12" cy="7" r="2"/><path d="M9 10c-3-2-5 0-4 2.5M15 10c3-2 5 0 4 2.5"/></svg>' },
  { id: 'nat_whale', name: 'Baleia Oceano', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14c0-4 4-7 9-7 4 0 7 2 8 5l2-2v5c0 3-3 5-8 5H7c-2.5 0-4-2-4-6z"/><circle cx="8" cy="13" r="0.8" fill="currentColor"/><path d="M12 4v3m-2-2 2 2 2-2"/></svg>' },
  { id: 'nat_deer', name: 'Cervo Floresta', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v5l2 2m6-7v5l-2 2"/><path d="M7 5H5M17 5h2"/><path d="M8 11h8l-1 7-3 3-3-3-1-7z"/></svg>' },
  { id: 'nat_bear', name: 'Urso Nórdico', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="6.5" r="2.5"/><circle cx="12" cy="13" r="7"/><circle cx="9.5" cy="11.5" r="0.8" fill="currentColor"/><circle cx="14.5" cy="11.5" r="0.8" fill="currentColor"/><ellipse cx="12" cy="15" rx="2.2" ry="1.5"/></svg>' },
  { id: 'nat_panda', name: 'Panda Zen', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="6" r="2.2"/><circle cx="12" cy="13" r="7"/><ellipse cx="9.2" cy="12" rx="1.6" ry="1.2"/><ellipse cx="14.8" cy="12" rx="1.6" ry="1.2"/><path d="M11 16h2"/></svg>' },
  { id: 'nat_lion', name: 'Leão Solar', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><path d="M10.5 11h.01M13.5 11h.01M11 14h2"/></svg>' },
  { id: 'nat_penguin', name: 'Pinguim Ártico', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 8a4 4 0 0 1 8 0v8a4 4 0 0 1-8 0V8z"/><path d="M8 10l-3 3m11-3l3 3"/><path d="M11 8h2l-1 1.5z"/><path d="M9 20h2m2 0h2"/></svg>' },
  { id: 'nat_snake', name: 'Serpente Ouroboros', cat: 'Animais', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4a8 8 0 1 0 7.5 5.2"/><path d="M16 4l3.5 1.2L18 8.5"/></svg>' },

  // Plantas, Botânica & Elementos (17 variações)
  { id: 'nat_leaf', name: 'Folha Botânica', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/></svg>' },
  { id: 'nat_sprout', name: 'Broto Crescimento', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/></svg>' },
  { id: 'nat_pine', name: 'Pinheiro Minimal', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7H17Z"/><path d="M12 22v-3"/></svg>' },
  { id: 'nat_tree', name: 'Árvore Serena', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 13v8"/><path d="M12 3a6 6 0 0 0-5.1 9.1A4.5 4.5 0 0 0 8.5 20h7a4.5 4.5 0 0 0 1.6-7.9A6 6 0 0 0 12 3z"/></svg>' },
  { id: 'nat_flower', name: 'Flor de Lótus', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M12 16.5A4.5 4.5 0 1 1 7.5 12 4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 1 1 4.5 4.5 4.5 4.5 0 1 1-4.5 4.5"/><path d="M12 7.5V9"/><path d="M7.5 12H9"/><path d="M16.5 12H15"/><path d="M12 16.5V15"/></svg>' },
  { id: 'nat_clover', name: 'Trevo Quatro Folhas', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16.17 7.83 2 22"/><path d="M4.02 12a2.827 2.827 0 1 1 3.81-4.17A2.827 2.827 0 1 1 12 4.02a2.827 2.827 0 1 1 4.17 3.81A2.827 2.827 0 1 1 19.98 12a2.827 2.827 0 1 1-3.81 4.17A2.827 2.827 0 1 1 12 19.98a2.827 2.827 0 1 1-4.17-3.81A1 1 0 1 1 4 12"/></svg>' },
  { id: 'nat_cactus', name: 'Cacto Deserto', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18"/><path d="M12 12H8a2 2 0 0 1-2-2V8"/><path d="M12 10h4a2 2 0 0 0 2-2V6"/><path d="M8 21h8"/></svg>' },
  { id: 'nat_monstera', name: 'Folha Monstera', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V9"/><path d="M12 3c-5 0-8 4-8 8 0 3 2 6 8 6s8-3 8-6c0-4-3-8-8-8z"/><path d="M6 10h3m6 0h3M7 14h2m6 0h2"/></svg>' },
  { id: 'nat_fern', name: 'Samambaia Fina', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V4"/><path d="M12 7l-4-2m4 2l4-2M12 11l-5-2m5 2l5-2M12 15l-5-2m5 2l5-2"/></svg>' },
  { id: 'nat_mushroom', name: 'Cogumelo Bosque', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13a8 8 0 0 1 16 0H4z"/><path d="M10 13v6a2 2 0 0 0 4 0v-6"/></svg>' },
  { id: 'nat_tulip', name: 'Tulipa Minimal', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 13v8"/><path d="M12 18c-3 0-5-2-5-4"/><path d="M8 4l4 3 4-3v5a4 4 0 0 1-8 0V4z"/></svg>' },
  { id: 'nat_olive', name: 'Ramo de Oliveira', cat: 'Plantas', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19C9 15 14 10 19 5"/><ellipse cx="10" cy="10" rx="2" ry="3.5" transform="rotate(-45 10 10)"/><ellipse cx="14" cy="14" rx="2" ry="3.5" transform="rotate(-45 14 14)"/><ellipse cx="15" cy="7" rx="1.8" ry="3" transform="rotate(-45 15 7)"/></svg>' },
  { id: 'nat_mountain', name: 'Montanha Alpina', cat: 'Elementos', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m8 3 4 8 5-5 5 15H2L8 3z"/><path d="M4.14 15.08c2.62-1.57 5.24-1.43 7.86.42 2.74 1.94 5.49 2 8.23.19"/></svg>' },
  { id: 'nat_wave', name: 'Onda Minimal', cat: 'Elementos', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/><path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1"/></svg>' },
  { id: 'nat_sun', name: 'Sol Radiante', cat: 'Elementos', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>' },
  { id: 'nat_moon', name: 'Lua Crescente', cat: 'Elementos', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>' },
  { id: 'nat_polaris', name: 'Estrela Polar', cat: 'Elementos', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2z"/></svg>' }
];

// Geometry, Sacred Symbols & Luxury Minimalist Vectors
const SYMBOL_MINIMAL_ICONS = [
  { id: 'sym_cube', name: 'Cubo Isométrico', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>' },
  { id: 'sym_prism', name: 'Prisma Óptico', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3 21 19 3 19 12 3"/><line x1="12" y1="3" x2="12" y2="19"/><line x1="3" y1="19" x2="12" y2="12"/><line x1="21" y1="19" x2="12" y2="12"/></svg>' },
  { id: 'sym_infinity', name: 'Infinito Fluido', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg>' },
  { id: 'sym_mandala', name: 'Mandala Geométrica', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="12 3 19.8 16.5 4.2 16.5 12 3"/><polygon points="12 21 4.2 7.5 19.8 7.5 12 21"/></svg>' },
  { id: 'sym_spiral', name: 'Espiral Áurea', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12c0-1.1.9-2 2-2s2 .9 2 2-.9 2-2 2c-2.2 0-4-1.8-4-4s1.8-4 4-4 4 1.8 4 4c0 3.3-2.7 6-6 6s-6-2.7-6-6 2.7-6 6-6c4.4 0 8 3.6 8 8s-3.6 8-8 8"/></svg>' },
  { id: 'sym_eye', name: 'Olho Visionário', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>' },
  { id: 'sym_key', name: 'Chave Mestra', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>' },
  { id: 'sym_compass', name: 'Bússola Norte', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>' },
  { id: 'sym_hourglass', name: 'Ampulheta Tempo', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>' },
  { id: 'sym_feather', name: 'Pena Editorial', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>' },
  { id: 'sym_crown', name: 'Coroa Minimal', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/></svg>' },
  { id: 'sym_atom', name: 'Órbita Atômica', svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1.5" fill="currentColor"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(30 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-30 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(90 12 12)"/></svg>' }
];

const REAL_LUCIDE_ICONS = [
  'sparkles','zap','flame','target','compass','layers','cpu','database','code-2','terminal',
  'folder','folder-open','file-code','file-text','book-open','bookmark','calendar','clock',
  'check-circle-2','alert-triangle','shield','lock','key','globe','wifi','cloud','server',
  'activity','bar-chart-2','pie-chart','trending-up','git-branch','git-commit','box','package',
  'search','filter','sliders','settings','wrench','hammer','pen-tool','edit-3','copy','trash-2',
  'star','heart','eye','sun','moon','droplets','wind','mountain','home','briefcase','award','flag',
  'grid','layout','columns','rows','sidebar','maximize-2','minimize-2','aperture','anchor','atom',
  'bell','bluetooth','camera','cast','clipboard','command','credit-card','disc','download','upload',
  'brain','bot','rocket','lightbulb','puzzle','gem','trophy','music','film','gamepad-2','coffee','leaf'
];

const EMOJI_LIST = [
  '🚀','🧠','📄','💡','📌','✅','🔥','⚡','🎯','📚','🗂️','📊','📈','🛠️','💻','🎨',
  '🌟','💎','🏆','📅','📝','🔍','🔒','🔑','🧩','🧭','🌱','🌿','🌊','☀️','🌙','⭐',
  '🦊','🐱','🐶','🦉','🐺','🐰','🐻','🦌','🐋','🐬','🦋','🐝','🐢','🕊️','🐠','🌵',
  '🌸','🌻','🍀','🍄','🌲','🌴','🍁','🍂','🌾','💐','🌷','🌹','🪴','🎋','🎍','🪷'
];

const THEMES_CATALOG = [
  { id: 'dark', name: 'Escuro Obsidiana', bg: '#0D0D0F', sidebar: '#121215', accent: '#60A5FA', desc: 'Contraste profundo e elegante.' },
  { id: 'sepia', name: 'Sépia Editorial', bg: '#F6F1E7', sidebar: '#EDE5D5', accent: '#B45309', desc: 'Tom de papel quente confortável.' },
  { id: 'jade', name: 'Jade Esmeralda', bg: '#0A1411', sidebar: '#0E1B17', accent: '#10B981', desc: 'Verde mineral calmo para foco.' },
  { id: 'ruby', name: 'Rubi Carmesim', bg: '#140B0E', sidebar: '#1B0F13', accent: '#F43F5E', desc: 'Atmosfera sofisticada em vinho.' },
  { id: 'indigo', name: 'Meia-Noite Índigo', bg: '#0B0D17', sidebar: '#101322', accent: '#818CF8', desc: 'Azul estelar para engenharia.' },
  { id: 'nord', name: 'Nord Ártico', bg: '#282D37', sidebar: '#22262F', accent: '#88C0D0', desc: 'Paleta escandinava equilibrada.' },
  { id: 'light', name: 'Claro Papel', bg: '#FCFCFB', sidebar: '#F5F5F3', accent: '#2563EB', desc: 'Minimalismo clássico de papel.' }
];

const COVERS_GALLERY = [
  { name: 'Obsidiana Deep', css: 'linear-gradient(135deg, #090d16 0%, #1e293b 50%, #334155 100%)' },
  { name: 'Jade Floresta', css: 'linear-gradient(135deg, #064e3b 0%, #059669 100%)' },
  { name: 'Rubi Veludo', css: 'linear-gradient(135deg, #4c0519 0%, #be123c 100%)' },
  { name: 'Sépia Dourado', css: 'linear-gradient(120deg, #d97706 0%, #f59e0b 100%)' },
  { name: 'Crepúsculo Índigo', css: 'linear-gradient(135deg, #312e81 0%, #6366f1 100%)' },
  { name: 'Aurora Boreal', css: 'linear-gradient(120deg, #0d9488 0%, #38bdf8 100%)' }
];

const NOTION_COLORS = [
  { id: 'default', label: 'Padrão', dot: '#9CA3AF' },
  { id: 'gray', label: 'Cinza', dot: '#787774' },
  { id: 'brown', label: 'Marrom', dot: '#B47B63' },
  { id: 'orange', label: 'Laranja', dot: '#F59E0B' },
  { id: 'yellow', label: 'Amarelo', dot: '#EAB308' },
  { id: 'green', label: 'Verde', dot: '#10B981' },
  { id: 'blue', label: 'Azul', dot: '#60A5FA' },
  { id: 'purple', label: 'Roxo', dot: '#A855F7' },
  { id: 'pink', label: 'Rosa', dot: '#EC4899' },
  { id: 'red', label: 'Vermelho', dot: '#F43F5E' }
];

const SLASH_COMMANDS = [
  { type: 'paragraph', label: 'Texto', desc: 'Parágrafo minimalista.', icon: 'type' },
  { type: 'h1', label: 'Título 1', desc: 'Cabeçalho principal.', icon: 'heading-1' },
  { type: 'h2', label: 'Título 2', desc: 'Subtítulo intermediário.', icon: 'heading-2' },
  { type: 'h3', label: 'Título 3', desc: 'Subtítulo compacto.', icon: 'heading-3' },
  { type: 'todo', label: 'Lista de Tarefas', desc: 'Checklist interativo.', icon: 'check-square' },
  { type: 'bullet', label: 'Lista com Marcadores', desc: 'Tópicos organizados.', icon: 'list' },
  { type: 'numbered', label: 'Lista Numerada', desc: 'Passos sequenciais.', icon: 'list-ordered' },
  { type: 'toggle', label: 'Toggle (Alternância)', desc: 'Oculte e expanda detalhes.', icon: 'chevron-right-square' },
  { type: 'callout', label: 'Frase de Destaque', desc: 'Caixa destacada com ícone.', icon: 'sparkles' },
  { type: 'quote', label: 'Citação', desc: 'Bloco de citação.', icon: 'quote' },
  { type: 'toc', label: 'Índice Automático (Sumário)', desc: 'Lista clicável dos títulos da página.', icon: 'list-tree' },
  { type: 'simpletable', label: 'Tabela Minimalista Editável', desc: 'Tabela limpa com linhas e colunas.', icon: 'table-2' },
  { type: 'bookmark', label: 'Marcador Visual (Bookmark)', desc: 'Cartão elegante para links e referências.', icon: 'bookmark' },
  { type: 'timer', label: 'Cronômetro / Contador Embutido', desc: 'Timer regressivo direto no documento.', icon: 'timer' },
  { type: 'spreadsheet', label: 'Planilha Avançada (=SUM, =IF)', desc: 'Grade com fórmulas e gráfico.', icon: 'sheet' },
  { type: 'code', label: 'Estúdio de Código & Preview', desc: 'Multi-arquivos e sandbox.', icon: 'code-2' },
  { type: 'database', label: 'Banco de Dados Multi-Visão', desc: 'Tabela, Kanban, Calendário.', icon: 'table' },
  { type: 'progress', label: 'Barra de Progresso', desc: 'Controle visual percentual.', icon: 'gauge' },
  { type: 'canvas', label: 'Quadro Canvas', desc: 'Desenho livre e setas.', icon: 'pen-tool' },
  { type: 'math', label: 'Equação Matemática', desc: 'Renderização KaTeX.', icon: 'sigma' },
  { type: 'image', label: 'Imagem + Upload', desc: 'Imagem responsiva.', icon: 'image' },
  { type: 'subpage', label: 'Subpágina', desc: 'Nova subpágina vinculada.', icon: 'file-plus' },
  { type: 'divider', label: 'Divisor', desc: 'Linha horizontal.', icon: 'minus' }
];

const DEFAULT_ASSISTANT_PLUGINS = [
  {
    id: 'plg_calc',
    name: 'Calculadora Científica & Conversor',
    icon: '🧮',
    desc: 'Calculadora rápida e conversor de unidades em janela flutuante.',
    width: 340,
    height: 410,
    code: `<!DOCTYPE html><html><head><style>
body{margin:0;padding:12px;background:#141418;color:#f4f4f5;font-family:Inter,sans-serif;display:flex;flex-direction:column;height:100vh;box-sizing:border-box}
input{width:100%;padding:10px;border-radius:8px;border:1px solid rgba(255,255,255,.12);background:#0c0c0e;color:#60a5fa;font-family:monospace;font-size:18px;text-align:right;box-sizing:border-box;margin-bottom:8px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;flex:1}
button{border:1px solid rgba(255,255,255,.08);background:#1e1e24;color:#fff;border-radius:8px;font-size:14px;font-weight:600;cursor:pointer}
button:hover{background:#2b2b34}
.op{color:#60a5fa}.eq{background:#60a5fa;color:#09090b;font-weight:700}
</style></head><body>
<input id="d" readonly value="0"/>
<div class="grid">
<button onclick="clr()" class="op">C</button><button onclick="add('(')" class="op">(</button><button onclick="add(')')" class="op">)</button><button onclick="add('/')" class="op">÷</button>
<button onclick="add('7')">7</button><button onclick="add('8')">8</button><button onclick="add('9')">9</button><button onclick="add('*')" class="op">×</button>
<button onclick="add('4')">4</button><button onclick="add('5')">5</button><button onclick="add('6')">6</button><button onclick="add('-')" class="op">−</button>
<button onclick="add('1')">1</button><button onclick="add('2')">2</button><button onclick="add('3')">3</button><button onclick="add('+')" class="op">+</button>
<button onclick="add('0')">0</button><button onclick="add('.')">.</button><button onclick="add('Math.sqrt(')" class="op">√</button><button onclick="calc()" class="eq">=</button>
</div>
<script>
const d=document.getElementById('d');
function add(v){d.value=d.value==='0'?v:d.value+v}
function clr(){d.value='0'}
function calc(){try{d.value=Function('return '+d.value)()}catch{d.value='Erro'}}
<\/script></body></html>`
  },
  {
    id: 'plg_canvas_waves',
    name: 'Canvas Partículas & Ondas Zen',
    icon: '🌊',
    desc: 'Simulação interativa em HTML5 Canvas que reage ao movimento do mouse.',
    width: 440,
    height: 320,
    code: `<!DOCTYPE html><html><head><style>
body{margin:0;overflow:hidden;background:#090d16;font-family:sans-serif}
canvas{display:block;width:100vw;height:100vh}
.hud{position:fixed;top:8px;left:10px;color:rgba(255,255,255,.65);font-size:11px;pointer-events:none}
</style></head><body>
<div class="hud">Mova o mouse para atrair as partículas Canvas 2D</div>
<canvas id="c"></canvas>
<script>
const c=document.getElementById('c'),ctx=c.getContext('2d');
let w,h,mx=-999,my=-999;
function resize(){w=c.width=innerWidth;h=c.height=innerHeight}
resize();onresize=resize;
onmousemove=e=>{mx=e.clientX;my=e.clientY};
const pts=Array.from({length:65},()=>({x:Math.random()*500,y:Math.random()*400,vx:(Math.random()-.5)*1.4,vy:(Math.random()-.5)*1.4}));
function loop(){
  ctx.fillStyle='rgba(9,13,22,0.22)';ctx.fillRect(0,0,w,h);
  pts.forEach(p=>{
    const dx=mx-p.x,dy=my-p.y,dist=Math.hypot(dx,dy);
    if(dist<140){p.vx+=dx*0.0008;p.vy+=dy*0.0008}
    p.x+=p.vx;p.y+=p.vy;
    if(p.x<0||p.x>w)p.vx*=-1;if(p.y<0||p.y>h)p.vy*=-1;
    ctx.fillStyle='#38bdf8';ctx.beginPath();ctx.arc(p.x,p.y,2.2,0,Math.PI*2);ctx.fill();
  });
  requestAnimationFrame(loop);
}
loop();
<\/script></body></html>`
  },
  {
    id: 'plg_habits',
    name: 'Rastreador de Hábitos & Água',
    icon: '💧',
    desc: 'Mini painel compacto para registrar hidratação e micro-hábitos diários.',
    width: 330,
    height: 290,
    code: `<!DOCTYPE html><html><head><style>
body{margin:0;padding:14px;background:#141418;color:#f4f4f5;font-family:Inter,sans-serif}
.card{background:#1d1d24;border:1px solid rgba(255,255,255,.09);border-radius:10px;padding:10px;margin-bottom:8px}
button{background:#10b981;color:#052e16;border:0;padding:6px 12px;border-radius:6px;font-weight:700;cursor:pointer;font-size:12px}
</style></head><body>
<div class="card">
  <div style="font-size:12px;font-weight:700;margin-bottom:6px">💧 Hidratação Diária: <span id="w">0</span> / 8 copos</div>
  <button onclick="document.getElementById('w').textContent=++c">+1 Copo (250ml)</button>
</div>
<div class="card" style="font-size:12px">
  <label style="display:block;margin-bottom:6px"><input type="checkbox"> 15 min de leitura sem telas</label>
  <label style="display:block;margin-bottom:6px"><input type="checkbox"> Revisar 1 Única Missão TDAH</label>
  <label style="display:block"><input type="checkbox"> Pausa de alongamento</label>
</div>
<script>let c=0;<\/script></body></html>`
  },
  {
    id: 'plg_palette',
    name: 'Gerador de Paletas & CSS',
    icon: '🎨',
    desc: 'Gere cores harmônicas instantâneas e copie o código HEX/CSS.',
    width: 360,
    height: 300,
    code: `<!DOCTYPE html><html><head><style>
body{margin:0;padding:12px;background:#141418;color:#fff;font-family:Inter,sans-serif}
.row{display:flex;gap:6px;height:140px;margin-bottom:10px}
.sw{flex:1;border-radius:8px;display:flex;align-items:flex-end;justify-content:center;padding:6px;font-family:monospace;font-size:11px;font-weight:700;cursor:pointer;text-shadow:0 1px 3px rgba(0,0,0,.8)}
button{width:100%;padding:8px;border-radius:8px;border:0;background:#818cf8;color:#0f172a;font-weight:700;cursor:pointer}
</style></head><body>
<div class="row" id="r"></div>
<button onclick="gen()">✨ Gerar Nova Paleta Harmônica</button>
<script>
function gen(){
  const base=Math.floor(Math.random()*360);
  const r=document.getElementById('r');r.innerHTML='';
  for(let i=0;i<4;i++){
    const h=(base+i*38)%360;
    const col=\`hsl(\${h},72%,56%)\`;
    const d=document.createElement('div');d.className='sw';d.style.background=col;d.textContent=col;
    d.onclick=()=>{navigator.clipboard?.writeText(col);d.textContent='Copiado!';};
    r.appendChild(d);
  }
}
gen();
<\/script></body></html>`
  }
];

/* ============================================================================
   4. ICON RENDERING ENGINE (CUSTOM SIZE, HEX COLOR, STROKE WIDTH & FRAMES)
============================================================================ */
function _renderIconBase(iconValue, sizeClass = 'w-4 h-4', textSizeClass = 'text-sm', styleOpts = null) {
  if (!iconValue) return `<span class="${textSizeClass} leading-none">📄</span>`;
  const val = String(iconValue);

  const pxSize = styleOpts?.size ? `${styleOpts.size}px` : null;
  const customColor = styleOpts?.color || '';
  const strokeWidth = styleOpts?.stroke || 1.6;
  const frame = styleOpts?.frame || 'none';

  const inlineDimStyle = pxSize ? `width:${pxSize};height:${pxSize};` : '';
  const inlineColorStyle = customColor ? `color:${customColor};` : '';
  const frameClass = frame && frame !== 'none' ? 'icon-frame-' + frame : '';
  const frameBgStyle = (frame === 'pill' && customColor) ? `background:${customColor}22;` : (frame === 'pill' ? 'background:rgba(96,165,250,0.16);' : '');

  let inner = '';

  if (val.startsWith('data:image/') || val.startsWith('http://') || val.startsWith('https://')) {
    inner = `<img src="${escapeAttr(val)}" style="${inlineDimStyle}" class="${pxSize ? '' : sizeClass} object-contain rounded shrink-0 inline-block" alt="icon" />`;
  } else if (val.startsWith('nature:')) {
    const id = val.slice(7);
    const found = NATURE_MINIMAL_ICONS.find(x => x.id === id);
    if (found) {
      const sizedSvg = found.svg.replace('stroke-width="1.6"', `stroke-width="${strokeWidth}"`);
      inner = `<span style="${inlineDimStyle}${inlineColorStyle}" class="${pxSize ? '' : sizeClass} ${customColor ? '' : 'n-accent-text'} inline-flex items-center justify-center shrink-0">${sizedSvg}</span>`;
    }
  } else if (val.startsWith('symbol:')) {
    const id = val.slice(7);
    const found = SYMBOL_MINIMAL_ICONS.find(x => x.id === id);
    if (found) {
      const sizedSvg = found.svg.replace('stroke-width="1.6"', `stroke-width="${strokeWidth}"`);
      inner = `<span style="${inlineDimStyle}${inlineColorStyle}" class="${pxSize ? '' : sizeClass} ${customColor ? '' : 'n-accent-text'} inline-flex items-center justify-center shrink-0">${sizedSvg}</span>`;
    }
  } else if (val.startsWith('lucide:')) {
    const name = val.slice(7);
    inner = `<i data-lucide="${escapeAttr(name)}" stroke-width="${strokeWidth}" style="${inlineDimStyle}${inlineColorStyle}" class="${pxSize ? '' : sizeClass} ${customColor ? '' : 'n-accent-text'} shrink-0"></i>`;
  } else {
    const fontPx = styleOpts?.size ? `font-size:${Math.round(styleOpts.size * 0.85)}px;line-height:1;` : '';
    inner = `<span style="${fontPx}" class="${pxSize ? '' : textSizeClass} leading-none shrink-0">${escapeHtml(val)}</span>`;
  }

  if (frame !== 'none' && styleOpts) {
    return `<span style="${inlineColorStyle}${frameBgStyle}" class="inline-flex items-center justify-center ${frameClass} transition">${inner}</span>`;
  }
  return inner;
}

/* ============================================================================
   5. GLOBAL APPLICATION STATE
============================================================================ */
let AppState = {
  theme: 'dark',
  accentColor: '#60A5FA',
  borderRadius: 10,
  focusMode: false,
  adhdMode: false,
  adhdBionicFocus: true,
  adhdMission: 'Refinar layout minimalista e testar personalização avançada de ícones',
  adhdCompletedCount: 0,
  adhdBrainDump: [
    'Testar controle de tamanho e cor do ícone',
    'Experimentar efeitos de texto na barra superior'
  ],
  sidebarOpen: true,
  ribbonOpen: true,
  viewMode: 'page',
  activeWorkspaceId: 'ws_default',
  activePageId: 'page_welcome',
  orbPos: { right: 22, bottom: 38 },
  customPlugins: [...DEFAULT_ASSISTANT_PLUGINS],
  workspaces: [
    { id: 'ws_default', name: 'WorxStudios', icon: 'N' },
    { id: 'ws_personal', name: 'Segundo Cérebro & TDAH', icon: '🧠' }
  ],
  folders: [
    { id: 'fld_eng', workspaceId: 'ws_default', name: 'Engenharia & Design', icon: 'symbol:sym_prism', color: '#60A5FA', expanded: true },
    { id: 'fld_fin', workspaceId: 'ws_default', name: 'Planilhas & Gestão', icon: 'lucide:bar-chart-2', color: '#10B981', expanded: true },
    { id: 'fld_adhd', workspaceId: 'ws_default', name: 'Rotina & Foco TDAH', icon: 'nature:nat_fox', color: '#F59E0B', expanded: true }
  ],
  pages: {},
  inbox: [
    { id: 'inb_1', title: 'Estúdio de Ícones Personalizáveis', text: 'Ajuste tamanho (18px–88px), cor HEX, moldura (Vidro, Pílula, Contorno) e espessura do traço SVG.', time: 'Agora', read: false },
    { id: 'inb_2', title: 'Barra Tipográfica Completa', text: 'Personalize fontes (Inter, Jakarta, Merriweather, Playfair, Mono, Caveat), tracking, alinhamento, gradientes e molduras.', time: '2m atrás', read: false },
    { id: 'inb_3', title: 'Novos Blocos Minimalistas', text: 'Experimente Índice Automático (/toc), Tabela Editável (/simpletable), Bookmark (/bookmark) e Cronômetro (/timer).', time: '5m atrás', read: false }
  ]
};

let activeSlashBlockId = null;
let slashFilterQuery = '';
let activeEmojiTarget = null;
let draggedBlockId = null;
let rightDrawerMode = null;
let saveTimer = null;
let selectedBlockIds = new Set();
let FloatingWindows = [];
let nextWinZ = 60;
let activeAssistantTab = 'plugins';
let lastFocusedBlockId = null;

/* ============================================================================
   6. SEED DATA
============================================================================ */
function createSeedSpreadsheetBlock() {
  return {
    id: uid(),
    type: 'spreadsheet',
    sheetTitle: 'Planilha Avançada — Orçamento & KPIs (=SUM, =AVG, =IF)',
    rowsCount: 6,
    colsCount: 5,
    formatCurrency: true,
    cells: {
      'A1': 'Projeto / Módulo', 'B1': 'Receita', 'C1': 'Custo', 'D1': 'Lucro Líquido', 'E1': 'Status',
      'A2': 'Plataforma Cloud', 'B2': '18500', 'C2': '4200', 'D2': '=B2-C2', 'E2': '=IF(D2>8000,"Alta Margem","Revisar")',
      'A3': 'App Mobile Pro', 'B3': '12400', 'C3': '3800', 'D3': '=B3-C3', 'E3': '=IF(D3>8000,"Alta Margem","Revisar")',
      'A4': 'Automação IA', 'B4': '9600', 'C4': '2900', 'D4': '=B4-C4', 'E4': '=IF(D4>8000,"Alta Margem","Revisar")',
      'A5': 'TOTAL GERAL', 'B5': '=SUM(B2:B4)', 'C5': '=SUM(C2:C4)', 'D5': '=SUM(D2:D4)', 'E5': '=COUNT(B2:B4)',
      'A6': 'MÉDIA MENSAL', 'B6': '=AVG(B2:B4)', 'C6': '=AVG(C2:C4)', 'D6': '=AVG(D2:D4)', 'E6': '=MAX(D2:D4)'
    }
  };
}

function createSeedCodeStudioBlock() {
  return {
    id: uid(),
    type: 'code',
    studioTitle: 'Estúdio & Gerenciador de Código Multi-Arquivo',
    activeFileIdx: 0,
    viewMode: 'split',
    files: [
      {
        id: uid(),
        name: 'index.html',
        language: 'html',
        content: `<div style="font-family:Inter,sans-serif;padding:14px;background:#0f172a;color:#f8fafc;border-radius:10px;">
  <h3 style="margin:0 0 6px;color:#38bdf8;">⚡ Preview Sandbox ao Vivo</h3>
  <p style="margin:0 0 10px;color:#94a3b8;font-size:13px;">Edite o código ao lado e veja o resultado instantâneo.</p>
  <button onclick="document.getElementById('st').textContent='Executado: ' + new Date().toLocaleTimeString()"
          style="background:#38bdf8;color:#0f172a;border:0;padding:6px 12px;border-radius:6px;font-weight:700;cursor:pointer;">
    Testar Clique
  </button>
  <span id="st" style="margin-left:8px;font-size:12px;color:#34d399;">Pronto</span>
</div>`
      },
      {
        id: uid(),
        name: 'README.md',
        language: 'markdown',
        content: `# Documentação Rápida\n\nAlterne entre **Código**, **Split** e **Preview** nesta barra superior.`
      }
    ]
  };
}

function createSeedDatabaseBlock() {
  return {
    id: uid(),
    type: 'database',
    dbTitle: 'Rastreador de Entregas & Sprints',
    activeView: 'table',
    filterText: '',
    columns: [
      { id: 'col_title', name: 'Entrega', type: 'title' },
      { id: 'col_status', name: 'Status', type: 'status', options: ['A Fazer', 'Em Progresso', 'Revisão', 'Concluído'] },
      { id: 'col_tag', name: 'Área', type: 'select', options: ['Core', 'UI/UX', 'Plugins', 'TDAH'] },
      { id: 'col_date', name: 'Prazo', type: 'date' },
      { id: 'col_points', name: 'Pts', type: 'number' },
      { id: 'col_done', name: 'Ok', type: 'checkbox' }
    ],
    rows: [
      { id: uid(), col_title: 'Estúdio de Ícones (Tamanho, Cor, Moldura, Traço & Upload)', col_status: 'Concluído', col_tag: 'UI/UX', col_date: '2026-11-21', col_points: 13, col_done: true },
      { id: uid(), col_title: 'Barra Tipográfica Completa & Efeitos de Texto', col_status: 'Concluído', col_tag: 'Core', col_date: '2026-11-21', col_points: 8, col_done: true },
      { id: uid(), col_title: 'Assistente Flutuante + Janelas Redimensionáveis', col_status: 'Em Progresso', col_tag: 'Plugins', col_date: '2026-11-22', col_points: 8, col_done: false }
    ]
  };
}

function buildInitialData() {
  const welcomeId = 'page_welcome';
  const adhdGuideId = 'page_adhd_routine';

  AppState.pages[welcomeId] = {
    id: welcomeId,
    workspaceId: 'ws_default',
    folderId: 'fld_eng',
    parentId: null,
    title: 'Estúdio Minimalista — Design, Dados & Foco',
    icon: 'nature:nat_fox',
    iconStyle: { size: 48, color: '#60A5FA', frame: 'glass', stroke: 1.6 },
    cover: { css: 'linear-gradient(135deg, #090d16 0%, #1e293b 50%, #334155 100%)', position: 50 },
    favorite: true,
    inTrash: false,
    font: 'sans',
    smallText: false,
    fullWidth: false,
    locked: false,
    expanded: true,
    createdAt: Date.now() - 3600000,
    updatedAt: Date.now(),
    comments: [
      { id: uid(), author: 'Studio Pro', text: 'Clique no ícone da raposa acima para ajustar tamanho, cor, moldura ou escolher entre dezenas de animais e símbolos minimalistas!', time: 'Agora' }
    ],
    snapshots: [],
    blocks: [
      {
        id: uid(),
        type: 'callout',
        icon: 'symbol:sym_prism',
        iconStyle: { size: 22, color: '#60A5FA', frame: 'none', stroke: 1.7 },
        bgColor: 'blue',
        text: '<b>Bem-vindo ao Estúdio Refinado:</b> Personalize o <span class="text-gradient-aurora">tamanho, cor e moldura</span> de qualquer ícone, use a barra tipográfica acima para fontes, gradientes e molduras de bloco, ou digite <span class="mark-neon-blue">/</span> para inserir novos componentes.'
      },
      { id: uid(), type: 'toc' },
      { id: uid(), type: 'h2', text: '✦ Checklist de Exploração' },
      { id: uid(), type: 'todo', checked: true, text: 'Personalizar o <b>tamanho (18px–88px), cor HEX e moldura</b> do ícone da página.' },
      { id: uid(), type: 'todo', checked: false, text: 'Selecionar um trecho de texto e aplicar <b>Gradiente Aurora, Sublinhado Ondulado ou Fontes Serif/Mono</b>.' },
      { id: uid(), type: 'todo', checked: false, text: 'Abrir o <b>Assistente Flutuante</b> (canto inferior direito) para lançar plugins em janelas redimensionáveis.' },
      { id: uid(), type: 'progress', label: 'Refinamento do Workspace', value: 92 },
      { id: uid(), type: 'divider' },
      { id: uid(), type: 'h2', text: '📊 Planilha Avançada (=SUM, =AVG, =IF)' },
      createSeedSpreadsheetBlock(),
      { id: uid(), type: 'divider' },
      { id: uid(), type: 'h2', text: '💻 Estúdio & Pré-visualizador de Código' },
      createSeedCodeStudioBlock(),
      { id: uid(), type: 'divider' },
      { id: uid(), type: 'h2', text: '🗂️ Banco de Dados Multi-Visão' },
      createSeedDatabaseBlock(),
      { id: uid(), type: 'subpage', targetPageId: adhdGuideId }
    ]
  };

  AppState.pages[adhdGuideId] = {
    id: adhdGuideId,
    workspaceId: 'ws_default',
    folderId: 'fld_adhd',
    parentId: null,
    title: 'Guia de Foco & Rotina TDAH',
    icon: 'lucide:brain',
    iconStyle: { size: 44, color: '#F59E0B', frame: 'pill', stroke: 1.7 },
    cover: { css: 'linear-gradient(120deg, #d97706 0%, #f59e0b 100%)', position: 50 },
    favorite: true,
    inTrash: false,
    font: 'sans',
    smallText: false,
    fullWidth: false,
    locked: false,
    expanded: false,
    createdAt: Date.now() - 1800000,
    updatedAt: Date.now(),
    comments: [],
    snapshots: [],
    blocks: [
      { id: uid(), type: 'callout', icon: 'nature:nat_sprout', bgColor: 'yellow', text: '<b>Modo TDAH:</b> Oculta distrações, ativa régua de foco por linha, timer visual regressivo e Brain Dump.' },
      { id: uid(), type: 'todo', checked: false, text: 'Definir apenas 1 missão principal para os próximos 15 minutos' },
      { id: uid(), type: 'todo', checked: false, text: 'Quebrar tarefas grandes em micro-passos' }
    ]
  };
}

const TEMPLATES_CATALOG = [
  {
    id: 'tpl_adhd',
    name: 'Planejador Diário TDAH',
    icon: 'lucide:brain',
    desc: 'Foco em Top 3 prioridades, micro-passos e despejo mental.',
    cover: 'linear-gradient(120deg, #d97706 0%, #f59e0b 100%)',
    buildBlocks: () => [
      { id: uid(), type: 'callout', icon: 'nature:nat_sprout', bgColor: 'yellow', text: '<b>Regra de Ouro:</b> Escolha 1 coisa de cada vez.' },
      { id: uid(), type: 'todo', checked: false, text: 'Missão #1 (Mais importante — 15 min)' },
      { id: uid(), type: 'todo', checked: false, text: 'Missão #2 (Vitória rápida de 5 min)' }
    ]
  },
  {
    id: 'tpl_sheet',
    name: 'Planilha Financeira & KPIs',
    icon: 'lucide:sheet',
    desc: 'Planilha completa com fórmulas =SUM, =AVG, =IF e gráfico.',
    cover: 'linear-gradient(135deg, #064e3b 0%, #059669 100%)',
    buildBlocks: () => [createSeedSpreadsheetBlock()]
  },
  {
    id: 'tpl_dev',
    name: 'Estúdio de Código & Docs',
    icon: 'lucide:code-2',
    desc: 'Gerenciador multi-arquivo com preview HTML/JS ao vivo.',
    cover: 'linear-gradient(135deg, #312e81 0%, #6366f1 100%)',
    buildBlocks: () => [createSeedCodeStudioBlock()]
  },
  {
    id: 'tpl_sprint',
    name: 'Quadro Kanban Ágil',
    icon: 'lucide:kanban',
    desc: 'Banco de dados configurado na visão Kanban Drag & Drop.',
    cover: 'linear-gradient(135deg, #4c0519 0%, #be123c 100%)',
    buildBlocks: () => {
      const db = createSeedDatabaseBlock();
      db.activeView = 'board';
      return [db];
    }
  }
];

/* ============================================================================
   7. BOOTSTRAP & PERSISTENCE
============================================================================ */
async function bootstrapApp() {
  try { await WasmEngine.init(); } catch (e) { console.warn(e); }
  try { await StorageEngine.init(); } catch (e) { console.warn('Sem armazenamento local', e); }

  const saved = await StorageEngine.loadState();
  if (saved && saved.pages && Object.keys(saved.pages).length > 0) {
    AppState = {
      ...AppState,
      ...saved,
      folders: saved.folders || AppState.folders,
      customPlugins: saved.customPlugins || AppState.customPlugins
    };
  } else {
    buildInitialData();
    await StorageEngine.saveState(AppState);
  }

  applyTheme();
  AppState.viewMode = 'home';
  applyADHDStateUI();
  applyRibbonVisibility();
  renderRibbon();
  if (AppState.focusMode) toggleFocusMode(true);
  initToolbarColorPickers();
  initAssistantOrb();
  renderAll();
  setupGlobalListeners();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    StorageEngine.saveState(AppState);
    updateWasmStatsUI();
  }, 900);
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toast-msg').textContent = msg;
  toast.classList.remove('hidden');
  lucide.createIcons();
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.add('hidden'), 2400);
}

/* ============================================================================
   8. TEMAS & FORMATTING RIBBON TOOLS
============================================================================ */
function applyTheme() {
  const html = document.documentElement;
  const themeId = AppState.theme || 'dark';
  html.setAttribute('data-theme', themeId);
  if (['light','sepia','rose','lavender','mint','sky'].indexOf(themeId) > -1) html.classList.remove('dark');
  else html.classList.add('dark');
  if (AppState.accentColor) html.style.setProperty('--accent-color', AppState.accentColor);
  if (AppState.borderRadius !== undefined) html.style.setProperty('--radius-ui', `${AppState.borderRadius}px`);
}

function setTheme(themeId) {
  AppState.theme = themeId;
  const found = THEMES_CATALOG.find(t => t.id === themeId);
  if (found) AppState.accentColor = found.accent;
  applyTheme();
  renderAll();
  scheduleSave();
  showToast(`Tema "${found ? found.name : themeId}" aplicado!`);
}

function toggleFormattingRibbon(forceState) {
  AppState.ribbonOpen = typeof forceState === 'boolean' ? forceState : !AppState.ribbonOpen;
  applyRibbonVisibility();
  scheduleSave();
}

function applyRibbonVisibility() {
  const ribbon = document.getElementById('formatting-ribbon');
  const btn = document.getElementById('toggle-ribbon-btn');
  if (ribbon) ribbon.classList.toggle('hidden', !AppState.ribbonOpen);
  if (btn) btn.classList.toggle('n-active', !!AppState.ribbonOpen);
}

function getTargetBlockForFormatting() {
  const sel = window.getSelection();
  if (sel && sel.anchorNode) {
    const el = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    const blockEl = el?.closest('.notion-block');
    if (blockEl) return blockEl.getAttribute('data-wrapper-id');
  }
  return lastFocusedBlockId;
}

function applyRibbonFontFamily(fontName) {
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) {
    wrapSelectionWithStyle(`font-family: '${fontName}', sans-serif;`);
    return;
  }
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.fontFamily = fontName; renderBlocks(); scheduleSave(); }
}

function applyRibbonFontSize(sizePx) {
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && sel.toString().trim()) {
    wrapSelectionWithStyle(`font-size: ${sizePx};`);
    return;
  }
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.fontSize = sizePx; renderBlocks(); scheduleSave(); }
}

function wrapSelectionWithStyle(cssText) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const span = document.createElement('span');
  span.setAttribute('style', cssText);
  try {
    range.surroundContents(span);
  } catch {
    const frag = range.extractContents();
    span.appendChild(frag);
    range.insertNode(span);
  }
  syncFocusedBlockFromDOM();
}

function wrapSelectionSpanClass(clsName) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    showToast('Selecione um trecho de texto primeiro');
    return;
  }
  const range = sel.getRangeAt(0);
  const span = document.createElement('span');
  span.className = clsName;
  try {
    range.surroundContents(span);
  } catch {
    const frag = range.extractContents();
    span.appendChild(frag);
    range.insertNode(span);
  }
  syncFocusedBlockFromDOM();
}

function transformSelectionCase(mode) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) { showToast('Selecione um texto para converter'); return; }
  const txt = sel.toString();
  let converted = txt;
  if (mode === 'upper') converted = txt.toUpperCase();
  else if (mode === 'lower') converted = txt.toLowerCase();
  else if (mode === 'title') converted = txt.replace(/\b\w/g, l => l.toUpperCase());
  document.execCommand('insertText', false, converted);
  syncFocusedBlockFromDOM();
}

function setFocusedBlockAlign(align) {
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.align = align; renderBlocks(); scheduleSave(); }
}

function setFocusedBlockTracking(tracking) {
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.letterSpacing = tracking; renderBlocks(); scheduleSave(); }
}

function setFocusedBlockLineHeight(lh) {
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.lineHeight = lh; renderBlocks(); scheduleSave(); }
}

function adjustFocusedBlockIndent(delta) {
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) {
    b.indent = Math.max(0, Math.min(6, (b.indent || 0) + delta));
    renderBlocks();
    scheduleSave();
  }
}

function cycleFocusedBlockDecoration() {
  const bid = getTargetBlockForFormatting();
  if (!bid) { showToast('Clique em um bloco primeiro'); return; }
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (!b) return;
  const order = ['none', 'glass', 'border-left', 'outline'];
  const next = order[(order.indexOf(b.decoration || 'none') + 1) % order.length];
  b.decoration = next;
  renderBlocks();
  scheduleSave();
}

function syncFocusedBlockFromDOM() {
  const bid = getTargetBlockForFormatting();
  if (!bid) return;
  const el = document.querySelector(`.notion-editable[data-block-id="${bid}"]`);
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (el && b) {
    const field = el.getAttribute('data-field') || 'text';
    b[field] = el.innerHTML;
    scheduleSave();
  }
}

/* ============================================================================
   9. IN-PAGE FIND & REPLACE (Ctrl+H)
============================================================================ */
function toggleFindReplaceBar(forceState) {
  const bar = document.getElementById('find-replace-bar');
  const show = typeof forceState === 'boolean' ? forceState : bar.classList.contains('hidden');
  bar.classList.toggle('hidden', !show);
  if (show) {
    setTimeout(() => document.getElementById('page-find-input')?.focus(), 20);
  }
}

function highlightPageSearch(query) {
  const q = (query || '').trim().toLowerCase();
  const stats = document.getElementById('page-find-stats');
  if (!q) { stats.textContent = ''; return; }
  const page = getCurrentPage();
  let matches = 0;
  page.blocks.forEach(b => {
    const txt = stripHtml(b.text || b.title || '').toLowerCase();
    if (txt.includes(q)) matches++;
  });
  stats.textContent = `${matches} bloco(s) encontrado(s)`;
}

function executePageReplaceAll() {
  const findVal = document.getElementById('page-find-input')?.value;
  const repVal = document.getElementById('page-replace-input')?.value ?? '';
  if (!findVal) return;
  const page = getCurrentPage();
  let count = 0;
  const escaped = findVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = new RegExp(escaped, 'gi');
  page.blocks.forEach(b => {
    if (typeof b.text === 'string' && rx.test(b.text)) {
      b.text = b.text.replace(rx, repVal);
      count++;
    }
    if (typeof b.title === 'string' && rx.test(b.title)) {
      b.title = b.title.replace(rx, repVal);
      count++;
    }
  });
  renderBlocks();
  scheduleSave();
  showToast(`Substituído em ${count} bloco(s)!`);
}

/* ============================================================================
   10. ICON STUDIO: GRANULAR SIZE, HEX COLOR, FRAME, STROKE & VARIATIONS
============================================================================ */
let activePickerTab = 'nature';
let pickerSearchQuery = '';
let uploadedIconRawDataUrl = null;
let uploadedIconProcessedDataUrl = null;

function getTargetIconOwner() {
  const page = getCurrentPage();
  if (activeEmojiTarget?.kind === 'callout') {
    return page.blocks.find(x => x.id === activeEmojiTarget.blockId) || page;
  }
  return page;
}

function syncIconStyleControlsUI() {
  const owner = getTargetIconOwner();
  const st = owner?.iconStyle || { size: 44, color: '', frame: 'none', stroke: 1.6 };
  const slider = document.getElementById('icon-size-slider');
  const readout = document.getElementById('icon-size-readout');
  const colorInp = document.getElementById('icon-color-picker');
  const frameSel = document.getElementById('icon-frame-select');
  const strokeSel = document.getElementById('icon-stroke-select');

  if (slider) slider.value = st.size || 44;
  if (readout) readout.textContent = `${st.size || 44}px`;
  if (colorInp && st.color) colorInp.value = st.color;
  if (frameSel) frameSel.value = st.frame || 'none';
  if (strokeSel) strokeSel.value = String(st.stroke || 1.6);
}

function updateTargetIconStyle(prop, val) {
  const owner = getTargetIconOwner();
  if (!owner) return;
  owner.iconStyle = { size: 44, color: '', frame: 'none', stroke: 1.6, ...(owner.iconStyle || {}) };
  owner.iconStyle[prop] = val;

  syncIconStyleControlsUI();
  if (activeEmojiTarget?.kind === 'callout') renderBlocks();
  else {
    renderPageAppearance();
    renderSidebarTrees();
    renderTopbar();
  }
  scheduleSave();
}

function switchPickerTab(tab) {
  activePickerTab = tab;
  ['nature', 'symbols', 'icons', 'emoji', 'upload'].forEach(t => {
    const btn = document.getElementById(`ptab-${t}`);
    if (btn) {
      btn.className = t === tab
        ? 'px-2 py-1 rounded-md n-accent-bg text-neutral-950 font-bold'
        : 'px-2 py-1 rounded-md n-text-sec n-hover';
    }
  });
  const searchWrap = document.getElementById('picker-search-wrap');
  if (searchWrap) searchWrap.classList.toggle('hidden', tab === 'upload');
  renderPickerGrid();
}

function filterIconSymbolPicker(q) {
  pickerSearchQuery = (q || '').trim().toLowerCase();
  renderPickerGrid();
}

function renderPickerGrid() {
  const grid = document.getElementById('emoji-grid');
  const meta = document.getElementById('picker-meta');
  if (!grid) return;

  if (activePickerTab === 'nature') {
    const items = NATURE_MINIMAL_ICONS.filter(ic =>
      !pickerSearchQuery || ic.name.toLowerCase().includes(pickerSearchQuery) || ic.cat.toLowerCase().includes(pickerSearchQuery)
    );
    if (meta) meta.innerHTML = `<span>Animais, Plantas & Elementos Minimalistas</span><span>${items.length} vetores</span>`;
    grid.className = 'grid grid-cols-5 gap-1.5 max-h-52 overflow-y-auto';
    grid.innerHTML = items.map(ic => `
      <button onclick="selectEmoji('nature:${ic.id}')" title="${escapeAttr(ic.name)} (${ic.cat})"
              class="p-2 rounded-xl border n-border/60 n-hover flex flex-col items-center justify-center gap-1 transition">
        <span class="w-5 h-5 n-accent-text">${ic.svg}</span>
        <span class="text-[9px] n-text-muted truncate w-full text-center">${ic.name.split(' ')[0]}</span>
      </button>
    `).join('');
  } else if (activePickerTab === 'symbols') {
    const items = SYMBOL_MINIMAL_ICONS.filter(ic =>
      !pickerSearchQuery || ic.name.toLowerCase().includes(pickerSearchQuery)
    );
    if (meta) meta.innerHTML = `<span>Geometria & Símbolos Minimalistas</span><span>${items.length} vetores</span>`;
    grid.className = 'grid grid-cols-4 gap-1.5 max-h-52 overflow-y-auto';
    grid.innerHTML = items.map(ic => `
      <button onclick="selectEmoji('symbol:${ic.id}')" title="${escapeAttr(ic.name)}"
              class="p-2 rounded-xl border n-border/60 n-hover flex flex-col items-center justify-center gap-1 transition">
        <span class="w-5 h-5 n-accent-text">${ic.svg}</span>
        <span class="text-[9px] n-text-muted truncate w-full text-center">${ic.name.split(' ')[0]}</span>
      </button>
    `).join('');
  } else if (activePickerTab === 'icons') {
    const items = REAL_LUCIDE_ICONS.filter(name => !pickerSearchQuery || name.includes(pickerSearchQuery));
    if (meta) meta.innerHTML = `<span>Ícones Vetoriais Reais</span><span>${items.length} ícones</span>`;
    grid.className = 'grid grid-cols-6 gap-1.5 max-h-52 overflow-y-auto';
    grid.innerHTML = items.map(name => `
      <button onclick="selectEmoji('lucide:${name}')" title="${escapeAttr(name)}"
              class="p-2 rounded-xl border n-border/60 n-hover flex flex-col items-center justify-center gap-1 transition">
        <i data-lucide="${name}" class="w-4 h-4 n-accent-text"></i>
        <span class="text-[8.5px] n-text-muted truncate w-full text-center">${name}</span>
      </button>
    `).join('');
    lucide.createIcons();
  } else if (activePickerTab === 'emoji') {
    const items = EMOJI_LIST.filter(em => !pickerSearchQuery || em.includes(pickerSearchQuery));
    if (meta) meta.innerHTML = `<span>Emojis</span><span>${items.length}</span>`;
    grid.className = 'grid grid-cols-8 gap-1 max-h-52 overflow-y-auto text-lg';
    grid.innerHTML = items.map(em => `<button onclick="selectEmoji('${em}')" class="p-1 rounded-lg n-hover text-center">${em}</button>`).join('');
  } else if (activePickerTab === 'upload') {
    grid.className = 'space-y-2.5 text-xs';
    grid.innerHTML = `
      <label class="w-full p-3 rounded-xl border border-dashed n-border-strong n-hover flex flex-col items-center justify-center gap-1 cursor-pointer text-center">
        <i data-lucide="upload-cloud" class="w-5 h-5 n-accent-text"></i>
        <span class="font-semibold">Enviar Imagem (PNG, JPG, WebP, SVG)</span>
        <span class="text-[10px] n-text-muted">Ideal para logos, mascotes ou avatares</span>
        <input type="file" accept="image/*" class="hidden" onchange="handleCustomIconUpload(event)" />
      </label>

      ${uploadedIconRawDataUrl ? `
        <div class="p-2.5 rounded-xl border n-border n-bg-card space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <div class="w-12 h-12 rounded-lg checkerboard-bg border n-border flex items-center justify-center overflow-hidden">
                <img id="icon-bg-preview" src="${uploadedIconProcessedDataUrl || uploadedIconRawDataUrl}" class="w-10 h-10 object-contain" />
              </div>
              <div>
                <div class="font-bold text-[11px]">Prévia do Ícone</div>
                <div class="text-[10px] n-text-muted">Fundo quadriculado = Transparente</div>
              </div>
            </div>
            <button onclick="removeBackgroundFromUploadedIcon()" class="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-bold text-[10.5px]">
              ✨ Remover Fundo
            </button>
          </div>
          <div class="flex items-center gap-2 text-[10.5px]">
            <span class="n-text-sec shrink-0">Tolerância:</span>
            <input id="bg-remove-tolerance" type="range" min="10" max="110" value="42" oninput="removeBackgroundFromUploadedIcon()" class="flex-1 accent-purple-500" />
          </div>
          <button onclick="selectEmoji(uploadedIconProcessedDataUrl || uploadedIconRawDataUrl)" class="w-full py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold text-xs">
            Usar Este Ícone Agora
          </button>
        </div>
      ` : ''}
    `;
    lucide.createIcons();
  }
}

function handleCustomIconUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    uploadedIconRawDataUrl = reader.result;
    uploadedIconProcessedDataUrl = reader.result;
    renderPickerGrid();
  };
  reader.readAsDataURL(file);
}

function removeBackgroundFromUploadedIcon() {
  if (!uploadedIconRawDataUrl) return;
  const tol = Number(document.getElementById('bg-remove-tolerance')?.value || 42);
  const img = new Image();
  img.onload = () => {
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const corners = [0, (w - 1) * 4, ((h - 1) * w) * 4, ((h - 1) * w + (w - 1)) * 4];
    let bgR = 0, bgG = 0, bgB = 0;
    corners.forEach(idx => { bgR += data[idx]; bgG += data[idx + 1]; bgB += data[idx + 2]; });
    bgR /= 4; bgG /= 4; bgB /= 4;

    for (let i = 0; i < data.length; i += 4) {
      const dist = Math.hypot(data[i] - bgR, data[i + 1] - bgG, data[i + 2] - bgB);
      if (dist < tol) data[i + 3] = 0;
      else if (dist < tol + 16) data[i + 3] = Math.round(((dist - tol) / 16) * data[i + 3]);
    }
    ctx.putImageData(imgData, 0, 0);
    uploadedIconProcessedDataUrl = canvas.toDataURL('image/png');
    const prev = document.getElementById('icon-bg-preview');
    if (prev) prev.src = uploadedIconProcessedDataUrl;
  };
  img.src = uploadedIconRawDataUrl;
}

function openEmojiPicker(e, kind, blockId = null) {
  e.stopPropagation();
  activeEmojiTarget = { kind, blockId };
  const picker = document.getElementById('emoji-picker');
  const styleStudio = document.getElementById('icon-style-studio');
  if (styleStudio) styleStudio.classList.toggle('hidden', kind === 'folder-input');

  const top = Math.min(window.innerHeight - 440, Math.max(10, e.clientY + 8));
  const left = Math.min(window.innerWidth - 405, Math.max(12, e.clientX));
  picker.style.top = `${top}px`;
  picker.style.left = `${left}px`;
  picker.classList.remove('hidden');
  syncIconStyleControlsUI();
  renderPickerGrid();
}

function selectEmoji(iconVal) {
  const page = getCurrentPage();
  if (activeEmojiTarget?.kind === 'page') {
    page.icon = iconVal;
    if (!page.iconStyle) page.iconStyle = { size: 48, color: '', frame: 'glass', stroke: 1.6 };
    renderPageAppearance();
    renderSidebarTrees();
    renderTopbar();
  } else if (activeEmojiTarget?.kind === 'callout') {
    const b = page.blocks.find(x => x.id === activeEmojiTarget.blockId);
    if (b) { b.icon = iconVal; renderBlocks(); }
  } else if (activeEmojiTarget?.kind === 'folder-input') {
    const inp = document.getElementById('fld-icon-inp');
    if (inp) inp.value = iconVal;
  }
  scheduleSave();
  showToast('Ícone aplicado! Ajuste tamanho e cor acima se desejar.');
}

function removeCurrentEmoji() {
  if (activeEmojiTarget?.kind === 'page') {
    getCurrentPage().icon = null;
    renderPageAppearance();
    renderSidebarTrees();
    renderTopbar();
    scheduleSave();
  }
  document.getElementById('emoji-picker').classList.add('hidden');
}

function openIconSymbolVaultModal() {
  openCustomModal(`
    <div class="p-4 sm:p-5 max-h-[84vh] flex flex-col text-xs space-y-3">
      <div class="flex items-center justify-between border-b n-border pb-2.5">
        <div>
          <h3 class="text-sm font-bold flex items-center gap-1.5"><i data-lucide="sparkles" class="w-4 h-4 n-accent-text"></i> Estúdio Completo de Ícones, Animais & Símbolos</h3>
          <p class="n-text-sec text-[11px]">Clique em qualquer vetor para aplicar na página e personalize tamanho, cor e moldura.</p>
        </div>
        <button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <input id="vault-search" type="text" oninput="renderVaultGrid(this.value)" placeholder="Buscar raposa, cisne, mandala, prisma, cpu..." class="flex-1 px-3 py-1.5 rounded-lg border n-border n-bg-sidebar outline-none" />
        <button onclick="closeAllModals(); openEmojiPicker({stopPropagation:()=>{}, clientX: 220, clientY: 120}, 'page'); switchPickerTab('upload');" class="px-3 py-1.5 rounded-lg bg-purple-600 text-white font-bold">
          ✨ Upload & Remover Fundo
        </button>
      </div>
      <div id="vault-grid" class="flex-1 overflow-y-auto space-y-3 pt-1"></div>
    </div>
  `);
  renderVaultGrid('');
}

function renderVaultGrid(query) {
  const q = (query || '').toLowerCase().trim();
  const grid = document.getElementById('vault-grid');
  if (!grid) return;

  const natureFiltered = NATURE_MINIMAL_ICONS.filter(ic => !q || ic.name.toLowerCase().includes(q) || ic.cat.toLowerCase().includes(q));
  const symFiltered = SYMBOL_MINIMAL_ICONS.filter(ic => !q || ic.name.toLowerCase().includes(q));
  const lucideFiltered = REAL_LUCIDE_ICONS.filter(name => !q || name.includes(q));

  grid.innerHTML = `
    <div>
      <div class="text-[10.5px] font-bold uppercase tracking-wider text-emerald-400 mb-1.5">🌿 Natureza, Animais & Elementos Minimalistas (${natureFiltered.length})</div>
      <div class="grid grid-cols-5 sm:grid-cols-8 gap-1.5">
        ${natureFiltered.map(ic => `
          <button onclick="applyVaultIcon('nature:${ic.id}')" title="${escapeAttr(ic.name)}"
                  class="p-2 rounded-xl border n-border/70 n-hover flex flex-col items-center gap-1 transition">
            <span class="w-5 h-5 text-emerald-400">${ic.svg}</span>
            <span class="text-[9px] n-text-muted truncate w-full text-center">${ic.name.split(' ')[0]}</span>
          </button>
        `).join('')}
      </div>
    </div>
    <div>
      <div class="text-[10.5px] font-bold uppercase tracking-wider text-purple-400 mb-1.5">✦ Geometria & Símbolos Minimalistas (${symFiltered.length})</div>
      <div class="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
        ${symFiltered.map(ic => `
          <button onclick="applyVaultIcon('symbol:${ic.id}')" title="${escapeAttr(ic.name)}"
                  class="p-2 rounded-xl border n-border/70 n-hover flex flex-col items-center gap-1 transition">
            <span class="w-5 h-5 text-purple-400">${ic.svg}</span>
            <span class="text-[9px] n-text-muted truncate w-full text-center">${ic.name.split(' ')[0]}</span>
          </button>
        `).join('')}
      </div>
    </div>
    <div>
      <div class="text-[10.5px] font-bold uppercase tracking-wider n-accent-text mb-1.5">⚡ Ícones Vetoriais Reais (${lucideFiltered.length})</div>
      <div class="grid grid-cols-5 sm:grid-cols-8 gap-1.5">
        ${lucideFiltered.map(name => `
          <button onclick="applyVaultIcon('lucide:${name}')" title="${escapeAttr(name)}"
                  class="p-2 rounded-xl border n-border/70 n-hover flex flex-col items-center gap-1 transition">
            <i data-lucide="${name}" class="w-4 h-4 n-accent-text"></i>
            <span class="text-[8.5px] n-text-muted truncate w-full text-center">${name}</span>
          </button>
        `).join('')}
      </div>
    </div>
  `;
  lucide.createIcons();
}

function applyVaultIcon(iconVal) {
  const page = getCurrentPage();
  page.icon = iconVal;
  if (!page.iconStyle) page.iconStyle = { size: 48, color: '', frame: 'glass', stroke: 1.6 };
  closeAllModals();
  renderPageAppearance();
  renderSidebarTrees();
  renderTopbar();
  scheduleSave();
  showToast('Ícone aplicado à página!');
}

/* ============================================================================
   11. THEME CUSTOMIZER MODAL
============================================================================ */
function openThemeCustomizerModal() {
  document.getElementById('workspace-menu')?.classList.add('hidden');
  openCustomModal(`
    <div class="p-4 sm:p-5 text-xs space-y-4">
      <div class="flex items-center justify-between border-b n-border pb-2.5">
        <div>
          <h3 class="text-sm font-bold flex items-center gap-1.5"><i data-lucide="palette" class="w-4 h-4 n-accent-text"></i> Temas & Personalização</h3>
          <p class="n-text-sec text-[11px]">Escolha sua paleta minimalista preferida e cor de destaque.</p>
        </div>
        <button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${THEMES_CATALOG.map(t => `
          <button onclick="setTheme('${t.id}'); openThemeCustomizerModal();"
                  class="p-2.5 rounded-xl border text-left transition flex items-center gap-2.5 ${AppState.theme === t.id ? 'n-accent-border bg-white/5' : 'n-border n-hover'}">
            <div class="w-8 h-8 rounded-lg border border-white/15 shrink-0 flex overflow-hidden">
              <div class="w-1/3 h-full" style="background:${t.sidebar}"></div>
              <div class="w-2/3 h-full flex items-end justify-end p-1" style="background:${t.bg}">
                <span class="w-2 h-2 rounded-full" style="background:${t.accent}"></span>
              </div>
            </div>
            <div class="min-w-0 flex-1">
              <div class="font-bold text-xs flex items-center justify-between">
                <span class="truncate">${t.name}</span>
                ${AppState.theme === t.id ? '<span class="text-[9.5px] n-accent-text">ATIVO</span>' : ''}
              </div>
              <p class="text-[10.5px] n-text-sec truncate">${t.desc}</p>
            </div>
          </button>
        `).join('')}
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t n-border">
        <div class="flex items-center gap-2">
          <span class="font-semibold">Destaque:</span>
          <input type="color" value="${AppState.accentColor || '#60A5FA'}" oninput="AppState.accentColor = this.value; applyTheme(); scheduleSave();" class="w-7 h-7 rounded cursor-pointer bg-transparent border-0" />
          ${['#60A5FA','#10B981','#F43F5E','#F59E0B','#A855F7','#88C0D0'].map(c => `<button onclick="AppState.accentColor='${c}'; applyTheme(); scheduleSave();" class="w-5 h-5 rounded-full border border-white/20" style="background:${c}"></button>`).join('')}
        </div>
        <div class="flex items-center gap-2">
          <span class="font-semibold">Bordas:</span>
          <input type="range" min="4" max="16" value="${AppState.borderRadius || 10}" oninput="AppState.borderRadius = Number(this.value); applyTheme(); scheduleSave();" class="w-24 accent-blue-500" />
        </div>
      </div>
    </div>
  `);
}

/* ============================================================================
   12. ASSISTENTE FLUTUANTE & PLUGIN STUDIO
============================================================================ */
function initAssistantOrb() {
  const orb = document.getElementById('assistant-orb');
  if (!orb) return;
  const pos = AppState.orbPos || { right: 22, bottom: 38 };
  orb.style.right = `${pos.right}px`;
  orb.style.bottom = `${pos.bottom}px`;
  updateOrbPluginBadge();

  let dragging = false, moved = false, startX = 0, startY = 0, startRight = 22, startBottom = 38;

  orb.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragging = true; moved = false;
    startX = e.clientX; startY = e.clientY;
    startRight = parseInt(orb.style.right || '22', 10);
    startBottom = parseInt(orb.style.bottom || '38', 10);
    orb.classList.add('orb-active');
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
    const newRight = Math.max(10, Math.min(window.innerWidth - 130, startRight - dx));
    const newBottom = Math.max(32, Math.min(window.innerHeight - 50, startBottom - dy));
    orb.style.right = `${newRight}px`;
    orb.style.bottom = `${newBottom}px`;
    AppState.orbPos = { right: newRight, bottom: newBottom };
  });

  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    if (!moved) toggleAssistantHub();
    else scheduleSave();
    if (document.getElementById('assistant-hub-panel').classList.contains('hidden')) {
      orb.classList.remove('orb-active');
    }
  });
}

function updateOrbPluginBadge() {
  const el = document.getElementById('orb-plugin-count');
  if (el) el.textContent = (AppState.customPlugins || []).length;
}

function toggleAssistantHub(forceState) {
  const panel = document.getElementById('assistant-hub-panel');
  const orb = document.getElementById('assistant-orb');
  const willOpen = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');

  if (willOpen) {
    const orbRect = orb.getBoundingClientRect();
    const panelW = Math.min(400, window.innerWidth - 20);
    const left = Math.max(10, Math.min(window.innerWidth - panelW - 10, orbRect.right - panelW));
    const bottom = Math.max(76, window.innerHeight - orbRect.top + 8);
    panel.style.left = `${left}px`;
    panel.style.right = 'auto';
    panel.style.bottom = `${bottom}px`;
    panel.classList.remove('hidden');
    orb.classList.add('orb-active');
    renderAssistantHubBody();
  } else {
    panel.classList.add('hidden');
    orb.classList.remove('orb-active');
  }
  lucide.createIcons();
}

function switchAssistantTab(tab) {
  activeAssistantTab = tab;
  ['plugins', 'ai', 'windows'].forEach(t => {
    const btn = document.getElementById(`ast-tab-${t}`);
    if (btn) {
      btn.className = t === tab
        ? 'px-2.5 py-1.5 border-b-2 n-accent-border font-bold n-text'
        : 'px-2.5 py-1.5 border-b-2 border-transparent n-text-sec n-hover';
    }
  });
  renderAssistantHubBody();
}

function renderAssistantHubBody() {
  const body = document.getElementById('assistant-hub-body');
  const winCount = document.getElementById('ast-win-count');
  if (winCount) winCount.textContent = FloatingWindows.length;
  if (!body) return;

  if (activeAssistantTab === 'plugins') {
    const plugins = AppState.customPlugins || [];
    body.innerHTML = `
      <div class="text-[11px] n-text-sec mb-1">Clique para abrir em uma <b>Janela Flutuante redimensionável</b> com ajuste de opacidade:</div>
      <div class="grid grid-cols-1 gap-1.5">
        ${plugins.map(p => `
          <div class="p-2.5 rounded-xl border n-border n-bg-card flex items-center justify-between gap-2 n-hover transition">
            <div onclick="launchPluginWindow('${p.id}')" class="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
              <span class="text-lg shrink-0">${p.icon || '🧩'}</span>
              <div class="min-w-0">
                <div class="font-bold text-xs truncate">${escapeHtml(p.name)}</div>
                <div class="text-[10.5px] n-text-muted truncate">${escapeHtml(p.desc || 'Plugin HTML/CSS/JS/Canvas')}</div>
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button onclick="launchPluginWindow('${p.id}')" title="Abrir Janela" class="px-2 py-1 rounded-md n-accent-bg text-neutral-950 font-bold text-[10.5px]">Abrir</button>
              <button onclick="openPluginCreatorModal('${p.id}')" title="Editar Código" class="p-1 rounded n-hover n-text-sec"><i data-lucide="code-2" class="w-3.5 h-3.5"></i></button>
              <button onclick="deleteCustomPlugin('${p.id}')" title="Excluir Plugin" class="p-1 rounded n-hover text-rose-400"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  } else if (activeAssistantTab === 'ai') {
    const page = getCurrentPage();
    const todos = (page.blocks || []).filter(b => b.type === 'todo');
    const pending = todos.filter(t => !t.checked).length;
    body.innerHTML = `
      <div class="p-2.5 rounded-xl border n-border n-bg-card space-y-1">
        <div class="text-[10.5px] font-bold uppercase tracking-wider n-accent-text">Contexto da Página Atual</div>
        <div class="text-xs font-semibold truncate">${escapeHtml(page.title || 'Sem título')}</div>
        <div class="text-[11px] n-text-sec">${page.blocks.length} blocos • ${pending} tarefa(s) pendente(s)</div>
      </div>
      <div class="grid grid-cols-1 gap-1.5">
        <button onclick="assistantGenerateSummary()" class="p-2.5 rounded-xl border n-border n-bg-card n-hover text-left flex items-center gap-2.5">
          <i data-lucide="file-text" class="w-4 h-4 text-blue-400 shrink-0"></i>
          <div>
            <div class="font-bold text-xs">Gerar Resumo Executivo da Página</div>
            <div class="text-[10.5px] n-text-muted">Insere um bloco de destaque com estatísticas e tópicos.</div>
          </div>
        </button>
        <button onclick="assistantExtractActionItems()" class="p-2.5 rounded-xl border n-border n-bg-card n-hover text-left flex items-center gap-2.5">
          <i data-lucide="check-square" class="w-4 h-4 text-emerald-400 shrink-0"></i>
          <div>
            <div class="font-bold text-xs">Criar Checklist de Próximos Passos</div>
            <div class="text-[10.5px] n-text-muted">Gera 3 tarefas acionáveis baseadas no documento.</div>
          </div>
        </button>
        <button onclick="openPageInFloatingWindow('${page.id}'); toggleAssistantHub(false);" class="p-2.5 rounded-xl border n-border n-bg-card n-hover text-left flex items-center gap-2.5">
          <i data-lucide="picture-in-picture-2" class="w-4 h-4 text-purple-400 shrink-0"></i>
          <div>
            <div class="font-bold text-xs">Abrir Página Atual em Janela Flutuante</div>
            <div class="text-[10.5px] n-text-muted">Permite consultar esta nota por cima de outras páginas.</div>
          </div>
        </button>
      </div>
    `;
  } else {
    body.innerHTML = FloatingWindows.length === 0
      ? `<div class="py-6 text-center n-text-muted text-xs">Nenhuma janela flutuante aberta no momento.</div>`
      : FloatingWindows.map(w => `
          <div class="p-2 rounded-xl border n-border n-bg-card flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span>${w.icon || '🪟'}</span>
              <span class="font-semibold truncate">${escapeHtml(w.title)}</span>
              ${w.minimized ? '<span class="text-[9.5px] px-1.5 rounded bg-amber-500/20 text-amber-300">Minimizada</span>' : ''}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button onclick="restoreFloatingWindow('${w.id}')" class="px-2 py-0.5 rounded border n-border n-hover text-[10.5px]">Focar</button>
              <button onclick="closeFloatingWindow('${w.id}'); renderAssistantHubBody();" class="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10.5px]">Fechar</button>
            </div>
          </div>
        `).join('');
  }
  lucide.createIcons();
}

function assistantGenerateSummary() {
  const page = getCurrentPage();
  const headings = page.blocks.filter(b => ['h1','h2','h3'].includes(b.type)).map(b => stripHtml(b.text)).filter(Boolean);
  const fullText = page.blocks.map(b => stripHtml(b.text || b.title || '')).join(' ');
  const stats = WasmEngine.analyzeText(fullText);
  page.blocks.unshift({
    id: uid(),
    type: 'callout',
    icon: 'lucide:sparkles',
    bgColor: 'purple',
    text: `<b>Resumo Rápido (${stats.words} palavras • ~${stats.readTime} min):</b> ${headings.length ? 'Seções principais: ' + headings.join(' • ') : 'Documento estruturado pronto para execução.'}`
  });
  AppState.viewMode = 'page';
  toggleAssistantHub(false);
  renderAll();
  scheduleSave();
  showToast('Resumo gerado no topo da página!');
}

function assistantExtractActionItems() {
  const page = getCurrentPage();
  ['Revisar pontos-chave da página', 'Validar fórmulas e dados registrados', 'Compartilhar ou exportar versão final'].forEach(t => {
    page.blocks.push({ id: uid(), type: 'todo', checked: false, text: t });
  });
  AppState.viewMode = 'page';
  toggleAssistantHub(false);
  renderAll();
  scheduleSave();
  showToast('Checklist adicionado ao documento!');
}

function openPluginCreatorModal(editPluginId = null) {
  toggleAssistantHub(false);
  const existing = editPluginId ? (AppState.customPlugins || []).find(p => p.id === editPluginId) : null;
  const starterCode = existing ? existing.code : `<!DOCTYPE html>
<html>
<head>
<style>
  body { margin: 0; padding: 14px; background: #121216; color: #f4f4f5; font-family: Inter, sans-serif; }
  canvas { width: 100%; height: 140px; background: #09090b; border-radius: 8px; display: block; margin-top: 8px; }
  button { background: #60a5fa; color: #09090b; border: 0; padding: 6px 12px; border-radius: 6px; font-weight: 700; cursor: pointer; }
</style>
</head>
<body>
  <div style="display:flex;justify-content:space-between;align-items:center;">
    <strong style="font-size:13px;">⚡ Meu Plugin Interativo</strong>
    <button onclick="draw()">Desenhar no Canvas</button>
  </div>
  <canvas id="cv" width="320" height="140"></canvas>
  <script>
    function draw() {
      const c = document.getElementById('cv');
      const ctx = c.getContext('2d');
      ctx.clearRect(0,0,c.width,c.height);
      for(let i=0;i<18;i++){
        ctx.fillStyle = \`hsl(\${Math.random()*360}, 75%, 60%)\`;
        ctx.beginPath();
        ctx.arc(Math.random()*c.width, Math.random()*c.height, 8+Math.random()*16, 0, Math.PI*2);
        ctx.fill();
      }
    }
    draw();
  <\/script>
</body>
</html>`;

  openCustomModal(`
    <div class="p-4 sm:p-5 text-xs space-y-3">
      <div class="flex items-center justify-between border-b n-border pb-2.5">
        <div>
          <h3 class="text-sm font-bold flex items-center gap-1.5"><i data-lucide="puzzle" class="w-4 h-4 n-accent-text"></i> ${existing ? 'Editar Plugin' : 'Criar Novo Plugin (HTML / CSS / JS / Canvas)'}</h3>
          <p class="n-text-sec text-[11px]">Crie sua própria ferramenta interativa para rodar em janelas flutuantes redimensionáveis.</p>
        </div>
        <button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <div class="sm:col-span-2">
          <label class="block n-text-muted mb-1">Nome do Plugin</label>
          <input id="plg-name" type="text" value="${escapeAttr(existing?.name || 'Meu Mini App Canvas')}" class="w-full px-2.5 py-1.5 rounded-lg border n-border n-bg-sidebar outline-none" />
        </div>
        <div>
          <label class="block n-text-muted mb-1">Ícone / Emoji</label>
          <input id="plg-icon" type="text" value="${escapeAttr(existing?.icon || '⚡')}" class="w-full px-2.5 py-1.5 rounded-lg border n-border n-bg-sidebar text-center outline-none" />
        </div>
        <div>
          <label class="block n-text-muted mb-1">Tamanho Inicial</label>
          <select id="plg-size" class="w-full px-2 py-1.5 rounded-lg border n-border n-bg-sidebar outline-none">
            <option value="360x320">Compacto (360×320)</option>
            <option value="480x380" selected>Médio (480×380)</option>
            <option value="640x460">Amplo (640×460)</option>
          </select>
        </div>
      </div>

      <div>
        <label class="block n-text-muted mb-1">Descrição Curta</label>
        <input id="plg-desc" type="text" value="${escapeAttr(existing?.desc || 'Ferramenta interativa personalizada')}" class="w-full px-2.5 py-1.5 rounded-lg border n-border n-bg-sidebar outline-none" />
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
        <div>
          <div class="flex items-center justify-between mb-1">
            <span class="font-semibold n-text-sec">Código HTML + CSS + JS + Canvas</span>
            <button onclick="previewPluginDraft()" class="n-accent-text hover:underline font-semibold">▶ Testar Preview</button>
          </div>
          <textarea id="plg-code" rows="12" oninput="previewPluginDraft()" class="w-full p-2.5 rounded-xl border n-border n-bg-code font-mono text-[11px] outline-none resize-y">${escapeHtml(starterCode)}</textarea>
        </div>
        <div class="flex flex-col">
          <span class="font-semibold n-text-sec mb-1">Pré-visualização ao Vivo</span>
          <iframe id="plg-draft-iframe" sandbox="allow-scripts allow-modals allow-downloads" class="w-full flex-1 min-h-[220px] rounded-xl border n-border bg-[#0b0d12]"></iframe>
        </div>
      </div>

      <div class="flex justify-end gap-2 pt-2 border-t n-border">
        <button onclick="closeAllModals()" class="px-3 py-1.5 rounded-lg n-hover">Cancelar</button>
        <button onclick="saveCustomPlugin('${editPluginId || ''}', true)" class="px-4 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">Salvar & Abrir Janela</button>
      </div>
    </div>
  `);
  setTimeout(previewPluginDraft, 40);
}

function previewPluginDraft() {
  const code = document.getElementById('plg-code')?.value || '';
  const iframe = document.getElementById('plg-draft-iframe');
  if (iframe) iframe.srcdoc = code;
}

function saveCustomPlugin(editId, openAfter = false) {
  const name = (document.getElementById('plg-name')?.value || '').trim() || 'Plugin Sem Nome';
  const icon = (document.getElementById('plg-icon')?.value || '').trim() || '🧩';
  const desc = (document.getElementById('plg-desc')?.value || '').trim();
  const code = document.getElementById('plg-code')?.value || '';
  const [w, h] = (document.getElementById('plg-size')?.value || '440x340').split('x').map(Number);

  AppState.customPlugins = AppState.customPlugins || [];
  let targetId = editId;
  if (editId) {
    const idx = AppState.customPlugins.findIndex(p => p.id === editId);
    if (idx !== -1) AppState.customPlugins[idx] = { ...AppState.customPlugins[idx], name, icon, desc, code, width: w, height: h };
  } else {
    targetId = uid();
    AppState.customPlugins.unshift({ id: targetId, name, icon, desc, code, width: w, height: h });
  }

  updateOrbPluginBadge();
  closeAllModals();
  scheduleSave();
  showToast(`Plugin "${name}" salvo no Assistente!`);
  if (openAfter) launchPluginWindow(targetId);
}

function deleteCustomPlugin(pluginId) {
  AppState.customPlugins = (AppState.customPlugins || []).filter(p => p.id !== pluginId);
  updateOrbPluginBadge();
  renderAssistantHubBody();
  scheduleSave();
  showToast('Plugin removido');
}

/* ============================================================================
   13. FLOATING RESIZABLE WINDOW MANAGER
============================================================================ */
function launchPluginWindow(pluginId) {
  const plugin = (AppState.customPlugins || []).find(p => p.id === pluginId);
  if (!plugin) return;
  toggleAssistantHub(false);

  const existing = FloatingWindows.find(w => w.sourceId === pluginId);
  if (existing) { restoreFloatingWindow(existing.id); return; }

  const offset = (FloatingWindows.length % 5) * 26;
  const winObj = {
    id: 'win_' + uid(),
    sourceId: pluginId,
    kind: 'plugin',
    title: plugin.name,
    icon: plugin.icon || '🧩',
    x: Math.max(20, Math.min(window.innerWidth - (plugin.width || 400) - 30, 120 + offset)),
    y: Math.max(48, 70 + offset),
    width: plugin.width || 400,
    height: plugin.height || 340,
    opacity: 0.96,
    minimized: false,
    maximized: false,
    zIndex: ++nextWinZ,
    srcdoc: (window.wxInject ? wxInject(plugin.code) : plugin.code)
  };
  FloatingWindows.push(winObj);
  renderFloatingWindows();
}

function openPageInFloatingWindow(pageId) {
  const page = AppState.pages[pageId];
  if (!page) return;
  const existing = FloatingWindows.find(w => w.sourceId === pageId);
  if (existing) { restoreFloatingWindow(existing.id); return; }

  const offset = (FloatingWindows.length % 5) * 26;
  const winObj = {
    id: 'win_' + uid(),
    sourceId: pageId,
    kind: 'page',
    title: page.title || 'Sem título',
    icon: '📄',
    x: Math.max(20, Math.min(window.innerWidth - 450, 150 + offset)),
    y: Math.max(48, 80 + offset),
    width: 420,
    height: 360,
    opacity: 0.95,
    minimized: false,
    maximized: false,
    zIndex: ++nextWinZ
  };
  FloatingWindows.push(winObj);
  renderFloatingWindows();
  showToast(`"${page.title || 'Página'}" aberta em janela flutuante!`);
}

function renderFloatingWindows() {
  const layer = document.getElementById('floating-windows-layer');
  const dock = document.getElementById('minimized-windows-dock');
  if (!layer) return;

  const __wh = FloatingWindows.map(w => {
    const styleStr = (w.minimized ? 'display:none;' : '') + (w.maximized
      ? `left: 12px; top: 44px; width: calc(100vw - 24px); height: calc(100vh - 76px); z-index: ${w.zIndex}; opacity: ${w.opacity};`
      : `left: ${w.x}px; top: ${w.y}px; width: ${w.width}px; height: ${w.height}px; z-index: ${w.zIndex}; opacity: ${w.opacity};`);

    let innerContent = '';
    if (w.kind === 'plugin') {
      innerContent = `<iframe sandbox="allow-scripts allow-modals allow-downloads" srcdoc="${escapeAttr(w.srcdoc)}" class="w-full flex-1 border-0 bg-[#0d0e12]"></iframe>`;
    } else {
      const p = AppState.pages[w.sourceId];
      innerContent = p
        ? `<div class="flex-1 overflow-y-auto p-3.5 text-xs space-y-2 n-bg-main select-text">
             <div class="flex items-center justify-between border-b n-border pb-1.5">
               <span class="font-bold text-sm">${escapeHtml(p.title || 'Sem título')}</span>
               <button onclick="selectPage('${p.id}')" class="text-[10.5px] n-accent-text hover:underline">Abrir no Editor →</button>
             </div>
             ${(p.blocks || []).map(b => `<div class="leading-relaxed">${b.text || b.title || (b.type === 'spreadsheet' ? '📊 ' + b.sheetTitle : '')}</div>`).join('')}
           </div>`
        : `<div class="p-4 text-xs n-text-muted">Página não encontrada.</div>`;
    }

    return `
      <div id="${w.id}" onmousedown="focusFloatingWindow('${w.id}')" style="${styleStr}" class="floating-plugin-window animate-pop">
        <div onmousedown="startWindowDrag(event, '${w.id}')" class="h-8 px-2.5 border-b n-border n-bg-sidebar flex items-center justify-between gap-2 cursor-move select-none shrink-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-sm shrink-0">${w.icon}</span>
            <span class="text-[11.5px] font-bold truncate">${escapeHtml(w.title)}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0" onmousedown="event.stopPropagation()">
            <div class="flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/20" title="Ajustar Opacidade da Janela">
              <i data-lucide="eye" class="w-3 h-3 n-text-muted"></i>
              <input type="range" min="30" max="100" value="${Math.round(w.opacity * 100)}"
                     oninput="setFloatingWindowOpacity('${w.id}', this.value)"
                     class="w-12 h-1 accent-blue-400 cursor-pointer" />
            </div>
            <button onclick="minimizeFloatingWindow('${w.id}')" title="Minimizar" class="p-1 rounded n-hover n-text-sec"><i data-lucide="minus" class="w-3 h-3"></i></button>
            <button onclick="toggleMaximizeFloatingWindow('${w.id}')" title="Maximizar / Restaurar" class="p-1 rounded n-hover n-text-sec"><i data-lucide="maximize-2" class="w-3 h-3"></i></button>
            <button onclick="closeFloatingWindow('${w.id}')" title="Fechar" class="p-1 rounded hover:bg-rose-500/20 text-rose-400"><i data-lucide="x" class="w-3 h-3"></i></button>
          </div>
        </div>
        ${innerContent}
        <div onmousedown="startWindowResize(event, '${w.id}', 'e')" class="win-resize-e"></div>
        <div onmousedown="startWindowResize(event, '${w.id}', 's')" class="win-resize-s"></div>
        <div onmousedown="startWindowResize(event, '${w.id}', 'se')" class="win-resize-se"></div>
      </div>
    `;
  }).join('');
  if (window.wxApplyWindows) wxApplyWindows(layer, __wh); else layer.innerHTML = __wh;

  if (dock) {
    const minimized = FloatingWindows.filter(w => w.minimized);
    dock.innerHTML = minimized.map(w => `
      <button onclick="restoreFloatingWindow('${w.id}')" class="px-2 py-0.2 rounded bg-white/10 hover:bg-white/15 text-white flex items-center gap-1 text-[10px]">
        <span>${w.icon}</span><span class="max-w-[90px] truncate">${escapeHtml(w.title)}</span>
      </button>
    `).join('');
  }
  lucide.createIcons();
}

function focusFloatingWindow(winId) {
  const w = FloatingWindows.find(x => x.id === winId);
  if (!w) return;
  w.zIndex = ++nextWinZ;
  const el = document.getElementById(winId);
  if (el) el.style.zIndex = w.zIndex;
}
function setFloatingWindowOpacity(winId, val) {
  const w = FloatingWindows.find(x => x.id === winId);
  if (!w) return;
  w.opacity = Math.max(0.3, Math.min(1, Number(val) / 100));
  const el = document.getElementById(winId);
  if (el) el.style.opacity = w.opacity;
}
function minimizeFloatingWindow(winId) { const w = FloatingWindows.find(x => x.id === winId); if (w) { w.minimized = true; renderFloatingWindows(); } }
function restoreFloatingWindow(winId) { const w = FloatingWindows.find(x => x.id === winId); if (w) { w.minimized = false; w.zIndex = ++nextWinZ; renderFloatingWindows(); } }
function toggleMaximizeFloatingWindow(winId) { const w = FloatingWindows.find(x => x.id === winId); if (w) { w.maximized = !w.maximized; renderFloatingWindows(); } }
function closeFloatingWindow(winId) { FloatingWindows = FloatingWindows.filter(x => x.id !== winId); renderFloatingWindows(); }

function startWindowDrag(e, winId) {
  if (e.button !== 0) return;
  const w = FloatingWindows.find(x => x.id === winId);
  if (!w || w.maximized) return;
  focusFloatingWindow(winId);
  const startX = e.clientX - w.x, startY = e.clientY - w.y;
  const onMove = (ev) => {
    w.x = Math.max(0, Math.min(window.innerWidth - 120, ev.clientX - startX));
    w.y = Math.max(40, Math.min(window.innerHeight - 60, ev.clientY - startY));
    const el = document.getElementById(winId);
    if (el) { el.style.left = `${w.x}px`; el.style.top = `${w.y}px`; }
  };
  const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startWindowResize(e, winId, dir) {
  e.stopPropagation();
  const w = FloatingWindows.find(x => x.id === winId);
  if (!w || w.maximized) return;
  const startX = e.clientX, startY = e.clientY, startW = w.width, startH = w.height;
  const onMove = (ev) => {
    if (dir.includes('e')) w.width = Math.max(280, Math.min(window.innerWidth - w.x - 10, startW + (ev.clientX - startX)));
    if (dir.includes('s')) w.height = Math.max(200, Math.min(window.innerHeight - w.y - 30, startH + (ev.clientY - startY)));
    const el = document.getElementById(winId);
    if (el) { el.style.width = `${w.width}px`; el.style.height = `${w.height}px`; }
  };
  const onUp = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

/* ============================================================================
   14. CONTEXT MENU, BATCH SELECTION & MODO TDAH / FOCO ZEN
============================================================================ */
function openUniversalContextMenu(x, y, items) {
  const menu = document.getElementById('universal-context-menu');
  menu.innerHTML = items.map(it => {
    if (it.divider) return `<div class="border-t n-border my-1"></div>`;
    return `
      <button onclick="${it.action}; document.getElementById('universal-context-menu').classList.add('hidden');"
              class="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg n-hover text-left ${it.danger ? 'text-rose-400' : ''}">
        <span class="flex items-center gap-2">
          ${it.icon ? `<i data-lucide="${it.icon}" class="w-3.5 h-3.5 ${it.iconClass || 'n-text-sec'}"></i>` : ''}
          <span>${it.label}</span>
        </span>
        ${it.shortcut ? `<span class="text-[9.5px] font-mono n-text-muted">${it.shortcut}</span>` : ''}
      </button>
    `;
  }).join('');

  menu.style.top = `${Math.min(window.innerHeight - 310, Math.max(8, y))}px`;
  menu.style.left = `${Math.min(window.innerWidth - 235, Math.max(8, x))}px`;
  menu.classList.remove('hidden');
  lucide.createIcons();
}

function moveBlockStep(blockId, dir) {
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === blockId);
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= page.blocks.length) return;
  const [item] = page.blocks.splice(idx, 1);
  page.blocks.splice(target, 0, item);
  renderBlocks(); scheduleSave();
}
function duplicateBlockById(blockId) {
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === blockId);
  if (idx === -1) return;
  const copy = JSON.parse(JSON.stringify(page.blocks[idx]));
  copy.id = uid();
  page.blocks.splice(idx + 1, 0, copy);
  renderBlocks(); scheduleSave();
}
function deleteBlockById(blockId) {
  const page = getCurrentPage();
  page.blocks = page.blocks.filter(b => b.id !== blockId);
  renderBlocks(); scheduleSave();
}
function transformBlockById(blockId, newType) {
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === blockId);
  if (idx === -1) return;
  const old = page.blocks[idx];
  const fresh = createDefaultBlock(newType);
  fresh.id = old.id;
  if ('text' in fresh) fresh.text = old.text || old.title || '';
  if ('title' in fresh && newType === 'toggle') fresh.title = old.text || old.title || '';
  page.blocks[idx] = fresh;
  renderBlocks(); scheduleSave();
}
function setBlockColorById(blockId, colorId) {
  const b = getCurrentPage().blocks.find(x => x.id === blockId);
  if (b) { b.color = colorId === 'default' ? null : colorId; b.bgColor = colorId === 'default' ? null : colorId; renderBlocks(); scheduleSave(); }
}

function updateBatchSelectionUI() {
  const bar = document.getElementById('batch-selection-bar');
  const lbl = document.getElementById('batch-count-label');
  document.querySelectorAll('.notion-block').forEach(el => {
    const id = el.getAttribute('data-wrapper-id');
    el.classList.toggle('block-selected', selectedBlockIds.has(id));
  });
  if (selectedBlockIds.size > 0) {
    lbl.textContent = `${selectedBlockIds.size} bloco(s)`;
    bar.classList.remove('hidden');
    lucide.createIcons();
  } else bar.classList.add('hidden');
}
function clearBlockSelection() { selectedBlockIds.clear(); updateBatchSelectionUI(); }
function batchDeleteBlocks() { const page = getCurrentPage(); page.blocks = page.blocks.filter(b => !selectedBlockIds.has(b.id)); clearBlockSelection(); renderBlocks(); scheduleSave(); }
function batchDuplicateBlocks() {
  const page = getCurrentPage(); const next = [];
  page.blocks.forEach(b => { next.push(b); if (selectedBlockIds.has(b.id)) { const c = JSON.parse(JSON.stringify(b)); c.id = uid(); next.push(c); } });
  page.blocks = next; clearBlockSelection(); renderBlocks(); scheduleSave();
}
function batchTransformBlocks(type) {
  const page = getCurrentPage();
  page.blocks = page.blocks.map(b => {
    if (!selectedBlockIds.has(b.id)) return b;
    const fresh = createDefaultBlock(type); fresh.id = b.id;
    if ('text' in fresh) fresh.text = b.text || b.title || '';
    return fresh;
  });
  clearBlockSelection(); renderBlocks(); scheduleSave();
}
function batchColorBlocks(col) {
  getCurrentPage().blocks.forEach(b => { if (selectedBlockIds.has(b.id)) b.bgColor = col; });
  clearBlockSelection(); renderBlocks(); scheduleSave();
}

/* ===== ZEN: modo TDAH minimalista, Foco imersivo e sons ambiente ===== */
(function(){
const E=id=>document.getElementById(id),esc=x=>String(x).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;'),sv=()=>{try{scheduleSave()}catch(e){}};
const SND=[['rain','Chuva','🌧️'],['sea','Oceano','🌊'],['wind','Vento','🍃'],['fire','Fogueira','🔥'],['white','Branco','⚪'],['pink','Rosa','🌸'],['brown','Marrom','🟤'],['bin','Binaural 14Hz','🎧']];
const SCN=[['none','Tema'],['aurora','Aurora'],['night','Noite'],['forest','Floresta'],['ocean','Oceano'],['dawn','Amanhecer']];
const DEF=()=>({dock:'full',scene:'aurora',dim:65,spot:true,type:false,gray:true,auto:true,size:18,width:680,master:100,mix:{},stats:{d:'',s:0,m:0}});
function Z(){const z=AppState.zen||(AppState.zen={}),d=DEF();for(const k in d)if(z[k]===undefined)z[k]=d[k];return z}
const T={total:1500,left:1500,end:0,run:false,iv:null},fmt=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
let pop='',root=null,W0=0,bt='',wi=null,wasOn=false;
const on=()=>!!(AppState.adhdMode||AppState.focusMode),today=()=>new Date().toISOString().slice(0,10);
const words=()=>{try{const p=getCurrentPage();return(stripHtml(p.title||'')+' '+p.blocks.map(b=>stripHtml(b.text||b.title||'')).join(' ')).trim().split(/\s+/).filter(Boolean).length}catch(e){return 0}};
/* ---------- áudio ---------- */
const A={c:null,m:null,v:{},b:{}};
function ainit(){if(!A.c){const C=new(window.AudioContext||window.webkitAudioContext)(),g=C.createGain(),k=C.createDynamicsCompressor();k.threshold.value=-14;k.knee.value=12;k.ratio.value=10;k.attack.value=.003;k.release.value=.2;g.gain.value=Z().master/100;g.connect(k);k.connect(C.destination);A.c=C;A.m=g}if(A.c.state==='suspended')A.c.resume()}
function nb(t){if(A.b[t])return A.b[t];const C=A.c,n=C.sampleRate*4,b=C.createBuffer(1,n,C.sampleRate),d=b.getChannelData(0);let l=0,b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
 for(let i=0;i<n;i++){const w=Math.random()*2-1;if(t==='brown'){l=(l+.02*w)/1.02;d[i]=l*3.5}else if(t==='pink'){b0=.99886*b0+w*.0555179;b1=.99332*b1+w*.0750759;b2=.969*b2+w*.153852;b3=.8665*b3+w*.3104856;b4=.55*b4+w*.5329522;b5=-.7616*b5-w*.016898;d[i]=(b0+b1+b2+b3+b4+b5+b6+w*.5362)*.11;b6=w*.115926}else d[i]=w*.5}
 const f=4000;for(let i=0;i<f;i++){const a=i/f;d[n-f+i]=d[n-f+i]*(1-a)+d[i]*a}return A.b[t]=b}
function mk(id){const C=A.c,o=C.createGain(),K=[],I=[];o.gain.value=0;o.connect(A.m);
 const S=t=>{const s=C.createBufferSource();s.buffer=nb(t);s.loop=true;s.loopStart=4000/C.sampleRate;s.loopEnd=s.buffer.duration;s.start(0,Math.random()*3);K.push(s);return s};
 const F=(ty,f,q)=>{const x=C.createBiquadFilter();x.type=ty;x.frequency.value=f;if(q)x.Q.value=q;return x},G=v=>{const g=C.createGain();g.gain.value=v;return g};
 const L=(hz,dp,p)=>{const w=C.createOscillator(),g=G(dp);w.frequency.value=hz;w.connect(g);g.connect(p);w.start();K.push(w)},ch=(...n)=>{for(let i=0;i<n.length-1;i++)n[i].connect(n[i+1])};
 if(id==='rain'){const h=G(.1);ch(S('pink'),F('highpass',500),F('lowpass',9000),G(.9),o);ch(S('white'),F('highpass',4500),h,o);L(.17,.05,h.gain)}
 else if(id==='sea'){const g=G(.5);ch(S('pink'),F('lowpass',750),g,o);L(.09,.42,g.gain)}
 else if(id==='wind'){const f=F('bandpass',500,.7),g=G(.6);ch(S('brown'),f,g,o);L(.07,280,f.frequency);L(.11,.3,g.gain)}
 else if(id==='fire'){ch(S('brown'),F('lowpass',450),G(.8),o);I.push(setInterval(()=>{if(Math.random()<.5)return;const s=C.createBufferSource(),g=G(1),f=F('bandpass',800+Math.random()*3700,1),t=C.currentTime;s.buffer=nb('white');g.gain.setValueAtTime(.25+Math.random()*.6,t);g.gain.exponentialRampToValueAtTime(.001,t+.02+Math.random()*.07);ch(s,f,g,o);s.start(t,Math.random()*3,.12)},130))}
 else if(id==='bin'){[[200,-1],[214,1]].forEach(([hz,p])=>{const w=C.createOscillator(),pn=C.createStereoPanner();w.frequency.value=hz;pn.pan.value=p;ch(w,G(.22),pn,o);w.start();K.push(w)})}
 else ch(S(id),G(id==='white'?.4:1),o);
 return{o,stop(){I.forEach(clearInterval);K.forEach(s=>{try{s.stop()}catch(e){}});try{o.disconnect()}catch(e){}}}}
function snd(id){if(A.v[id]){const v=A.v[id];delete A.v[id];v.o.gain.setTargetAtTime(0,A.c.currentTime,.2);setTimeout(()=>v.stop(),900)}else{ainit();A.v[id]=mk(id);A.v[id].o.gain.setTargetAtTime((Z().mix[id]??60)/100,A.c.currentTime,.4)}render()}
function chime(){try{ainit();const C=A.c,t=C.currentTime;[660,990,1320].forEach((f,i)=>{const w=C.createOscillator(),g=C.createGain();w.frequency.value=f;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.12/(i+1),t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+2.2);w.connect(g);g.connect(C.destination);w.start(t);w.stop(t+2.3)})}catch(e){}}
/* ---------- timer ---------- */
function upd(){const t=E('zt'),r=E('zr'),b=E('zbar');if(t)t.textContent=fmt(T.left);if(r)r.style.strokeDashoffset=69.1*(1-(T.total?T.left/T.total:0));if(b)b.style.width=(T.run||T.left<T.total?(1-T.left/T.total)*100:0)+'%';if(T.run)document.title='⏱ '+fmt(T.left)+' · '+bt}
function tick(){if(!T.run)return;T.left=Math.max(0,Math.round((T.end-Date.now())/1000));upd();if(T.left<=0){T.run=false;clearInterval(T.iv);document.title=bt;chime();const s=Z().stats;if(s.d!==today()){s.d=today();s.s=0;s.m=0}s.s++;s.m+=Math.round(T.total/60);sv();showToast('⏰ Sessão concluída! Respire e faça uma pausa.')}}
function play(){if(T.run){tick();T.run=false;clearInterval(T.iv);document.title=bt}else{if(T.left<=0)T.left=T.total;if(!/^⏱/.test(document.title))bt=document.title;T.end=Date.now()+T.left*1000;T.run=true;T.iv=setInterval(tick,500)}upd()}
function setT(m){T.total=m*60;T.left=T.total;T.run=false;clearInterval(T.iv);if(bt&&/^⏱/.test(document.title))document.title=bt;upd()}
function add(m){const d=m*60;T.total=Math.max(60,T.total+d);if(T.run)T.end+=d*1000;else T.left=Math.max(60,T.left+d);tick();upd()}
/* ---------- ferramentas ---------- */
function done(){const m=(AppState.adhdMission||'').trim();AppState.adhdCompletedCount=(AppState.adhdCompletedCount||0)+1;AppState.adhdMission='';const i=E('zm');if(i)i.value='';sv();showToast(m?'🎉 Feito: '+m:'🎉 Missão concluída! ('+AppState.adhdCompletedCount+')')}
function send(){const L=AppState.adhdBrainDump||[];if(!L.length)return showToast('Brain dump vazio');const p=getCurrentPage();L.slice().reverse().forEach(t=>p.blocks.push({id:uid(),type:'todo',checked:false,text:escapeHtml(t)}));AppState.adhdBrainDump=[];AppState.viewMode='page';renderAll();sv();render();showToast('Enviado como tarefas')}
function breath(){const b=E('zen-breath'),L=['Inspire','Segure','Expire','Segure'];let n=0;b.style.display='grid';b.innerHTML='<div class="zbc"><span id="zbl">Inspire</span></div><small>Respiração em caixa (4-4-4-4) · toque para sair</small>';const c=()=>{clearInterval(breath.t);b.style.display='none'};b.onclick=c;breath.t=setInterval(()=>{if(++n>=16)return c();const l=E('zbl');if(l)l.textContent=L[n%4]},4000);breath.c=c}
/* ---------- visual ---------- */
function apply(){const z=Z(),b=document.body,F=!!AppState.focusMode,s=document.documentElement.style;b.classList.toggle('zen-spot',on()&&!!z.spot);b.classList.toggle('zen-type',on()&&!!z.type);b.classList.toggle('zen-gray',!!AppState.adhdMode&&!!z.gray);b.classList.toggle('zen-dark',F&&z.scene!=='none');
 s.setProperty('--zen-dim',(100-z.dim)/100);s.setProperty('--zen-fs',z.size+'px');s.setProperty('--zen-w',z.width+'px');const g=E('zen-bg');if(g)g.className='zs-'+(F?z.scene:'none')}
function popHtml(){const z=Z(),f=!!AppState.focusMode;
 if(pop==='snd')return'<div class="zph">Sons ambiente<button data-z="stopall">Parar tudo</button></div><label class="zsl"><span>Volume geral</span><input type="range" min="0" max="300" value="'+z.master+'" data-r="master"><b id="zv-master">'+z.master+'%</b></label>'+SND.map(([id,n,e])=>{const v=z.mix[id]??60;return'<div class="zrow'+(A.v[id]?' on':'')+'"><button data-z="snd:'+id+'">'+e+' '+n+'</button><input type="range" min="0" max="100" value="'+v+'" data-r="v:'+id+'"><b id="zv-'+id+'">'+v+'</b></div>'}).join('')+'<div class="zhint">Geral vai de 0 a 300% (com limitador anti-estouro). Binaural: use fones.</div>';
 if(pop==='dump'){const L=AppState.adhdBrainDump||(AppState.adhdBrainDump=[]);return'<div class="zph">Brain dump<button data-z="dumpsend">Enviar p/ página</button></div><input id="zd" class="zin" placeholder="Anote e volte ao foco… (Enter)">'+L.map((x,i)=>'<div class="zrow"><span class="zdt">• '+esc(x)+'</span><button style="width:auto" data-z="dd:'+i+'" title="Remover">✕</button></div>').join('')}
 const s=z.stats,tg=(k,n)=>'<button class="ztg'+(z[k]?' on':'')+'" data-z="tg:'+k+'">'+n+'</button>',sl=(k,n,mn,mx,u)=>'<label class="zsl"><span>'+n+'</span><input type="range" min="'+mn+'" max="'+mx+'" value="'+z[k]+'" data-r="'+k+'"><b id="zv-'+k+'">'+z[k]+u+'</b></label>';
 return'<div class="zph">Timer<span class="zhint" style="margin:0">hoje: '+(s.d===today()?s.s+' sessões · '+s.m+' min':'0')+'</span></div><div class="zchips">'+[2,5,15,25,45,60].map(m=>'<button data-z="tm:'+m+'" class="'+(T.total===m*60?'on':'')+'">'+m+'m</button>').join('')+'</div>'+(f?'<div class="zph">Cenário</div><div class="zchips">'+SCN.map(([k,n])=>'<button data-z="sc:'+k+'" class="'+(z.scene===k?'on':'')+'">'+n+'</button>').join('')+'</div>':'')+'<div class="zph">Foco visual</div><div class="zchips">'+tg('spot','Destacar bloco atual')+tg('type','Máquina de escrever')+(AppState.adhdMode?tg('gray','Tons de cinza'):'')+tg('auto','Menu some ao digitar')+'</div>'+sl('dim','Escurecer o resto',20,90,'%')+sl('size','Fonte',14,26,'px')+sl('width','Largura',480,900,'px')}
function render(){if(!root)return;root.style.display=on()?'block':'none';if(!on())return;const z=Z(),a=!!AppState.adhdMode,d=E('zen-dock'),p=E('zen-pop');
 if(z.dock==='hide'){d.className='hid';d.innerHTML='<button class="zdot" data-z="full" title="Mostrar menu (Ctrl+.)"></button>';p.style.display='none';return}
 const full=z.dock==='full';if(!full)pop='';d.className='';const B=(i,t,k,x)=>'<button class="zb '+(x||'')+'" title="'+t+'" data-z="'+k+'"><i data-lucide="'+i+'"></i></button>';
 d.innerHTML='<button class="zring" data-z="play" title="Iniciar / pausar"><svg viewBox="0 0 28 28"><circle cx="14" cy="14" r="11" class="r0"/><circle id="zr" cx="14" cy="14" r="11" class="r1"/></svg><span id="zt">'+fmt(T.left)+'</span></button>'+(full?B('minus','−5 min','t-5')+B('plus','+5 min','t+5')+(a?'<input id="zm" class="zmis" maxlength="90" placeholder="Qual é a única coisa agora?" value="'+esc(AppState.adhdMission||'')+'">'+B('check','Concluí a missão','done','zok'):'<span id="zw" class="zwd"></span>')+B('headphones','Sons ambiente','pop:snd',pop==='snd'?'on':'')+B('pencil-line','Brain dump','pop:dump',pop==='dump'?'on':'')+B('wind','Respirar (1 min)','breath')+B('sliders-horizontal','Ajustes','pop:opt',pop==='opt'?'on':'')+B('chevron-down','Minimizar','mini'):B('chevron-up','Expandir','full'))+B('eye-off','Ocultar menu (Ctrl+.)','hide')+B('x','Sair do modo','exit');
 p.innerHTML=pop?popHtml():'';p.style.display=pop?'block':'none';try{lucide.createIcons()}catch(e){}upd()}
function X(k,v){const z=Z();
 if(k==='play')play();else if(k==='t-5')add(-5);else if(k==='t+5')add(5);else if(k==='done')done();
 else if(k==='mini'||k==='full'||k==='hide'){z.dock=k;pop='';render();sv()}
 else if(k==='exit'){AppState.adhdMode?toggleADHDMode(false):toggleFocusMode(false)}
 else if(k==='pop'){pop=pop===v?'':v;render();if(pop==='dump')setTimeout(()=>{const i=E('zd');i&&i.focus()},30)}
 else if(k==='breath')breath();else if(k==='stopall')Object.keys(A.v).forEach(i=>snd(i));
 else if(k==='snd')snd(v);else if(k==='tm'){setT(+v);render()}
 else if(k==='sc'){z.scene=v;apply();render();sv()}else if(k==='tg'){z[v]=!z[v];apply();render();sv()}
 else if(k==='dd'){AppState.adhdBrainDump.splice(+v,1);render();sv()}else if(k==='dumpsend')send()}
function mount(){if(root)return;root=document.createElement('div');root.id='zen-root';root.innerHTML='<div id="zbar"></div><div id="zen-bg"></div><div id="zen-dock"></div><div id="zen-pop"></div><div id="zen-breath" style="display:none"></div>';document.body.appendChild(root);
 root.addEventListener('click',e=>{const b=e.target.closest('[data-z]');if(!b)return;const q=b.dataset.z,i=q.indexOf(':');X(i<0?q:q.slice(0,i),i<0?'':q.slice(i+1))});
 root.addEventListener('input',e=>{const t=e.target,r=t.dataset.r,z=Z();if(t.id==='zm'){AppState.adhdMission=t.value;sv();return}if(!r)return;const n=+t.value;let k=r;
  if(r==='master'){z.master=n;if(A.m)A.m.gain.setTargetAtTime(n/100,A.c.currentTime,.05)}else if(r.slice(0,2)==='v:'){k=r.slice(2);z.mix[k]=n;if(A.v[k])A.v[k].o.gain.setTargetAtTime(n/100,A.c.currentTime,.05)}else{z[r]=n;apply()}
  const o=E('zv-'+k);if(o)o.textContent=n+(r==='master'||r==='dim'?'%':r==='size'||r==='width'?'px':'')});
 root.addEventListener('change',sv);
 root.addEventListener('keydown',e=>{if(e.target.id==='zd'&&e.key==='Enter'){const v=e.target.value.trim();if(v){(AppState.adhdBrainDump=AppState.adhdBrainDump||[]).unshift(v);sv();render();setTimeout(()=>{const i=E('zd');i&&i.focus()},0)}}else if(e.target.id==='zm'&&e.key==='Enter')e.target.blur()})}
function sync(){const a=!!AppState.adhdMode,f=!!AppState.focusMode,b=document.body;b.classList.toggle('adhd-mode',a);b.classList.toggle('focus-mode',f);b.classList.toggle('zen-on',a||f);
 const p=E('adhd-state-pill'),x=E('adhd-mode-btn');if(p){p.textContent=a?'ON':'OFF';p.className=a?'px-1 rounded text-[9.5px] bg-amber-500 text-neutral-950 font-bold':'px-1 rounded text-[9.5px] bg-white/10 n-text-muted'}if(x){x.classList.toggle('border-amber-500/60',a);x.classList.toggle('bg-amber-500/10',a)}
 clearInterval(wi);if(a||f){mount();if(!wasOn){W0=words();b.classList.add('zen-enter');setTimeout(()=>b.classList.remove('zen-enter'),700)}wi=setInterval(()=>{const w=E('zw');if(w){const d=words()-W0;w.textContent=(d>=0?'+':'')+d+' palavras'}},2000)}else{Object.keys(A.v).forEach(i=>snd(i));setT(T.total/60);pop='';if(breath.c)breath.c()}
 wasOn=a||f;apply();render();try{lucide.createIcons()}catch(e){}}
window.toggleADHDMode=function(f){AppState.adhdMode=typeof f==='boolean'?f:!AppState.adhdMode;if(AppState.adhdMode)AppState.focusMode=false;sync();sv()};
window.toggleFocusMode=function(f){AppState.focusMode=typeof f==='boolean'?f:!AppState.focusMode;if(AppState.focusMode)AppState.adhdMode=false;sync();sv()};
window.applyADHDStateUI=sync;
document.addEventListener('keydown',e=>{if(!on())return;
 if((e.ctrlKey||e.metaKey)&&e.key==='.'){e.preventDefault();const z=Z();z.dock=z.dock==='hide'?'full':'hide';pop='';render();sv();return}
 if(e.key==='Escape'){if(breath.c&&E('zen-breath').style.display!=='none')breath.c();else if(pop){pop='';render()}return}
 if(Z().auto&&e.key.length===1&&!e.ctrlKey&&!e.metaKey&&e.target.isContentEditable)document.body.classList.add('zen-typing')},true);
document.addEventListener('mousemove',()=>{if(document.body.classList.contains('zen-typing'))document.body.classList.remove('zen-typing')});
document.addEventListener('keyup',()=>{if(!on()||!Z().type)return;const s=getSelection(),sc=E('document-scroller');if(!s.rangeCount||!s.isCollapsed||!sc||!sc.contains(s.anchorNode))return;let r=s.getRangeAt(0).getClientRects()[0];if(!r){const n=s.anchorNode,el=n.nodeType===1?n:n.parentElement;r=el&&el.getBoundingClientRect()}if(!r)return;const bx=sc.getBoundingClientRect(),d=r.top-(bx.top+bx.height/2);if(Math.abs(d)>40)sc.scrollBy({top:d,behavior:'smooth'})});
})();

/* ============================================================================
   15. HOME DASHBOARD & NAVIGATION
============================================================================ */
function openHomeDashboard() { AppState.viewMode = 'home'; renderAll(); scheduleSave(); }

function renderHomeDashboard() {
  const dash = document.getElementById('home-dashboard-view');
  const editor = document.getElementById('document-editor-view');
  const homeBtn = document.getElementById('nav-home-btn');

  if (AppState.viewMode !== 'home') {
    dash.classList.add('hidden'); editor.classList.remove('hidden'); homeBtn.classList.remove('n-active');
    return;
  }
  dash.classList.remove('hidden'); editor.classList.add('hidden'); homeBtn.classList.add('n-active');

  const hr = new Date().getHours();
  document.getElementById('home-greeting-title').textContent = `${hr < 12 ? 'Bom dia' : hr < 18 ? 'Boa tarde' : 'Boa noite'}! Seu Workspace está pronto.`;
  document.getElementById('home-date-badge').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

  const pages = Object.values(AppState.pages).filter(p => p.workspaceId === AppState.activeWorkspaceId && !p.inTrash);
  const folders = (AppState.folders || []).filter(f => f.workspaceId === AppState.activeWorkspaceId);
  let openTodos = 0;
  pages.forEach(p => (p.blocks || []).forEach(b => { if (b.type === 'todo' && !b.checked) openTodos++; }));

  document.getElementById('home-stats-summary').innerHTML = `
    <div class="p-1.5 rounded-lg n-bg-callout border n-border"><div class="text-base font-bold n-accent-text">${pages.length}</div><div class="text-[9.5px] n-text-muted">Páginas</div></div>
    <div class="p-1.5 rounded-lg n-bg-callout border n-border"><div class="text-base font-bold text-purple-400">${folders.length}</div><div class="text-[9.5px] n-text-muted">Pastas</div></div>
    <div class="p-1.5 rounded-lg n-bg-callout border n-border"><div class="text-base font-bold text-amber-400">${openTodos}</div><div class="text-[9.5px] n-text-muted">Tarefas</div></div>
  `;

  document.getElementById('home-folders-grid').innerHTML = folders.map(f => {
    const count = pages.filter(p => p.folderId === f.id).length;
    return `
      <div onclick="openFolderQuickView('${f.id}')" class="p-2.5 rounded-xl border n-border n-bg-callout n-hover cursor-pointer transition flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <div class="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style="background:${f.color || '#60A5FA'}22; color:${f.color || '#60A5FA'}">
            ${renderIconHTML(f.icon || 'lucide:folder', 'w-4 h-4', 'text-sm')}
          </div>
          <div class="min-w-0">
            <div class="font-bold text-xs truncate">${escapeHtml(f.name)}</div>
            <div class="text-[10px] n-text-muted">${count} pág.</div>
          </div>
        </div>
        <i data-lucide="arrow-up-right" class="w-3.5 h-3.5 n-text-muted shrink-0"></i>
      </div>
    `;
  }).join('');

  const recent = [...pages].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 5);
  document.getElementById('home-recent-pages').innerHTML = recent.map(p => `
    <button onclick="selectPage('${p.id}')" class="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border n-border n-hover text-left transition">
      <span class="flex items-center gap-2 min-w-0">
        ${renderIconHTML(p.icon || '📄', 'w-3.5 h-3.5', 'text-xs')}
        <span class="font-medium text-xs truncate">${escapeHtml(p.title || 'Sem título')}</span>
      </span>
      <span class="text-[10px] n-text-muted shrink-0">${p.blocks?.length || 0} bl.</span>
    </button>
  `).join('');

  const pendingList = [];
  pages.forEach(p => (p.blocks || []).forEach(b => { if (b.type === 'todo' && !b.checked && pendingList.length < 6) pendingList.push({ pageId: p.id, pageTitle: p.title || 'Sem título', blockId: b.id, text: b.text }); }));
  document.getElementById('home-pending-todos').innerHTML = pendingList.length === 0
    ? `<div class="col-span-full text-xs n-text-muted">Todas as tarefas concluídas! 🎉</div>`
    : pendingList.map(t => `
      <div class="p-2 rounded-lg border n-border n-bg-callout flex items-center justify-between gap-2 text-xs">
        <label class="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
          <input type="checkbox" onchange="completeTodoFromHome('${t.pageId}', '${t.blockId}')" class="rounded accent-emerald-500" />
          <span class="truncate">${stripHtml(t.text) || 'Tarefa'}</span>
        </label>
        <button onclick="selectPage('${t.pageId}')" class="text-[10px] n-accent-text hover:underline shrink-0 truncate max-w-[90px]">${escapeHtml(t.pageTitle)}</button>
      </div>
    `).join('');

  lucide.createIcons();
}

function captureFromHome() {
  const inp = document.getElementById('home-quick-note');
  const type = document.getElementById('home-quick-type').value;
  const txt = (inp.value || '').trim();
  if (!txt) return;
  const page = getCurrentPage();
  const blk = createDefaultBlock(type);
  blk.text = escapeHtml(txt);
  page.blocks.unshift(blk);
  page.updatedAt = Date.now();
  inp.value = '';
  renderHomeDashboard();
  scheduleSave();
  showToast('Salvo na página ativa!');
}

function completeTodoFromHome(pageId, blockId) {
  const p = AppState.pages[pageId];
  if (!p) return;
  const b = p.blocks.find(x => x.id === blockId);
  if (b) b.checked = true;
  renderHomeDashboard();
  scheduleSave();
}

function openFolderQuickView(folderId) {
  const folder = (AppState.folders || []).find(f => f.id === folderId);
  if (!folder) return;
  const pages = Object.values(AppState.pages).filter(p => p.workspaceId === AppState.activeWorkspaceId && !p.inTrash && p.folderId === folderId);
  openCustomModal(`
    <div class="p-4 text-xs space-y-3">
      <div class="flex items-center justify-between border-b n-border pb-2">
        <div class="flex items-center gap-2">
          ${renderIconHTML(folder.icon || 'lucide:folder', 'w-4 h-4', 'text-sm')}
          <h3 class="font-bold text-sm">${escapeHtml(folder.name)}</h3>
        </div>
        <button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="space-y-1 max-h-64 overflow-y-auto">
        ${pages.length === 0 ? '<div class="n-text-muted py-4 text-center">Pasta vazia.</div>' : pages.map(p => `
          <button onclick="closeAllModals(); selectPage('${p.id}')" class="w-full flex items-center justify-between px-2.5 py-2 rounded-lg n-hover text-left border n-border">
            <span class="flex items-center gap-2 font-medium">${renderIconHTML(p.icon || '📄', 'w-3.5 h-3.5', 'text-xs')} ${escapeHtml(p.title || 'Sem título')}</span>
            <span class="text-[10px] n-text-muted">Abrir →</span>
          </button>
        `).join('')}
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t n-border">
        <button onclick="closeAllModals(); createNewPageInFolder('${folderId}')" class="px-3 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">+ Nova Página nesta Pasta</button>
      </div>
    </div>
  `);
}

function openCreateFolderModal(editFolderId = null) {
  const existing = editFolderId ? (AppState.folders || []).find(f => f.id === editFolderId) : null;
  openCustomModal(`
    <div class="p-4 text-xs space-y-3">
      <div class="flex items-center justify-between border-b n-border pb-2">
        <h3 class="font-bold text-sm">${existing ? 'Editar Pasta' : 'Nova Pasta Personalizada'}</h3>
        <button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <div class="space-y-2.5">
        <div>
          <label class="block n-text-muted mb-1">Nome da Pasta</label>
          <input id="fld-name-inp" type="text" value="${escapeAttr(existing?.name || '')}" placeholder="Ex: Projetos IA, Finanças..." class="w-full px-2.5 py-1.5 rounded-lg border n-border n-bg-sidebar outline-none" />
        </div>
        <div class="grid grid-cols-2 gap-2">
          <div>
            <label class="block n-text-muted mb-1">Ícone (ou clique ao lado)</label>
            <div class="flex gap-1">
              <input id="fld-icon-inp" type="text" value="${escapeAttr(existing?.icon || 'lucide:folder')}" class="w-full px-2 py-1.5 rounded-lg border n-border n-bg-sidebar font-mono text-[11px] outline-none" />
              <button onclick="openEmojiPicker(event, 'folder-input')" class="px-2 rounded-lg border n-border n-hover">🎨</button>
            </div>
          </div>
          <div>
            <label class="block n-text-muted mb-1">Cor da Pasta</label>
            <input id="fld-color-inp" type="color" value="${existing?.color || '#60A5FA'}" class="w-full h-8 rounded-lg cursor-pointer bg-transparent border n-border" />
          </div>
        </div>
      </div>
      <div class="flex justify-end gap-2 pt-2 border-t n-border">
        <button onclick="closeAllModals()" class="px-3 py-1.5 rounded-lg n-hover">Cancelar</button>
        <button onclick="saveCustomFolder('${editFolderId || ''}')" class="px-3.5 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">Salvar Pasta</button>
      </div>
    </div>
  `);
}

function saveCustomFolder(editId) {
  const name = (document.getElementById('fld-name-inp')?.value || '').trim() || 'Nova Pasta';
  const icon = (document.getElementById('fld-icon-inp')?.value || '').trim() || 'lucide:folder';
  const color = document.getElementById('fld-color-inp')?.value || '#60A5FA';

  AppState.folders = AppState.folders || [];
  if (editId) {
    const f = AppState.folders.find(x => x.id === editId);
    if (f) { f.name = name; f.icon = icon; f.color = color; }
  } else {
    AppState.folders.push({ id: uid(), workspaceId: AppState.activeWorkspaceId, name, icon, color, expanded: true });
  }
  closeAllModals(); renderAll(); scheduleSave();
  showToast(`Pasta "${name}" salva!`);
}

function toggleFolderExpand(folderId, e) {
  if (e) e.stopPropagation();
  const f = (AppState.folders || []).find(x => x.id === folderId);
  if (f) { f.expanded = !f.expanded; renderSidebarTrees(); scheduleSave(); }
}

function deleteCustomFolder(folderId, e) {
  if (e) e.stopPropagation();
  AppState.folders = (AppState.folders || []).filter(f => f.id !== folderId);
  Object.values(AppState.pages).forEach(p => { if (p.folderId === folderId) p.folderId = null; });
  renderAll(); scheduleSave(); showToast('Pasta removida');
}

function createNewPageInFolder(folderId) {
  const p = createNewPage(null);
  p.folderId = folderId;
  renderAll(); scheduleSave();
}

/* Lista "Pasta da Página" (menu •••): botões em vez de <select> nativo.
   O <select> abria, o clique subia até o handler global (que esconde o menu)
   e o menu fechava antes de a pasta ser escolhida. Botões seguem o mesmo
   padrão dos outros itens do menu e funcionam em qualquer navegador/celular. */
function renderPageFolderList() {
  const box = document.getElementById('move-page-folder-list');
  if (!box) return;
  let page = null;
  try { page = getCurrentPage(); } catch (e) { return; }
  if (!page) return;
  const folders = (AppState.folders || []).filter(f => f.workspaceId === AppState.activeWorkspaceId);
  const row = (id, label, icon, active) =>
    `<button type="button" onclick="moveCurrentPageToFolder('${id}')" class="w-full flex items-center gap-2 px-2 py-1 rounded-md n-hover text-left ${active ? 'font-semibold n-active' : ''}">` +
    `<span class="shrink-0 flex items-center">${icon}</span><span class="truncate flex-1">${label}</span>` +
    (active ? '<i data-lucide="check" class="w-3 h-3 shrink-0"></i>' : '') + `</button>`;
  const noneIcon = '<i data-lucide="inbox" class="w-3.5 h-3.5 n-text-sec"></i>';
  let html = row('', 'Sem pasta (Privadas)', noneIcon, !page.folderId);
  html += folders.map(f => {
    let ic = '<i data-lucide="folder" class="w-3.5 h-3.5"></i>';
    try { ic = renderIconHTML(f.icon || 'lucide:folder', '', '', { size: 13, color: f.color || '#60A5FA', frame: 'none', stroke: 1.7 }); } catch (e) {}
    return row(f.id, escapeHtml(f.name), ic, page.folderId === f.id);
  }).join('');
  html += `<button type="button" onclick="openCreateFolderModal()" class="w-full flex items-center gap-2 px-2 py-1 rounded-md n-hover text-left n-text-muted"><i data-lucide="folder-plus" class="w-3.5 h-3.5"></i><span>Nova pasta…</span></button>`;
  box.innerHTML = html;
  try { lucide.createIcons(); } catch (e) {}
}

function moveCurrentPageToFolder(folderId) {
  const page = getCurrentPage();
  if (!page) return;
  folderId = folderId || null;
  const folder = folderId ? (AppState.folders || []).find(f => f.id === folderId) : null;
  if (folderId && !folder) { showToast('Pasta não encontrada'); return; }
  if ((page.folderId || null) === folderId) { showToast('A página já está nesta pasta'); return; }

  // Subpágina movida para uma pasta precisa sair da página-pai; senão ela
  // continuaria aparecendo dentro do pai e nunca dentro da pasta.
  let detached = false;
  if (folderId && page.parentId) { page.parentId = null; detached = true; }

  // A pasta vale para a página e para todas as suas subpáginas.
  const seen = new Set();
  const apply = (pg) => {
    if (!pg || seen.has(pg.id)) return;
    seen.add(pg.id);
    pg.folderId = folderId;
    Object.values(AppState.pages).forEach(c => { if (c.parentId === pg.id) apply(c); });
  };
  apply(page);
  page.updatedAt = Date.now();
  if (folder) folder.expanded = true;

  renderSidebarTrees();
  renderTopbar();
  scheduleSave();
  showToast(folder
    ? `Página movida para "${folder.name}"${detached ? ' (saiu da página-pai)' : ''}`
    : 'Página removida da pasta');
}

/* ============================================================================
   16. SIDEBAR, BREADCRUMBS & PAGE OPERATIONS
============================================================================ */
function getCurrentPage() {
  let page = AppState.pages[AppState.activePageId];
  if (!page || page.inTrash) {
    const valid = Object.values(AppState.pages).find(p => !p.inTrash && p.workspaceId === AppState.activeWorkspaceId);
    if (valid) { AppState.activePageId = valid.id; page = valid; }
    else page = createNewPage(null, true);
  }
  return page;
}

function renderAll() {
  renderWorkspaceHeader();
  renderSidebarTrees();
  renderTopbar();
  renderHomeDashboard();
  renderPageAppearance();
  renderBlocks();
  renderRightDrawer();
  renderFloatingWindows();
  updateWasmStatsUI();
  lucide.createIcons();
}

function renderWorkspaceHeader() {
  const ws = AppState.workspaces.find(w => w.id === AppState.activeWorkspaceId) || AppState.workspaces[0];
  document.getElementById('ws-name').textContent = ws.name;
  document.getElementById('ws-avatar').textContent = ws.icon || ws.name[0].toUpperCase();

  const list = document.getElementById('workspace-list');
  list.innerHTML = AppState.workspaces.map(w => `
    <button onclick="switchWorkspace('${w.id}')" class="w-full flex items-center justify-between px-2 py-1 rounded-md n-hover text-left ${w.id === ws.id ? 'n-active font-semibold' : ''}">
      <span class="flex items-center gap-2 truncate"><span class="w-4 h-4 rounded n-accent-bg text-neutral-950 text-[10px] font-bold flex items-center justify-center">${escapeHtml(w.icon||(w.name||"N")[0])}</span><span class="truncate">${escapeHtml(w.name)}</span></span>
      ${w.id === ws.id ? '<i data-lucide="check" class="w-3 h-3 n-accent-text"></i>' : ''}
    </button>
  `).join('');
}

function renderSidebarTrees() {
  const allPages = Object.values(AppState.pages).filter(p => p.workspaceId === AppState.activeWorkspaceId && !p.inTrash);
  const trashPages = Object.values(AppState.pages).filter(p => p.workspaceId === AppState.activeWorkspaceId && p.inTrash);
  document.getElementById('trash-count').textContent = trashPages.length;

  const favs = allPages.filter(p => p.favorite);
  const favSec = document.getElementById('favorites-section');
  const favTree = document.getElementById('favorites-tree');
  if (favs.length > 0) {
    favSec.classList.remove('hidden');
    favTree.innerHTML = favs.map(p => renderPageTreeNode(p, allPages, 0, true)).join('');
  } else favSec.classList.add('hidden');

  const folders = (AppState.folders || []).filter(f => f.workspaceId === AppState.activeWorkspaceId);
  const foldersTree = document.getElementById('folders-tree');
  foldersTree.innerHTML = folders.map(f => {
    const folderRoots = allPages.filter(p => p.folderId === f.id && !p.parentId);
    return `
      <div class="rounded-lg">
        <div onclick="toggleFolderExpand('${f.id}', event)" class="group flex items-center justify-between px-1.5 py-1 rounded-lg n-hover cursor-pointer text-xs">
          <div class="flex items-center gap-1.5 min-w-0">
            <i data-lucide="${f.expanded ? 'chevron-down' : 'chevron-right'}" class="w-3 h-3 n-text-muted shrink-0"></i>
            <span style="color:${f.color || '#60A5FA'}">${renderIconHTML(f.icon || 'lucide:folder', 'w-3.5 h-3.5', 'text-xs')}</span>
            <span class="font-semibold truncate">${escapeHtml(f.name)}</span>
          </div>
          <div class="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
            <button onclick="event.stopPropagation(); createNewPageInFolder('${f.id}')" title="Nova página na pasta" class="p-0.5 rounded n-hover n-text-sec"><i data-lucide="plus" class="w-3 h-3"></i></button>
            <button onclick="event.stopPropagation(); openCreateFolderModal('${f.id}')" title="Editar pasta" class="p-0.5 rounded n-hover n-text-sec"><i data-lucide="settings-2" class="w-3 h-3"></i></button>
            <button onclick="deleteCustomFolder('${f.id}', event)" title="Excluir pasta" class="p-0.5 rounded n-hover text-rose-400"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
          </div>
        </div>
        ${f.expanded ? `<div class="pl-2 space-y-0.5 mt-0.5">${folderRoots.length === 0 ? '<div class="pl-4 py-0.5 text-[10.5px] n-text-muted italic">Vazia</div>' : folderRoots.map(p => renderPageTreeNode(p, allPages, 0, false)).join('')}</div>` : ''}
      </div>
    `;
  }).join('');

  const privateRoots = allPages.filter(p => !p.parentId && !p.folderId);
  const privTree = document.getElementById('private-tree');
  privTree.innerHTML = privateRoots.length === 0
    ? `<div class="px-2 py-1 text-[11px] n-text-muted italic">Nenhuma página solta</div>`
    : privateRoots.map(p => renderPageTreeNode(p, allPages, 0, false)).join('');
}

function renderPageTreeNode(page, allPages, depth, isFavList) {
  const children = isFavList ? [] : allPages.filter(p => p.parentId === page.id);
  const isActive = AppState.viewMode === 'page' && page.id === AppState.activePageId;
  const padLeft = 6 + depth * 12;

  return `
    <div>
      <div onclick="selectPage('${page.id}')"
           style="padding-left: ${padLeft}px"
           class="group flex items-center justify-between pr-1.5 py-1 rounded-lg cursor-pointer text-[12px] transition ${isActive ? 'n-active n-text font-semibold' : 'n-text-sec n-hover'}">
        <div class="flex items-center gap-1 min-w-0 flex-1">
          ${!isFavList && children.length > 0
            ? `<button onclick="togglePageExpand(event, '${page.id}')" class="p-0.5 rounded n-hover shrink-0"><i data-lucide="${page.expanded ? 'chevron-down' : 'chevron-right'}" class="w-3 h-3 n-text-muted"></i></button>`
            : `<span class="w-3.5 shrink-0"></span>`}
          ${renderIconHTML(page.icon || '📄', 'w-3.5 h-3.5', 'text-xs')}
          <span class="truncate ml-0.5">${escapeHtml(page.title || 'Sem título')}</span>
        </div>
        <div class="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 shrink-0">
          <button onclick="event.stopPropagation(); openPageInFloatingWindow('${page.id}')" title="Abrir em janela flutuante" class="p-0.5 rounded n-hover n-text-muted"><i data-lucide="picture-in-picture-2" class="w-3 h-3"></i></button>
          <button onclick="event.stopPropagation(); createNewPage('${page.id}')" title="Criar subpágina" class="p-0.5 rounded n-hover n-text-muted"><i data-lucide="plus" class="w-3 h-3"></i></button>
          <button onclick="event.stopPropagation(); movePageToTrash('${page.id}')" title="Mover para lixeira" class="p-0.5 rounded n-hover text-rose-400"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
        </div>
      </div>
      ${!isFavList && page.expanded && children.length > 0 ? `<div class="space-y-0.5 mt-0.5">${children.map(c => renderPageTreeNode(c, allPages, depth + 1, false)).join('')}</div>` : ''}
    </div>
  `;
}

function renderTopbar() {
  const page = getCurrentPage();
  const bc = document.getElementById('breadcrumbs');

  if (AppState.viewMode === 'home') {
    bc.innerHTML = `<span class="font-semibold flex items-center gap-1.5"><i data-lucide="home" class="w-3.5 h-3.5 n-accent-text"></i> Central Inicial</span>`;
    return;
  }

  const trail = [];
  let curr = page;
  const visited = new Set();
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    trail.unshift(curr);
    curr = curr.parentId ? AppState.pages[curr.parentId] : null;
  }

  const folder = page.folderId ? (AppState.folders || []).find(f => f.id === page.folderId) : null;
  const folderCrumb = folder ? `<span onclick="openFolderQuickView('${folder.id}')" class="px-1.5 py-0.5 rounded-md n-hover cursor-pointer n-text-muted flex items-center gap-1 shrink-0">${renderIconHTML(folder.icon || 'lucide:folder', 'w-3 h-3', 'text-[11px]')} ${escapeHtml(folder.name)}</span><span class="n-text-muted">/</span>` : '';

  bc.innerHTML = folderCrumb + trail.map((p, idx) => `
    ${idx > 0 ? '<span class="n-text-muted">/</span>' : ''}
    <button onclick="selectPage('${p.id}')" class="flex items-center gap-1 px-1.5 py-0.5 rounded-md n-hover truncate max-w-[160px] ${idx === trail.length - 1 ? 'font-semibold n-text' : 'n-text-sec'}">
      ${renderIconHTML(p.icon || '📄', 'w-3 h-3', 'text-xs')}
      <span class="truncate">${escapeHtml(p.title || 'Sem título')}</span>
    </button>
  `).join('');

  const favBtn = document.getElementById('fav-star-btn');
  favBtn.innerHTML = `<i data-lucide="star" class="w-3.5 h-3.5 ${page.favorite ? 'fill-amber-400 text-amber-400' : ''}"></i>`;
  document.getElementById('lock-badge').classList.toggle('hidden', !page.locked);

  ['sans', 'jakarta', 'serif', 'mono'].forEach(f => {
    const el = document.getElementById('font-opt-' + f);
    if (el) el.classList.toggle('n-accent-border', (page.font || 'sans') === f);
  });

  ['smallText', 'fullWidth', 'locked'].forEach(key => {
    const sw = document.getElementById('toggle-' + key);
    if (sw) {
      const active = !!page[key];
      sw.classList.toggle('n-accent-bg', active);
      sw.classList.toggle('bg-neutral-700', !active);
      sw.querySelector('.dot').style.transform = active ? 'translateX(10px)' : 'translateX(0)';
    }
  });

  renderPageFolderList();
}

function renderPageAppearance() {
  const page = getCurrentPage();
  const coverContainer = document.getElementById('page-cover-container');
  const coverVisual = document.getElementById('page-cover-visual');
  const btnAddCover = document.getElementById('btn-add-cover');

  if (page.cover && page.cover.css) {
    coverContainer.classList.remove('hidden');
    btnAddCover.classList.add('hidden');
    coverVisual.style.background = page.cover.css;
    coverVisual.style.backgroundPosition = `50% ${page.cover.position ?? 50}%`;
  } else {
    coverContainer.classList.add('hidden');
    btnAddCover.classList.remove('hidden');
  }

  const iconWrapper = document.getElementById('page-icon-wrapper');
  const iconBtn = document.getElementById('page-icon-btn');
  const btnAddIcon = document.getElementById('btn-add-icon');
  if (page.icon) {
    iconWrapper.classList.remove('hidden');
    btnAddIcon.classList.add('hidden');
    const st = page.iconStyle || { size: 48, color: '', frame: 'glass', stroke: 1.6 };
    iconBtn.innerHTML = renderIconHTML(page.icon, 'w-11 h-11', 'text-4xl', st);
  } else {
    iconWrapper.classList.add('hidden');
    btnAddIcon.classList.remove('hidden');
  }

  const titleEl = document.getElementById('page-title');
  if (document.activeElement !== titleEl) titleEl.textContent = page.title || '';
  titleEl.contentEditable = !page.locked;

  const wrapper = document.getElementById('page-content-wrapper');
  wrapper.classList.remove('font-style-sans', 'font-style-jakarta', 'font-style-serif', 'font-style-mono');
  wrapper.classList.add('font-style-' + (page.font || 'sans'));
  wrapper.style.maxWidth = page.fullWidth ? '100%' : '860px';
  wrapper.style.fontSize = page.smallText ? '14px' : '15.5px';
}

/* ============================================================================
   17. BLOCK ENGINE RENDERER (INCLUDING TOC, SIMPLE TABLE, BOOKMARK & TIMER)
============================================================================ */
function buildSingleBlockWrapperHtml(block, index, numberedCounter, locked) {
  const colorCls = block.color ? `n-color-${block.color}` : '';
  const bgCls = block.bgColor ? `n-bg-tint-${block.bgColor}` : '';
  const selectedCls = selectedBlockIds.has(block.id) ? 'block-selected' : '';
  const decoCls = block.decoration === 'glass' ? 'block-deco-glass'
                : block.decoration === 'border-left' ? 'block-deco-border-left'
                : block.decoration === 'outline' ? 'block-deco-outline' : '';

  const inlineTypographyStyle = [
    block.fontFamily ? `font-family: ${escapeAttr(fontStack(block.fontFamily))};` : '',
    block.fontSize ? `font-size: ${block.fontSize};` : '',
    block.align ? `text-align: ${block.align};` : '',
    block.letterSpacing ? `letter-spacing: ${block.letterSpacing};` : '',
    block.lineHeight ? `line-height: ${block.lineHeight};` : '',
    block.indent ? `margin-left: ${block.indent * 24}px;` : ''
  ].join('');

  const innerHtml = renderSingleBlockInner(block, index, numberedCounter, locked);

  return `
    <div class="notion-block group relative py-0.5 px-1.5 ${colorCls} ${bgCls} ${selectedCls} ${decoCls}"
         style="${inlineTypographyStyle}"
         data-wrapper-id="${block.id}"
         ondragover="handleBlockDragOver(event, '${block.id}')"
         ondragleave="handleBlockDragLeave(event)"
         ondrop="handleBlockDrop(event, '${block.id}')">

      ${!locked ? `
      <div class="block-controls absolute -left-8 sm:-left-10 top-1 flex items-center gap-0.5 select-none">
        <button onclick="insertBlockAfter('${block.id}', 'paragraph')" title="Adicionar bloco" class="p-0.5 rounded n-hover n-text-muted">
          <i data-lucide="plus" class="w-3 h-3"></i>
        </button>
        <button draggable="true"
                ondragstart="handleBlockDragStart(event, '${block.id}')"
                onclick="openBlockActionMenu(event, '${block.id}')"
                title="Arrastar ou clicar para opções"
                class="p-0.5 rounded n-hover n-text-muted cursor-grab active:cursor-grabbing">
          <i data-lucide="grip-vertical" class="w-3 h-3"></i>
        </button>
      </div>` : ''}

      ${innerHtml}
    </div>
  `;
}

function renderBlocks() {
  const page = getCurrentPage();
  const container = document.getElementById('blocks-container');
  const locked = !!page.locked;
  let numberedCounter = 0;

  container.innerHTML = page.blocks.map((block, index) => {
    if (block.type === 'numbered') numberedCounter++;
    else numberedCounter = 0;
    return buildSingleBlockWrapperHtml(block, index, numberedCounter, locked);
  }).join('');

  page.blocks.forEach(b => {
    if (b.type === 'math') renderMathPreview(b.id, b.latex || '');
    if (b.type === 'canvas') initCanvasBlock(b);
  });

  lucide.createIcons();
}

function renderSingleBlockInner(b, index, numCount, locked) {
  const ce = !locked ? 'contenteditable="true"' : '';
  const commonAttrs = `${ce} data-block-id="${b.id}" onfocus="lastFocusedBlockId='${b.id}'" oninput="handleBlockInput(event, '${b.id}')" onkeydown="handleBlockKeydown(event, '${b.id}')"`;

  switch (b.type) {
    case 'h1':
      return `<div ${commonAttrs} data-placeholder="Título 1" class="notion-editable text-xl sm:text-2xl font-bold tracking-tight mt-3 mb-0.5 outline-none">${b.text || ''}</div>`;
    case 'h2':
      return `<div ${commonAttrs} data-placeholder="Título 2" class="notion-editable text-lg sm:text-xl font-bold tracking-tight mt-2 mb-0.5 outline-none">${b.text || ''}</div>`;
    case 'h3':
      return `<div ${commonAttrs} data-placeholder="Título 3" class="notion-editable text-base font-semibold mt-1.5 outline-none">${b.text || ''}</div>`;
    case 'bullet':
      return `
        <div class="flex items-start gap-2">
          <span class="select-none font-bold mt-0.5 n-text-sec">•</span>
          <div ${commonAttrs} data-placeholder="Item da lista" class="notion-editable flex-1 leading-relaxed outline-none">${b.text || ''}</div>
        </div>`;
    case 'numbered':
      return `
        <div class="flex items-start gap-2">
          <span class="select-none font-mono text-xs mt-1 n-text-sec min-w-[1rem]">${numCount}.</span>
          <div ${commonAttrs} data-placeholder="Item numerado" class="notion-editable flex-1 leading-relaxed outline-none">${b.text || ''}</div>
        </div>`;
    case 'todo':
      return `
        <div class="flex items-start gap-2">
          <input type="checkbox" ${b.checked ? 'checked' : ''} ${locked ? 'disabled' : ''}
                 onchange="toggleTodoBlock('${b.id}', this.checked)"
                 class="mt-1 w-3.5 h-3.5 rounded border n-border accent-blue-500 cursor-pointer shrink-0" />
          <div ${commonAttrs} data-placeholder="Tarefa..." class="notion-editable flex-1 leading-relaxed outline-none ${b.checked ? 'line-through n-text-muted' : ''}">${b.text || ''}</div>
        </div>`;
    case 'toggle':
      return `
        <div>
          <div class="flex items-start gap-1">
            <button onclick="toggleBlockCollapse('${b.id}')" class="mt-0.5 p-0.5 rounded n-hover shrink-0">
              <i data-lucide="${b.open ? 'chevron-down' : 'chevron-right'}" class="w-3.5 h-3.5 n-text-sec"></i>
            </button>
            <div ${commonAttrs} data-field="title" data-placeholder="Título do toggle..." class="notion-editable flex-1 font-medium leading-relaxed outline-none">${b.title || ''}</div>
          </div>
          ${b.open ? `
            <div class="pl-5 mt-1 border-l n-border ml-2">
              <div ${ce} data-block-id="${b.id}" data-field="text" data-placeholder="Conteúdo oculto..."
                   oninput="handleBlockFieldInput(event, '${b.id}', 'text')"
                   class="notion-editable text-xs n-text-sec leading-relaxed outline-none">${b.text || ''}</div>
            </div>` : ''}
        </div>`;
    case 'callout':
      const cst = b.iconStyle || { size: 20, color: '', frame: 'none', stroke: 1.7 };
      return `
        <div class="flex items-start gap-2.5 p-3 rounded-xl n-bg-callout border n-border my-1">
          <button onclick="openEmojiPicker(event, 'callout', '${b.id}')" title="Personalizar ícone" class="shrink-0 mt-0.5 hover:scale-105 transition">
            ${renderIconHTML(b.icon || 'lucide:sparkles', 'w-4 h-4', 'text-base', cst)}
          </button>
          <div ${commonAttrs} data-placeholder="Escreva um destaque..." class="notion-editable flex-1 leading-relaxed outline-none">${b.text || ''}</div>
        </div>`;
    case 'quote':
      return `
        <blockquote class="border-l-2 n-accent-border pl-3.5 py-0.5 my-1 italic n-text-sec">
          <div ${commonAttrs} data-placeholder="Citação..." class="notion-editable leading-relaxed outline-none">${b.text || ''}</div>
        </blockquote>`;
    case 'toc': {
      const headings = getCurrentPage().blocks.filter(x => ['h1', 'h2', 'h3'].includes(x.type));
      return `
        <div class="my-2 p-3 rounded-xl border n-border n-bg-card/80 space-y-1.5 select-none">
          <div class="text-[10px] font-bold uppercase tracking-wider n-text-muted flex items-center justify-between">
            <span class="flex items-center gap-1.5"><i data-lucide="list-tree" class="w-3.5 h-3.5 n-accent-text"></i> Índice Automático da Página</span>
            <span>${headings.length} seções</span>
          </div>
          ${headings.length === 0
            ? `<div class="text-[11px] n-text-muted italic">Adicione blocos Título 1, 2 ou 3 para gerar o sumário automaticamente.</div>`
            : `<div class="space-y-0.5">
                ${headings.map(h => `
                  <button onclick="scrollToBlock('${h.id}')" class="block w-full text-left text-xs n-text-sec hover:n-accent-text truncate py-0.5 ${h.type === 'h2' ? 'pl-3' : h.type === 'h3' ? 'pl-6' : 'font-semibold'}">
                    ${h.type === 'h1' ? '• ' : '↳ '}${escapeHtml(stripHtml(h.text) || 'Seção sem título')}
                  </button>
                `).join('')}
              </div>`}
        </div>`;
    }
    case 'simpletable':
      return renderSimpleTableBlock(b, locked);
    case 'bookmark':
      return renderBookmarkBlock(b, locked);
    case 'timer':
      return renderTimerBlock(b);
    case 'divider':
      return `<div class="py-2"><hr class="n-border" /></div>`;
    case 'progress':
      const pct = Math.max(0, Math.min(100, Number(b.value || 0)));
      return `
        <div class="my-1.5 p-2.5 rounded-xl border n-border n-bg-card space-y-1.5 select-none">
          <div class="flex items-center justify-between text-xs">
            <input type="text" value="${escapeAttr(b.label || 'Progresso')}" ${locked ? 'disabled' : ''}
                   oninput="updateBlockProp('${b.id}', 'label', this.value)"
                   class="bg-transparent font-semibold outline-none flex-1" />
            <span class="font-mono font-bold n-accent-text">${pct}%</span>
          </div>
          <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden">
            <div class="h-full rounded-full n-accent-bg transition-all duration-200" style="width: ${pct}%"></div>
          </div>
          ${!locked ? `<input type="range" min="0" max="100" value="${pct}" oninput="updateBlockProp('${b.id}', 'value', Number(this.value)); renderBlocks();" class="w-full h-1 accent-blue-500 cursor-pointer" />` : ''}
        </div>`;
    case 'subpage':
      const target = AppState.pages[b.targetPageId];
      if (!target || target.inTrash) return `<div class="text-xs n-text-muted italic py-1">Subpágina removida</div>`;
      return `
        <button onclick="selectPage('${target.id}')" class="w-full flex items-center gap-2 px-2.5 py-2 my-1 rounded-xl border n-border n-hover text-left transition">
          ${renderIconHTML(target.icon || '📄', 'w-4 h-4', 'text-sm')}
          <span class="font-medium text-xs underline decoration-neutral-500/40 underline-offset-4">${escapeHtml(target.title || 'Sem título')}</span>
        </button>`;
    case 'image':
      return renderImageBlock(b, locked);
    case 'math':
      return renderMathBlock(b, locked);
    case 'spreadsheet':
      return renderSpreadsheetBlock(b, locked);
    case 'code':
      return renderCodeStudioBlock(b, locked);
    case 'database':
      return renderDatabaseBlock(b, locked);
    case 'canvas':
      return renderCanvasBlock(b, locked);
    default:
      return `<div ${commonAttrs} data-placeholder="Digite '/' para inserir blocos, tabelas, índices ou código..." class="notion-editable leading-relaxed outline-none min-h-[1.4em]">${b.text || ''}</div>`;
  }
}

function scrollToBlock(blockId) {
  const el = document.querySelector(`[data-wrapper-id="${blockId}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('block-selected');
    setTimeout(() => el.classList.remove('block-selected'), 1200);
  }
}

/* ============================================================================
   18. NEW BLOCKS: SIMPLE TABLE, VISUAL BOOKMARK & INLINE COUNTDOWN TIMER
============================================================================ */
function renderSimpleTableBlock(b, locked) {
  b.headers = b.headers || ['Coluna 1', 'Coluna 2', 'Coluna 3'];
  b.rows = b.rows || [['Item A', 'Descrição', 'Ativo'], ['Item B', 'Detalhes', 'Pendente']];
  return `
    <div class="my-2 rounded-xl border n-border n-bg-card overflow-hidden text-xs">
      <div class="overflow-x-auto">
        <table class="w-full border-collapse">
          <thead>
            <tr class="n-bg-sidebar border-b n-border">
              ${b.headers.map((h, ci) => `
                <th class="p-2 text-left font-semibold border-r n-border last:border-r-0">
                  <input type="text" value="${escapeAttr(h)}" ${locked ? 'disabled' : ''}
                         oninput="updateSimpleTableHeader('${b.id}', ${ci}, this.value)"
                         class="bg-transparent w-full outline-none font-bold" />
                </th>
              `).join('')}
            </tr>
          </thead>
          <tbody>
            ${b.rows.map((row, ri) => `
              <tr class="border-b n-border/60 last:border-b-0">
                ${row.map((cell, ci) => `
                  <td class="p-2 border-r n-border/60 last:border-r-0">
                    <input type="text" value="${escapeAttr(cell)}" ${locked ? 'disabled' : ''}
                           oninput="updateSimpleTableCell('${b.id}', ${ri}, ${ci}, this.value)"
                           class="bg-transparent w-full outline-none" />
                  </td>
                `).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${!locked ? `
      <div class="px-2.5 py-1.5 n-bg-sidebar border-t n-border flex items-center gap-2 text-[10.5px] n-text-sec">
        <button onclick="addSimpleTableRow('${b.id}')" class="hover:n-accent-text">+ Linha</button>
        <button onclick="addSimpleTableCol('${b.id}')" class="hover:n-accent-text">+ Coluna</button>
      </div>` : ''}
    </div>`;
}
function updateSimpleTableHeader(bid, ci, val) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.headers[ci] = val; scheduleSave(); } }
function updateSimpleTableCell(bid, ri, ci, val) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.rows[ri][ci] = val; scheduleSave(); } }
function addSimpleTableRow(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.rows.push(Array(b.headers.length).fill('')); renderBlocks(); scheduleSave(); } }
function addSimpleTableCol(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.headers.push(`Coluna ${b.headers.length + 1}`); b.rows.forEach(r => r.push('')); renderBlocks(); scheduleSave(); } }

function renderBookmarkBlock(b, locked) {
  return `
    <div class="my-2 p-3 rounded-xl border n-border n-bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
      <div class="space-y-1 flex-1 min-w-0">
        <div class="flex items-center gap-1.5">
          <i data-lucide="bookmark" class="w-3.5 h-3.5 n-accent-text shrink-0"></i>
          <input type="text" value="${escapeAttr(b.title || 'Referência & Documentação')}" ${locked ? 'disabled' : ''}
                 oninput="updateBlockProp('${b.id}', 'title', this.value)"
                 class="bg-transparent font-bold outline-none w-full" />
        </div>
        <input type="text" value="${escapeAttr(b.desc || 'Descrição rápida ou anotação sobre este link...')}" ${locked ? 'disabled' : ''}
               oninput="updateBlockProp('${b.id}', 'desc', this.value)"
               class="bg-transparent text-[11px] n-text-sec outline-none w-full" />
        <input type="url" value="${escapeAttr(b.url || 'https://')}" ${locked ? 'disabled' : ''}
               oninput="updateBlockProp('${b.id}', 'url', this.value)"
               class="bg-transparent text-[10.5px] font-mono n-accent-text outline-none w-full" />
      </div>
      <a href="${escapeAttr(b.url || '#')}" target="_blank" rel="noopener noreferrer"
         class="px-3 py-1.5 rounded-lg border n-border n-hover font-semibold flex items-center gap-1 shrink-0 self-start sm:self-center">
        <span>Abrir</span><i data-lucide="external-link" class="w-3 h-3"></i>
      </a>
    </div>`;
}

const InlineTimers = {};
function renderTimerBlock(b) {
  const secs = b.remaining ?? (b.minutes || 10) * 60;
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');
  const running = !!InlineTimers[b.id];
  return `
    <div class="my-2 p-3 rounded-xl border n-border n-bg-card flex items-center justify-between gap-3 text-xs select-none">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="w-8 h-8 rounded-lg bg-blue-500/15 n-accent-text flex items-center justify-center shrink-0">
          <i data-lucide="timer" class="w-4 h-4"></i>
        </div>
        <div class="min-w-0">
          <input type="text" value="${escapeAttr(b.label || 'Sessão de Foco Profundo')}"
                 oninput="updateBlockProp('${b.id}', 'label', this.value)"
                 class="bg-transparent font-bold outline-none w-full truncate" />
          <div class="text-[10.5px] n-text-muted">Cronômetro regressivo embutido</div>
        </div>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <span id="timer-disp-${b.id}" class="font-mono text-base font-bold px-2.5 py-1 rounded-lg n-bg-sidebar border n-border">${mm}:${ss}</span>
        <button onclick="toggleInlineTimer('${b.id}')" class="px-3 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">
          ${running ? 'Pausar' : 'Iniciar'}
        </button>
        <button onclick="resetInlineTimer('${b.id}')" class="px-2 py-1.5 rounded-lg border n-border n-hover n-text-sec">Reset</button>
      </div>
    </div>`;
}

function toggleInlineTimer(bid) {
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (!b) return;
  if (InlineTimers[bid]) {
    clearInterval(InlineTimers[bid]);
    delete InlineTimers[bid];
    renderBlocks();
    return;
  }
  if (b.remaining === undefined) b.remaining = (b.minutes || 10) * 60;
  InlineTimers[bid] = setInterval(() => {
    b.remaining = Math.max(0, b.remaining - 1);
    const el = document.getElementById(`timer-disp-${bid}`);
    if (el) {
      const mm = String(Math.floor(b.remaining / 60)).padStart(2, '0');
      const ss = String(b.remaining % 60).padStart(2, '0');
      el.textContent = `${mm}:${ss}`;
    }
    if (b.remaining === 0) {
      clearInterval(InlineTimers[bid]);
      delete InlineTimers[bid];
      showToast('⏰ Cronômetro finalizado!');
      renderBlocks();
    }
  }, 1000);
  renderBlocks();
}

function resetInlineTimer(bid) {
  if (InlineTimers[bid]) { clearInterval(InlineTimers[bid]); delete InlineTimers[bid]; }
  const b = getCurrentPage().blocks.find(x => x.id === bid);
  if (b) { b.remaining = (b.minutes || 10) * 60; renderBlocks(); }
}

/* ============================================================================
   19. SPREADSHEET ENGINE (=SUM, =AVG, =MIN, =MAX, =COUNT, =IF)
============================================================================ */
function colIndexToLetter(idx) { let s = '', n = idx + 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - m) / 26); } return s; }
function cellRefToCoords(ref) { const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim()); if (!m) return null; let col = 0; const letters = m[1].toUpperCase(); for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64); return { col: col - 1, row: parseInt(m[2], 10) - 1 }; }
function expandCellRange(rangeStr) {
  const parts = rangeStr.split(':'); if (parts.length !== 2) return [];
  const start = cellRefToCoords(parts[0]), end = cellRefToCoords(parts[1]); if (!start || !end) return [];
  const refs = [];
  for (let r = Math.min(start.row, end.row); r <= Math.max(start.row, end.row); r++)
    for (let c = Math.min(start.col, end.col); c <= Math.max(start.col, end.col); c++)
      refs.push(`${colIndexToLetter(c)}${r + 1}`);
  return refs;
}

function evaluateSpreadsheetCell(block, cellId, visited = new Set()) {
  if (visited.has(cellId)) return '#CICLO!';
  visited.add(cellId);
  const raw = (block.cells && block.cells[cellId] !== undefined) ? String(block.cells[cellId]).trim() : '';
  if (!raw.startsWith('=')) return raw;
  let expr = raw.slice(1).trim();

  const ifMatch = /^IF\(\s*([^,]+)\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*\)$/i.exec(expr);
  if (ifMatch) {
    const condExpr = ifMatch[1].replace(/\b([A-Z]+\d+)\b/gi, (_, ref) => {
      const v = evaluateSpreadsheetCell(block, ref.toUpperCase(), new Set(visited));
      const num = parseFloat(String(v).replace(',', '.'));
      return isNaN(num) ? 0 : num;
    });
    try { return Function(`"use strict"; return (${condExpr});`)() ? ifMatch[2] : ifMatch[3]; } catch { return '#ERRO'; }
  }

  expr = expr.replace(/\b(SUM|AVG|AVERAGE|MIN|MAX|COUNT)\(([A-Z]+\d+:[A-Z]+\d+)\)/gi, (_, fn, range) => {
    const refs = expandCellRange(range);
    const nums = refs.map(r => { const val = evaluateSpreadsheetCell(block, r, new Set(visited)); const n = parseFloat(String(val).replace(',', '.')); return isNaN(n) ? null : n; }).filter(v => v !== null);
    if (fn.toUpperCase() === 'COUNT') return nums.length;
    if (nums.length === 0) return 0;
    const sum = nums.reduce((a, b) => a + b, 0);
    if (fn.toUpperCase() === 'SUM') return sum;
    if (fn.toUpperCase() === 'AVG' || fn.toUpperCase() === 'AVERAGE') return +(sum / nums.length).toFixed(2);
    if (fn.toUpperCase() === 'MIN') return Math.min(...nums);
    if (fn.toUpperCase() === 'MAX') return Math.max(...nums);
    return 0;
  });

  expr = expr.replace(/\b([A-Z]+\d+)\b/gi, (_, ref) => {
    const v = evaluateSpreadsheetCell(block, ref.toUpperCase(), new Set(visited));
    const num = parseFloat(String(v).replace(',', '.'));
    return isNaN(num) ? 0 : num;
  });

  try { if (!/^[0-9+\-*/().\s]+$/.test(expr)) return '#EXPR'; const res = Function(`"use strict"; return (${expr});`)(); return typeof res === 'number' && !isNaN(res) ? +res.toFixed(2) : '#ERRO'; } catch { return '#ERRO'; }
}

function renderSpreadsheetBlock(b, locked) {
  const rows = b.rowsCount || 5, cols = b.colsCount || 4;
  b.cells = b.cells || {};
  let headerCells = '<th class="w-8 px-1.5 py-1 border-r border-b n-border text-[10px] n-text-muted n-bg-sidebar">#</th>';
  for (let c = 0; c < cols; c++) headerCells += `<th class="px-2 py-1 border-r border-b n-border text-[10.5px] font-mono n-text-sec n-bg-sidebar min-w-[95px]">${colIndexToLetter(c)}</th>`;

  let bodyRows = '';
  for (let r = 1; r <= rows; r++) {
    let tds = `<td class="px-1.5 py-1 border-r border-b n-border text-[10px] font-mono n-text-muted text-center n-bg-sidebar">${r}</td>`;
    for (let c = 0; c < cols; c++) {
      const cellId = `${colIndexToLetter(c)}${r}`;
      const rawVal = b.cells[cellId] ?? '';
      const isFormula = String(rawVal).startsWith('=');
      const evalVal = isFormula ? evaluateSpreadsheetCell(b, cellId) : rawVal;
      const isNum = evalVal !== '' && !isNaN(Number(evalVal));
      const formatted = (isNum && r > 1 && b.formatCurrency && c > 0 && c < cols - 1) ? Number(evalVal).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : evalVal;

      tds += `
        <td class="border-r border-b n-border p-0 relative ${r === 1 ? 'font-bold n-bg-callout' : ''}">
          <input type="text" value="${escapeAttr(formatted)}" data-raw="${escapeAttr(rawVal)}" data-display="${escapeAttr(formatted)}" ${locked ? 'disabled' : ''}
                 onfocus="this.value = this.dataset.raw"
                 onblur="commitSpreadsheetCell('${b.id}', '${cellId}', this.value)"
                 onkeydown="if(event.key==='Enter'){this.blur();}"
                 class="w-full px-2 py-1 text-xs bg-transparent outline-none focus:ring-1 focus:ring-blue-500 ${isFormula ? 'text-emerald-400 font-mono font-semibold' : ''} ${isNum ? 'text-right font-mono' : ''}" />
        </td>`;
    }
    bodyRows += `<tr>${tds}</tr>`;
  }

  return `
    <div class="my-2 rounded-xl border n-border n-bg-card overflow-hidden">
      <div class="px-3 py-1.5 border-b n-border n-bg-sidebar flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-1.5 flex-1 min-w-[160px]">
          <i data-lucide="sheet" class="w-3.5 h-3.5 text-emerald-400 shrink-0"></i>
          <input type="text" value="${escapeAttr(b.sheetTitle || 'Planilha Inteligente')}" ${locked ? 'disabled' : ''} oninput="updateBlockProp('${b.id}', 'sheetTitle', this.value)" class="font-semibold bg-transparent outline-none w-full" />
        </div>
        <div class="flex items-center gap-1 text-[10.5px]">
          <button onclick="toggleSpreadsheetCurrency('${b.id}')" class="px-2 py-0.5 rounded border n-border n-hover ${b.formatCurrency ? 'text-emerald-400' : 'n-text-sec'}">R$</button>
          <button onclick="openSpreadsheetChartModal('${b.id}')" class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-semibold">📊 Gráfico</button>
          ${!locked ? `<button onclick="addSpreadsheetRow('${b.id}')" class="px-2 py-0.5 rounded border n-border n-hover">+Linha</button><button onclick="addSpreadsheetCol('${b.id}')" class="px-2 py-0.5 rounded border n-border n-hover">+Col</button>` : ''}
        </div>
      </div>
      <div class="overflow-x-auto"><table class="w-full border-collapse"><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table></div>
    </div>`;
}
function commitSpreadsheetCell(bid, cellId, rawVal) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (!b) return; b.cells[cellId] = rawVal; renderBlocks(); scheduleSave(); }
function addSpreadsheetRow(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.rowsCount = (b.rowsCount || 5) + 1; renderBlocks(); scheduleSave(); } }
function addSpreadsheetCol(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.colsCount = Math.min(12, (b.colsCount || 4) + 1); renderBlocks(); scheduleSave(); } }
function toggleSpreadsheetCurrency(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.formatCurrency = !b.formatCurrency; renderBlocks(); scheduleSave(); } }
function openSpreadsheetChartModal(bid) {
  const b = getCurrentPage().blocks.find(x => x.id === bid); if (!b) return;
  const rows = b.rowsCount || 5; const items = [];
  for (let r = 2; r <= rows; r++) {
    const label = String(evaluateSpreadsheetCell(b, `A${r}`)).trim();
    if (!label || label.toUpperCase().includes('TOTAL') || label.toUpperCase().includes('MÉDIA')) continue;
    const val = parseFloat(String(evaluateSpreadsheetCell(b, `B${r}`)).replace(',', '.'));
    if (!isNaN(val)) items.push({ label, val });
  }
  const maxVal = Math.max(1, ...items.map(i => i.val));
  openCustomModal(`
    <div class="p-4 text-xs space-y-3">
      <div class="flex items-center justify-between border-b n-border pb-2"><h3 class="font-bold text-sm">📊 ${escapeHtml(b.sheetTitle || 'Gráfico')}</h3><button onclick="closeAllModals()" class="p-1 rounded n-hover"><i data-lucide="x" class="w-4 h-4"></i></button></div>
      <div class="space-y-2 py-1">${items.map(it => `<div><div class="flex justify-between mb-0.5"><span>${escapeHtml(it.label)}</span><span class="font-mono font-bold text-emerald-400">${it.val.toLocaleString('pt-BR')}</span></div><div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden"><div class="h-full rounded-full bg-gradient-to-r from-emerald-500 to-blue-500" style="width:${Math.round((it.val / maxVal) * 100)}%"></div></div></div>`).join('')}</div>
    </div>`);
}

/* ============================================================================
   20. CODE STUDIO, DATABASE, CANVAS, MATH & IMAGE BLOCKS
============================================================================ */
function renderCodeStudioBlock(b, locked) {
  if (!b.files || b.files.length === 0) b.files = [{ id: uid(), name: 'index.html', language: 'html', content: b.code || '<h3>Olá Mundo</h3>' }];
  const idx = Math.min(b.activeFileIdx || 0, b.files.length - 1);
  const activeFile = b.files[idx];
  const viewMode = b.viewMode || 'split';

  let previewHTML = '';
  const htmlFile = b.files.find(f => f.name.endsWith('.html')) || activeFile;
  if (htmlFile.name.endsWith('.html') || htmlFile.language === 'html') {
    const cssFiles = b.files.filter(f => f.name.endsWith('.css')).map(f => `<style>${f.content}</style>`).join('\n');
    const jsFiles = b.files.filter(f => f.name.endsWith('.js')).map(f => `<script>${f.content}<\/script>`).join('\n');
    previewHTML = `<!DOCTYPE html><html><head><meta charset="utf-8">${cssFiles}</head><body style="margin:0;padding:8px;background:#090d16;color:#f8fafc;">${htmlFile.content}${jsFiles}</body></html>`;
  } else {
    previewHTML = `<!DOCTYPE html><html><body style="margin:0;padding:12px;background:#0f172a;color:#e2e8f0;font-family:Inter,sans-serif;font-size:12px;"><pre style="white-space:pre-wrap;font-family:monospace;">${escapeHtml(activeFile.content)}</pre></body></html>`;
  }

  return `
    <div class="my-2 rounded-xl border n-border n-bg-code overflow-hidden">
      <div class="px-3 py-1.5 border-b n-border n-bg-sidebar flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-1.5 flex-1 min-w-[160px]">
          <i data-lucide="code-2" class="w-3.5 h-3.5 text-blue-400 shrink-0"></i>
          <input type="text" value="${escapeAttr(b.studioTitle || 'Estúdio de Código')}" ${locked ? 'disabled' : ''} oninput="updateBlockProp('${b.id}', 'studioTitle', this.value)" class="font-semibold bg-transparent outline-none w-full" />
        </div>
        <div class="flex items-center gap-1 text-[10.5px]">
          <button onclick="setCodeStudioView('${b.id}', 'code')" class="px-2 py-0.5 rounded ${viewMode === 'code' ? 'n-accent-bg text-neutral-950 font-bold' : 'n-hover n-text-sec'}">Código</button>
          <button onclick="setCodeStudioView('${b.id}', 'split')" class="px-2 py-0.5 rounded ${viewMode === 'split' ? 'n-accent-bg text-neutral-950 font-bold' : 'n-hover n-text-sec'}">Split</button>
          <button onclick="setCodeStudioView('${b.id}', 'preview')" class="px-2 py-0.5 rounded ${viewMode === 'preview' ? 'n-accent-bg text-neutral-950 font-bold' : 'n-hover n-text-sec'}">Preview</button>
          <button onclick="copyCodeStudioFile('${b.id}')" class="px-2 py-0.5 rounded border n-border n-hover">Copiar</button>
        </div>
      </div>
      <div class="px-2 py-1 border-b n-border bg-black/20 flex items-center gap-1 overflow-x-auto text-[11px]">
        ${b.files.map((f, i) => `
          <div onclick="selectCodeStudioFile('${b.id}', ${i})" class="flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${i === idx ? 'n-active font-semibold n-text' : 'n-text-sec n-hover'}">
            <span class="font-mono">${escapeHtml(f.name)}</span>
            ${!locked && b.files.length > 1 ? `<button onclick="event.stopPropagation(); deleteCodeStudioFile('${b.id}', ${i})" class="text-rose-400 ml-1">×</button>` : ''}
          </div>
        `).join('')}
        ${!locked ? `<button onclick="addCodeStudioFile('${b.id}')" class="px-1.5 py-0.5 rounded n-hover n-text-muted">+ Arquivo</button>` : ''}
      </div>
      <div class="grid ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}">
        ${viewMode !== 'preview' ? `<div class="p-2.5 border-b lg:border-b-0 ${viewMode === 'split' ? 'lg:border-r n-border' : ''}"><textarea ${locked ? 'disabled' : ''} oninput="updateCodeStudioContent('${b.id}', this.value)" rows="9" spellcheck="false" class="w-full bg-transparent font-mono text-[11.5px] leading-relaxed outline-none resize-y">${escapeHtml(activeFile.content)}</textarea></div>` : ''}
        ${viewMode !== 'code' ? `<div class="bg-[#090d16] min-h-[190px]"><iframe id="code-prev-${b.id}" sandbox="allow-scripts" srcdoc="${escapeAttr(previewHTML)}" class="w-full h-full min-h-[190px] border-0"></iframe></div>` : ''}
      </div>
    </div>`;
}
function setCodeStudioView(bid, mode) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.viewMode = mode; renderBlocks(); scheduleSave(); } }
function selectCodeStudioFile(bid, i) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.activeFileIdx = i; renderBlocks(); } }
function addCodeStudioFile(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (!b) return; const n = prompt('Nome do arquivo:', 'script.js'); if (!n) return; b.files.push({ id: uid(), name: n, language: n.split('.').pop(), content: `// ${n}\n` }); b.activeFileIdx = b.files.length - 1; renderBlocks(); scheduleSave(); }
function deleteCodeStudioFile(bid, i) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b && b.files.length > 1) { b.files.splice(i, 1); b.activeFileIdx = 0; renderBlocks(); scheduleSave(); } }
function updateCodeStudioContent(bid, val) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (!b) return; b.files[b.activeFileIdx || 0].content = val; scheduleSave(); }
function copyCodeStudioFile(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) copyTextFallback(b.files[b.activeFileIdx || 0].content); }

function renderDatabaseBlock(b, locked) {
  const view = b.activeView || 'table';
  const rows = b.rows || [];
  const totalPts = rows.reduce((acc, r) => acc + (Number(r.col_points) || 0), 0);
  const doneCount = rows.filter(r => r.col_done).length;

  let viewHtml = '';
  if (view === 'board') {
    const statusCol = b.columns.find(c => c.type === 'status') || b.columns[1];
    const statuses = statusCol?.options || ['A Fazer', 'Em Progresso', 'Concluído'];
    viewHtml = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 p-2.5">${statuses.map(st => {
      const cards = rows.filter(r => r[statusCol.id] === st);
      return `<div class="rounded-lg n-bg-sidebar border n-border p-2 space-y-1.5"><div class="flex justify-between text-[11px] font-semibold"><span>${escapeHtml(st)}</span><span class="n-text-muted">${cards.length}</span></div><div class="space-y-1">${cards.map(r => `<div class="p-2 rounded-lg n-bg-card border n-border text-[11.5px] font-medium">${escapeHtml(r.col_title || 'Sem título')}</div>`).join('')}</div></div>`;
    }).join('')}</div>`;
  } else {
    viewHtml = `<div class="overflow-x-auto"><table class="w-full text-left border-collapse text-xs"><thead><tr class="border-b n-border n-text-muted text-[10.5px]">${b.columns.map(c => `<th class="py-1.5 px-2.5 font-medium border-r n-border last:border-r-0">${escapeHtml(c.name)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="border-b n-border hover:bg-white/[0.02]">${b.columns.map(c => `<td class="py-1 px-2.5 border-r n-border last:border-r-0">${c.type === 'checkbox' ? `<input type="checkbox" ${r[c.id] ? 'checked' : ''} onchange="updateDbCell('${b.id}','${r.id}','${c.id}',this.checked)" class="accent-blue-500" />` : `<input type="text" value="${escapeAttr(r[c.id] || '')}" oninput="updateDbCell('${b.id}','${r.id}','${c.id}',this.value)" class="bg-transparent w-full outline-none" />`}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  return `
    <div class="my-2 rounded-xl border n-border n-bg-card overflow-hidden select-none">
      <div class="px-3 py-1.5 border-b n-border flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex items-center gap-2"><span class="font-bold">${escapeHtml(b.dbTitle || 'Banco de Dados')}</span><div class="flex gap-1 text-[11px]"><button onclick="switchDbView('${b.id}','table')" class="px-2 py-0.5 rounded ${view==='table'?'n-active font-semibold':'n-text-sec'}">Tabela</button><button onclick="switchDbView('${b.id}','board')" class="px-2 py-0.5 rounded ${view==='board'?'n-active font-semibold':'n-text-sec'}">Kanban</button></div></div>
        ${!locked ? `<button onclick="addDbRow('${b.id}')" class="px-2 py-0.5 rounded n-accent-bg text-neutral-950 font-bold text-[11px]">+ Novo</button>` : ''}
      </div>
      ${viewHtml}
      <div class="px-3 py-1 n-bg-sidebar border-t n-border flex gap-4 text-[10.5px] n-text-muted"><span>COUNT: ${rows.length}</span><span>SUM Pts: ${totalPts}</span><span>Concluídos: ${doneCount}</span></div>
    </div>`;
}
function switchDbView(bid, v) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.activeView = v; renderBlocks(); scheduleSave(); } }
function addDbRow(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.rows.push({ id: uid(), col_title: 'Novo item', col_status: 'A Fazer', col_tag: 'Core', col_points: 3, col_done: false }); renderBlocks(); scheduleSave(); } }
function updateDbCell(bid, rid, cid, val) { const b = getCurrentPage().blocks.find(x => x.id === bid); const r = b?.rows.find(x => x.id === rid); if (r) { r[cid] = val; scheduleSave(); } }

function renderImageBlock(b, locked) {
  return `<div class="my-1.5 rounded-xl border border-dashed n-border p-2">${b.url ? `<img src="${escapeAttr(b.url)}" class="max-h-72 mx-auto rounded-lg object-contain" />` : `<div class="flex flex-wrap gap-2 items-center"><input type="text" placeholder="Cole URL da imagem..." onkeydown="if(event.key==='Enter') updateBlockProp('${b.id}','url',this.value); renderBlocks();" class="flex-1 px-2.5 py-1 rounded-lg border n-border n-bg-sidebar text-xs outline-none" /><label class="px-2.5 py-1 rounded-lg n-accent-bg text-neutral-950 text-xs font-bold cursor-pointer">Upload<input type="file" accept="image/*" class="hidden" onchange="handleImageUpload(event,'${b.id}')" /></label></div>`}</div>`;
}
function handleImageUpload(e, bid) { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => { updateBlockProp(bid, 'url', r.result); renderBlocks(); }; r.readAsDataURL(f); }

function renderMathBlock(b, locked) {
  return `<div class="my-2 rounded-xl border n-border n-bg-card p-2.5 space-y-1.5">${!locked ? `<input type="text" value="${escapeAttr(b.latex || 'E = mc^2')}" oninput="updateBlockProp('${b.id}','latex',this.value); renderMathPreview('${b.id}',this.value);" class="w-full px-2 py-1 rounded border n-border n-bg-sidebar font-mono text-xs outline-none" />` : ''}<div id="math-prev-${b.id}" class="py-1 text-center overflow-x-auto"></div></div>`;
}
function renderMathPreview(bid, latex) { const el = document.getElementById(`math-prev-${bid}`); if (!el) return; if (window.katex) { try { katex.render(latex || 'E = mc^2', el, { throwOnError: false, displayMode: true }); } catch { el.textContent = latex; } } else el.textContent = latex; }

function renderCanvasBlock(b, locked) {
  return `<div class="my-2 rounded-xl border n-border n-bg-card overflow-hidden"><div class="px-2.5 py-1 border-b n-border n-bg-sidebar flex justify-between items-center text-[11px]"><span class="font-semibold">🎨 Quadro Canvas</span>${!locked ? `<button onclick="clearCanvasBlock('${b.id}')" class="text-rose-400">Limpar</button>` : ''}</div><canvas id="canvas-${b.id}" class="w-full h-48 block touch-none cursor-crosshair bg-[#090d16]"></canvas></div>`;
}
function initCanvasBlock(b) {
  const c = document.getElementById(`canvas-${b.id}`); if (!c) return;
  c.width = c.parentElement.clientWidth || 600; c.height = 192;
  const ctx = c.getContext('2d');
  if (b.dataUrl) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0); img.src = b.dataUrl; }
  let drawing = false;
  c.onpointerdown = e => { drawing = true; const r = c.getBoundingClientRect(); ctx.beginPath(); ctx.moveTo(e.clientX - r.left, e.clientY - r.top); };
  c.onpointermove = e => { if (!drawing) return; const r = c.getBoundingClientRect(); ctx.strokeStyle = '#60A5FA'; ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineTo(e.clientX - r.left, e.clientY - r.top); ctx.stroke(); };
  c.onpointerup = () => { if (!drawing) return; drawing = false; b.dataUrl = c.toDataURL(); scheduleSave(); };
}
function clearCanvasBlock(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.dataUrl = null; renderBlocks(); scheduleSave(); } }

/* ============================================================================
   21. BLOCK MUTATIONS & KEYBOARD NAVIGATION
============================================================================ */
function createDefaultBlock(type) {
  const id = uid();
  switch (type) {
    case 'h1': return { id, type: 'h1', text: '' };
    case 'h2': return { id, type: 'h2', text: '' };
    case 'h3': return { id, type: 'h3', text: '' };
    case 'todo': return { id, type: 'todo', checked: false, text: '' };
    case 'bullet': return { id, type: 'bullet', text: '' };
    case 'numbered': return { id, type: 'numbered', text: '' };
    case 'toggle': return { id, type: 'toggle', open: true, title: '', text: '' };
    case 'callout': return { id, type: 'callout', icon: 'lucide:sparkles', bgColor: 'blue', text: '' };
    case 'quote': return { id, type: 'quote', text: '' };
    case 'toc': return { id, type: 'toc' };
    case 'simpletable': return { id, type: 'simpletable', headers: ['Coluna 1', 'Coluna 2', 'Coluna 3'], rows: [['', '', ''], ['', '', '']] };
    case 'bookmark': return { id, type: 'bookmark', title: 'Link de Referência', desc: 'Clique para editar a descrição ou URL.', url: 'https://example.com' };
    case 'timer': return { id, type: 'timer', label: 'Cronômetro de Foco', minutes: 10, remaining: 600 };
    case 'progress': return { id, type: 'progress', label: 'Meta', value: 50 };
    case 'divider': return { id, type: 'divider' };
    case 'image': return { id, type: 'image', url: '' };
    case 'math': return { id, type: 'math', latex: '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}' };
    case 'spreadsheet': return createSeedSpreadsheetBlock();
    case 'code': return createSeedCodeStudioBlock();
    case 'database': return createSeedDatabaseBlock();
    case 'canvas': return { id, type: 'canvas', dataUrl: null };
    default: return { id, type: 'paragraph', text: '' };
  }
}

function handleBlockInput(e, blockId) {
  const page = getCurrentPage();
  const block = page.blocks.find(b => b.id === blockId);
  if (!block) return;
  const field = e.target.getAttribute('data-field') || 'text';
  block[field] = e.target.innerHTML;
  page.updatedAt = Date.now();

  const plain = e.target.textContent || '';
  if (plain.startsWith('/')) {
    activeSlashBlockId = blockId;
    slashFilterQuery = plain.slice(1).toLowerCase();
    openSlashMenuForElement(e.target);
  } else if (activeSlashBlockId === blockId) closeSlashMenu();
  scheduleSave();
}
function handleBlockFieldInput(e, bid, field) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b[field] = e.target.innerHTML; scheduleSave(); } }
function updateBlockProp(bid, prop, val) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b[prop] = val; scheduleSave(); } }
function toggleTodoBlock(bid, checked) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.checked = checked; renderBlocks(); scheduleSave(); } }
function toggleBlockCollapse(bid) { const b = getCurrentPage().blocks.find(x => x.id === bid); if (b) { b.open = !b.open; renderBlocks(); scheduleSave(); } }

function handleBlockKeydown(e, blockId) {
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === blockId);
  if (idx === -1) return;
  const block = page.blocks[idx];

  if (!document.getElementById('slash-menu').classList.contains('hidden')) {
    if (e.key === 'Escape') { e.preventDefault(); closeSlashMenu(); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const firstBtn = document.querySelector('#slash-menu-list button');
      if (firstBtn) firstBtn.click();
      return;
    }
  }

  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const nextType = ['todo', 'bullet', 'numbered'].includes(block.type) ? block.type : 'paragraph';
    const newBlk = createDefaultBlock(nextType);
    page.blocks.splice(idx + 1, 0, newBlk);
    renderBlocks(); focusBlockEnd(newBlk.id); scheduleSave();
  } else if (e.key === 'Backspace') {
    const plain = e.target.textContent || '';
    if (plain === '' && page.blocks.length > 1) {
      e.preventDefault();
      const prevId = idx > 0 ? page.blocks[idx - 1].id : null;
      page.blocks.splice(idx, 1);
      renderBlocks(); if (prevId) focusBlockEnd(prevId); scheduleSave();
    }
  }
}

function focusBlockEnd(blockId) {
  setTimeout(() => {
    const el = document.querySelector(`.notion-editable[data-block-id="${blockId}"]`);
    if (!el) return;
    el.focus();
    const range = document.createRange(); range.selectNodeContents(el); range.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  }, 15);
}

function insertBlockAfter(afterId, type) {
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === afterId);
  const newBlk = createDefaultBlock(type);
  page.blocks.splice(idx + 1, 0, newBlk);
  renderBlocks(); focusBlockEnd(newBlk.id); scheduleSave();
}
function insertQuickBlockAtEnd(type) {
  const page = getCurrentPage();
  const newBlk = createDefaultBlock(type);
  page.blocks.push(newBlk);
  renderBlocks(); scheduleSave();
}
function focusOrAppendLastBlock() {
  const page = getCurrentPage();
  if (page.locked) return;
  const last = page.blocks[page.blocks.length - 1];
  if (last && last.type === 'paragraph' && !stripHtml(last.text)) focusBlockEnd(last.id);
  else { const nb = createDefaultBlock('paragraph'); page.blocks.push(nb); renderBlocks(); focusBlockEnd(nb.id); scheduleSave(); }
}

function handleBlockDragStart(e, bid) { draggedBlockId = bid; e.dataTransfer.effectAllowed = 'move'; }
function handleBlockDragOver(e, targetId) { e.preventDefault(); if (!draggedBlockId || draggedBlockId === targetId) return; const rect = e.currentTarget.getBoundingClientRect(); e.currentTarget.classList.toggle('drag-over-top', e.clientY < rect.top + rect.height / 2); e.currentTarget.classList.toggle('drag-over-bottom', e.clientY >= rect.top + rect.height / 2); }
function handleBlockDragLeave(e) { e.currentTarget.classList.remove('drag-over-top', 'drag-over-bottom'); }
function handleBlockDrop(e, targetId) {
  e.preventDefault(); e.currentTarget.classList.remove('drag-over-top', 'drag-over-bottom');
  if (!draggedBlockId || draggedBlockId === targetId) return;
  const page = getCurrentPage();
  const fromIdx = page.blocks.findIndex(b => b.id === draggedBlockId);
  const toIdx = page.blocks.findIndex(b => b.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return;
  const [moved] = page.blocks.splice(fromIdx, 1);
  page.blocks.splice(toIdx, 0, moved);
  draggedBlockId = null; renderBlocks(); scheduleSave();
}

function openBlockActionMenu(e, blockId) {
  e.stopPropagation();
  openUniversalContextMenu(e.clientX, e.clientY, [
    { label: 'Duplicar bloco', icon: 'copy', action: `duplicateBlockById('${blockId}')` },
    { label: 'Alternar moldura do bloco', icon: 'square', action: `lastFocusedBlockId='${blockId}'; cycleFocusedBlockDecoration()` },
    { label: 'Mover para cima', icon: 'arrow-up', action: `moveBlockStep('${blockId}', -1)` },
    { label: 'Mover para baixo', icon: 'arrow-down', action: `moveBlockStep('${blockId}', 1)` },
    { divider: true },
    { label: 'Converter em Tarefa', icon: 'check-square', action: `transformBlockById('${blockId}', 'todo')` },
    { label: 'Converter em Destaque', icon: 'sparkles', action: `transformBlockById('${blockId}', 'callout')` },
    { divider: true },
    { label: 'Excluir bloco', icon: 'trash-2', danger: true, action: `deleteBlockById('${blockId}')` }
  ]);
}

function openSlashMenuForElement(el) {
  const menu = document.getElementById('slash-menu');
  const list = document.getElementById('slash-menu-list');
  const filtered = SLASH_COMMANDS.filter(c => c.label.toLowerCase().includes(slashFilterQuery) || c.type.includes(slashFilterQuery));
  if (filtered.length === 0) { closeSlashMenu(); return; }

  list.innerHTML = filtered.map(c => `
    <button onclick="applySlashCommand('${c.type}')" class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover text-left">
      <div class="w-6 h-6 rounded-md border n-border n-bg-card flex items-center justify-center shrink-0"><i data-lucide="${c.icon}" class="w-3.5 h-3.5 n-text-sec"></i></div>
      <div class="min-w-0"><div class="font-medium truncate">${c.label}</div><div class="text-[10px] n-text-muted truncate">${c.desc}</div></div>
    </button>
  `).join('');

  const rect = el.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - 330, rect.bottom + 4)}px`;
  menu.style.left = `${Math.min(window.innerWidth - 310, rect.left)}px`;
  menu.classList.remove('hidden');
  lucide.createIcons();
}
function closeSlashMenu() { document.getElementById('slash-menu').classList.add('hidden'); activeSlashBlockId = null; }
function applySlashCommand(type) {
  if (!activeSlashBlockId) return;
  const page = getCurrentPage();
  const idx = page.blocks.findIndex(b => b.id === activeSlashBlockId);
  if (idx === -1) return;
  if (type === 'subpage') {
    const sub = createNewPage(page.id, true);
    page.blocks[idx] = { id: uid(), type: 'subpage', targetPageId: sub.id };
    closeSlashMenu(); renderAll(); scheduleSave(); return;
  }
  const newBlk = createDefaultBlock(type);
  newBlk.id = page.blocks[idx].id;
  page.blocks[idx] = newBlk;
  closeSlashMenu(); renderBlocks(); focusBlockEnd(newBlk.id); scheduleSave();
}

/* ============================================================================
   22. SELECTION TOOLBAR, WORKSPACE ACTIONS & GLOBAL LISTENERS
============================================================================ */
function initToolbarColorPickers() {
  document.getElementById('toolbar-text-colors').innerHTML = NOTION_COLORS.map(c => `<button onmousedown="event.preventDefault(); applyTextColor('${c.dot}')" class="w-5 h-5 rounded-md border n-border flex items-center justify-center text-[10px] font-bold" style="color:${c.dot}">A</button>`).join('');
  document.getElementById('toolbar-bg-colors').innerHTML = NOTION_COLORS.map(c => `<button onmousedown="event.preventDefault(); applyBgColor('${c.id === 'default' ? 'transparent' : c.dot + '33'}')" class="w-5 h-5 rounded-md border n-border" style="background:${c.id === 'default' ? 'transparent' : c.dot + '44'}"></button>`).join('');
}
function execFormat(cmd, val = null) { document.execCommand(cmd, false, val); syncFocusedBlockFromDOM(); }
function applyTextColor(hex) { document.execCommand('foreColor', false, hex); document.getElementById('toolbar-color-menu').classList.add('hidden'); syncFocusedBlockFromDOM(); }
function applyBgColor(rgba) { document.execCommand('hiliteColor', false, rgba); document.getElementById('toolbar-color-menu').classList.add('hidden'); syncFocusedBlockFromDOM(); }
function toggleToolbarColorMenu(e) { e.stopPropagation(); document.getElementById('toolbar-color-menu').classList.toggle('hidden'); }
function wrapSelectionCode() {
  const sel = window.getSelection(); if (!sel || sel.isCollapsed) return;
  const code = document.createElement('code'); code.textContent = sel.toString();
  const range = sel.getRangeAt(0); range.deleteContents(); range.insertNode(code);
  syncFocusedBlockFromDOM();
}
function promptSelectionLink() { const url = prompt('URL:', 'https://'); if (url) execFormat('createLink', url); }
function addCommentFromSelection() { const sel = window.getSelection(); const quote = sel ? sel.toString().trim() : ''; toggleRightDrawer('comments', quote); }

function toggleSidebar(force) {
  const sb = document.getElementById('sidebar'), openBtn = document.getElementById('open-sidebar-btn'), bd = document.getElementById('sidebar-backdrop');
  AppState.sidebarOpen = typeof force === 'boolean' ? force : !AppState.sidebarOpen;
  if (AppState.sidebarOpen) { sb.classList.remove('hidden', '-translate-x-full'); openBtn.classList.add('hidden'); if (window.innerWidth < 768) bd.classList.remove('hidden'); }
  else { sb.classList.add('hidden'); openBtn.classList.remove('hidden'); bd.classList.add('hidden'); }
  scheduleSave();
}
function toggleWorkspaceMenu(e) { e.stopPropagation(); document.getElementById('workspace-menu').classList.toggle('hidden'); }
function togglePageMoreMenu(e) { e.stopPropagation(); try { renderPageFolderList(); } catch (err) {} document.getElementById('page-more-menu').classList.toggle('hidden'); }
function switchWorkspace(wsId) { AppState.activeWorkspaceId = wsId; document.getElementById('workspace-menu').classList.add('hidden'); getCurrentPage(); renderAll(); scheduleSave(); }
function createWorkspacePrompt() {
  const name = prompt('Nome do workspace:'); if (!name?.trim()) return;
  const ws = { id: uid(), name: name.trim(), icon: name.trim()[0].toUpperCase() };
  AppState.workspaces.push(ws); AppState.activeWorkspaceId = ws.id; createNewPage(null, true); renderAll(); scheduleSave();
}
function selectPage(pageId) { if (!AppState.pages[pageId]) return; AppState.activePageId = pageId; AppState.viewMode = 'page'; if (window.innerWidth < 768) toggleSidebar(false); renderAll(); scheduleSave(); }
function togglePageExpand(e, pid) { e.stopPropagation(); const p = AppState.pages[pid]; if (p) { p.expanded = !p.expanded; renderSidebarTrees(); scheduleSave(); } }
function createNewPage(parentId = null, silent = false) {
  const id = uid();
  const newPage = { id, workspaceId: AppState.activeWorkspaceId, folderId: null, parentId, title: '', icon: 'nature:nat_leaf', iconStyle: { size: 44, color: '', frame: 'glass', stroke: 1.6 }, cover: null, favorite: false, inTrash: false, font: 'sans', smallText: false, fullWidth: false, locked: false, expanded: true, createdAt: Date.now(), updatedAt: Date.now(), comments: [], snapshots: [], blocks: [{ id: uid(), type: 'paragraph', text: '' }] };
  AppState.pages[id] = newPage;
  if (!silent) { AppState.activePageId = id; AppState.viewMode = 'page'; renderAll(); setTimeout(() => document.getElementById('page-title')?.focus(), 30); scheduleSave(); }
  return newPage;
}
function handlePageTitleInput(el) { const page = getCurrentPage(); page.title = el.textContent; page.updatedAt = Date.now(); renderSidebarTrees(); renderTopbar(); scheduleSave(); }
function handlePageTitleKeydown(e) { if (e.key === 'Enter') { e.preventDefault(); const page = getCurrentPage(); if (page.blocks.length === 0) page.blocks.push(createDefaultBlock('paragraph')); renderBlocks(); focusBlockEnd(page.blocks[0].id); } }
function toggleCurrentPageFavorite() { const p = getCurrentPage(); p.favorite = !p.favorite; renderSidebarTrees(); renderTopbar(); scheduleSave(); }
function updatePageSetting(key, val) { const p = getCurrentPage(); p[key] = val; renderTopbar(); renderPageAppearance(); scheduleSave(); }
function togglePageSetting(key) { const p = getCurrentPage(); p[key] = !p[key]; renderTopbar(); renderPageAppearance(); renderBlocks(); scheduleSave(); }
function movePageToTrash(pid) { const p = AppState.pages[pid]; if (!p) return; p.inTrash = true; p.favorite = false; if (AppState.activePageId === pid) getCurrentPage(); renderAll(); scheduleSave(); showToast('Movida para lixeira'); }

function addDefaultCover() { const p = getCurrentPage(); p.cover = { css: COVERS_GALLERY[0].css, position: 50 }; renderPageAppearance(); scheduleSave(); }
function removeCover() { const p = getCurrentPage(); p.cover = null; renderPageAppearance(); scheduleSave(); }
function repositionCover(delta) { const p = getCurrentPage(); if (!p.cover) return; p.cover.position = Math.max(0, Math.min(100, (p.cover.position ?? 50) + delta)); renderPageAppearance(); scheduleSave(); }
function openCoverGallery() {
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Galeria de Capas</h3><button onclick="closeAllModals()"><i data-lucide="x" class="w-4 h-4"></i></button></div><div class="grid grid-cols-2 sm:grid-cols-3 gap-2">${COVERS_GALLERY.map(c => `<button onclick="applyCoverCss('${escapeAttr(c.css)}')" class="h-16 rounded-xl border n-border overflow-hidden relative group"><div class="w-full h-full" style="background:${c.css}"></div><span class="absolute bottom-1 left-2 text-[10px] font-semibold text-white bg-black/50 px-1.5 rounded">${c.name}</span></button>`).join('')}</div></div>`);
}
function applyCoverCss(css) { const p = getCurrentPage(); p.cover = { css, position: 50 }; renderPageAppearance(); closeAllModals(); scheduleSave(); }

function toggleRightDrawer(mode, prefillQuote = '') {
  const drawer = document.getElementById('right-drawer');
  if (rightDrawerMode === mode && !drawer.classList.contains('hidden') && !prefillQuote) { closeRightDrawer(); return; }
  rightDrawerMode = mode; drawer.classList.remove('hidden'); renderRightDrawer(prefillQuote);
}
function closeRightDrawer() { document.getElementById('right-drawer').classList.add('hidden'); rightDrawerMode = null; }
function renderRightDrawer(prefillQuote = '') {
  if (!rightDrawerMode) return;
  const page = getCurrentPage();
  const titleEl = document.getElementById('right-drawer-title'), bodyEl = document.getElementById('right-drawer-body');
  if (rightDrawerMode === 'comments') {
    titleEl.textContent = `Comentários (${page.comments?.length || 0})`;
    bodyEl.innerHTML = `<div class="space-y-1.5"><textarea id="new-comment-input" rows="2" placeholder="Escrever comentário..." class="w-full p-2 rounded-lg border n-border n-bg-card text-xs outline-none">${prefillQuote ? `> "${escapeHtml(prefillQuote)}"\n` : ''}</textarea><button onclick="submitPageComment()" class="w-full py-1.5 rounded-lg n-accent-bg text-neutral-950 text-xs font-bold">Comentar</button></div><div class="space-y-1.5 pt-2 border-t n-border">${(page.comments || []).map(c => `<div class="p-2 rounded-lg n-bg-card border n-border text-xs"><div class="flex justify-between text-[10px] n-text-muted mb-0.5"><span class="font-semibold n-text">${escapeHtml(c.author)}</span><span>${c.time}</span></div><p class="whitespace-pre-wrap">${escapeHtml(c.text)}</p></div>`).join('')}</div>`;
  } else {
    titleEl.textContent = 'Snapshots';
    bodyEl.innerHTML = `<button onclick="createManualSnapshot()" class="w-full py-1.5 rounded-lg n-accent-bg text-neutral-950 text-xs font-bold">+ Salvar Snapshot</button><div class="space-y-1.5 pt-2">${(page.snapshots || []).map(s => `<div class="p-2 rounded-lg n-bg-card border n-border text-xs flex justify-between items-center"><div><div class="font-semibold">${escapeHtml(s.label)}</div><div class="text-[10px] n-text-muted">${s.time}</div></div><button onclick="restoreSnapshot('${s.id}')" class="px-2 py-0.5 rounded n-accent-bg text-neutral-950 text-[10.5px] font-bold">Restaurar</button></div>`).join('')}</div>`;
  }
  lucide.createIcons();
}
function submitPageComment() { const inp = document.getElementById('new-comment-input'); const txt = inp?.value.trim(); if (!txt) return; const p = getCurrentPage(); p.comments.unshift({ id: uid(), author: 'Você', text: txt, time: 'Agora' }); renderRightDrawer(); scheduleSave(); }
function createManualSnapshot() { const p = getCurrentPage(); p.snapshots.unshift({ id: uid(), label: `Versão (${p.blocks.length} bl.)`, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), title: p.title, blocks: JSON.parse(JSON.stringify(p.blocks)) }); renderRightDrawer(); scheduleSave(); showToast('Snapshot salvo!'); }
function restoreSnapshot(sid) { const p = getCurrentPage(); const s = p.snapshots.find(x => x.id === sid); if (!s) return; p.title = s.title; p.blocks = JSON.parse(JSON.stringify(s.blocks)); renderAll(); scheduleSave(); showToast('Restaurado!'); }

function openCustomModal(html) { document.getElementById('modal-box').innerHTML = html; document.getElementById('modal-backdrop').classList.remove('hidden'); lucide.createIcons(); }
function closeAllModals() { document.getElementById('modal-backdrop').classList.add('hidden'); }
function openQuickFind() {
  openCustomModal(`<div class="p-3 text-xs"><div class="flex items-center gap-2 border-b n-border pb-2"><i data-lucide="search" class="w-4 h-4 n-text-muted"></i><input id="qf-input" type="text" oninput="filterQuickFind(this.value)" placeholder="Buscar páginas..." class="w-full bg-transparent text-sm outline-none" /></div><div id="qf-results" class="max-h-64 overflow-y-auto py-1.5 space-y-1"></div></div>`);
  filterQuickFind(''); setTimeout(() => document.getElementById('qf-input')?.focus(), 20);
}
function filterQuickFind(q) {
  const query = (q || '').toLowerCase().trim();
  const pages = Object.values(AppState.pages).filter(p => !p.inTrash && p.workspaceId === AppState.activeWorkspaceId);
  const matches = pages.filter(p => !query || (p.title || '').toLowerCase().includes(query) || p.blocks.some(b => stripHtml(b.text || '').toLowerCase().includes(query)));
  document.getElementById('qf-results').innerHTML = matches.map(p => `<button onclick="closeAllModals(); selectPage('${p.id}')" class="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg n-hover text-left">${renderIconHTML(p.icon || '📄', 'w-3.5 h-3.5', 'text-xs')}<span class="font-medium truncate">${escapeHtml(p.title || 'Sem título')}</span></button>`).join('');
  lucide.createIcons();
}
function openTemplatesModal() {
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Modelos Prontos</h3><button onclick="closeAllModals()"><i data-lucide="x" class="w-4 h-4"></i></button></div><div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${TEMPLATES_CATALOG.map(t => `<div class="p-3 rounded-xl border n-border n-bg-card flex flex-col justify-between gap-2"><div><div class="flex items-center gap-1.5 font-bold">${renderIconHTML(t.icon, 'w-4 h-4', 'text-sm')} ${t.name}</div><p class="text-[11px] n-text-sec mt-1">${t.desc}</p></div><button onclick="useTemplate('${t.id}')" class="w-full py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">Usar Modelo</button></div>`).join('')}</div></div>`);
}
function useTemplate(tid) {
  const tpl = TEMPLATES_CATALOG.find(t => t.id === tid); if (!tpl) return;
  const p = createNewPage(null, true); p.title = tpl.name; p.icon = tpl.icon; p.cover = { css: tpl.cover, position: 50 }; p.blocks = tpl.buildBlocks();
  closeAllModals(); AppState.activePageId = p.id; AppState.viewMode = 'page'; renderAll(); scheduleSave();
}
function openInboxModal() {
  openCustomModal(`<div class="p-4 text-xs space-y-2.5"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Caixa de Entrada</h3><button onclick="closeAllModals()"><i data-lucide="x" class="w-4 h-4"></i></button></div>${AppState.inbox.map(i => `<div class="p-2.5 rounded-xl border n-border n-bg-card"><div class="font-bold">${escapeHtml(i.title)}</div><p class="n-text-sec mt-0.5">${escapeHtml(i.text)}</p></div>`).join('')}</div>`);
}
function openTrashModal() {
  const trash = Object.values(AppState.pages).filter(p => p.inTrash && p.workspaceId === AppState.activeWorkspaceId);
  openCustomModal(`<div class="p-4 text-xs space-y-2.5"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Lixeira (${trash.length})</h3><button onclick="closeAllModals()"><i data-lucide="x" class="w-4 h-4"></i></button></div>${trash.length === 0 ? '<div class="text-center py-6 n-text-muted">Vazia.</div>' : trash.map(p => `<div class="flex justify-between items-center p-2 rounded-lg border n-border"><span>${escapeHtml(p.title || 'Sem título')}</span><button onclick="AppState.pages['${p.id}'].inTrash=false; closeAllModals(); renderAll(); scheduleSave();" class="px-2 py-0.5 rounded n-accent-bg text-neutral-950 font-bold">Restaurar</button></div>`).join('')}</div>`);
}

function exportCurrentPage(format) {
  document.getElementById('page-more-menu').classList.add('hidden');
  const page = getCurrentPage(); const safe = (page.title || 'pagina').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (format === 'json') downloadFile(`${safe}.json`, JSON.stringify(page, null, 2), 'application/json');
  else if (format === 'markdown') {
    const md = `# ${page.title || 'Sem título'}\n\n` + page.blocks.map(b => stripHtml(b.text || b.title || '')).join('\n\n');
    downloadFile(`${safe}.md`, md, 'text/markdown');
  } else {
    const html = `<!DOCTYPE html><html><body style="font-family:sans-serif;max-width:740px;margin:2rem auto;"><h1>${escapeHtml(page.title)}</h1>${page.blocks.map(b => `<p>${b.text || ''}</p>`).join('')}</body></html>`;
    downloadFile(`${safe}.html`, html, 'text/html');
  }
}
function exportWorkspaceJSON() { document.getElementById('workspace-menu').classList.add('hidden'); downloadFile(`notion-studio-backup-${new Date().toISOString().slice(0,10)}.json`, JSON.stringify(AppState, null, 2), 'application/json'); }
function importWorkspaceJSON(e) { const f = e.target.files?.[0]; if (!f) return; const r = new FileReader(); r.onload = () => { try { const p = JSON.parse(r.result); if (!p?.pages) throw 0; AppState = { ...AppState, ...p }; renderAll(); scheduleSave(); showToast('Backup restaurado!'); } catch { showToast('Arquivo de backup inválido'); } e.target.value = ''; }; r.readAsText(f); }
function downloadFile(name, content, mime) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type: mime })); a.download = name; a.click(); }

function updateWasmStatsUI() {
  if (AppState.viewMode === 'home') { document.getElementById('status-bar-words').textContent = `Central Inicial • WASM Ativo`; return; }
  const page = getCurrentPage();
  const fullText = (page.title || '') + ' ' + page.blocks.map(b => stripHtml(b.text || b.title || '')).join(' ');
  const stats = WasmEngine.analyzeText(fullText);
  document.getElementById('status-bar-words').textContent = `${stats.words} palavras • ${stats.chars} caracteres • ~${stats.readTime} min`;
}

function setupGlobalListeners() {
  document.addEventListener('click', () => {
    document.getElementById('workspace-menu')?.classList.add('hidden');
    document.getElementById('page-more-menu')?.classList.add('hidden');
    document.getElementById('toolbar-color-menu')?.classList.add('hidden');
    document.getElementById('emoji-picker')?.classList.add('hidden');
    document.getElementById('universal-context-menu')?.classList.add('hidden');
  });

  // Right-click Context Menu
  document.addEventListener('contextmenu', (e) => {
    const blockEl = e.target.closest('.notion-block');
    if (blockEl) {
      e.preventDefault();
      const bid = blockEl.getAttribute('data-wrapper-id');
      openUniversalContextMenu(e.clientX, e.clientY, [
        { label: 'Duplicar bloco', icon: 'copy', action: `duplicateBlockById('${bid}')` },
        { label: 'Alternar moldura do bloco', icon: 'square', action: `lastFocusedBlockId='${bid}'; cycleFocusedBlockDecoration()` },
        { label: 'Converter em Tarefa', icon: 'check-square', action: `transformBlockById('${bid}', 'todo')` },
        { label: 'Converter em Destaque', icon: 'sparkles', action: `transformBlockById('${bid}', 'callout')` },
        { divider: true },
        { label: 'Excluir bloco', icon: 'trash-2', danger: true, action: `deleteBlockById('${bid}')` }
      ]);
      return;
    }

    if (e.target.closest('#document-scroller')) {
      e.preventDefault();
      openUniversalContextMenu(e.clientX, e.clientY, [
        { label: 'Novo Parágrafo', icon: 'type', action: `insertQuickBlockAtEnd('paragraph')` },
        { label: 'Novo Índice Automático', icon: 'list-tree', action: `insertQuickBlockAtEnd('toc')` },
        { label: 'Nova Tabela Editável', icon: 'table-2', action: `insertQuickBlockAtEnd('simpletable')` },
        { label: 'Nova Planilha (=SUM)', icon: 'sheet', action: `insertQuickBlockAtEnd('spreadsheet')` },
        { label: 'Abrir Assistente & Plugins', icon: 'bot', action: `toggleAssistantHub(true)` },
        { divider: true },
        { label: 'Estúdio de Ícones & Símbolos', icon: 'sparkles', action: `openIconSymbolVaultModal()` },
        { label: 'Temas & Aparência', icon: 'palette', action: `openThemeCustomizerModal()` }
      ]);
    }
  });

  // Mouse Marquee Selection
  const scroller = document.getElementById('document-scroller');
  const marqueeBox = document.getElementById('marquee-selection-box');
  let marqueeActive = false, mqStartX = 0, mqStartY = 0;

  scroller.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || AppState.viewMode !== 'page') return;
    if (e.target.closest('.notion-editable, input, textarea, select, button, canvas, iframe')) return;
    clearBlockSelection();
    marqueeActive = true; mqStartX = e.clientX; mqStartY = e.clientY;
    marqueeBox.style.left = `${mqStartX}px`; marqueeBox.style.top = `${mqStartY}px`;
    marqueeBox.style.width = '0px'; marqueeBox.style.height = '0px';
    marqueeBox.classList.remove('hidden');
  });

  window.addEventListener('mousemove', (e) => {
    if (!marqueeActive) return;
    const x1 = Math.min(mqStartX, e.clientX), y1 = Math.min(mqStartY, e.clientY);
    const x2 = Math.max(mqStartX, e.clientX), y2 = Math.max(mqStartY, e.clientY);
    marqueeBox.style.left = `${x1}px`; marqueeBox.style.top = `${y1}px`;
    marqueeBox.style.width = `${x2 - x1}px`; marqueeBox.style.height = `${y2 - y1}px`;
    if (x2 - x1 > 6 || y2 - y1 > 6) {
      selectedBlockIds.clear();
      document.querySelectorAll('.notion-block').forEach(el => {
        const r = el.getBoundingClientRect();
        if (!(r.right < x1 || r.left > x2 || r.bottom < y1 || r.top > y2)) selectedBlockIds.add(el.getAttribute('data-wrapper-id'));
      });
      updateBatchSelectionUI();
    }
  });

  window.addEventListener('mouseup', () => { if (marqueeActive) { marqueeActive = false; marqueeBox.classList.add('hidden'); } });

  document.addEventListener('selectionchange', () => {
    const toolbar = document.getElementById('selection-toolbar');
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) { toolbar.classList.add('hidden'); return; }
    const anchor = sel.anchorNode?.parentElement;
    if (!anchor || !anchor.closest('.notion-editable')) { toolbar.classList.add('hidden'); return; }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    toolbar.style.top = `${Math.max(8, rect.top - 42)}px`;
    toolbar.style.left = `${Math.min(window.innerWidth - 360, Math.max(10, rect.left))}px`;
    toolbar.classList.remove('hidden');
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openQuickFind(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') { e.preventDefault(); toggleFindReplaceBar(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); createNewPage(null); }
    if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); toggleSidebar(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') { e.preventDefault(); toggleADHDMode(); }
    if (e.key === 'Escape') { closeSlashMenu(); closeAllModals(); clearBlockSelection(); toggleAssistantHub(false); toggleFindReplaceBar(false); }
  });
}

function escapeHtml(str) { return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function escapeAttr(str) { return escapeHtml(str).replace(/'/g, '&#39;'); }
function stripHtml(html) { const tmp = document.createElement('div'); tmp.innerHTML = html || ''; return tmp.textContent || ''; }
function copyTextFallback(text) {
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
  showToast('Copiado!');
}


/* ===== ESTÚDIO DE CAPAS ===== */
const CS_TYPES={linear:'Linear',radial:'Radial',conic:'Cônico',mesh:'Malha'};
const CS_PALETTES=[['#0f172a','#6366f1','#22d3ee'],['#1e1b4b','#db2777','#fb923c'],['#022c22','#0891b2','#a7f3d0'],['#2e1065','#8b5cf6','#f0abfc'],['#44403c','#d6a15c','#fde68a'],['#111827','#475569','#cbd5e1'],['#052e16','#15803d','#bef264'],['#2a0a12','#be123c','#fda4af']];
const CS={type:'mesh',angle:135,c:['#0f172a','#6366f1','#22d3ee'],img:null};
const h2x=(h,s,l)=>{s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l),f=n=>l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1)));return '#'+[f(0),f(8),f(4)].map(x=>Math.round(x*255).toString(16).padStart(2,'0')).join('');};
function csCss(s=CS){if(s.img)return s.img;const[a,b,c]=s.c;
  if(s.type==='radial')return `radial-gradient(circle at 30% 20%, ${c}, ${b} 45%, ${a} 100%)`;
  if(s.type==='conic')return `conic-gradient(from ${s.angle}deg at 50% 60%, ${a}, ${b}, ${c}, ${a})`;
  if(s.type==='mesh')return `radial-gradient(at 15% 20%, ${b} 0, transparent 55%), radial-gradient(at 88% 12%, ${c} 0, transparent 50%), radial-gradient(at 60% 95%, ${b} 0, transparent 60%), ${a}`;
  return `linear-gradient(${s.angle}deg, ${a}, ${b}, ${c})`;}
function csSync(){const q=id=>document.getElementById(id);if(q('cs-preview'))q('cs-preview').style.background=csCss();
  if(q('cs-type'))q('cs-type').value=CS.type;if(q('cs-angle'))q('cs-angle').value=CS.angle;CS.c.forEach((v,i)=>{if(q('cs-c'+i))q('cs-c'+i).value=v;});}
function csSet(k,v,i){if(k==='c')CS.c[i]=v;else CS[k]=k==='angle'?+v:v;CS.img=null;csSync();}
function csApply(css){const p=getCurrentPage();if(!p||AppState.viewMode!=='page')return showToast('Abra uma página primeiro');p.cover={css:css||csCss(),position:p.cover?.position??50};renderPageAppearance();scheduleSave();}
function csRandom(apply=true){const h=Math.random()*360,t=Object.keys(CS_TYPES),d=(Math.random()*60+30)*(Math.random()<.5?-1:1);
  CS.type=t[Math.floor(Math.random()*4)];CS.angle=Math.floor(Math.random()*24)*15;CS.img=null;
  CS.c=[h2x(h,50+Math.random()*25,12+Math.random()*8),h2x(h+d/2,65+Math.random()*20,40+Math.random()*12),h2x(h+d,70+Math.random()*20,62+Math.random()*14)];csSync();if(apply)csApply();}
function csPreset(i){CS.c=[...CS_PALETTES[i]];CS.type='mesh';CS.img=null;csSync();csApply();}
function csUpload(e){const f=e.target.files?.[0];if(!f)return;const r=new FileReader();r.onload=()=>{const im=new Image();im.onload=()=>{const k=Math.min(1,1800/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=im.width*k;c.height=im.height*k;c.getContext('2d').drawImage(im,0,0,c.width,c.height);CS.img=`url("${c.toDataURL('image/jpeg',.86)}") center / cover no-repeat`;csSync();csApply();showToast('Imagem aplicada como capa');};im.onerror=()=>showToast('Imagem inválida');im.src=r.result;};r.readAsDataURL(f);e.target.value='';}
function csSave(){AppState.savedCovers=[{id:uid(),css:csCss()},...(AppState.savedCovers||[])].slice(0,24);scheduleSave();csRenderSaved();showToast('Capa salva na biblioteca');}
function csDelete(id){AppState.savedCovers=(AppState.savedCovers||[]).filter(x=>x.id!==id);scheduleSave();csRenderSaved();}
function csRenderSaved(){const el=document.getElementById('cs-saved');if(!el)return;const l=AppState.savedCovers||[];
  el.innerHTML=l.length?l.map(c=>`<div class="relative h-14 rounded-xl overflow-hidden border n-border"><button onclick="csApply(AppState.savedCovers.find(x=>x.id==='${c.id}').css)" class="w-full h-full" style="background:${c.css.replace(/"/g,'&quot;')}"></button><button onclick="csDelete('${c.id}')" title="Apagar capa" class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white text-[11px] leading-5">×</button></div>`).join(''):'<div class="col-span-full text-center py-3 n-text-muted">Nenhuma capa salva ainda.</div>';}
function openCoverGallery(){
  const btn='px-3 py-1.5 rounded-lg border n-border n-hover font-medium cursor-pointer';
  openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[85vh] overflow-y-auto"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Estúdio de Capas</h3><button onclick="closeAllModals()" class="text-base leading-none">×</button></div>
  <div id="cs-preview" class="h-28 rounded-xl border n-border"></div>
  <div class="flex flex-wrap gap-1.5"><button onclick="csRandom()" class="px-3 py-1.5 rounded-lg n-accent-bg text-neutral-950 font-bold">✨ Gerar criativa</button><button onclick="csApply()" class="${btn}">Aplicar</button><button onclick="csSave()" class="${btn}">Salvar</button><label class="${btn}">Upload<input type="file" accept="image/*" class="hidden" onchange="csUpload(event)"></label></div>
  <div class="grid grid-cols-2 gap-2 items-center"><select id="cs-type" onchange="csSet('type',this.value)" class="cs-in">${Object.entries(CS_TYPES).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select><input id="cs-angle" type="range" min="0" max="360" step="5" oninput="csSet('angle',this.value)" title="Ângulo"></div>
  <div class="flex items-center gap-2"><span class="n-text-muted">Cores</span>${[0,1,2].map(i=>`<input id="cs-c${i}" type="color" class="cs-clr" oninput="csSet('c',this.value,${i})">`).join('')}</div>
  <div><div class="font-semibold n-text-muted mb-1">ESTILOS PRONTOS</div><div class="grid grid-cols-4 gap-2">${CS_PALETTES.map((p,i)=>`<button onclick="csPreset(${i})" class="h-12 rounded-xl border n-border" style="background:${csCss({type:'mesh',angle:135,c:p})}"></button>`).join('')}</div></div>
  <div><div class="font-semibold n-text-muted mb-1">MINHAS CAPAS</div><div id="cs-saved" class="grid grid-cols-3 gap-2"></div></div></div>`);
  csSync();csRenderSaved();}
function addDefaultCover(){csRandom(true);}
/* ===== LIMPAR FORMATAÇÃO DO TRECHO ===== */
let lastRng=null;
document.addEventListener('selectionchange',()=>{const s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed&&s.anchorNode?.parentElement?.closest('.notion-editable'))lastRng=s.getRangeAt(0).cloneRange();else if(s&&s.isCollapsed&&s.anchorNode?.parentElement?.closest('.notion-editable'))lastRng=null;});
function restoreRange(){const s=getSelection();if((!s||s.isCollapsed)&&lastRng){s.removeAllRanges();s.addRange(lastRng);}}
function clearSelectionFormatting(){restoreRange();const s=getSelection();if(!s||s.isCollapsed||!s.rangeCount)return showToast('Selecione um trecho de texto primeiro');
  const r=s.getRangeAt(0),n=r.commonAncestorContainer,host=(n.nodeType===1?n:n.parentElement).closest('.notion-editable');if(!host)return;
  const INL=/^(SPAN|B|I|U|S|STRIKE|STRONG|EM|CODE|MARK|A|FONT|SUB|SUP)$/,top=x=>{let a=x.nodeType===1?x:x.parentElement,t=null;while(a&&a!==host&&INL.test(a.tagName)){t=a;a=a.parentElement;}return t;};
  const a=top(r.startContainer),b=top(r.endContainer);if(a)r.setStartBefore(a);if(b)r.setEndAfter(b);
  const box=document.createElement('div');box.appendChild(r.extractContents());
  box.querySelectorAll('*').forEach(el=>{if(INL.test(el.tagName))el.replaceWith(...el.childNodes);});
  const kids=[...box.childNodes];if(!kids.length)return;const fr=document.createDocumentFragment();fr.append(...kids);r.insertNode(fr);
  r.setStartBefore(kids[0]);r.setEndAfter(kids[kids.length-1]);s.removeAllRanges();s.addRange(r);syncFocusedBlockFromDOM();showToast('Formatação removida');}
{const _ef=execFormat;execFormat=function(c,v){return c==='removeFormat'?clearSelectionFormatting():_ef(c,v);};}
['applyRibbonFontFamily','applyRibbonFontSize'].forEach(n=>{const o=window[n];window[n]=function(...x){restoreRange();return o.apply(this,x);};});
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.code==='Space'){e.preventDefault();clearSelectionFormatting();}});


/* ===== ÍCONES: wrapper, swatches, molduras, sincronização ===== */
function renderIconHTML(v,sc,tc,st){const h=_renderIconBase(v,sc,tc,st);if(!st)return h;
  const x=(st.opacity<1?`opacity:${st.opacity};`:'')+(st.rotate?`transform:rotate(${st.rotate}deg);`:'')+(st.shadow?'filter:drop-shadow(0 3px 8px currentColor);':'');
  return x?`<span style="display:inline-flex;${x}">${h}</span>`:h;}
const IC_FRAMES=[['none','Nenhuma'],['glass','Vidro'],['pill','Pílula'],['outline','Contorno'],['soft','Suave'],['ring','Anel'],['squircle','Squircle'],['neon','Neon'],['gradient','Gradiente']];
function initIconSwatches(){const sw=document.getElementById('icon-swatches'),fc=document.getElementById('icon-frame-chips');if(!sw||!fc)return;
  sw.innerHTML=`<button onclick="updateTargetIconStyle('color','')" title="Cor do tema" class="ic-sw" style="background:conic-gradient(#60a5fa,#c084fc,#f43f5e,#fbbf24,#34d399,#60a5fa)"></button>`+['#FFFFFF','#9CA3AF','#60A5FA','#38BDF8','#34D399','#A3E635','#FBBF24','#FB923C','#F43F5E','#F472B6','#C084FC','#818CF8'].map(c=>`<button onclick="updateTargetIconStyle('color','${c}')" class="ic-sw" style="background:${c}"></button>`).join('');
  fc.innerHTML=IC_FRAMES.map(([k,n])=>`<button data-f="${k}" onclick="updateTargetIconStyle('frame','${k}')" class="ic-chip">${n}</button>`).join('');}
function resetIconStyle(){const o=getTargetIconOwner();if(!o)return;o.iconStyle={size:44,color:'',frame:'none',stroke:1.6};updateTargetIconStyle('size',44);}
{const _s=syncIconStyleControlsUI;syncIconStyleControlsUI=function(){_s();const st=getTargetIconOwner()?.iconStyle||{},q=id=>document.getElementById(id),set=(id,v,t)=>{if(q(id))q(id).value=v;if(q(id.replace(/slider|select/,'readout')))q(id.replace(/slider|select/,'readout')).textContent=t;};
  set('icon-stroke-select',st.stroke||1.6,String(st.stroke||1.6));set('icon-opacity-slider',Math.round((st.opacity??1)*100),Math.round((st.opacity??1)*100)+'%');set('icon-rotate-slider',st.rotate||0,(st.rotate||0)+'°');
  if(q('icon-glow-toggle'))q('icon-glow-toggle').checked=!!st.shadow;
  document.querySelectorAll('#icon-frame-chips .ic-chip').forEach(b=>b.classList.toggle('on',b.dataset.f===(st.frame||'none')));};}
initIconSwatches();
/* ===== FERRAMENTAS DE TEXTO PERSONALIZÁVEIS ===== */
const fxT=(id,c,l,ti)=>({id,g:'Efeitos',cls:c,l,ti:ti||l,fn:`wrapSelectionSpanClass('${c}')`});
const RB_TOOLS=[
 {id:'font',g:'Fonte',t:'select',ti:'Família',fn:'applyRibbonFontFamily',opts:[['Inter','Inter'],['Plus Jakarta Sans','Jakarta'],['Merriweather','Merriweather'],['Playfair Display','Playfair'],['JetBrains Mono','Mono'],['Caveat','Script']]},
 {id:'size',g:'Fonte',t:'select',ti:'Tamanho',fn:'applyRibbonFontSize',sel:'15px',opts:[12,14,15,18,22,28,32,40,56].map(n=>[n+'px',n+''])},
 {id:'weight',g:'Fonte',t:'select',ti:'Peso',fn:'rbWeight',opts:[['400','Peso'],['300','Leve'],['500','Médio'],['700','Forte'],['900','Black']]},
 {id:'big',g:'Fonte',l:'A+',ti:'Aumentar fonte',fn:'rbStep(2)'},{id:'small',g:'Fonte',l:'A−',ti:'Diminuir fonte',fn:'rbStep(-2)'},
 {id:'b',g:'Estilo',i:'bold',ti:'Negrito',fn:"execFormat('bold')"},{id:'i',g:'Estilo',i:'italic',ti:'Itálico',fn:"execFormat('italic')"},
 {id:'u',g:'Estilo',i:'underline',ti:'Sublinhado',fn:"execFormat('underline')"},{id:'s',g:'Estilo',i:'strikethrough',ti:'Tachado',fn:"execFormat('strikeThrough')"},
 {id:'code',g:'Estilo',i:'code',ti:'Código inline',fn:'wrapSelectionCode()'},{id:'sup',g:'Estilo',i:'superscript',ti:'Sobrescrito',fn:"execFormat('superscript')"},
 {id:'sub',g:'Estilo',i:'subscript',ti:'Subscrito',fn:"execFormat('subscript')"},{id:'link',g:'Estilo',i:'link',ti:'Link',fn:'promptSelectionLink()'},
 {id:'txtc',g:'Cor',t:'color',ti:'Cor do texto',fn:"rbColor('foreColor',this.value)",v:'#60a5fa'},{id:'hlc',g:'Cor',t:'color',ti:'Cor do realce',fn:"rbColor('hiliteColor',this.value)",v:'#facc15'},
 fxT('aur','text-gradient-aurora','Aurora'),fxT('sun','text-gradient-sunset','Pôr do sol'),fxT('oce','text-gradient-ocean','Oceano'),fxT('gold','text-gradient-gold','Ouro'),
 fxT('neon','fx-neon','Neon'),fxT('glow','fx-glow','Brilho'),fxT('shad','fx-shadow','Sombra'),fxT('outl','fx-outline','Contorno'),fxT('mark','fx-marker','Marca-texto'),
 fxT('hl','mark-neon-yellow','Realce'),fxT('wavy','underline-wavy','Ondulado'),fxT('dot','underline-dotted','Pontilhado'),fxT('dbl','underline-double','Duplo'),
 fxT('spoil','fx-spoiler','Spoiler'),fxT('caps','fx-caps','Versalete'),fxT('wide','fx-wide','Espaçado'),
 ...['left','center','right','justify'].map(a=>({id:'al-'+a,g:'Alinhar',i:'align-'+a,ti:'Alinhar '+a,fn:`setFocusedBlockAlign('${a}')`})),
 {id:'trk',g:'Espaço',t:'select',ti:'Espaçamento de letras',fn:'setFocusedBlockTracking',opts:[['normal','Letras'],['-0.025em','Apertado'],['0.06em','Amplo'],['0.14em','Editorial']]},
 {id:'lh',g:'Espaço',t:'select',ti:'Altura da linha',fn:'setFocusedBlockLineHeight',opts:[['1.5','Linha 1.5'],['1.2','1.2'],['1.8','1.8'],['2.1','2.1']]},
 {id:'up',g:'Caixa',l:'AA',ti:'MAIÚSCULAS',fn:"transformSelectionCase('upper')"},{id:'lo',g:'Caixa',l:'aa',ti:'minúsculas',fn:"transformSelectionCase('lower')"},{id:'ti',g:'Caixa',l:'Aa',ti:'Capitalizar',fn:"transformSelectionCase('title')"},
 {id:'in+',g:'Recuo',i:'indent-increase',ti:'Aumentar recuo',fn:'adjustFocusedBlockIndent(1)'},{id:'in-',g:'Recuo',i:'indent-decrease',ti:'Diminuir recuo',fn:'adjustFocusedBlockIndent(-1)'},
 {id:'paint',g:'Utilitários',i:'paintbrush',ti:'Pincel de formatação',fn:'rbPainter()'},{id:'frame',g:'Utilitários',i:'square',ti:'Moldura do bloco',fn:'cycleFocusedBlockDecoration()'},
 {id:'clear',g:'Utilitários',i:'remove-formatting',ti:'Limpar formatação',fn:'clearSelectionFormatting()'}];
const RB_OFF=['dot','dbl','caps','wide','glow','sub','sup','weight'];
const rbCfg=()=>AppState.ribbonCfg=AppState.ribbonCfg||{off:[...RB_OFF],density:'cozy'};
function renderRibbon(){const el=document.getElementById('formatting-ribbon');if(!el)return;const c=rbCfg(),pad=c.density==='compact'?'px-1.5 py-0.5':'px-2 py-1';let last='',h='';
  RB_TOOLS.forEach(t=>{if(c.off.includes(t.id))return;if(last&&last!==t.g)h+='<div class="w-px h-4 bg-white/10 mx-0.5 shrink-0"></div>';last=t.g;
    if(t.t==='select')h+=`<select onchange="${t.fn}(this.value)" title="${t.ti}" class="px-1.5 py-1 rounded-md border n-border n-bg-main outline-none text-[11px] cursor-pointer shrink-0">${t.opts.map(o=>`<option value="${o[0]}"${o[0]===t.sel?' selected':''}>${o[1]}</option>`).join('')}</select>`;
    else if(t.t==='color')h+=`<input type="color" value="${t.v}" title="${t.ti}" onchange="${t.fn}" class="cs-clr shrink-0">`;
    else h+=`<button onmousedown="event.preventDefault();${t.fn}" title="${t.ti}" class="${pad} rounded-md n-hover shrink-0 whitespace-nowrap">${t.i?`<i data-lucide="${t.i}" class="w-3.5 h-3.5"></i>`:`<span class="${t.cls||''}">${t.l}</span>`}</button>`;});
  el.innerHTML=h+`<button onclick="openRibbonSettings()" title="Personalizar ferramentas" class="ml-auto ${pad} rounded-md n-hover shrink-0"><i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i></button>`;lucide.createIcons();}
function rbSave(){renderRibbon();scheduleSave();openRibbonSettings();}
function rbToggle(id){const c=rbCfg();c.off=c.off.includes(id)?c.off.filter(x=>x!==id):[...c.off,id];rbSave();}
function rbSet(k,v){rbCfg()[k]=v;rbSave();}
function rbReset(){AppState.ribbonCfg=null;rbSave();}
function openRibbonSettings(){const c=rbCfg(),gs=[...new Set(RB_TOOLS.map(t=>t.g))];
  openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[85vh] overflow-y-auto"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Personalizar ferramentas</h3><button onclick="closeAllModals()" class="text-base leading-none">×</button></div>
  <div class="flex items-center gap-1.5"><span class="ic-lbl">Densidade</span>${[['cozy','Confortável'],['compact','Compacta']].map(([d,n])=>`<button class="ic-chip ${c.density===d?'on':''}" onclick="rbSet('density','${d}')">${n}</button>`).join('')}</div>
  ${gs.map(g=>`<div><div class="ic-lbl mb-1" style="width:auto">${g}</div><div class="flex flex-wrap gap-1">${RB_TOOLS.filter(t=>t.g===g).map(t=>`<button class="ic-chip ${c.off.includes(t.id)?'':'on'}" onclick="rbToggle('${t.id}')">${t.ti}</button>`).join('')}</div></div>`).join('')}
  <button class="ic-chip" onclick="rbReset()">Restaurar padrão</button></div>`);}
function rbColor(cmd,v){restoreRange();document.execCommand(cmd,false,v);syncFocusedBlockFromDOM();}
function rbStep(d){const s=getSelection();if(!s||s.isCollapsed)return showToast('Selecione um trecho primeiro');const el=s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement;wrapSelectionWithStyle(`font-size:${Math.max(8,(parseFloat(getComputedStyle(el).fontSize)||15)+d)}px;`);}
function rbWeight(v){restoreRange();const s=getSelection();if(!s||s.isCollapsed)return showToast('Selecione um trecho primeiro');wrapSelectionWithStyle(`font-weight:${v};`);}
let rbPaint=null;
function rbPainter(){const s=getSelection();if(!s||!s.rangeCount||!s.anchorNode)return;
  if(!rbPaint){const el=s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement,sp=el.closest('span');if(!sp||!sp.closest('.notion-editable'))return showToast('Clique em um trecho formatado para copiar');rbPaint={c:sp.className,st:sp.getAttribute('style')||''};showToast('Formatação copiada — selecione outro trecho e clique de novo');}
  else if(!s.isCollapsed){const sp=document.createElement('span');sp.className=rbPaint.c;sp.setAttribute('style',rbPaint.st);const r=s.getRangeAt(0);try{r.surroundContents(sp);}catch{sp.appendChild(r.extractContents());r.insertNode(sp);}rbPaint=null;syncFocusedBlockFromDOM();showToast('Formatação aplicada');}
  else showToast('Selecione um trecho para aplicar');}
/* ===== HUB DE FERRAMENTAS ===== */
const POMO={left:1500,run:false,focus:true,t:null},mmss=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function pomoUI(){const a=document.getElementById('pomo-time'),b=document.getElementById('pomo-btn');if(a)a.textContent=mmss(POMO.left);if(b)b.textContent=POMO.run?'Pausar':'Iniciar';
  let p=document.getElementById('pomo-pill');if(!p){p=document.createElement('div');p.id='pomo-pill';p.className='fixed bottom-4 left-4 z-40 px-3 py-1.5 rounded-full n-bg-popup n-shadow border n-border-strong text-xs font-mono cursor-pointer';p.onclick=openToolsHub;document.body.appendChild(p);}
  p.style.display=POMO.run?'block':'none';p.textContent=(POMO.focus?'🎯 ':'☕ ')+mmss(POMO.left);}
function pomoToggle(){if(POMO.run){clearInterval(POMO.t);POMO.run=false;}else{POMO.run=true;POMO.t=setInterval(()=>{if(--POMO.left<=0){POMO.focus=!POMO.focus;POMO.left=POMO.focus?1500:300;showToast(POMO.focus?'Hora de focar!':'Pausa de 5 min');}pomoUI();},1000);}pomoUI();}
function pomoReset(){clearInterval(POMO.t);Object.assign(POMO,{run:false,focus:true,left:1500});pomoUI();}
function openToolsHub(){const p=getCurrentPage(),tx=p?[p.title||'',...(p.blocks||[]).map(b=>stripHtml(b.text||b.title||''))].join(' ').trim():'',w=tx?tx.split(/\s+/).length:0,card='rounded-xl border n-border n-bg-card p-3';
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Ferramentas</h3><button onclick="closeAllModals()" class="text-base leading-none">×</button></div>
  <div class="${card} flex items-center justify-between"><div><div class="ic-lbl" style="width:auto">Foco Pomodoro</div><div id="pomo-time" class="text-2xl font-mono font-semibold mt-1">${mmss(POMO.left)}</div></div><div class="flex gap-1"><button id="pomo-btn" onclick="pomoToggle()" class="hm-b hm-p">${POMO.run?'Pausar':'Iniciar'}</button><button onclick="pomoReset()" class="hm-b">Zerar</button></div></div>
  <div class="${card}"><div class="ic-lbl mb-2" style="width:auto">Estatísticas da página</div><div class="grid grid-cols-4 gap-2 text-center">${[[w,'palavras'],[tx.length,'caracteres'],[(tx.match(/[.!?]+/g)||[]).length,'frases'],[Math.max(1,Math.round(w/200))+' min','leitura']].map(([v,l])=>`<div><div class="text-base font-semibold n-accent-text">${v}</div><div class="n-text-muted text-[10px]">${l}</div></div>`).join('')}</div></div>
  <div class="${card}"><div class="ic-lbl mb-2" style="width:auto">Calculadora</div><div class="flex items-center gap-2"><input id="calc-in" oninput="calcRun()" placeholder="ex: (12+8)*3/4" class="cs-in"><span id="calc-out" class="font-mono font-semibold n-accent-text min-w-[48px] text-right"></span></div></div>
  <div><div class="hm-h">Estúdios</div><div class="grid grid-cols-2 gap-1.5">${[["sparkles","Efeitos de texto","openFxStudio()"],["image","Capas","openCoverGallery()"],["shapes","Ícones","openIconSymbolVaultModal()"],["palette","Temas","openThemeCustomizerModal()"],["sliders-horizontal","Barra de formatação","openRibbonSettings()"],["layout-template","Modelos","openTemplatesModal()"]].map(([i,n,f])=>`<button onclick="closeAllModals();${f}" class="hm-b"><i data-lucide="${i}" class="w-3.5 h-3.5 n-accent-text"></i>${n}</button>`).join("")}</div></div></div>`);}
function calcEval(s){let i=0;s=s.replace(/\s+/g,'').replace(/,/g,'.');const E=()=>{let v=T();while(s[i]==='+'||s[i]==='-')v=s[i++]==='+'?v+T():v-T();return v},T=()=>{let v=P();while(s[i]==='*'||s[i]==='/')v=s[i++]==='*'?v*P():v/P();return v},P=()=>{let v=F();if(s[i]==='^'){i++;v=Math.pow(v,P());}return v},F=()=>{if(s[i]==='-'){i++;return -F();}if(s[i]==='('){i++;const v=E();if(s[i++]!==')')throw 0;return v;}const m=/^\d*\.?\d+/.exec(s.slice(i));if(!m)throw 0;i+=m[0].length;return +m[0];};const r=E();if(i<s.length)throw 0;return r;}
function calcRun(){const o=document.getElementById('calc-out');try{const r=calcEval(document.getElementById('calc-in').value);o.textContent=Number.isFinite(r)?String(+r.toFixed(6)):'';}catch{o.textContent='';}}
/* ===== TELA INICIAL ===== */
function renderHomeDashboard(){const $=id=>document.getElementById(id),dash=$('home-dashboard-view'),ed=$('document-editor-view'),hb=$('nav-home-btn'),home=AppState.viewMode==='home';
  dash.classList.toggle('hidden',!home);ed.classList.toggle('hidden',home);if(hb)hb.classList.toggle('n-active',home);if(!home)return;
  const hr=new Date().getHours();$('home-greeting-title').textContent=(hr<12?'Bom dia':hr<18?'Boa tarde':'Boa noite')+'.';
  $('home-date-badge').textContent=new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});
  const pages=Object.values(AppState.pages).filter(p=>p.workspaceId===AppState.activeWorkspaceId&&!p.inTrash),folders=(AppState.folders||[]).filter(f=>f.workspaceId===AppState.activeWorkspaceId),todos=[];
  pages.forEach(p=>(p.blocks||[]).forEach(b=>{if(b.type==='todo'&&!b.checked)todos.push({p,b});}));
  $('home-stats-summary').innerHTML=[[pages.length,'páginas'],[folders.length,'pastas'],[todos.length,'tarefas']].map(([n,l])=>`<span><b class="n-text-sec">${n}</b> ${l}</span>`).join('<span>·</span>');
  const empty=t=>`<div class="text-xs n-text-muted px-2 py-1.5">${t}</div>`,row='w-full flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover text-left text-[13px]';
  $('home-recent-pages').innerHTML=[...pages].sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).slice(0,6).map(p=>`<button onclick="selectPage('${p.id}')" class="${row}">${ico(p.icon||'📄',15,p.iconStyle?.color)}<span class="truncate flex-1">${escapeHtml(p.title||'Sem título')}</span><span class="text-[10px] n-text-muted shrink-0">${new Date(p.updatedAt||Date.now()).toLocaleDateString('pt-BR',{day:'2-digit',month:'short'})}</span></button>`).join('')||empty('Nenhuma página ainda.');
  $('home-pending-todos').innerHTML=todos.slice(0,6).map(({p,b})=>`<label class="${row} cursor-pointer"><input type="checkbox" onchange="completeTodoFromHome('${p.id}','${b.id}')" class="rounded accent-emerald-500"><span class="truncate flex-1">${escapeHtml(stripHtml(b.text))||'Tarefa'}</span><button onclick="event.preventDefault();selectPage('${p.id}')" class="text-[10px] n-accent-text hover:underline shrink-0 truncate max-w-[80px]">${escapeHtml(p.title||'Sem título')}</button></label>`).join('')||empty('Tudo concluído 🎉');
  $('home-folders-grid').innerHTML=folders.map(f=>`<button onclick="openFolderQuickView('${f.id}')" class="hm-b">${ico(f.icon||'lucide:folder',13,f.color||'#60A5FA')}${escapeHtml(f.name)}<span class="n-text-muted">${pages.filter(p=>p.folderId===f.id).length}</span></button>`).join('')||empty('Sem pastas.');
  lucide.createIcons();}


/* ===== BARRA LATERAL, PASTAS E ÍCONES UNIFICADOS ===== */
{let t;new MutationObserver(()=>{clearTimeout(t);t=setTimeout(()=>{if(document.querySelector('i[data-lucide]'))lucide.createIcons();},30);}).observe(document.body,{childList:true,subtree:true});}
function openCustomModal(html,w){const b=document.getElementById('modal-box');b.innerHTML=html;b.style.maxWidth=w||(/^\s*<div class="p-[34] text-xs/.test(html)?'34rem':'');document.getElementById('modal-backdrop').classList.remove('hidden');lucide.createIcons();}
const ico=(i,px,c)=>renderIconHTML(i,'','',{size:px,color:c||'',frame:'none',stroke:1.7});
const SB_ROW='group flex items-center gap-2 pl-2 pr-1.5 py-1 rounded-lg cursor-pointer text-[12.5px] transition ';
const sbBtn=(fn,t,i,c='n-text-muted')=>`<button onclick="event.stopPropagation();${fn}" title="${t}" class="p-1 rounded-md n-hover ${c}"><i data-lucide="${i}" class="w-3 h-3"></i></button>`;
function togglePageFavorite(id){const p=AppState.pages[id];if(!p)return;p.favorite=!p.favorite;renderSidebarTrees();renderTopbar();scheduleSave();}
function toggleAllFolders(){const fs=AppState.folders||[],open=fs.some(f=>f.expanded);fs.forEach(f=>f.expanded=!open);renderSidebarTrees();scheduleSave();}
function renderPageTreeNode(p,all,d,fav){const kids=fav?[]:all.filter(x=>x.parentId===p.id),act=AppState.viewMode==='page'&&p.id===AppState.activePageId;
  return `<div><div onclick="selectPage('${p.id}')" style="padding-left:${8+d*14}px" class="${SB_ROW}${act?'n-active font-semibold':'n-text-sec n-hover'}">${kids.length?`<button onclick="togglePageExpand(event,'${p.id}')" class="shrink-0 -ml-1"><i data-lucide="${p.expanded?'chevron-down':'chevron-right'}" class="w-3 h-3 n-text-muted"></i></button>`:'<span class="w-3 shrink-0 -ml-1"></span>'}<span class="shrink-0 flex items-center">${ico(p.icon||'📄',14,p.iconStyle?.color)}</span><span class="truncate flex-1">${escapeHtml(p.title||'Sem título')}</span><span class="hidden group-hover:flex items-center shrink-0">${sbBtn(`togglePageFavorite('${p.id}')`,p.favorite?'Remover dos favoritos':'Favoritar','star',p.favorite?'text-amber-400':'n-text-muted')}${sbBtn(`openPageInFloatingWindow('${p.id}')`,'Janela flutuante','picture-in-picture-2')}${sbBtn(`createNewPage('${p.id}')`,'Subpágina','plus')}${sbBtn(`movePageToTrash('${p.id}')`,'Lixeira','trash-2','text-rose-400')}</span></div>${!fav&&p.expanded&&kids.length?`<div class="space-y-0.5 mt-0.5">${kids.map(c=>renderPageTreeNode(c,all,d+1,false)).join('')}</div>`:''}</div>`;}
function renderSidebarTrees(){const ws=AppState.activeWorkspaceId,$=id=>document.getElementById(id),every=Object.values(AppState.pages).filter(p=>p.workspaceId===ws),all=every.filter(p=>!p.inTrash);
  $('trash-count').textContent=every.length-all.length;const ib=$('inbox-badge');if(ib){const n=(AppState.inbox||[]).length;ib.textContent=n;ib.style.display=n?'':'none';}
  const favs=all.filter(p=>p.favorite);$('favorites-section').classList.toggle('hidden',!favs.length);$('favorites-tree').innerHTML=favs.map(p=>renderPageTreeNode(p,all,0,true)).join('');
  const emp=t=>`<div class="px-2 py-1 text-[11px] n-text-muted">${t}</div>`;
  $('folders-tree').innerHTML=(AppState.folders||[]).filter(f=>f.workspaceId===ws).map(f=>{const col=f.color||'#60A5FA',roots=all.filter(p=>p.folderId===f.id&&!p.parentId),n=all.filter(p=>p.folderId===f.id).length;
    return `<div><div onclick="toggleFolderExpand('${f.id}',event)" class="${SB_ROW}n-text-sec n-hover"><i data-lucide="${f.expanded?'chevron-down':'chevron-right'}" class="w-3 h-3 n-text-muted shrink-0 -ml-1"></i><span class="w-5 h-5 rounded-md flex items-center justify-center shrink-0" style="background:${col}22">${ico(f.icon||'lucide:folder',13,col)}</span><span class="truncate flex-1 font-medium">${escapeHtml(f.name)}</span><span class="text-[10px] n-text-muted group-hover:hidden">${n||''}</span><span class="hidden group-hover:flex items-center shrink-0">${sbBtn(`createNewPageInFolder('${f.id}')`,'Nova página na pasta','plus')}${sbBtn(`openCreateFolderModal('${f.id}')`,'Editar pasta','settings-2')}${sbBtn(`deleteCustomFolder('${f.id}',event)`,'Excluir pasta','trash-2','text-rose-400')}</span></div>${f.expanded?`<div class="ml-3 pl-1 border-l n-border space-y-0.5 mt-0.5">${roots.length?roots.map(p=>renderPageTreeNode(p,all,0,false)).join(''):emp('Vazia')}</div>`:''}</div>`;}).join('')||emp('Sem pastas');
  $('private-tree').innerHTML=all.filter(p=>!p.parentId&&!p.folderId).map(p=>renderPageTreeNode(p,all,0,false)).join('')||emp('Nenhuma página solta');}
function openFolderQuickView(id){const f=(AppState.folders||[]).find(x=>x.id===id);if(!f)return;const col=f.color||'#60A5FA',ps=Object.values(AppState.pages).filter(p=>p.workspaceId===AppState.activeWorkspaceId&&!p.inTrash&&p.folderId===id);
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex items-center justify-between"><div class="flex items-center gap-2.5"><span class="w-8 h-8 rounded-xl flex items-center justify-center" style="background:${col}22">${ico(f.icon||'lucide:folder',16,col)}</span><div><h3 class="font-semibold text-sm">${escapeHtml(f.name)}</h3><div class="n-text-muted text-[10.5px]">${ps.length} páginas</div></div></div><div class="flex gap-1"><button onclick="openCreateFolderModal('${id}')" class="hm-b" title="Editar"><i data-lucide="settings-2" class="w-3.5 h-3.5"></i></button><button onclick="closeAllModals()" class="hm-b">×</button></div></div>
  <div class="space-y-0.5 max-h-72 overflow-y-auto">${ps.map(p=>`<button onclick="closeAllModals();selectPage('${p.id}')" class="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover text-left text-[13px]">${ico(p.icon||'📄',14,p.iconStyle?.color)}<span class="truncate flex-1">${escapeHtml(p.title||'Sem título')}</span><span class="text-[10px] n-text-muted">${p.blocks?.length||0} bl.</span></button>`).join('')||'<div class="n-text-muted py-4 text-center">Pasta vazia.</div>'}</div>
  <button onclick="closeAllModals();createNewPageInFolder('${id}')" class="hm-b hm-p w-full justify-center">+ Nova página</button></div>`);}
const FLD_ICONS=['lucide:folder','lucide:briefcase','lucide:book-open','lucide:lightbulb','lucide:heart','lucide:star','lucide:code','lucide:graduation-cap','lucide:wallet','lucide:plane','lucide:music','lucide:camera','lucide:home','lucide:rocket','lucide:leaf','lucide:flask-conical'],FLD_COLORS=['#60A5FA','#38BDF8','#34D399','#A3E635','#FBBF24','#FB923C','#F43F5E','#F472B6','#C084FC','#94A3B8'];
function fldPreview(){const i=document.getElementById('fld-icon-inp')?.value||'lucide:folder',c=document.getElementById('fld-color-inp')?.value||'#60A5FA',p=document.getElementById('fld-prev');if(p)p.innerHTML=`<span class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style="background:${c}22">${ico(i,20,c)}</span>`;}
function fldIcon(v){document.getElementById('fld-icon-inp').value=v;fldPreview();}
function fldColor(c){document.getElementById('fld-color-inp').value=c;fldPreview();}
{const _se=selectEmoji;selectEmoji=function(v){_se(v);if(activeEmojiTarget?.kind==='folder-input')fldPreview();};}
function openCreateFolderModal(eid=null){const f=eid?(AppState.folders||[]).find(x=>x.id===eid):null;
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex items-center justify-between"><h3 class="font-semibold text-sm">${f?'Editar pasta':'Nova pasta'}</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>
  <div class="flex items-center gap-3"><div id="fld-prev"></div><input id="fld-name-inp" type="text" value="${escapeAttr(f?.name||'')}" placeholder="Nome da pasta" onkeydown="if(event.key==='Enter')saveCustomFolder('${eid||''}')" class="cs-in" style="font-size:13px;padding:8px 10px"></div>
  <input id="fld-icon-inp" type="hidden" value="${escapeAttr(f?.icon||'lucide:folder')}">
  <div><div class="hm-h">Ícone</div><div class="flex flex-wrap gap-1">${FLD_ICONS.map(v=>`<button onclick="fldIcon('${v}')" class="hm-b" style="padding:6px">${ico(v,15,'')}</button>`).join('')}<button onclick="openEmojiPicker(event,'folder-input')" class="hm-b">Mais…</button></div></div>
  <div><div class="hm-h">Cor</div><div class="flex flex-wrap items-center gap-1.5">${FLD_COLORS.map(c=>`<button onclick="fldColor('${c}')" class="ic-sw" style="background:${c};width:20px;height:20px"></button>`).join('')}<input id="fld-color-inp" type="color" value="${f?.color||'#60A5FA'}" oninput="fldPreview()" class="cs-clr"></div></div>
  <div class="flex justify-end gap-1.5 pt-2 border-t n-border"><button onclick="closeAllModals()" class="hm-b">Cancelar</button><button onclick="saveCustomFolder('${eid||''}')" class="hm-b hm-p">Salvar</button></div></div>`);
  fldPreview();setTimeout(()=>document.getElementById('fld-name-inp')?.focus(),30);}


/* ===== MENUS DA BARRA, ESTÚDIO DE EFEITOS, LIXEIRA/CAIXA/MODELOS ===== */
RB_TOOLS.push(...[['fx-chrome','Cromado'],['fx-fire','Fogo'],['fx-rainbow','Arco-íris'],['fx-ice','Gelo'],['fx-retro','Retrô 3D'],['fx-glitch','Glitch'],['fx-pill','Etiqueta'],['fx-ugrad','Linha gradiente'],['fx-shimmer','Brilho animado'],['fx-pulse','Pulsar']].map(([c,l])=>fxT(c.slice(3),c,l)));
const RB_MENUS={'Efeitos':{i:'sparkles',gs:['Efeitos']},'Parágrafo':{i:'align-left',gs:['Alinhar','Espaço','Caixa','Recuo']},'Mais':{i:'ellipsis',gs:['Utilitários']}},RB_SEP='<div class="w-px h-4 bg-white/10 mx-0.5 shrink-0"></div>';
function rbBtn(t,pad,menu){
  if(t.t==='select')return `<select onchange="${t.fn}(this.value)" title="${t.ti}" class="px-1.5 py-1 rounded-md border n-border n-bg-main outline-none text-[11px] cursor-pointer shrink-0">${t.opts.map(o=>`<option value="${o[0]}"${o[0]===t.sel?' selected':''}>${o[1]}</option>`).join('')}</select>`;
  if(t.t==='color')return `<input type="color" value="${t.v}" title="${t.ti}" onchange="${t.fn}" class="cs-clr shrink-0">`;
  return `<button onmousedown="event.preventDefault();${t.fn}" title="${t.ti}" class="${pad} rounded-md n-hover shrink-0 whitespace-nowrap inline-flex items-center gap-1.5${menu?' border n-border':''}">${t.i?`<i data-lucide="${t.i}" class="w-3.5 h-3.5"></i>${menu&&t.g==='Utilitários'?t.ti:''}`:`<span class="${t.cls||''}">${t.l}</span>`}</button>`;}
function renderRibbon(){const el=document.getElementById('formatting-ribbon');if(!el)return;const c=rbCfg(),pad=c.density==='compact'?'px-1.5 py-0.5':'px-2 py-1',inl=['Fonte','Estilo','Cor'];let last='',h='';
  RB_TOOLS.forEach(t=>{if(!inl.includes(t.g)||c.off.includes(t.id))return;if(last&&last!==t.g)h+=RB_SEP;last=t.g;h+=rbBtn(t,pad);});
  h+=RB_SEP+Object.entries(RB_MENUS).map(([k,m])=>`<button data-rbm onmousedown="event.preventDefault()" onclick="rbMenu('${k}',this)" class="${pad} rounded-md n-hover shrink-0 inline-flex items-center gap-1 text-[11px] font-medium"><i data-lucide="${m.i}" class="w-3.5 h-3.5"></i>${k}<i data-lucide="chevron-down" class="w-3 h-3 n-text-muted"></i></button>`).join('');
  el.innerHTML=h+`<button onclick="openRibbonSettings()" title="Personalizar ferramentas" class="ml-auto ${pad} rounded-md n-hover shrink-0"><i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i></button>`;lucide.createIcons();}
function rbMenu(key,btn){let p=document.getElementById('rb-pop');if(!p){p=document.createElement('div');p.id='rb-pop';p.className='hidden fixed z-[60] n-bg-popup n-shadow border n-border-strong rounded-xl p-2.5 w-[310px] max-h-[70vh] overflow-y-auto animate-pop space-y-2.5';document.body.appendChild(p);}
  if(!p.classList.contains('hidden')&&p.dataset.k===key){p.classList.add('hidden');return;}
  const c=rbCfg(),pad='px-2 py-1';
  p.innerHTML=RB_MENUS[key].gs.map(g=>{const ts=RB_TOOLS.filter(t=>t.g===g&&!c.off.includes(t.id));return ts.length?`<div><div class="hm-h" style="margin-bottom:4px">${g}</div><div class="flex flex-wrap gap-1">${ts.map(t=>rbBtn(t,pad,true)).join('')}</div></div>`:'';}).join('')+(key==='Efeitos'?`<button onmousedown="event.preventDefault();openFxStudio()" class="hm-b w-full justify-center n-accent-text">✦ Estúdio de efeitos</button>`:'');
  const r=btn.getBoundingClientRect();p.style.top=r.bottom+6+'px';p.style.left=Math.min(innerWidth-320,Math.max(8,r.left))+'px';p.dataset.k=key;p.classList.remove('hidden');lucide.createIcons();}
document.addEventListener('click',e=>{const p=document.getElementById('rb-pop');if(p&&!p.contains(e.target)&&!e.target.closest('[data-rbm]'))p.classList.add('hidden');});
/* Estúdio de efeitos customizáveis */
const FX={grad:true,c1:'#60a5fa',c2:'#c084fc',ang:90,glow:0,gc:'#60a5fa',sh:false,sx:2,sy:3,sb:4,sc:'#000000',out:0,oc:'#ffffff',mark:false,mh:.45,mc:'#facc15',ls:0};
const FX_CTRL=[['Gradiente','grad','chk'],['Cor 1','c1','clr'],['Cor 2','c2','clr'],['Ângulo','ang','rng',0,360,5],['Brilho','glow','rng',0,30,1],['Cor brilho','gc','clr'],['Sombra','sh','chk'],['Sombra X','sx','rng',-12,12,1],['Sombra Y','sy','rng',-12,12,1],['Desfoque','sb','rng',0,20,1],['Contorno','out','rng',0,4,.5],['Cor contorno','oc','clr'],['Marca-texto','mark','chk'],['Altura marca','mh','rng',.1,1,.05],['Cor marca','mc','clr'],['Letras','ls','rng',-2,12,.5]];
function fxCss(s=FX){let c=s.grad?`background-image:linear-gradient(${s.ang}deg,${s.c1},${s.c2});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;`:`color:${s.c1};`;
  if(s.grad){const f=[...(s.glow?[`drop-shadow(0 0 ${s.glow/2}px ${s.gc})`]:[]),...(s.sh?[`drop-shadow(${s.sx}px ${s.sy}px ${s.sb/2}px ${s.sc}99)`]:[])];if(f.length)c+=`filter:${f.join(' ')};`;}
  else{const t=[...(s.glow?[`0 0 ${s.glow}px ${s.gc}`,`0 0 ${s.glow*2}px ${s.gc}`]:[]),...(s.sh?[`${s.sx}px ${s.sy}px ${s.sb}px ${s.sc}99`]:[])];if(t.length)c+=`text-shadow:${t.join(',')};`;}
  if(s.out)c+=`-webkit-text-stroke:${s.out}px ${s.oc};`;if(s.mark)c+=`box-shadow:inset 0 -${s.mh}em 0 ${s.mc}99;padding:0 .15em;`;if(s.ls)c+=`letter-spacing:${s.ls}px;`;return c;}
const fxCtl=([n,k,t,a,b,st])=>{const v=FX[k];return `<label class="ic-row"><span class="ic-lbl" style="width:68px">${n}</span>${t==='rng'?`<input type="range" min="${a}" max="${b}" step="${st}" value="${v}" oninput="fxSet('${k}',+this.value)" class="ic-rng">`:t==='clr'?`<input type="color" value="${v}" oninput="fxSet('${k}',this.value)" class="cs-clr">`:`<input type="checkbox" ${v?'checked':''} onchange="fxSet('${k}',this.checked)">`}</label>`;};
function fxSet(k,v){FX[k]=v;fxPrev();}
function fxPrev(){const p=document.getElementById('fx-prev');if(p)p.style.cssText=fxCss();}
function fxApply(css){restoreRange();const s=getSelection();if(!s||s.isCollapsed)return showToast('Selecione um trecho de texto primeiro');wrapSelectionWithStyle(css||fxCss());}
function fxSave(){AppState.savedFx=[{id:uid(),css:fxCss()},...(AppState.savedFx||[])].slice(0,20);scheduleSave();fxRenderSaved();showToast('Efeito salvo');}
function fxDel(id){AppState.savedFx=(AppState.savedFx||[]).filter(x=>x.id!==id);scheduleSave();fxRenderSaved();}
function fxRenderSaved(){const e=document.getElementById('fx-saved');if(!e)return;e.innerHTML=(AppState.savedFx||[]).map(x=>`<span class="relative inline-flex"><button onclick="fxApply(AppState.savedFx.find(y=>y.id==='${x.id}').css)" class="hm-b" style="padding:3px 10px"><span style="${x.css.replace(/"/g,'&quot;')}">Aa</span></button><button onclick="fxDel('${x.id}')" class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black/70 text-white text-[10px] leading-4">×</button></span>`).join('')||'<span class="n-text-muted">Nenhum efeito salvo.</span>';}
function fxRandom(){const h=Math.random()*360;Object.assign(FX,{grad:true,c1:h2x(h,85,62),c2:h2x(h+60,85,65),gc:h2x(h,90,60),ang:Math.floor(Math.random()*24)*15,glow:Math.floor(Math.random()*14)});openFxStudio();}
function openFxStudio(){document.getElementById('rb-pop')?.classList.add('hidden');
  openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex items-center justify-between"><h3 class="font-semibold text-sm">Estúdio de efeitos</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>
  <div class="rounded-xl border n-border n-bg-callout py-5 text-center text-2xl font-semibold"><span id="fx-prev">Texto de exemplo</span></div>
  <div class="grid grid-cols-2 gap-x-4 gap-y-1.5">${FX_CTRL.map(fxCtl).join('')}</div>
  <div class="flex flex-wrap gap-1.5"><button onclick="fxApply()" class="hm-b hm-p">Aplicar à seleção</button><button onclick="fxSave()" class="hm-b">Salvar</button><button onclick="fxRandom()" class="hm-b">🎲 Aleatório</button><button onclick="clearSelectionFormatting()" class="hm-b text-rose-400">Limpar seleção</button></div>
  <div><div class="hm-h">Meus efeitos</div><div id="fx-saved" class="flex flex-wrap gap-2"></div></div></div>`,'34rem');fxPrev();fxRenderSaved();}
/* Lixeira, caixa de entrada, modelos */
const mHead=(t,sub,extra='')=>`<div class="flex items-center justify-between"><div><h3 class="font-semibold text-sm">${t}</h3><div class="n-text-muted text-[10.5px]">${sub}</div></div><div class="flex gap-1">${extra}<button onclick="closeAllModals()" class="hm-b">×</button></div></div>`;
function openTrashModal(){const t=Object.values(AppState.pages).filter(p=>p.inTrash&&p.workspaceId===AppState.activeWorkspaceId);
  openCustomModal(`<div class="p-4 text-xs space-y-3">${mHead('Lixeira',t.length+' itens',t.length?'<button onclick="emptyTrash()" class="hm-b text-rose-400">Esvaziar</button>':'')}<div class="space-y-0.5 max-h-72 overflow-y-auto">${t.map(p=>`<div class="flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover text-[13px]">${ico(p.icon||'📄',14,p.iconStyle?.color)}<span class="truncate flex-1">${escapeHtml(p.title||'Sem título')}</span><button onclick="restorePage('${p.id}')" class="hm-b" style="padding:3px 8px">Restaurar</button><button onclick="purgePage('${p.id}')" title="Excluir definitivamente" class="p-1 rounded n-hover text-rose-400">×</button></div>`).join('')||'<div class="n-text-muted py-6 text-center">A lixeira está vazia.</div>'}</div></div>`);}
function purgePage(id){Object.values(AppState.pages).forEach(p=>{if(p.parentId===id)p.parentId=null;});delete AppState.pages[id];renderAll();scheduleSave();openTrashModal();}
function restorePage(id){AppState.pages[id].inTrash=false;renderAll();scheduleSave();openTrashModal();}
function emptyTrash(){Object.values(AppState.pages).filter(p=>p.inTrash&&p.workspaceId===AppState.activeWorkspaceId).forEach(p=>purgePage(p.id));}
function openInboxModal(){const l=AppState.inbox||[];
  openCustomModal(`<div class="p-4 text-xs space-y-3">${mHead('Caixa de entrada',l.length+' avisos',l.length?'<button onclick="AppState.inbox=[];renderSidebarTrees();scheduleSave();openInboxModal()" class="hm-b">Limpar</button>':'')}<div class="space-y-1.5 max-h-72 overflow-y-auto">${l.map((i,k)=>`<div class="flex items-start gap-2 px-2.5 py-2 rounded-lg border n-border"><div class="flex-1 min-w-0"><div class="font-medium text-[13px]">${escapeHtml(i.title)}</div><div class="n-text-sec mt-0.5">${escapeHtml(i.text)}</div></div><button onclick="AppState.inbox.splice(${k},1);renderSidebarTrees();scheduleSave();openInboxModal()" class="p-1 rounded n-hover n-text-muted">×</button></div>`).join('')||'<div class="n-text-muted py-6 text-center">Nada por aqui.</div>'}</div></div>`);}
function openTemplatesModal(){const cv=t=>t.cover&&typeof t.cover==='object'?t.cover.css:t.cover;
  openCustomModal(`<div class="p-4 text-xs space-y-3">${mHead('Modelos',TEMPLATES_CATALOG.length+' disponíveis')}<div class="grid grid-cols-2 gap-2">${TEMPLATES_CATALOG.map(t=>`<button onclick="useTemplate('${t.id}')" class="text-left rounded-xl border n-border overflow-hidden n-hover"><div class="h-10" style="background:${cv(t)||'var(--bg-callout)'}"></div><div class="p-2.5 flex items-center gap-2">${ico(t.icon||'📄',15,'')}<span class="font-medium text-[13px] truncate">${escapeHtml(t.name)}</span></div></button>`).join('')}</div></div>`,'36rem');}
function useTemplate(tid){const t=TEMPLATES_CATALOG.find(x=>x.id===tid);if(!t)return;const p=createNewPage(null,true),css=t.cover&&typeof t.cover==='object'?t.cover.css:t.cover;p.title=t.name;p.icon=t.icon;if(t.iconStyle)p.iconStyle=t.iconStyle;p.cover=css?{css,position:50}:null;p.blocks=t.buildBlocks();closeAllModals();AppState.activePageId=p.id;AppState.viewMode='page';renderAll();scheduleSave();}
/* ===== v4: FONTES (favoritas, gerenciador), FERRAMENTAS DE TEXTO E MENUS ===== */
(function(){
var $=function(i){return document.getElementById(i)};
var CAT={sans:'sans-serif',serif:'serif',mono:'monospace',script:'cursive',display:'fantasy'};
var CATN={sans:'Sem serifa',serif:'Serifada',mono:'Monoespaçada',script:'Manuscrita',display:'Display'};
var SRC={app:'App',sys:'Sistema',file:'Arquivo',google:'Google',generic:'Genérica'};
function mk(k,s){return s.split('|').map(function(n){return {name:n,cat:k,kind:'sys'}})}
function gen(n,c,css){return {name:n,cat:c,kind:'generic',css:css}}
var BUILT=[['Inter','sans'],['Plus Jakarta Sans','sans'],['Atkinson Hyperlegible','sans'],['Merriweather','serif'],['Playfair Display','display'],['JetBrains Mono','mono'],['Caveat','script']].map(function(a){return {name:a[0],cat:a[1],kind:'app'}}).concat(
 mk('sans','Arial|Helvetica|Helvetica Neue|Verdana|Tahoma|Trebuchet MS|Segoe UI|Calibri|Candara|Century Gothic|Gill Sans|Futura|Avenir|Avenir Next|Optima|Lucida Grande|Geneva|Arial Narrow|Franklin Gothic Medium|Roboto|Open Sans|Ubuntu|Noto Sans|Cantarell'),
 mk('serif','Times New Roman|Times|Georgia|Palatino|Palatino Linotype|Book Antiqua|Garamond|Baskerville|Didot|Hoefler Text|Cambria|Constantia|Bodoni 72|Rockwell|Charter|Iowan Old Style|New York'),
 mk('mono','Courier New|Courier|Menlo|Monaco|Consolas|Lucida Console|SF Mono|Andale Mono|Cascadia Code'),
 mk('script','Brush Script MT|Snell Roundhand|Bradley Hand|Segoe Script|Segoe Print|Apple Chancery|Zapfino|Noteworthy|Marker Felt|Chalkduster|Comic Sans MS|Lucida Handwriting'),
 mk('display','Impact|Arial Black|Copperplate|Papyrus|Big Caslon|American Typewriter|Luminari|Herculanum|Trattatello'),
 [gen('Sistema (San Francisco)','sans','-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif'),gen('ui-sans-serif','sans','ui-sans-serif,system-ui,sans-serif'),gen('ui-serif','serif','ui-serif,Georgia,serif'),gen('ui-monospace','mono','ui-monospace,Menlo,monospace'),gen('ui-rounded','sans','ui-rounded,"SF Pro Rounded",sans-serif'),gen('serif','serif','serif'),gen('sans-serif','sans','sans-serif'),gen('monospace','mono','monospace'),gen('cursive','script','cursive'),gen('fantasy','display','fantasy')]);
function FN(){var f=AppState.fonts=AppState.fonts||{};f.custom=f.custom||[];f.favs=f.favs||[];f.hidden=f.hidden||[];return f}
function allFonts(){var F=FN(),cn=F.custom.map(function(x){return x.name});return BUILT.filter(function(b){return F.hidden.indexOf(b.name)<0&&cn.indexOf(b.name)<0}).concat(F.custom)}
function findF(n){var a=allFonts().concat(BUILT);for(var i=0;i<a.length;i++)if(a[i].name===n)return a[i];return null}
window.fontStack=function(n){var f=findF(n);return f&&f.css?f.css:"'"+n+"',"+CAT[(f&&f.cat)||'sans']};
var cl=function(s){return String(s||'').replace(/["'\\<>&`$]/g,'').trim().slice(0,60)};
var _cv=document.createElement('canvas').getContext('2d'),_ok={};
function fontOk(n){if(n in _ok)return _ok[n];var r=false;['monospace','serif','sans-serif'].forEach(function(b){_cv.font='72px '+b;var w=_cv.measureText('mmmmmmlliWW@').width;_cv.font="72px '"+n+"',"+b;if(_cv.measureText('mmmmmmlliWW@').width!==w)r=true});return _ok[n]=r}
window.loadUserFonts=function(){var F=FN(),css='';F.custom.forEach(function(f){if(f.kind==='file'&&f.data)css+="@font-face{font-family:'"+f.name+"';src:url(\""+f.data+"\");font-display:swap}";
 if(f.kind==='google'){var id='gf-'+f.name.replace(/\W/g,'_');if(!$(id)){var l=document.createElement('link');l.id=id;l.rel='stylesheet';l.href='https://fonts.googleapis.com/css2?family='+encodeURIComponent(f.name).replace(/%20/g,'+')+':ital,wght@0,400;0,700;1,400&display=swap';document.head.appendChild(l)}}});
 var s=$('usr-ff');if(!s){s=document.createElement('style');s.id='usr-ff';document.head.appendChild(s)}s.textContent=css};
function refresh(){if($('fp-list'))fpList();if($('fm-list'))fmList()}
window.favFont=function(n){var F=FN(),i=F.favs.indexOf(n);if(i<0)F.favs.push(n);else F.favs.splice(i,1);scheduleSave();refresh()};
window.applyFont=function(n){restoreRange();var s=getSelection(),st=fontStack(n);
 if(s&&!s.isCollapsed&&s.toString().trim())wrapSelectionWithStyle('font-family:'+st+';');
 else{var bid=getTargetBlockForFormatting();if(!bid)return showToast('Clique em um texto ou selecione um trecho');var b=getCurrentPage().blocks.find(function(x){return x.id===bid});if(b){b.fontFamily=n;renderBlocks()}}
 var F=FN();F.recent=[n].concat((F.recent||[]).filter(function(x){return x!==n})).slice(0,6);scheduleSave();var p=$('fp-pop');if(p)p.classList.add('hidden')};
/* seletor de fontes da barra */
function prow(f){var fav=FN().favs.indexOf(f.name)>=0;return '<div onmousedown="event.preventDefault()" onclick="applyFont(\''+f.name+'\')" class="flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover cursor-pointer text-[14px]"><button onmousedown="event.preventDefault()" onclick="event.stopPropagation();favFont(\''+f.name+'\')" class="text-base leading-none" style="color:'+(fav?'#facc15':'var(--text-muted)')+'">'+(fav?'★':'☆')+'</button><span class="flex-1 truncate" style="font-family:'+escapeAttr(fontStack(f.name))+'">'+f.name+'</span></div>'}
window.fpList=function(){var q=($('fp-q')&&$('fp-q').value||'').toLowerCase(),F=FN(),a=allFonts().filter(function(f){return !q||f.name.toLowerCase().indexOf(q)>=0});
 var sec=function(t,l){return l.length?'<div class="hm-h px-2 pt-2">'+t+'</div>'+l.map(prow).join(''):''};
 var h=sec('★ Favoritas',a.filter(function(f){return F.favs.indexOf(f.name)>=0}));
 if(!q)h+=sec('Recentes',(F.recent||[]).map(findF).filter(Boolean));
 h+=Object.keys(CATN).map(function(k){return sec(CATN[k],a.filter(function(f){return f.cat===k&&F.favs.indexOf(f.name)<0}))}).join('');
 $('fp-list').innerHTML=h||'<div class="n-text-muted p-4 text-center">Nada encontrado.</div>'};
window.openFontPicker=function(btn){var p=$('fp-pop');if(!p){p=document.createElement('div');p.id='fp-pop';p.className='hidden fixed z-[70] n-bg-popup n-shadow border n-border-strong rounded-xl w-[300px] flex flex-col';p.style.maxHeight='70vh';document.body.appendChild(p)}
 if(!p.classList.contains('hidden')){p.classList.add('hidden');return}
 btn.setAttribute('data-fpbtn','1');
 p.innerHTML='<div class="p-2 border-b n-border"><input id="fp-q" oninput="fpList()" placeholder="Buscar fonte…" class="cs-in w-full"></div><div id="fp-list" class="overflow-y-auto p-1 flex-1"></div><div class="p-2 border-t n-border"><button onmousedown="event.preventDefault()" onclick="openFontManager()" class="hm-b w-full justify-center">Gerenciar fontes…</button></div>';
 var r=btn.getBoundingClientRect();p.style.top=r.bottom+6+'px';p.style.left=Math.min(innerWidth-310,Math.max(8,r.left))+'px';p.classList.remove('hidden');fpList()};
document.addEventListener('click',function(e){var p=$('fp-pop');if(p&&!p.classList.contains('hidden')&&!p.contains(e.target)&&!e.target.closest('[data-fpbtn]'))p.classList.add('hidden')});
/* gerenciador de fontes (configurações) */
window.fmQ=function(v){window.FMQ=v;fmList()};window.fmS=function(v){window.FMS=v;fmList()};
function catSel(id,v){return '<select id="'+id+'" class="cs-in">'+Object.keys(CATN).map(function(k){return '<option value="'+k+'"'+(k===v?' selected':'')+'>'+CATN[k]+'</option>'}).join('')+'</select>'}
window.openFontManager=function(){var x=$('fp-pop');if(x)x.classList.add('hidden');
 openCustomModal('<div class="p-4 text-xs space-y-3 max-h-[88vh] overflow-y-auto"><div class="flex items-center justify-between"><div><h3 class="font-semibold text-sm">Fontes</h3><div class="n-text-muted text-[10.5px]">Tudo fica salvo localmente neste aparelho</div></div><button onclick="closeAllModals()" class="hm-b">×</button></div>'
 +'<div class="rounded-xl border n-border n-bg-card p-3 space-y-2"><div class="hm-h">Adicionar fonte</div><div class="flex gap-1.5"><input id="fm-name" placeholder="Nome (ex.: Helvetica Neue)" class="cs-in flex-1">'+catSel('fm-cat','sans')+'</div><div class="flex flex-wrap gap-1.5"><button onclick="fmAdd(\'sys\')" class="hm-b hm-p">Fonte do sistema</button><button onclick="fmAdd(\'google\')" class="hm-b">Google Fonts</button><label class="hm-b cursor-pointer">Enviar arquivo<input type="file" accept=".ttf,.otf,.woff,.woff2" class="hidden" onchange="fmFile(this)"></label></div><div class="n-text-muted text-[10.5px]">Sistema: fonte já instalada no aparelho. Google: precisa de internet na 1ª vez. Arquivo: .ttf .otf .woff .woff2 (até 6 MB) guardado no app.</div></div>'
 +'<div class="flex gap-1.5"><input oninput="fmQ(this.value)" placeholder="Buscar…" class="cs-in flex-1" value="'+escapeAttr(window.FMQ||'')+'"><input oninput="fmS(this.value)" placeholder="Texto de exemplo" class="cs-in flex-1" value="'+escapeAttr(window.FMS||'')+'"></div><div id="fm-list" class="space-y-1"></div>'
 +'<div class="flex flex-wrap gap-1.5 pt-2 border-t n-border"><button onclick="fmReset()" class="hm-b">Restaurar fontes removidas</button></div></div>','38rem');fmList()};
window.fmList=function(){var F=FN(),q=(window.FMQ||'').toLowerCase(),s=escapeHtml(window.FMS||'Aa Bb Cc 123 — O rato roeu a roupa'),a=allFonts().filter(function(f){return !q||f.name.toLowerCase().indexOf(q)>=0});
 a.sort(function(x,y){return (F.favs.indexOf(y.name)>=0)-(F.favs.indexOf(x.name)>=0)||x.name.localeCompare(y.name)});
 var e=$('fm-list');if(e)e.innerHTML=a.map(function(f){var n=f.name,fav=F.favs.indexOf(n)>=0,ok=f.kind!=='sys'||fontOk(n);
 return '<div class="flex items-center gap-2 px-2 py-1.5 rounded-lg border n-border"><button onclick="favFont(\''+n+'\')" title="Favoritar" class="text-lg leading-none" style="color:'+(fav?'#facc15':'var(--text-muted)')+'">'+(fav?'★':'☆')+'</button><div class="flex-1 min-w-0"><div class="text-[10.5px] n-text-muted truncate">'+n+' · '+CATN[f.cat]+' · '+SRC[f.kind]+(ok?'':' · não instalada neste aparelho')+'</div><div class="truncate text-[16px]" style="font-family:'+escapeAttr(fontStack(n))+'">'+s+'</div></div><button onclick="fmEdit(\''+n+'\')" class="hm-b" style="padding:3px 8px">Editar</button><button onclick="fmDel(\''+n+'\')" title="Apagar" class="p-1 rounded n-hover text-rose-400">🗑</button></div>'}).join('')||'<div class="n-text-muted text-center py-6">Nenhuma fonte.</div>'};
function fmPush(f){var F=FN();if(allFonts().some(function(x){return x.name.toLowerCase()===f.name.toLowerCase()}))return showToast('Essa fonte já está na lista');f.id=uid();F.custom.push(f);loadUserFonts();scheduleSave();fmList();showToast('Fonte adicionada')}
window.fmAdd=function(kind){var n=cl($('fm-name').value);if(!n)return showToast('Digite o nome da fonte');fmPush({name:n,cat:$('fm-cat').value,kind:kind});$('fm-name').value=''};
window.fmFile=function(inp){var f=inp.files[0];if(!f)return;if(f.size>6e6)return showToast('Arquivo maior que 6 MB');var r=new FileReader();r.onload=function(){fmPush({name:cl($('fm-name').value||f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ')),cat:$('fm-cat').value,kind:'file',data:r.result});inp.value=''};r.readAsDataURL(f)};
window.fmDel=function(n){if(!confirm('Apagar a fonte "'+n+'"?'))return;var F=FN(),i=F.custom.findIndex(function(x){return x.name===n});if(i>=0)F.custom.splice(i,1);else F.hidden.push(n);F.favs=F.favs.filter(function(x){return x!==n});loadUserFonts();scheduleSave();fmList()};
window.fmReset=function(){FN().hidden=[];scheduleSave();fmList();showToast('Fontes restauradas')};
window.fmEdit=function(n){var f=findF(n);if(!f)return;openCustomModal('<div class="p-4 text-xs space-y-3"><h3 class="font-semibold text-sm">Editar fonte</h3><label class="block"><div class="hm-h">Nome (família)</div><input id="fe-n" class="cs-in w-full" value="'+escapeAttr(f.name)+'"></label><label class="block"><div class="hm-h">Categoria (fonte reserva)</div>'+catSel('fe-c',f.cat)+'</label><label class="block"><div class="hm-h">Pilha CSS (opcional)</div><input id="fe-s" class="cs-in w-full" placeholder="\'Minha Fonte\', Georgia, serif" value="'+escapeAttr(f.css||'')+'"></label><div class="flex justify-end gap-1.5 pt-2 border-t n-border"><button onclick="openFontManager()" class="hm-b">Cancelar</button><button onclick="fmSave(\''+n+'\')" class="hm-b hm-p">Salvar</button></div></div>')};
window.fmSave=function(old){var F=FN(),f=findF(old),nn=cl($('fe-n').value);if(!f||!nn)return;var g={name:nn,cat:$('fe-c').value,kind:f.kind==='app'?'sys':f.kind,css:$('fe-s').value.trim()||undefined,data:f.data,id:f.id||uid()},i=F.custom.findIndex(function(x){return x.name===old});
 if(i>=0)F.custom[i]=g;else{F.hidden.push(old);F.custom.push(g)}F.favs=F.favs.map(function(x){return x===old?nn:x});loadUserFonts();scheduleSave();openFontManager()};
/* ===== ferramentas de texto ===== */
var na=function(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'')},W=function(s){return na(s).replace(/([a-z])([A-Z])/g,'$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean)};
var L=function(f){return function(s){return s.split('\n').map(f).join('\n')}};
var UN=function(u,l,d){return function(s){return Array.from(s).map(function(c){var k=c.charCodeAt(0);return k>=65&&k<=90?String.fromCodePoint(u+k-65):k>=97&&k<=122?String.fromCodePoint(l+k-97):d&&k>=48&&k<=57?String.fromCodePoint(d+k-48):c}).join('')}};
var MP=function(a,b,r){return function(s){var o=Array.from(s.toLowerCase()).map(function(c){var i=a.indexOf(c);return i<0?c:b[i]});return (r?o.reverse():o).join('')}};
var AZ='abcdefghijklmnopqrstuvwxyz',cap=function(w){return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()},cmb=function(m){return function(s){return Array.from(s).map(function(c){return c==='\n'?c:c+m}).join('')}};
var TX={inv:function(s){return Array.from(s).reverse().join('')},sent:function(s){return s.toLowerCase().replace(/(^\s*|[.!?]\s+)([a-zà-ÿ])/g,function(m,a,b){return a+b.toUpperCase()})},
alt:function(s){var i=0;return Array.from(s).map(function(c){return /[a-zà-ÿ]/i.test(c)?(i++%2?c.toUpperCase():c.toLowerCase()):c}).join('')},
camel:function(s){return W(s).map(function(w,i){return i?cap(w):w.toLowerCase()}).join('')},pascal:function(s){return W(s).map(cap).join('')},
snake:function(s){return W(s).join('_').toLowerCase()},kebab:function(s){return W(s).join('-').toLowerCase()},cnst:function(s){return W(s).join('_').toUpperCase()},noacc:na,
rot:function(s){return s.replace(/[a-zA-Z]/g,function(c){return String.fromCharCode((c<='Z'?90:122)>=(c=c.charCodeAt(0)+13)?c:c-26)})},
b64e:function(s){return btoa(unescape(encodeURIComponent(s)))},b64d:function(s){try{return decodeURIComponent(escape(atob(s.trim())))}catch(e){return s}},urle:encodeURIComponent,urld:function(s){try{return decodeURIComponent(s)}catch(e){return s}},
asc:function(s){return s.split('\n').sort(function(a,b){return a.localeCompare(b,'pt-BR')}).join('\n')},desc:function(s){return s.split('\n').sort(function(a,b){return b.localeCompare(a,'pt-BR')}).join('\n')},
uniq:function(s){return s.split('\n').filter(function(l,i,a){return a.indexOf(l)===i}).join('\n')},rev:function(s){return s.split('\n').reverse().join('\n')},shuf:function(s){var a=s.split('\n'),i,j,t;for(i=a.length-1;i>0;i--){j=Math.floor(Math.random()*(i+1));t=a[i];a[i]=a[j];a[j]=t}return a.join('\n')},
num:L(function(l,i){return (i+1)+'. '+l}),bul:L(function(l){return l.trim()?'• '+l:l}),chk:L(function(l){return l.trim()?'☐ '+l:l}),quo:L(function(l){return '> '+l}),ind:L(function(l){return '    '+l}),outd:L(function(l){return l.replace(/^( {1,4}|\t)/,'')}),trimL:L(function(l){return l.trim()}),
join:function(s){return s.replace(/\s*\n\s*/g,' ')},sentl:function(s){return s.replace(/([.!?])\s+/g,'$1\n')},noempty:function(s){return s.split('\n').filter(function(l){return l.trim()}).join('\n')},
sp:function(s){return s.replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').trim()},sq:function(s){return s.replace(/(^|[\s(\[{])"/g,'$1“').replace(/"/g,'”').replace(/(^|[\s(\[{])'/g,'$1‘').replace(/'/g,'’')},
rq:function(s){return s.replace(/[“”«»]/g,'"').replace(/[‘’]/g,"'")},ell:function(s){return s.replace(/\.{3}/g,'…')},dash:function(s){return s.replace(/ - /g,' — ').replace(/--/g,'—')},
noemo:function(s){return s.replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu,'')},nourl:function(s){return s.replace(/https?:\/\/\S+/g,'')},nonum:function(s){return s.replace(/\d+/g,'')},
ub:UN(0x1D5D4,0x1D5EE,0x1D7EC),ui:UN(0x1D608,0x1D622),ubi:UN(0x1D63C,0x1D656,0x1D7EC),usc:UN(0x1D4D0,0x1D4EA),ufr:UN(0x1D56C,0x1D586),umo:UN(0x1D670,0x1D68A,0x1D7F6),uci:UN(0x24B6,0x24D0),ufw:UN(0xFF21,0xFF41,0xFF10),
usm:MP(AZ,'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ'),ufl:MP(AZ,'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz',1),ust:cmb('\u0336'),uun:cmb('\u0332')};
function selT(){restoreRange();var s=getSelection();return s&&!s.isCollapsed?s.toString():''}
function put(t){document.execCommand('insertText',false,t);syncFocusedBlockFromDOM()}
var NEED='Selecione um trecho de texto primeiro';
window.txOp=function(k){var t=selT();if(!t)return showToast(NEED);var r=TX[k](t);if(r===t)return showToast('Nada para alterar');put(r)};
window.txWrap=function(a,b){var t=selT();if(!t)return showToast(NEED);put(a+t+b)};
var NOW=function(o){return new Date().toLocaleString('pt-BR',o)};
var INS={date:function(){return NOW({weekday:'long',day:'numeric',month:'long',year:'numeric'})},short:function(){return new Date().toLocaleDateString('pt-BR')},time:function(){return new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})},dt:function(){return NOW()},iso:function(){return new Date().toISOString().slice(0,10)},hr:function(){return '────────────────'},
lorem:function(){return 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.'},uuid:function(){return window.crypto&&crypto.randomUUID?crypto.randomUUID():uid()+uid()},chk:function(){return '☐ '},arrow:function(){return ' → '}};
window.txIns=function(k){restoreRange();put(INS[k]())};
function pageTxt(){var p=getCurrentPage();return p?[p.title||''].concat((p.blocks||[]).map(function(b){return stripHtml(b.text||b.title||'')})).join('\n'):''}
window.txStats=function(){var t=selT(),o=t?'Seleção':'Página';if(!t)t=pageTxt();var w=(t.trim().match(/\S+/g)||[]).length;showToast(o+': '+w+' palavras · '+t.length+' caracteres · '+(t.trim()?t.trim().split(/\n+/).length:0)+' linhas · '+Math.max(1,Math.round(w/200))+' min de leitura')};
window.txSpeak=function(){if(!window.speechSynthesis)return showToast('Leitura em voz alta indisponível');var u=new SpeechSynthesisUtterance(selT()||pageTxt());u.lang='pt-BR';speechSynthesis.cancel();speechSynthesis.speak(u)};
function md(n){if(n.nodeType===3)return n.nodeValue;var c=Array.from(n.childNodes).map(md).join(''),t=n.tagName;return /^(B|STRONG)$/.test(t)?'**'+c+'**':/^(I|EM)$/.test(t)?'*'+c+'*':/^(S|STRIKE|DEL)$/.test(t)?'~~'+c+'~~':t==='CODE'?'`'+c+'`':t==='A'?'['+c+']('+(n.getAttribute('href')||'')+')':t==='BR'?'\n':/^(DIV|P|LI)$/.test(t)?c+'\n':c}
function copyTxt(t){if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(t).then(function(){showToast('Copiado')},function(){showToast('Não foi possível copiar')});var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();document.execCommand('copy');a.remove();showToast('Copiado')}
window.txCopy=function(m){var t=selT();if(!t)return showToast(NEED);if(m){var d=document.createElement('div');d.appendChild(getSelection().getRangeAt(0).cloneContents());t=md(d).trim()}copyTxt(t)};
window.txPaste=function(){if(!navigator.clipboard||!navigator.clipboard.readText)return showToast('Use Ctrl+Shift+V para colar sem formatação');navigator.clipboard.readText().then(function(t){restoreRange();put(t)},function(){showToast('Permita o acesso à área de transferência')})};
/* localizar e substituir */
function frO(){return {f:$('fr-f').value,r:$('fr-r').value,c:$('fr-c').checked,w:$('fr-w').checked,x:$('fr-x').checked}}
function frRe(o){if(!o.f)return null;var s=o.x?o.f:o.f.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(o.w)s='\\b'+s+'\\b';try{return new RegExp(s,o.c?'g':'gi')}catch(e){showToast('Expressão inválida');return null}}
function frWalk(fn){var p=getCurrentPage(),n=0;(p.blocks||[]).forEach(function(b){if(typeof b.text!=='string'||!b.text)return;var d=document.createElement('div');d.innerHTML=b.text;var w=document.createTreeWalker(d,4),ns=[],ch=false;while(w.nextNode())ns.push(w.currentNode);ns.forEach(function(t){var r=fn(t.nodeValue);if(r!==t.nodeValue){t.nodeValue=r;ch=true}});if(ch)b.text=d.innerHTML});return n}
window.frGo=function(rep){var o=frO(),re=frRe(o);if(!re)return;syncFocusedBlockFromDOM();var n=0;frWalk(function(v){var m=v.match(re);if(m)n+=m.length;return rep&&m?v.replace(re,o.r):v});
 $('fr-o').textContent=rep?n+' substituição(ões) feita(s)':n+' ocorrência(s) nesta página';if(rep&&n){renderBlocks();scheduleSave()}};
window.openFindReplace=function(){openCustomModal('<div class="p-4 text-xs space-y-3"><div class="flex items-center justify-between"><h3 class="font-semibold text-sm">Localizar e substituir</h3><button onclick="closeAllModals()" class="hm-b">×</button></div><input id="fr-f" class="cs-in w-full" placeholder="Localizar"><input id="fr-r" class="cs-in w-full" placeholder="Substituir por"><div class="flex flex-wrap gap-3"><label><input id="fr-c" type="checkbox"> Maiúsc./minúsc.</label><label><input id="fr-w" type="checkbox"> Palavra inteira</label><label><input id="fr-x" type="checkbox"> Regex</label></div><div id="fr-o" class="n-text-muted min-h-[1em]"></div><div class="flex gap-1.5"><button onclick="frGo(0)" class="hm-b">Contar</button><button onclick="frGo(1)" class="hm-b hm-p">Substituir tudo</button></div></div>');setTimeout(function(){$('fr-f').focus()},30)};
/* paleta de símbolos */
var SYM={'Setas':'←→↑↓↔↕↖↗↘↙⇐⇒⇑⇓⇔↩↪↺↻➜➔➤➥','Matemática':'±×÷≠≈≤≥∞√∑∏∫∂∆∇∈∉∪∩⊂⊃∀∃¬∴∵°‰µ','Gregas':'αβγδεζηθικλμνξοπρστυφχψωΩΔΣΠΦΨΘΛ','Moedas':'$€£¥¢₹₽₩₪₺₿฿₫₴','Marcas':'✓✔✗✘★☆♥♡♦♣♠●○■□▲△▼▽◆◇✦✧☑☒','Pontuação':'§¶†‡•…–—‹›«»“”‘’¿¡№©®™','Frações':'½⅓⅔¼¾⅕⅖⅗⅘⅙⅛⅜⅝⅞','Sobrescritos':'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋','Linhas':'─│┌┐└┘├┤┬┴┼═║╔╗╚╝█▓▒░','Diversos':'♪♫☀☁☂☃☎✉✂✎✈⚑⚙⚠⚡☕♻☮☯'};
var symR=null;
window.openSymbols=function(){var s=getSelection();symR=s.rangeCount?s.getRangeAt(0).cloneRange():null;openCustomModal('<div class="p-4 text-xs space-y-3 max-h-[85vh] overflow-y-auto"><div class="flex items-center justify-between"><h3 class="font-semibold text-sm">Símbolos</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>'+Object.keys(SYM).map(function(k){return '<div><div class="hm-h">'+k+'</div><div class="flex flex-wrap gap-1">'+Array.from(SYM[k]).map(function(c){return '<button onmousedown="event.preventDefault()" onclick="symIns(\''+c+'\')" class="hm-b" style="padding:4px 8px;font-size:15px">'+c+'</button>'}).join('')+'</div></div>'}).join('')+'</div>')};
window.symIns=function(c){if(symR){var s=getSelection();s.removeAllRanges();s.addRange(symR)}put(c);var s2=getSelection();if(s2.rangeCount)symR=s2.getRangeAt(0).cloneRange();showToast('Inserido: '+c)};
/* estilos extras (efeitos) */
var st=document.createElement('style');st.textContent='.fx-long{text-shadow:1px 1px 0 #0003,2px 2px 0 #0003,3px 3px 0 #0003,4px 4px 0 #0003,5px 5px 0 #0003,6px 6px 0 #0002}.fx-emboss{text-shadow:1px 1px 1px rgba(255,255,255,.55),-1px -1px 1px rgba(0,0,0,.45)}.fx-3d{text-shadow:0 1px 0 #ccc,0 2px 0 #c9c9c9,0 3px 0 #bbb,0 4px 0 #b9b9b9,0 5px 0 #aaa,0 6px 6px rgba(0,0,0,.35)}.fx-box{border:1.5px solid currentColor;padding:0 .35em;border-radius:.3em}.fx-over{text-decoration:overline}.fx-strike2{text-decoration:line-through double}.fx-thick{text-decoration:underline;text-decoration-thickness:.14em;text-underline-offset:.15em;text-decoration-color:var(--accent-color)}.fx-dash{text-decoration:underline dashed;text-underline-offset:.2em}.fx-flip{display:inline-block;transform:scaleX(-1)}.fx-tilt{display:inline-block;transform:rotate(-4deg)}.fx-blur{filter:blur(1.2px)}.fx-ghost{opacity:.35}.fx-neg{background:var(--text-primary);color:var(--bg-main);padding:0 .3em;border-radius:.2em}.fx-stamp{border:2px solid #f43f5e;color:#f43f5e;padding:0 .4em;transform:rotate(-3deg);display:inline-block;text-transform:uppercase;letter-spacing:.1em;font-weight:700;border-radius:.2em}.fx-glass{background:rgba(127,127,127,.18);padding:0 .35em;border-radius:.4em;border:1px solid rgba(127,127,127,.3)}.fx-rtl{direction:rtl;unicode-bidi:bidi-override;display:inline-block}.fx-sc{font-variant:small-caps}';document.head.appendChild(st);
[['long','Sombra longa'],['emboss','Relevo'],['3d','3D'],['box','Caixa'],['over','Sobrelinha'],['strike2','Tachado duplo'],['thick','Sublinhado grosso'],['dash','Tracejado'],['flip','Espelhado'],['tilt','Inclinado'],['blur','Desfocado'],['ghost','Fantasma'],['neg','Negativo'],['stamp','Carimbo'],['glass','Vidro'],['rtl','Invertido (RTL)'],['sc','Versaletes']].forEach(function(a){RB_TOOLS.push(fxT(a[0],'fx-'+a[0],a[1]))});
/* registro de ferramentas e menus */
var G={Transformar:[['inv','Inverter texto'],['sent','Frase normal'],['alt','aLtErNaDo'],['camel','camelCase'],['pascal','PascalCase'],['snake','snake_case'],['kebab','kebab-case / slug'],['cnst','CONSTANT_CASE'],['noacc','Sem acentos'],['rot','ROT13'],['b64e','Base64 ➜'],['b64d','Base64 ⟵'],['urle','URL codificar'],['urld','URL decodificar']],
Linhas:[['asc','Ordenar A→Z'],['desc','Ordenar Z→A'],['uniq','Remover duplicadas'],['rev','Inverter linhas'],['shuf','Embaralhar linhas'],['num','Numerar 1. 2. 3.'],['bul','Marcadores •'],['chk','Caixas ☐'],['quo','Citação >'],['ind','Recuar'],['outd','Desrecuar'],['trimL','Aparar linhas'],['join','Juntar linhas'],['sentl','Uma frase por linha'],['noempty','Remover linhas vazias']],
Limpar:[['sp','Espaços extras'],['sq','Aspas inteligentes'],['rq','Aspas retas'],['ell','Reticências …'],['dash','Travessão —'],['noemo','Remover emojis'],['nourl','Remover links'],['nonum','Remover números']],
Unicode:[['ub','𝗡𝗲𝗴𝗿𝗶𝘁𝗼'],['ui','𝘐𝘵𝘢́𝘭𝘪𝘤𝘰'],['ubi','𝙉𝙚𝙜𝙧𝙞𝙩𝙤 𝙞𝙩𝙖́𝙡𝙞𝙘𝙤'],['usc','𝓔𝓼𝓬𝓻𝓲𝓽𝓪'],['ufr','𝕱𝖗𝖆𝖐𝖙𝖚𝖗'],['umo','𝙼𝚘𝚗𝚘'],['uci','Ⓒⓘⓡⓒⓤⓛⓐⓓⓞ'],['ufw','Ｌａｒｇｏ'],['usm','ꜱᴍᴀʟʟ ᴄᴀᴘꜱ'],['ufl','pǝɹʇsǝʌuᴉ'],['ust','T̶a̶c̶h̶a̶d̶o̶'],['uun','S̲u̲b̲l̲i̲n̲h̲a̲d̲o̲']]};
Object.keys(G).forEach(function(g){G[g].forEach(function(a){RB_TOOLS.push({id:'tx-'+a[0],g:g,ti:a[1],fn:"txOp('"+a[0]+"')",lab:1})})});
var more=[['Envolver','“ ”','“','”'],['Envolver','( )','(',')'],['Envolver','[ ]','[',']'],['Envolver','{ }','{','}'],['Envolver','« »','«','»'],['Envolver','‘ ’','‘','’'],['Envolver','**negrito**','**','**'],['Envolver','==marca==','==','==']];
more.forEach(function(a,i){RB_TOOLS.push({id:'wr-'+i,g:a[0],ti:a[1],fn:"txWrap('"+a[2]+"','"+a[3]+"')",lab:1})});
[['date','Data por extenso','calendar'],['short','Data curta','calendar'],['time','Hora','clock'],['dt','Data e hora','calendar'],['iso','Data ISO','hash'],['hr','Divisória','minus'],['lorem','Texto de exemplo','pilcrow'],['uuid','ID único','hash'],['chk','Caixa ☐','list'],['arrow','Seta →','type']].forEach(function(a){RB_TOOLS.push({id:'in-'+a[0],g:'Inserir',ti:a[1],i:a[2],fn:"txIns('"+a[0]+"')",lab:1})});
RB_TOOLS.push({id:'sym',g:'Inserir',ti:'Símbolos…',i:'sigma',fn:'openSymbols()',lab:1});
[['find','Localizar e substituir','replace','openFindReplace()'],['stats','Estatísticas','hash','txStats()'],['say','Ler em voz alta','volume-2','txSpeak()'],['stop','Parar leitura','volume-x','speechSynthesis.cancel()'],['cpt','Copiar texto simples','copy','txCopy(0)'],['cmd','Copiar como Markdown','clipboard','txCopy(1)'],['pst','Colar sem formatação','clipboard-paste','txPaste()'],['und','Desfazer','undo-2',"document.execCommand('undo')"],['red','Refazer','redo-2',"document.execCommand('redo')"],['all','Selecionar tudo','scan-text',"document.execCommand('selectAll')"]].forEach(function(a){RB_TOOLS.push({id:'rv-'+a[0],g:'Revisar',ti:a[1],i:a[2],fn:a[3],lab:1})});
RB_TOOLS.push({id:'fonts-mgr',g:'Utilitários',i:'type',ti:'Gerenciar fontes',fn:'openFontManager()'});
var fo=RB_TOOLS.filter(function(t){return t.id==='font'})[0];if(fo){delete fo.opts;delete fo.t;fo.ti='Fonte';fo.l='Fonte ▾';fo.fn='openFontPicker(this)'}
var mais=RB_MENUS['Mais'];delete RB_MENUS['Mais'];
RB_MENUS['Texto']={i:'case-sensitive',gs:['Transformar','Limpar']};RB_MENUS['Linhas']={i:'list-ordered',gs:['Linhas']};RB_MENUS['Unicode']={i:'languages',gs:['Unicode']};RB_MENUS['Inserir']={i:'plus',gs:['Inserir','Envolver']};RB_MENUS['Revisar']={i:'scan-text',gs:['Revisar']};RB_MENUS['Mais']=mais;
var _rb=rbBtn;rbBtn=function(t,pad,menu){if(menu&&t.lab)return '<button onmousedown="event.preventDefault();'+t.fn+'" class="'+pad+' rounded-md n-hover shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 border n-border text-[11px]">'+(t.i?'<i data-lucide="'+t.i+'" class="w-3.5 h-3.5"></i>':'')+t.ti+'</button>';return _rb(t,pad,menu)};
/* integração: configurações, hub e inicialização */
var _tm=openThemeCustomizerModal;openThemeCustomizerModal=function(){_tm();var F=FN();$('modal-box').insertAdjacentHTML('beforeend','<div class="p-4 sm:p-5 pt-0 text-xs"><div class="border-t n-border pt-3 flex items-center justify-between gap-2"><div><div class="font-semibold text-[13px]">Fontes</div><div class="n-text-sec text-[11px]">'+allFonts().length+' fontes · '+F.favs.length+' favoritas · '+F.custom.length+' suas</div></div><button class="hm-b hm-p" onclick="openFontManager()">Gerenciar fontes</button></div></div>')};
var _th=openToolsHub;openToolsHub=function(){_th();var g=document.querySelector('#modal-box .grid.grid-cols-2.gap-1\\.5');if(g)g.insertAdjacentHTML('beforeend','<button onclick="openFontManager()" class="hm-b"><i data-lucide="type" class="w-3.5 h-3.5 n-accent-text"></i>Fontes</button><button onclick="openFindReplace()" class="hm-b"><i data-lucide="replace" class="w-3.5 h-3.5 n-accent-text"></i>Localizar e substituir</button><button onclick="openSymbols()" class="hm-b"><i data-lucide="sigma" class="w-3.5 h-3.5 n-accent-text"></i>Símbolos</button>');lucide.createIcons()};
var _bs=bootstrapApp;bootstrapApp=async function(){await _bs();loadUserFonts()};
})();

/* ===== v5: BANCOS DE DADOS (Notion), MÍDIA, GRAVADOR E EFEITOS DE VOZ ===== */
(function(){
const $=i=>document.getElementById(i),B=id=>getCurrentPage().blocks.find(b=>b.id===id),E=escapeHtml,A=escapeAttr,up=(id,m)=>{renderBlocks();scheduleSave();if(m)window[m](id)},
COL=['#60a5fa','#34d399','#fbbf24','#f87171','#c084fc','#f472b6','#fb923c','#94a3b8'],
TY={text:'Texto',number:'Número',select:'Seleção',multi:'Multisseleção',date:'Data',check:'Caixa',url:'URL',rating:'Avaliação',progress:'Progresso',formula:'Fórmula'},
IC={text:'Aa',number:'#',select:'◉',multi:'☰',date:'📅',check:'☑',url:'🔗',rating:'★',progress:'▰',formula:'ƒ'},
VK={table:'Tabela',board:'Quadro',gallery:'Galeria',list:'Lista'},VI={table:'▦',board:'▥',gallery:'▣',list:'☰'},
cl=s=>String(s||'').replace(/["'\\<>&`$]/g,'').trim(),cv=b=>b.views.find(x=>x.id===b.view)||b.views[0],
col=(n,t,o)=>({id:uid(),name:n,type:t||'text',opts:(o||[]).map((x,i)=>({n:x,c:COL[i%8]}))}),
view=(n,k,g)=>({id:uid(),name:n,kind:k,hidden:[],filters:[],sort:null,group:g||null,q:''});
function seed(kind){const b={id:uid(),type:'ndb',title:'',cols:[],rows:[],views:[],calc:{}},add=l=>l.forEach(r=>{const v={};b.cols.forEach((c,i)=>{if(r[i]!==undefined)v[c.id]=r[i]});b.rows.push({id:uid(),v})});
 if(kind==='tasks'){b.title='Tarefas';b.cols=[col('Nome'),col('Status','select',['A fazer','Em andamento','Concluído']),col('Prioridade','select',['Baixa','Média','Alta']),col('Prazo','date'),col('Feito','check'),col('Progresso','progress')];add([['Planejar a semana','A fazer','Alta','',false,10],['Revisar notas','Em andamento','Média','',false,50],['Enviar relatório','Concluído','Baixa','',true,100]])}
 else if(kind==='crm'){b.title='Contatos';b.cols=[col('Nome'),col('Empresa'),col('Etapa','select',['Lead','Contato','Proposta','Fechado']),col('Valor','number'),col('Avaliação','rating'),col('Site','url')];add([['Ana Souza','Acme','Lead',1500,3],['Bruno Lima','Nova','Proposta',4200,4]])}
 else{b.title='Banco sem título';b.cols=[col('Nome'),col('Tags','multi',['Ideia','Importante','Rascunho']),col('Data','date'),col('Valor','number')];add([[''],[''],['']])}
 const f=b.cols.find(c=>c.type==='select');b.views=[view('Tabela','table')];if(f)b.views.push(view('Quadro','board',f.id));b.views.push(view('Galeria','gallery'));b.view=b.views[0].id;return b}
function fv(b,r,c,d=0){if(c.type!=='formula')return r.v[c.id];if(d>5)return 0;const s=(c.f||'').replace(/\{([^}]+)\}/g,(m,n)=>{const k=b.cols.find(x=>x.name===n);return k?(parseFloat(fv(b,r,k,d+1))||0):0});try{const x=calcEval(s);return Number.isFinite(x)?+x.toFixed(4):''}catch(e){return ''}}
const emp=a=>a===''||a==null||a===false||(Array.isArray(a)&&!a.length),
FOP={'contém':(a,b)=>String(a==null?'':a).toLowerCase().includes(String(b).toLowerCase()),'=':(a,b)=>String(a==null?'':a)===String(b),'≠':(a,b)=>String(a==null?'':a)!==String(b),'>':(a,b)=>parseFloat(a)>parseFloat(b),'<':(a,b)=>parseFloat(a)<parseFloat(b),'vazio':emp,'preenchido':a=>!emp(a)},
txt=a=>Array.isArray(a)?a.join(' '):a;
function rowsOf(b,v){let rs=b.rows.filter(r=>(v.filters||[]).every(f=>{const c=b.cols.find(x=>x.id===f.c);return !c||FOP[f.op](txt(fv(b,r,c)),f.v)}));
 const q=(v.q||'').toLowerCase();if(q)rs=rs.filter(r=>b.cols.some(c=>String(txt(fv(b,r,c))==null?'':txt(fv(b,r,c))).toLowerCase().includes(q)));
 if(v.sort){const c=b.cols.find(x=>x.id===v.sort.c);if(c)rs=rs.slice().sort((x,y)=>{const a=fv(b,x,c),z=fv(b,y,c),n=parseFloat(a),m=parseFloat(z);return v.sort.d*((isFinite(n)&&isFinite(m))?n-m:String(txt(a)||'').localeCompare(String(txt(z)||''),'pt-BR'))})}return rs}
const chip=(c,n,x)=>{const o=c.opts.find(o=>o.n===n),k=o?o.c:'#94a3b8';return `<span class="nd-chip" style="background:${k}">${E(n)}${x?`<b style="cursor:pointer" onclick="${x}">×</b>`:''}</span>`};
function cell(b,r,c){const v=fv(b,r,c),i=`'${b.id}','${r.id}','${c.id}'`,s=`ndbSet(${i},`;
 switch(c.type){
 case 'number':return `<input type="number" class="nd-i" value="${A(v==null?'':v)}" onchange="${s}this.value===''?'':+this.value)">`;
 case 'select':{const o=c.opts.find(o=>o.n===v);return `<select class="nd-i" style="${o?'background:'+o.c+'55':''}" onchange="${s}this.value)"><option value=""></option>${c.opts.map(o=>`<option${o.n===v?' selected':''}>${E(o.n)}</option>`).join('')}</select>`}
 case 'multi':{const a=v||[];return `<div class="flex flex-wrap gap-1 items-center p-0.5">${a.map(n=>chip(c,n,`ndbM(${i},'${A(n)}',0)`)).join('')}<select class="nd-i" style="width:34px;min-width:0" onchange="ndbM(${i},this.value,1)"><option value="">+</option>${c.opts.filter(o=>!a.includes(o.n)).map(o=>`<option>${E(o.n)}</option>`).join('')}</select></div>`}
 case 'date':return `<input type="date" class="nd-i" value="${A(v||'')}" onchange="${s}this.value)">`;
 case 'check':return `<input type="checkbox" class="m-1.5" ${v?'checked':''} onchange="${s}this.checked)">`;
 case 'url':return `<div class="flex items-center"><input type="url" class="nd-i" value="${A(v||'')}" onchange="${s}this.value)">${v?`<a href="${A(v)}" target="_blank" rel="noopener" class="px-1">↗</a>`:''}</div>`;
 case 'rating':return `<div class="px-1.5 whitespace-nowrap">${[1,2,3,4,5].map(n=>`<span onclick="${s}${v===n?0:n})" style="cursor:pointer;color:${n<=(v||0)?'#facc15':'var(--text-muted)'}">★</span>`).join('')}</div>`;
 case 'progress':return `<div class="flex items-center gap-1.5 px-1.5"><input type="range" min="0" max="100" value="${v||0}" class="flex-1" style="min-width:50px" onchange="${s}+this.value)"><span class="text-[10.5px] w-7">${v||0}%</span></div>`;
 case 'formula':return `<div class="px-2 py-1 n-text-sec">${E(String(v==null?'':v))}</div>`;
 default:return `<input class="nd-i" value="${A(v||'')}" onchange="${s}this.value)">`}}
function calcCell(b,c,rs){const k=(b.calc||{})[c.id]||'',vs=rs.map(r=>fv(b,r,c)),ns=vs.map(parseFloat).filter(isFinite),su=ns.reduce((a,x)=>a+x,0),fl=vs.filter(x=>!emp(x)).length,
 o={count:rs.length,sum:su,avg:ns.length?su/ns.length:0,min:ns.length?Math.min(...ns):0,max:ns.length?Math.max(...ns):0,filled:fl,pct:(rs.length?Math.round(fl/rs.length*100):0)+'%'}[k];
 return `<select class="nd-i nd-calc" onchange="ndbCalc('${b.id}','${c.id}',this.value)">${[['','Calcular'],['count','Contagem'],['sum','Soma'],['avg','Média'],['min','Mín'],['max','Máx'],['filled','Preenchidos'],['pct','% preench.']].map(a=>`<option value="${a[0]}"${a[0]===k?' selected':''}>${a[1]}</option>`).join('')}</select>${k?`<b>${typeof o==='number'?+o.toFixed(2):o}</b>`:''}`}
const vis=(b,v)=>b.cols.filter(c=>!(v.hidden||[]).includes(c.id)),addB=(b,g,n)=>`<button class="nd-add" onclick="ndbRow('${b.id}','','add'${g?`,'${g}','${A(n)}'`:''})">+ Nova linha</button>`;
function tableV(b,v,rs){const cs=vis(b,v);return `<div class="overflow-x-auto"><table class="nd-t"><thead><tr>${cs.map(c=>`<th onclick="ndbCol('${b.id}','${c.id}')">${IC[c.type]} ${E(c.name)}</th>`).join('')}<th style="width:50px"></th></tr></thead><tbody>${rs.map(r=>`<tr>${cs.map(c=>`<td>${cell(b,r,c)}</td>`).join('')}<td class="whitespace-nowrap"><button class="nd-x" title="Duplicar" onclick="ndbRow('${b.id}','${r.id}','dup')">⧉</button><button class="nd-x" title="Excluir" onclick="ndbRow('${b.id}','${r.id}','del')">×</button></td></tr>`).join('')}</tbody><tfoot><tr>${cs.map(c=>`<td>${calcCell(b,c,rs)}</td>`).join('')}<td></td></tr></tfoot></table></div>${addB(b)}`}
function card(b,v,r,skip){const cs=vis(b,v).filter(c=>c!==b.cols[0]&&c!==skip);return `<div class="nd-card" draggable="true" ondragstart="event.dataTransfer.setData('text','${r.id}')"><div class="flex items-center"><input class="nd-i" style="font-weight:600" placeholder="Sem título" value="${A(r.v[b.cols[0].id]||'')}" onchange="ndbSet('${b.id}','${r.id}','${b.cols[0].id}',this.value)"><button class="nd-x" onclick="ndbRow('${b.id}','${r.id}','del')">×</button></div>${cs.map(c=>`<div class="nd-prop"><span>${E(c.name)}</span><div class="flex-1 min-w-0">${cell(b,r,c)}</div></div>`).join('')}</div>`}
function boardV(b,v,rs){const g=b.cols.find(c=>c.id===v.group&&c.type==='select');if(!g)return '<div class="n-text-muted p-3">Escolha uma propriedade de Seleção em ⚙ Opções ▸ Agrupar por.</div>';
 return `<div class="flex gap-3 overflow-x-auto pb-2">${[...g.opts.map(o=>o.n),''].map(n=>{const it=rs.filter(r=>(fv(b,r,g)||'')===n);return `<div class="nd-col" ondragover="event.preventDefault()" ondrop="ndbDrop(event,'${b.id}','${g.id}','${A(n)}')"><div class="nd-colh">${n?chip(g,n):'Sem '+E(g.name)} <span class="n-text-muted">${it.length}</span></div>${it.map(r=>card(b,v,r,g)).join('')}${addB(b,g.id,n)}</div>`}).join('')}</div>`}
const listV=(b,v,rs)=>`<div class="${v.kind==='gallery'?'nd-gal':'space-y-1.5'}">${rs.map(r=>card(b,v,r)).join('')}</div>${addB(b)}`;
function ndbR(b){const v=cv(b);b.view=v.id;return `<div class="nd-wrap"><div class="flex items-center gap-2 mb-1.5"><input class="nd-i nd-ttl" value="${A(b.title)}" placeholder="Banco de dados" onchange="ndbT('${b.id}',this.value)"><button class="hm-b ml-auto shrink-0" onclick="ndbOpts('${b.id}')">⚙ Opções</button></div><div class="flex items-center gap-1 mb-2 flex-wrap">${b.views.map(x=>`<button class="nd-tab${x.id===v.id?' on':''}" onclick="ndbView('${b.id}','${x.id}')">${VI[x.kind]} ${E(x.name)}</button>`).join('')}<button class="nd-tab" onclick="ndbNewView('${b.id}')">+ Visão</button><input class="nd-i nd-q" placeholder="Buscar…" value="${A(v.q||'')}" onchange="ndbV('${b.id}','q',this.value,1)"></div>${({table:tableV,board:boardV,gallery:listV,list:listV})[v.kind](b,v,rowsOf(b,v))}</div>`}
window.ndbT=(id,t)=>{B(id).title=t;scheduleSave()};
window.ndbSet=(bid,rid,cid,val)=>{const b=B(bid),c=b.cols.find(x=>x.id===cid);b.rows.find(r=>r.id===rid).v[cid]=val;if(c.type==='text'||c.type==='url')scheduleSave();else up()};
window.ndbM=(bid,rid,cid,n,add)=>{if(!n)return;const r=B(bid).rows.find(x=>x.id===rid),a=r.v[cid]||[];r.v[cid]=add?[...a,n]:a.filter(x=>x!==n);up()};
window.ndbCalc=(bid,cid,k)=>{const b=B(bid);b.calc=b.calc||{};b.calc[cid]=k;up()};
window.ndbRow=(bid,rid,act,g,val)=>{const b=B(bid);if(act==='del')b.rows=b.rows.filter(r=>r.id!==rid);else if(act==='dup'){const r=b.rows.find(x=>x.id===rid);b.rows.push({id:uid(),v:JSON.parse(JSON.stringify(r.v))})}else{const v={};if(g)v[g]=val;b.rows.push({id:uid(),v})}up()};
window.ndbDrop=(e,bid,gid,val)=>{e.preventDefault();const r=B(bid).rows.find(x=>x.id===e.dataTransfer.getData('text'));if(r){r.v[gid]=val;up()}};
window.ndbView=(bid,vid)=>{B(bid).view=vid;up()};
window.ndbNewView=bid=>{const b=B(bid),f=b.cols.find(c=>c.type==='select'),v=view('Visão '+(b.views.length+1),'table',f&&f.id);b.views.push(v);b.view=v.id;up(bid,'ndbOpts')};
window.ndbV=(bid,k,val,quick)=>{const b=B(bid),v=cv(b);v[k]=val;if(k==='kind'&&val==='board'&&!v.group){const f=b.cols.find(c=>c.type==='select');if(f)v.group=f.id}quick?scheduleSave():up(bid,'ndbOpts');if(quick)renderBlocks()};
window.ndbSort=(bid,c,d)=>{cv(B(bid)).sort=c?{c,d:+d}:null;up(bid,'ndbOpts')};
window.ndbF=(bid,i,k,val)=>{const v=cv(B(bid));if(k==='x')v.filters.splice(i,1);else if(k==='add'){const b=B(bid);v.filters.push({c:b.cols[0].id,op:'contém',v:''})}else v.filters[i][k]=val;up(bid,'ndbOpts')};
window.ndbP=(bid,cid,act,val)=>{const b=B(bid),v=cv(b),i=b.cols.findIndex(c=>c.id===cid);
 if(act==='vis'){v.hidden=v.hidden.includes(cid)?v.hidden.filter(x=>x!==cid):[...v.hidden,cid]}
 else if(act==='mv'){const j=i+val;if(j<0||j>=b.cols.length)return;[b.cols[i],b.cols[j]]=[b.cols[j],b.cols[i]]}
 else if(act==='del'){if(b.cols.length<2)return showToast('Mantenha ao menos uma propriedade');if(!confirm('Excluir a propriedade?'))return;b.cols.splice(i,1);b.rows.forEach(r=>delete r.v[cid])}
 else if(act==='add'){const n=cl($('nd-pn').value)||'Propriedade';b.cols.push(col(n,$('nd-pt').value))}
 up(bid,'ndbOpts')};
window.ndbDelView=bid=>{const b=B(bid);if(b.views.length<2)return showToast('Mantenha ao menos uma visão');b.views=b.views.filter(x=>x.id!==b.view);b.view=b.views[0].id;up(bid,'ndbOpts')};
window.ndbDupView=bid=>{const b=B(bid),v=JSON.parse(JSON.stringify(cv(b)));v.id=uid();v.name+=' (cópia)';b.views.push(v);b.view=v.id;up(bid,'ndbOpts')};
window.ndbDelDb=bid=>{if(!confirm('Excluir este banco de dados?'))return;const p=getCurrentPage();p.blocks=p.blocks.filter(b=>b.id!==bid);closeAllModals();up()};
window.ndbOpts=bid=>{const b=B(bid),v=cv(b),co=b.cols.map(c=>[c.id,c.name]),
 sel=(id,l,cur,fn)=>`<select ${id?`id="${id}" `:''}class="cs-in" onchange="${fn}">${l.map(a=>`<option value="${a[0]}"${String(a[0])===String(cur)?' selected':''}>${E(a[1])}</option>`).join('')}</select>`,I=`'${bid}'`;
 openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Opções do banco de dados</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>
 <div class="hm-h">Visão</div><div class="flex gap-1.5"><input class="cs-in flex-1" value="${A(v.name)}" onchange="ndbV(${I},'name',this.value)">${sel('',Object.entries(VK),v.kind,`ndbV(${I},'kind',this.value)`)}</div>
 <div class="hm-h">Agrupar por (quadro)</div>${sel('',[['','—'],...b.cols.filter(c=>c.type==='select').map(c=>[c.id,c.name])],v.group||'',`ndbV(${I},'group',this.value)`)}
 <div class="hm-h">Ordenar</div><div class="flex gap-1.5">${sel('ns-c',[['','—'],...co],v.sort?v.sort.c:'',`ndbSort(${I},this.value,$('ns-d').value)`)}${sel('ns-d',[[1,'Crescente'],[-1,'Decrescente']],v.sort?v.sort.d:1,`ndbSort(${I},$('ns-c').value,this.value)`)}</div>
 <div class="hm-h">Filtros</div>${v.filters.map((f,i)=>`<div class="flex gap-1">${sel('',co,f.c,`ndbF(${I},${i},'c',this.value)`)}${sel('',Object.keys(FOP).map(k=>[k,k]),f.op,`ndbF(${I},${i},'op',this.value)`)}<input class="cs-in flex-1" style="min-width:50px" value="${A(f.v)}" onchange="ndbF(${I},${i},'v',this.value)"><button class="hm-b" onclick="ndbF(${I},${i},'x')">×</button></div>`).join('')}<button class="hm-b" onclick="ndbF(${I},0,'add')">+ Filtro</button>
 <div class="hm-h">Propriedades</div>${b.cols.map((c,i)=>`<div class="flex items-center gap-1"><input type="checkbox" ${v.hidden.includes(c.id)?'':'checked'} onchange="ndbP(${I},'${c.id}','vis')"><button class="flex-1 text-left n-hover rounded px-1.5 py-1" onclick="ndbCol(${I},'${c.id}')">${IC[c.type]} ${E(c.name)}</button><button class="hm-b" onclick="ndbP(${I},'${c.id}','mv',-1)">↑</button><button class="hm-b" onclick="ndbP(${I},'${c.id}','mv',1)">↓</button><button class="hm-b" onclick="ndbP(${I},'${c.id}','del')">🗑</button></div>`).join('')}
 <div class="flex gap-1"><input id="nd-pn" class="cs-in flex-1" placeholder="Nova propriedade">${sel('nd-pt',Object.entries(TY),'text','')}<button class="hm-b hm-p" onclick="ndbP(${I},'','add')">+</button></div>
 <div class="flex flex-wrap gap-1.5 pt-2 border-t n-border"><button class="hm-b" onclick="ndbDupView(${I})">Duplicar visão</button><button class="hm-b" onclick="ndbDelView(${I})">Excluir visão</button><button class="hm-b" onclick="ndbCsv(${I})">Exportar CSV</button><button class="hm-b" onclick="ndbImp(${I})">Importar CSV</button><button class="hm-b text-rose-400" onclick="ndbDelDb(${I})">Excluir banco</button></div></div>`)};
window.ndbCol=(bid,cid)=>{const b=B(bid),c=b.cols.find(x=>x.id===cid),I=`'${bid}','${cid}'`;
 openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Propriedade</h3><button onclick="ndbOpts('${bid}')" class="hm-b">← Opções</button></div><input class="cs-in w-full" value="${A(c.name)}" onchange="ndbC(${I},'name',this.value)"><select class="cs-in w-full" onchange="ndbC(${I},'type',this.value)">${Object.entries(TY).map(a=>`<option value="${a[0]}"${a[0]===c.type?' selected':''}>${a[1]}</option>`).join('')}</select>
 ${c.type==='formula'?`<input class="cs-in w-full" placeholder="{Valor} * 2" value="${A(c.f||'')}" onchange="ndbC(${I},'f',this.value)"><div class="n-text-muted">Use {Nome da propriedade} com + − * / ^ ( )</div>`:''}
 ${/select|multi/.test(c.type)?`<div class="hm-h">Opções</div>${c.opts.map((o,i)=>`<div class="flex gap-1"><input type="color" class="cs-clr" value="${o.c}" onchange="ndbOpt(${I},${i},'c',this.value)"><input class="cs-in flex-1" value="${A(o.n)}" onchange="ndbOpt(${I},${i},'n',this.value)"><button class="hm-b" onclick="ndbOpt(${I},${i},'x')">×</button></div>`).join('')}<button class="hm-b" onclick="ndbOpt(${I},-1,'add')">+ Opção</button>`:''}</div>`)};
window.ndbC=(bid,cid,k,val)=>{const c=B(bid).cols.find(x=>x.id===cid);c[k]=val;renderBlocks();scheduleSave();ndbCol(bid,cid)};
window.ndbOpt=(bid,cid,i,k,val)=>{const b=B(bid),c=b.cols.find(x=>x.id===cid),o=c.opts[i];
 if(k==='add')c.opts.push({n:'Opção '+(c.opts.length+1),c:COL[c.opts.length%8]});
 else if(k==='x')c.opts.splice(i,1);
 else if(k==='n'){val=cl(val);if(!val)return;b.rows.forEach(r=>{const x=r.v[cid];if(x===o.n)r.v[cid]=val;else if(Array.isArray(x))r.v[cid]=x.map(y=>y===o.n?val:y)});o.n=val}
 else o[k]=val;renderBlocks();scheduleSave();if(k!=='c')ndbCol(bid,cid)};
function dl(name,mime,data){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:mime}));a.download=name;document.body.appendChild(a);a.click();a.remove()}
window.ndbCsv=bid=>{const b=B(bid),q=s=>'"'+String(s==null?'':s).replace(/"/g,'""')+'"';dl((b.title||'banco')+'.csv','text/csv;charset=utf-8','\ufeff'+[b.cols.map(c=>q(c.name)).join(','),...b.rows.map(r=>b.cols.map(c=>q(txt(fv(b,r,c)))).join(','))].join('\n'))};
window.ndbImp=bid=>openCustomModal(`<div class="p-4 text-xs space-y-3"><h3 class="font-semibold text-sm">Importar CSV</h3><div class="n-text-muted">Cole abaixo (1ª linha = nomes das propriedades). Separador: vírgula, ponto e vírgula ou tab.</div><textarea id="nd-csv" class="cs-in w-full" rows="8"></textarea><div class="flex justify-end gap-1.5"><button class="hm-b" onclick="ndbOpts('${bid}')">Cancelar</button><button class="hm-b hm-p" onclick="ndbDoImp('${bid}')">Importar</button></div></div>`);
window.ndbDoImp=bid=>{const t=$('nd-csv').value.trim();if(!t)return;const sp=/\t/.test(t)?'\t':(t.split('\n')[0].split(';').length>t.split('\n')[0].split(',').length?';':','),rows=[];let r=[''],q=false,i;
 for(i=0;i<t.length;i++){const ch=t[i];if(q){if(ch==='"'&&t[i+1]==='"'){r[r.length-1]+='"';i++}else if(ch==='"')q=false;else r[r.length-1]+=ch}else if(ch==='"')q=true;else if(ch===sp)r.push('');else if(ch==='\n'){rows.push(r);r=['']}else if(ch!=='\r')r[r.length-1]+=ch}rows.push(r);
 const b=B(bid),h=rows.shift();b.cols=h.map(n=>col(cl(n)||'Coluna'));b.rows=rows.map(x=>{const v={};b.cols.forEach((c,k)=>{if(x[k]!==undefined&&x[k]!=='')v[c.id]=x[k]});return {id:uid(),v}});b.views.forEach(v=>{v.hidden=[];v.filters=[];v.sort=null;v.group=null});b.calc={};up(bid,'ndbOpts')};
/* ===== mídia: anexos, gravador e efeitos de voz ===== */
const CH={},bu=it=>{if(!it.src.startsWith('data:'))return it.src;if(CH[it.id])return CH[it.id];const p=it.src.split(','),m=p[0].match(/:(.*?);/)[1],s=atob(p[1]),u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return CH[it.id]=URL.createObjectURL(new Blob([u],{type:m}))};
function m2kd(t,n){t=t||'';n=n||'';return t.startsWith('image')||/\.(png|jpe?g|gif|webp|avif|svg|bmp)(\?|$)/i.test(n)?'image':t.startsWith('video')||/\.(mp4|webm|mov|m4v)(\?|$)/i.test(n)?'video':t.startsWith('audio')||/\.(mp3|wav|ogg|m4a|aac|flac)(\?|$)/i.test(n)?'audio':t==='application/pdf'||/\.pdf(\?|$)/i.test(n)?'pdf':'file'}
const m2fs=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':n>=1024?Math.round(n/1024)+' KB':n+' B',
m2sz=it=>it.size||(it.src&&it.src.startsWith('data:')?Math.round((it.src.length-it.src.indexOf(',')-1)*.75):0),
m2ext=n=>{const m=/\.([a-z0-9]{1,5})(?:\?|$)/i.exec(n||'');return m?m[1].toUpperCase():'ARQ'},
m2col={PDF:'#f87171',DOC:'#60a5fa',DOCX:'#60a5fa',XLS:'#34d399',XLSX:'#34d399',CSV:'#34d399',PPT:'#fb923c',PPTX:'#fb923c',ZIP:'#fbbf24',RAR:'#fbbf24','7Z':'#fbbf24',TXT:'#94a3b8',MD:'#94a3b8',JSON:'#c084fc',JS:'#facc15',HTML:'#fb923c'},
m2bi=it=>{const k=it.kind||'image',x=k==='pdf'?'PDF':k==='audio'?'♪':k==='video'?'▶':k==='image'?'▣':m2ext(it.name),c=m2col[x]||({audio:'#c084fc',video:'#38bdf8',image:'#34d399'})[k]||'#94a3b8';return `<span class="md2-ic" style="background:${c}26;color:${c}">${x}</span>`};
const m2I={play:'<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',pause:'<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',vol:'<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="s" d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>',mute:'<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4z"/><path class="s" d="m16 9 5 6m0-6-5 6"/></svg>',fs:'<svg viewBox="0 0 24 24"><path class="s" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',pip:'<svg viewBox="0 0 24 24"><rect class="s" x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="6" height="4" rx="1"/></svg>'},
m2btn=(a,t,h,c)=>`<button class="mp-b ${c||''}" data-a="${a}" title="${t}">${h}</button>`,
m2play=m2btn('play','Reproduzir / pausar (espaço)',`<span class="i-play">${m2I.play}</span><span class="i-pause">${m2I.pause}</span>`,'mp-pl'),
m2vol=`<span class="mp-vw">${m2btn('mute','Silenciar (M)',`<span class="i-vol">${m2I.vol}</span><span class="i-mute">${m2I.mute}</span>`)}<span class="mp-bar mp-vb" data-a="vol"><i class="mp-fill"></i></span></span>`,
m2seek='<span class="mp-bar" data-a="seek"><i class="mp-buf"></i><i class="mp-fill"></i><i class="mp-knob"></i></span>',
m2time=(x,d)=>`<span class="mp-t" data-r="${d}">${x}</span>`,
m2txt=it=>(it.kind==='file')&&/\.(txt|md|json|csv|tsv|log|xml|ya?ml|ini|js|ts|css|html|py|sh|sql|java|c|cpp|rb|go|rs|php)$/i.test(it.name||'');
function mItem(b,it){
 const u=A(bu(it)),I=`'${b.id}','${it.id}'`,k=it.kind||'image',n=it.name||'',sz=m2sz(it),pv=k==='pdf'||m2txt(it),
 nm=`<input class="md2-nm" value="${A(n)}" title="Renomear" onchange="mdSet(${I},'name',this.value)">`,
 sp=sz?`<span class="md2-sz">${m2fs(sz)}</span>`:'',
 ac=`<span class="md2-ac" onclick="event.stopPropagation()"><button title="Mover para cima" onclick="mdMove(${I},-1)">↑</button><button title="Mover para baixo" onclick="mdMove(${I},1)">↓</button>`
  +(pv?`<button title="Visualizar" onclick="mdFlag(${I},'open',${it.open?0:1})">${it.open?'Ocultar':'Ver'}</button>`:'')
  +(k==='pdf'?`<a title="Abrir em nova aba" href="${u}" target="_blank" rel="noopener">↗</a>`:'')
  +(k==='audio'?`<button title="Efeitos de voz" onclick="fxOpen(${I})">🎛</button>`:'')
  +`<a title="Baixar" href="${u}" download="${A(n||'arquivo')}">⇩</a><button title="${it.min?'Expandir':'Recolher'}" onclick="mdFlag(${I},'min',${it.min?0:1})">${it.min?'▾':'▴'}</button><button title="Remover" onclick="mdDel(${I})">×</button></span>`,
 row=x=>`<div class="md2-row">${m2bi(it)}${nm}${sp}${x||''}${ac}</div>`,
 wide=(k==='audio'||k==='pdf'||k==='file'||it.min)?' md2-w':'';let body;
 if(it.min)body=row();
 else if(k==='image')body=`<div class="md2-pic">${window.imgFig(it,b.id,it.id)}</div>`+row();
 else if(k==='video')body=`<div class="mp mp-v" tabindex="0" data-mp="v"><video class="mp-el" src="${u}" playsinline preload="metadata"></video><button class="mp-big" data-a="play" title="Reproduzir">${m2I.play}</button><div class="mp-ctl">${m2play}${m2time('0:00','cur')}${m2seek}${m2time('–:––','dur')}${m2btn('spd','Velocidade','1×','mp-sp')}${m2vol}${m2btn('pip','Janela flutuante',m2I.pip)}${m2btn('fs','Tela cheia (F)',m2I.fs)}</div></div>`+row();
 else if(k==='audio')body=`<div class="mp mp-a" tabindex="0" data-mp="a"><audio class="mp-el" src="${u}" preload="metadata"></audio>${m2play}<div class="mp-main"><div class="mp-top">${nm}${sp}${ac}</div><div class="mp-ctl">${m2time('0:00','cur')}${m2seek}${m2time('–:––','dur')}${m2btn('spd','Velocidade','1×','mp-sp')}${m2vol}</div></div></div>`;
 else if(k==='pdf')body=row()+(it.open?`<div class="pv" tabindex="0" data-src="${u}"><div class="pv-bar">${m2btn('pprev','Página anterior (←)','‹')}<span class="pv-pg"><input class="pv-in" value="1" inputmode="numeric" aria-label="Página"><i>/ –</i></span>${m2btn('pnext','Próxima página (→)','›')}<span class="md2-sp"></span>${m2btn('pzo','Diminuir','−')}<span class="pv-z">100%</span>${m2btn('pzi','Aumentar','+')}${m2btn('pfit','Ajustar à largura','↔')}</div><div class="pv-body"><div class="pv-load">Carregando…</div></div></div>`:'');
 else if(m2txt(it))body=row()+(it.open?`<div class="tv" data-src="${u}" data-n="${A(n)}"><div class="pv-load">Carregando…</div></div>`:'');
 else body=row();
 return `<div class="md2-it${wide}" data-it="${it.id}">${body}</div>`}
function mediaR(b){const its=b.items||[],lay=b.lay||'grid',z=b.sz||2,W=[140,200,320][z-1],ks={};its.forEach(i=>ks[i.kind||'image']=1);
 const fl=ks[b.flt]?b.flt:'',kl=Object.keys(ks),tot=its.reduce((s,i)=>s+m2sz(i),0),sh=its.filter(i=>!fl||(i.kind||'image')===fl),
 IC={image:'Imagens',video:'Vídeos',audio:'Áudios',pdf:'PDFs',file:'Arquivos'},
 bt=(t,f,on,x)=>`<button class="md2-b${on?' on':''}" title="${t}" onclick="${f}">${x}</button>`;
 return `<div class="md2" data-b="${b.id}" tabindex="0" style="--md2-w:${W}px"><div class="md2-bar">`
 +`<label class="md2-b" title="Anexar arquivos"><input type="file" multiple class="hidden" onchange="mdFiles('${b.id}',this)">＋ Anexar</label>`
 +bt('Adicionar por endereço (URL)',`mdUrl('${b.id}')`,0,'URL')
 +`<button class="md2-b" id="rec-${b.id}" title="Gravar áudio" onclick="mdRec('${b.id}')">● Gravar</button>`
 +bt('Colar da área de transferência',`mdPaste('${b.id}')`,0,'⎘ Colar')
 +(kl.length>1?`<span class="md2-sep"></span>`+bt('Mostrar tudo',`mdLay('${b.id}','flt','')`,!fl,'Tudo')+kl.map(k=>bt(IC[k]||k,`mdLay('${b.id}','flt','${k}')`,fl===k,IC[k]||k)).join(''):'')
 +`<span class="md2-sp"></span>`+(its.length?`<span class="md2-meta">${its.length} ${its.length>1?'itens':'item'}${tot?' · '+m2fs(tot):''}</span>`:'')
 +bt('Grade',`mdLay('${b.id}','lay','grid')`,lay==='grid','▦')+bt('Lista',`mdLay('${b.id}','lay','list')`,lay==='list','☰')
 +[['P',1],['M',2],['G',3]].map(a=>bt('Tamanho '+a[0],`mdLay('${b.id}','sz',${a[1]})`,z===a[1],a[0])).join('')
 +(its.length>1?bt('Baixar todos',`mdAll('${b.id}')`,0,'⇩ Todos'):'')+`</div>`
 +(sh.length?`<div class="${lay==='grid'?'md2-g':'md2-l'}">${sh.map(i=>mItem(b,i)).join('')}</div>`:`<label class="md2-empty">Solte arquivos aqui, cole (Ctrl+V) ou clique para anexar<input type="file" multiple class="hidden" onchange="mdFiles('${b.id}',this)"></label>`)+`</div>`}
window.mdFlag=(bid,iid,k,v)=>{const it=B(bid).items.find(i=>i.id===iid);if(it){it[k]=v;up()}};
window.mdLay=(bid,k,v)=>{B(bid)[k]=v;up()};
window.mdMove=(bid,iid,d)=>{const a=B(bid).items,i=a.findIndex(x=>x.id===iid),j=i+d;if(i<0||j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];up()};
window.mdAll=bid=>{(B(bid).items||[]).forEach((it,i)=>setTimeout(()=>{const a=document.createElement('a');a.href=bu(it);a.download=it.name||'arquivo';document.body.appendChild(a);a.click();a.remove()},i*350))};
window.mdPaste=async bid=>{try{const cb=await navigator.clipboard.read(),fs=[];for(const c of cb)for(const t of c.types)if(t!=='text/plain'&&t!=='text/html'){const bl=await c.getType(t);fs.push(new File([bl],'colado-'+Date.now()+'.'+(t.split('/')[1]||'png').split('+')[0],{type:t}))}if(!fs.length)return showToast('Nada para colar. Copie uma imagem ou use Ctrl+V');mdFiles(bid,{files:fs,value:''})}catch(e){showToast('Use Ctrl+V com o bloco selecionado')}};
const m2w=e=>e.target.closest&&e.target.closest('.md2');
document.addEventListener('paste',e=>{const w=m2w(e),f=e.clipboardData&&e.clipboardData.files;if(!w||!f||!f.length||(e.target.matches&&e.target.matches('input,textarea')))return;e.preventDefault();mdFiles(w.dataset.b,{files:f,value:''})});
document.addEventListener('dragover',e=>{const w=m2w(e);if(w&&e.dataTransfer&&[].indexOf.call(e.dataTransfer.types,'Files')>-1){e.preventDefault();w.classList.add('md2-dz')}});
document.addEventListener('dragleave',e=>{const w=m2w(e);if(w&&!w.contains(e.relatedTarget))w.classList.remove('md2-dz')});
document.addEventListener('drop',e=>{const w=m2w(e);if(!w||!e.dataTransfer||!e.dataTransfer.files.length)return;e.preventDefault();w.classList.remove('md2-dz');mdFiles(w.dataset.b,{files:e.dataTransfer.files,value:''})});
const addIt=(bid,it)=>{const b=B(bid);b.items=b.items||[];b.items.push(Object.assign({id:uid()},it));up()};
window.mdSet=(bid,iid,k,v)=>{B(bid).items.find(i=>i.id===iid)[k]=v;k==='name'?scheduleSave():up()};
window.mdDel=(bid,iid)=>{const b=B(bid);b.items=b.items.filter(i=>i.id!==iid);up()};
const rdu=f=>new Promise(r=>{const x=new FileReader();x.onload=()=>r(x.result);x.readAsDataURL(f)}),kd=(t,n)=>m2kd(t,n);
window.mdFiles=async(bid,inp)=>{for(const f of inp.files){if(f.size>3e7){showToast(f.name+': maior que 30 MB');continue}const b=B(bid);b.items=b.items||[];b.items.push({id:uid(),kind:kd(f.type,f.name),size:f.size,name:f.name,src:await rdu(f)})}inp.value='';up()};
window.mdUrl=bid=>{const u=(prompt('Endereço (URL) do arquivo, imagem, áudio, vídeo ou PDF:')||'').trim();if(!u)return;let k=m2kd('',u);if(k==='file'&&!/\.[a-z0-9]{2,5}(\?|$)/i.test(u))k='image';let n=u.split('?')[0].split('/').pop()||u;try{n=decodeURIComponent(n)}catch(e){}addIt(bid,{kind:k,name:n.slice(0,50),src:u})};
let MR=null;
window.mdRec=async bid=>{if(MR){MR.stop();return}try{const st=await navigator.mediaDevices.getUserMedia({audio:true}),ch=[];MR=new MediaRecorder(st);MR.ondataavailable=e=>e.data.size&&ch.push(e.data);const t0=Date.now(),tm=setInterval(()=>{const x=$('rec-'+bid);if(x)x.textContent='⏹ '+Math.floor((Date.now()-t0)/1000)+'s'},500);
 MR.onstop=async()=>{clearInterval(tm);st.getTracks().forEach(t=>t.stop());const m=MR.mimeType||'audio/webm';MR=null;addIt(bid,{kind:'audio',name:'Gravação '+new Date().toLocaleTimeString('pt-BR'),src:await rdu(new Blob(ch,{type:m}))})};MR.start();$('rec-'+bid).textContent='⏹ 0s'}catch(e){MR=null;showToast('Microfone indisponível ou permissão negada')}};
const DEF={semi:0,rate:1,echo:0,rev:0,dist:0,ring:0,bass:0,treb:0,radio:0,vol:1},
PRE=[['Normal',{}],['Robô',{ring:.9,echo:.15}],['Gigante',{rate:.8,semi:-4,bass:8,rev:.25}],['Esquilo',{semi:8}],['Caverna',{echo:.55,rev:.7}],['Rádio',{radio:1,dist:.25}],['Alienígena',{ring:1,semi:3,echo:.25}],['Demônio',{semi:-7,dist:.35,rev:.2,bass:6}]].map(a=>({n:a[0],p:a[1]})),
SL=[['semi','Tom (semitons)',-12,12,1],['rate','Velocidade',.5,2,.05],['echo','Eco',0,1,.05],['rev','Reverb',0,1,.05],['dist','Distorção',0,1,.05],['ring','Robô',0,1,.05],['bass','Graves (dB)',-12,12,1],['treb','Agudos (dB)',-12,12,1],['radio','Rádio/telefone',0,1,1],['vol','Volume',0,2,.05]];
window.fxOpen=(bid,iid)=>{window.VF={bid,iid,p:Object.assign({},DEF)};vfUI()};
function vfUI(){const P=VF.p,pr=PRE.concat(AppState.voicePresets||[]);openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Efeitos de voz</h3><button onclick="closeAllModals()" class="hm-b">×</button></div><div class="flex flex-wrap gap-1.5">${pr.map((x,i)=>`<span class="relative inline-flex"><button class="hm-b" onclick="vfPre(${i})">${E(x.n)}</button>${i>=PRE.length?`<button onclick="vfDelPre(${i-PRE.length})" class="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black/70 text-white text-[10px] leading-4">×</button>`:''}</span>`).join('')}</div>${SL.map(s=>`<label class="ic-row"><span class="ic-lbl" style="width:120px">${s[1]}</span><input type="range" class="ic-rng" min="${s[2]}" max="${s[3]}" step="${s[4]}" value="${P[s[0]]}" oninput="VF.p['${s[0]}']=+this.value"></label>`).join('')}<audio id="vf-a" controls class="w-full"></audio><div class="flex flex-wrap gap-1.5"><button class="hm-b hm-p" onclick="vfGo('play')">▶ Ouvir</button><button class="hm-b" onclick="vfGo('new')">Salvar como novo</button><button class="hm-b" onclick="vfGo('rep')">Substituir original</button><button class="hm-b" onclick="vfSavePre()">Salvar preset</button></div><div id="vf-s" class="n-text-muted min-h-[1em]"></div></div>`)}
window.vfPre=i=>{VF.p=Object.assign({},DEF,PRE.concat(AppState.voicePresets||[])[i].p);vfUI()};
window.vfSavePre=()=>{const n=cl(prompt('Nome do preset:'));if(!n)return;AppState.voicePresets=(AppState.voicePresets||[]).concat([{n,p:Object.assign({},VF.p)}]);scheduleSave();vfUI()};
window.vfDelPre=i=>{AppState.voicePresets.splice(i,1);scheduleSave();vfUI()};
async function vfRender(buf,p){const AC=window.OfflineAudioContext||window.webkitOfflineAudioContext,rate=p.rate*Math.pow(2,p.semi/12),sr=buf.sampleRate,tail=(p.echo||p.rev)?2.5:.2,ctx=new AC(Math.min(2,buf.numberOfChannels),Math.ceil((buf.duration/rate+tail)*sr),sr),src=ctx.createBufferSource();src.buffer=buf;src.playbackRate.value=rate;let n=src;const ch=x=>{n.connect(x);n=x},fl=(t,f,g)=>{const x=ctx.createBiquadFilter();x.type=t;x.frequency.value=f;x.gain.value=g;ch(x)};
 if(p.dist>0){const w=ctx.createWaveShaper(),c=new Float32Array(1024);for(let i=0;i<1024;i++)c[i]=Math.tanh((i/512-1)*(1+p.dist*20));w.curve=c;ch(w)}
 if(p.ring>0){const g=ctx.createGain(),o=ctx.createOscillator(),ov=ctx.createGain();g.gain.value=1-p.ring;o.frequency.value=55;ov.gain.value=p.ring;o.connect(ov);ov.connect(g.gain);o.start();ch(g)}
 if(p.bass)fl('lowshelf',200,p.bass);if(p.treb)fl('highshelf',3000,p.treb);if(p.radio){const x=ctx.createBiquadFilter();x.type='bandpass';x.frequency.value=1600;x.Q.value=.8;ch(x)}
 const out=ctx.createGain();out.gain.value=p.vol;n.connect(out);out.connect(ctx.destination);
 if(p.echo>0){const d=ctx.createDelay(1),fb=ctx.createGain(),wg=ctx.createGain();d.delayTime.value=.28;fb.gain.value=.45;wg.gain.value=p.echo;n.connect(d);d.connect(fb);fb.connect(d);d.connect(wg);wg.connect(out)}
 if(p.rev>0){const cv=ctx.createConvolver(),L=Math.floor(sr*1.8),ib=ctx.createBuffer(2,L,sr),wg=ctx.createGain();for(let c=0;c<2;c++){const d=ib.getChannelData(c);for(let i=0;i<L;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/L,2.5)}cv.buffer=ib;wg.gain.value=p.rev;n.connect(cv);cv.connect(wg);wg.connect(out)}
 src.start();return new Promise(r=>{ctx.oncomplete=e=>r(e.renderedBuffer);const pr=ctx.startRendering();if(pr&&pr.then)pr.then(r)})}
function wav(b){const ch=b.numberOfChannels,n=b.length,len=n*ch*2,v=new DataView(new ArrayBuffer(44+len)),w=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};w(0,'RIFF');v.setUint32(4,36+len,true);w(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,b.sampleRate,true);v.setUint32(28,b.sampleRate*ch*2,true);v.setUint16(32,ch*2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,len,true);let o=44;const d=[];for(let c=0;c<ch;c++)d.push(b.getChannelData(c));for(let i=0;i<n;i++)for(let c=0;c<ch;c++){const s=Math.max(-1,Math.min(1,d[c][i]));v.setInt16(o,s<0?s*32768:s*32767,true);o+=2}return new Blob([v.buffer],{type:'audio/wav'})}
window.vfGo=async mode=>{const st=$('vf-s'),b=B(VF.bid),it=b&&b.items.find(i=>i.id===VF.iid);if(!it)return;st.textContent='Processando…';try{const ab=await (await fetch(bu(it))).arrayBuffer(),ac=new (window.AudioContext||window.webkitAudioContext)(),buf=await new Promise((r,j)=>ac.decodeAudioData(ab,r,j));if(ac.close)ac.close();const o=wav(await vfRender(buf,VF.p));
 if(mode==='play'){const a=$('vf-a');a.src=URL.createObjectURL(o);a.play();st.textContent='Pronto.'}else{const src=await rdu(o);if(mode==='rep'){it.src=src;delete CH[it.id]}else b.items.push({id:uid(),kind:'audio',name:(it.name||'Áudio')+' (efeito)',src});up();st.textContent='Salvo no bloco.'}}catch(e){st.textContent='Não foi possível processar este áudio.'}};
/* estilos e integração com o app */
const css=document.createElement('style');css.textContent='.nd-wrap{border:1px solid var(--border-color);border-radius:12px;padding:10px;background:var(--bg-card);font-size:12.5px}.nd-i{background:transparent;color:inherit;border:1px solid transparent;border-radius:6px;padding:3px 6px;width:100%;min-width:60px;outline:none;font:inherit}.nd-i:hover,.nd-i:focus{border-color:var(--border-strong);background:var(--bg-hover)}.nd-ttl{font-size:15px;font-weight:600}.nd-q{width:140px;margin-left:auto}.nd-t{border-collapse:collapse;width:100%}.nd-t th{font-weight:500;font-size:11px;color:var(--text-muted);text-align:left;padding:5px 6px;border:1px solid var(--border-color);cursor:pointer;white-space:nowrap}.nd-t td{border:1px solid var(--border-color);padding:1px;min-width:90px}.nd-t tfoot td{font-size:11px;color:var(--text-secondary);padding:2px 6px}.nd-calc{font-size:10.5px;color:var(--text-muted);width:auto}.nd-tab{padding:2px 9px;border-radius:7px;font-size:12px;color:var(--text-secondary)}.nd-tab.on{background:var(--bg-active);color:var(--text-primary)}.nd-add{font-size:12px;color:var(--text-muted);padding:4px 6px;border-radius:6px}.nd-add:hover,.nd-x:hover{background:var(--bg-hover)}.nd-x{color:var(--text-muted);padding:0 6px;border-radius:4px}.nd-col{flex:0 0 220px;background:var(--bg-callout);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px}.nd-colh{font-weight:600;font-size:12px}.nd-card{background:var(--bg-card);border:1px solid var(--border-color);border-radius:9px;padding:6px;display:flex;flex-direction:column;gap:3px}.nd-prop{display:flex;align-items:center;gap:4px;font-size:11px}.nd-prop>span{color:var(--text-muted);width:62px;flex:none;overflow:hidden;text-overflow:ellipsis}.nd-gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}.nd-chip{display:inline-flex;align-items:center;gap:3px;padding:0 7px;border-radius:6px;font-size:11.5px;color:#0d0d0f;font-weight:500}.nd-it{border:1px solid var(--border-color);border-radius:10px;padding:8px;margin-bottom:8px}';document.head.appendChild(css);
const _cd=createDefaultBlock;createDefaultBlock=t=>t==='ndb'?seed('blank'):t==='ndb_tasks'?seed('tasks'):t==='ndb_crm'?seed('crm'):t==='media'?{id:uid(),type:'media',items:[]}:_cd(t);
const _ri=renderSingleBlockInner;renderSingleBlockInner=function(b,i,n,l){return b.type==='ndb'?ndbR(b):b.type==='media'?mediaR(b):_ri(b,i,n,l)};
SLASH_COMMANDS.push({type:'ndb',label:'Banco de dados (Notion): vazio',desc:'Tabela, quadro, galeria e lista com filtros.',icon:'database'},{type:'ndb_tasks',label:'Banco de dados: Tarefas',desc:'Status, prioridade, prazo e progresso.',icon:'list-checks'},{type:'ndb_crm',label:'Banco de dados: Contatos',desc:'Etapas, valores e avaliação.',icon:'users'},{type:'media',label:'Mídia e arquivos: imagem, vídeo, áudio, PDF',desc:'Anexe, solte ou cole arquivos; visual compacto.',icon:'paperclip'});
const _bs=bootstrapApp;bootstrapApp=async function(){await _bs();const sp=document.querySelector("[onclick*=\"insertQuickBlockAtEnd('spreadsheet')\"]");if(sp)sp.parentElement.insertAdjacentHTML('beforeend',[['ndb_tasks','Banco de dados'],['media','Mídia e voz']].map(a=>`<button onclick="insertQuickBlockAtEnd('${a[0]}')" class="flex items-center gap-1 px-2 py-0.5 rounded-md n-hover transition">${a[1]}</button>`).join(''))};
})();

/* ===== v6: EDITOR DE IMAGENS (moldura, corte, tamanho, texto ao lado, ação ao tocar) ===== */
(function(){
const $=i=>document.getElementById(i),E=escapeHtml,A=escapeAttr,
T=(bid,iid)=>{const b=getCurrentPage().blocks.find(x=>x.id===bid);return iid?b.items.find(i=>i.id===iid):b},
DM={w:100,h:0,ar:'auto',fit:'cover',al:'center',wrap:'none',gap:14,z:100,px:50,py:50,frame:'none',fc:'#ffffff',fw:3,pad:0,r:12,sh:0,br:100,co:100,sa:100,hu:0,bl:0,gs:0,se:0,iv:0,op:100,rot:0,fx:0,fy:0,cl:0,cr:0,cu:0,cd:0,act:'zoom',link:'',cap:'',capOn:1,alt:'',side:''},
M=t=>Object.assign({},DM,t.im||{}),SRC=t=>t.url||t.src,
FR={none:()=>'',thin:m=>`border:1px solid ${m.fc}`,thick:m=>`border:${m.fw}px solid ${m.fc}`,double:m=>`border:${Math.max(3,m.fw)}px double ${m.fc}`,dashed:m=>`border:${m.fw}px dashed ${m.fc}`,ring:m=>`outline:${m.fw}px solid ${m.fc};outline-offset:3px`,polaroid:()=>'background:#fff;padding:10px 10px 38px;box-shadow:0 6px 18px rgba(0,0,0,.35)',glass:m=>`border:${m.fw}px solid rgba(255,255,255,.35);background:rgba(255,255,255,.1);padding:6px`,neon:m=>`border:2px solid ${m.fc};box-shadow:0 0 6px ${m.fc},0 0 20px ${m.fc}`},
FP=[['Original',{}],['P&B',{gs:100,co:110}],['Sépia',{se:80,co:105}],['Vívido',{sa:150,co:110}],['Frio',{hu:-20,sa:110,br:105}],['Quente',{se:30,sa:130,br:105}],['Vintage',{se:50,co:90,br:105,sa:80}],['Drama',{co:140,br:90,sa:110}],['Fade',{co:80,br:115,sa:80}],['Negativo',{iv:100}]],
FRESET={br:100,co:100,sa:100,hu:0,bl:0,gs:0,se:0,iv:0};
function fig(t,bid,iid,pv,lk){const m=M(t),I=`'${bid}','${iid||''}'`,ro=pv||lk,
 fi=`brightness(${m.br}%) contrast(${m.co}%) saturate(${m.sa}%) hue-rotate(${m.hu}deg) blur(${m.bl}px) grayscale(${m.gs}%) sepia(${m.se}%) invert(${m.iv}%) opacity(${m.op}%)`,
 fr=(FR[m.frame]||FR.none)(m)+(m.pad>0&&!/polaroid|glass/.test(m.frame)?`;padding:${m.pad}px;background:${m.fc}`:'')+(m.sh>0?`;box-shadow:0 ${m.sh/2}px ${m.sh}px rgba(0,0,0,.45)`:''),
 box=m.ar!=='auto'||m.h>0,crop=m.cl||m.cr||m.cu||m.cd,
 img=`<div style="${m.ar!=='auto'?`aspect-ratio:${m.ar};`:''}${m.h>0?`height:${m.h}px;`:''}overflow:hidden"><img src="${A(SRC(t))}" alt="${A(m.alt)}" draggable="false" style="display:block;width:100%;${box?`height:100%;object-fit:${m.fit};object-position:${m.px}% ${m.py}%;`:'height:auto;'}filter:${fi};transform:rotate(${m.rot}deg) scale(${(m.fx?-1:1)*m.z/100},${(m.fy?-1:1)*m.z/100});${crop?`clip-path:inset(${m.cu}% ${m.cr}% ${m.cd}% ${m.cl}%);`:''}"></div>`,
 pos=m.wrap!=='none'?`float:${m.wrap};margin:0 ${m.wrap==='left'?m.gap:0}px ${m.gap}px ${m.wrap==='right'?m.gap:0}px;`:`margin:0 ${m.al==='left'||m.al==='center'?'auto':'0'} 0 ${m.al==='right'||m.al==='center'?'auto':'0'};`,
 cap=(m.capOn&&(m.cap||!ro))?`<figcaption class="im-cap" ${ro?'':'contenteditable'} data-ph="Legenda…" onclick="event.stopPropagation()" oninput="imgTxt(${I},'cap',this.innerText)" style="text-align:center;font-size:12px;opacity:.75;margin-top:4px;outline:none">${E(m.cap)}</figcaption>`:'',
 tb=ro?'':`<div class="im-tb" onclick="event.stopPropagation()"><button title="Editar" onclick="imgEd(${I})">✎</button><button title="Tamanho" onclick="imgCyc(${I},'w')">↔</button><button title="Alinhar / texto ao lado" onclick="imgCyc(${I},'al')">⇆</button><button title="Cortar" onclick="imgEd(${I})">✂</button></div>`,
 side=m.wrap!=='none'?`<div class="im-side" ${ro?'':'contenteditable'} data-ph="Escreva ao lado da imagem…" oninput="imgTxt(${I},'side',this.innerHTML)">${m.side}</div>`:'';
 return `<div class="im-row" style="display:flow-root"><figure class="im-f" data-im="${t.id}" style="width:${m.w}%;${pos}${m.act!=='none'&&!pv?'cursor:pointer;':''}" ${pv?'':`onclick="imgTap(${I})"`}><div style="${fr};border-radius:${m.r}px;overflow:hidden;position:relative">${img}</div>${cap}${tb}</figure>${side}</div>`}
window.imgFig=(it,bid,iid)=>fig(it,bid,iid,0,0);
const up2=(bid,iid)=>{renderBlocks();scheduleSave();imgEd(bid,iid)};
window.imgSet=(bid,iid,k,v,mode)=>{const t=T(bid,iid);t.im=Object.assign({},t.im||{});if(typeof k==='object')Object.assign(t.im,k);else t.im[k]=v;
 if(mode===1){const p=$('im-prev');if(p)p.innerHTML=fig(t,bid,iid,1);return}scheduleSave();renderBlocks();if(!mode)imgEd(bid,iid)};
window.imgTxt=(bid,iid,k,v)=>{const t=T(bid,iid);t.im=Object.assign({},t.im||{});t.im[k]=v;scheduleSave()};
window.imgCyc=(bid,iid,k)=>{const t=T(bid,iid),m=M(t);if(k==='w'){const l=[25,50,75,100];imgSet(bid,iid,'w',l[(l.indexOf(m.w)+1)%4]||25,2)}else{const l=[['left','none'],['center','none'],['right','none'],['left','left'],['right','right']],i=l.findIndex(a=>a[0]===m.al&&a[1]===m.wrap),n=l[(i+1)%5];imgSet(bid,iid,{al:n[0],wrap:n[1],w:n[1]!=='none'&&m.w>70?45:m.w},0,2)}};
window.imgPre=(bid,iid,i)=>imgSet(bid,iid,Object.assign({},FRESET,FP[i][1]),0,0);
function lb(src){const d=document.createElement('div');d.style.cssText='position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;overflow:auto;cursor:zoom-out';d.innerHTML=`<img src="${A(src)}" style="max-width:96vw;max-height:94vh;touch-action:pinch-zoom">`;d.onclick=()=>d.remove();document.body.appendChild(d)}
window.imgDl=(bid,iid)=>{const a=document.createElement('a');a.href=SRC(T(bid,iid));a.download='imagem';document.body.appendChild(a);a.click();a.remove()};
window.imgTap=(bid,iid)=>{const t=T(bid,iid),m=M(t),S=(k,v)=>imgSet(bid,iid,k,v,2),
 acts={zoom:()=>lb(SRC(t)),link:()=>{if(m.link)window.open(/^https?:/.test(m.link)?m.link:'https://'+m.link,'_blank')},rotate:()=>imgBake(bid,iid,{rot:90}),gray:()=>S('gs',m.gs?0:100),flip:()=>S('fx',m.fx?0:1),cap:()=>S('capOn',m.capOn?0:1),side:()=>S('wrap',m.wrap==='left'?'right':'left'),
 full:()=>{const i=document.querySelector(`[data-im="${t.id}"] img`);if(i&&i.requestFullscreen)i.requestFullscreen()},dl:()=>imgDl(bid,iid)};
 if(acts[m.act])acts[m.act]()};
window.imgBake=(bid,iid,o)=>{const t=T(bid,iid),m=M(t),im=new Image();im.crossOrigin='anonymous';
 im.onload=()=>{try{let w=im.naturalWidth,h=im.naturalHeight,sx=0,sy=0;if(o.crop){sx=w*m.cl/100;sy=h*m.cu/100;w=w*(1-(m.cl+m.cr)/100);h=h*(1-(m.cu+m.cd)/100)}
  const s=o.max?Math.min(1,o.max/Math.max(w,h)):1,rot=o.rot||0,sw=rot%180?h:w,sh=rot%180?w:h,c=document.createElement('canvas');c.width=Math.round(sw*s);c.height=Math.round(sh*s);const x=c.getContext('2d');
  x.translate(c.width/2,c.height/2);x.rotate(rot*Math.PI/180);x.drawImage(im,sx,sy,w,h,-w*s/2,-h*s/2,w*s,h*s);const d=c.toDataURL(o.max?'image/jpeg':'image/png',.85);
  if('url' in t)t.url=d;else t.src=d;if(o.crop)t.im=Object.assign({},t.im,{cl:0,cr:0,cu:0,cd:0});up2(bid,iid)}catch(e){showToast('Imagem de endereço externo: anexe o arquivo para editar os pixels')}};
 im.onerror=()=>showToast('Não foi possível carregar a imagem');im.src=SRC(t)};
window.imgCropAr=(bid,iid,r)=>{const im=new Image();im.onload=()=>{const w=im.naturalWidth,h=im.naturalHeight,o={cl:0,cr:0,cu:0,cd:0};if(w/h>r)o.cl=o.cr=+((1-h*r/w)/2*100).toFixed(1);else o.cu=o.cd=+((1-w/r/h)/2*100).toFixed(1);imgSet(bid,iid,o,0,0)};im.src=SRC(T(bid,iid))};
window.imgRep=(bid,iid,inp)=>{const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{const t=T(bid,iid);if('url' in t)t.url=r.result;else t.src=r.result;up2(bid,iid)};r.readAsDataURL(f)};
window.imgDup=(bid,iid)=>{const p=getCurrentPage(),b=T(bid),c=JSON.parse(JSON.stringify(iid?T(bid,iid):b));c.id=uid();if(iid)b.items.push(c);else p.blocks.splice(p.blocks.indexOf(b)+1,0,c);closeAllModals();renderBlocks();scheduleSave()};
window.imgRst=(bid,iid)=>{T(bid,iid).im={};up2(bid,iid)};
window.imgDel=(bid,iid)=>{if(!confirm('Remover esta imagem?'))return;const p=getCurrentPage();if(iid){const b=T(bid);b.items=b.items.filter(i=>i.id!==iid)}else p.blocks=p.blocks.filter(b=>b.id!==bid);closeAllModals();renderBlocks();scheduleSave()};
window.imgEd=(bid,iid)=>{const t=T(bid,iid);if(!t)return;const m=M(t),I=`'${bid}','${iid||''}'`,o=$('im-m'),st=o?o.scrollTop:0,
 sl=(k,n,a,b,s)=>`<label class="ic-row"><span class="ic-lbl" style="width:104px">${n}</span><input type="range" class="ic-rng" min="${a}" max="${b}" step="${s}" value="${m[k]}" oninput="imgSet(${I},'${k}',+this.value,1)" onchange="imgSet(${I},'${k}',+this.value,0)"></label>`,
 ch=(k,l)=>`<div class="flex flex-wrap gap-1">${l.map(a=>`<button class="ic-chip ${m[k]==a[0]?'on':''}" onclick="imgSet(${I},'${k}',${typeof a[0]==='number'?a[0]:`'${a[0]}'`},0)">${a[1]}</button>`).join('')}</div>`,
 h=s=>`<div class="hm-h pt-1">${s}</div>`,btn=(f,n)=>`<button class="hm-b" onclick="${f}">${n}</button>`;
 openCustomModal(`<div id="im-m" class="p-4 text-xs space-y-2 max-h-[90vh] overflow-y-auto"><div class="flex justify-between items-center"><h3 class="font-semibold text-sm">Editar imagem</h3><button onclick="closeAllModals()" class="hm-b">Concluir</button></div><div id="im-prev" class="rounded-xl n-bg-callout p-2 overflow-auto sticky top-0 z-10" style="max-height:30vh">${fig(t,bid,iid,1)}</div>
 ${h('Tamanho')}${sl('w','Largura (%)',10,100,1)}${ch('w',[[25,'25%'],[33,'33%'],[50,'50%'],[66,'66%'],[75,'75%'],[100,'100%']])}${sl('h','Altura (px, 0=auto)',0,800,10)}${ch('ar',[['auto','Auto'],['1/1','1:1'],['4/3','4:3'],['3/2','3:2'],['16/9','16:9'],['3/4','3:4'],['2/1','2:1']])}${ch('fit',[['cover','Preencher'],['contain','Conter'],['fill','Esticar']])}
 ${h('Posição e texto ao lado')}${ch('al',[['left','Esquerda'],['center','Centro'],['right','Direita']])}${ch('wrap',[['none','Sem texto ao lado'],['left','Imagem à esquerda + texto'],['right','Imagem à direita + texto']])}${sl('gap','Espaço do texto',0,48,2)}
 ${h('Enquadrar')}${sl('z','Zoom (%)',100,400,5)}${sl('px','Foco horizontal',0,100,1)}${sl('py','Foco vertical',0,100,1)}
 ${h('Moldura')}${ch('frame',[['none','Nenhuma'],['thin','Fina'],['thick','Grossa'],['double','Dupla'],['dashed','Tracejada'],['ring','Anel'],['polaroid','Polaroid'],['glass','Vidro'],['neon','Neon']])}<label class="ic-row"><span class="ic-lbl" style="width:104px">Cor</span><input type="color" class="cs-clr" value="${m.fc}" onchange="imgSet(${I},'fc',this.value,0)"></label>${sl('fw','Espessura',1,16,1)}${sl('pad','Margem interna',0,40,1)}${sl('r','Arredondar',0,200,2)}${ch('r',[[0,'Reto'],[12,'Suave'],[28,'Redondo'],[999,'Círculo']])}${sl('sh','Sombra',0,60,2)}
 ${h('Ajustes e filtros')}<div class="flex flex-wrap gap-1">${FP.map((f,i)=>`<button class="ic-chip" onclick="imgPre(${I},${i})">${f[0]}</button>`).join('')}</div>${sl('br','Brilho',0,200,1)}${sl('co','Contraste',0,200,1)}${sl('sa','Saturação',0,300,1)}${sl('hu','Matiz',-180,180,1)}${sl('bl','Desfoque',0,12,.5)}${sl('gs','Preto e branco',0,100,1)}${sl('se','Sépia',0,100,1)}${sl('iv','Inverter',0,100,1)}${sl('op','Opacidade',10,100,1)}
 ${h('Girar e espelhar')}${sl('rot','Inclinar (°)',-45,45,1)}<div class="flex flex-wrap gap-1">${btn(`imgBake(${I},{rot:270})`,'↺ 90°')}${btn(`imgBake(${I},{rot:90})`,'↻ 90°')}${btn(`imgBake(${I},{rot:180})`,'180°')}${btn(`imgSet(${I},'fx',${m.fx?0:1},0)`,'⇋ Espelhar H')}${btn(`imgSet(${I},'fy',${m.fy?0:1},0)`,'⇅ Espelhar V')}</div>
 ${h('Cortar (grava na imagem)')}${sl('cl','Esquerda %',0,90,1)}${sl('cr','Direita %',0,90,1)}${sl('cu','Topo %',0,90,1)}${sl('cd','Base %',0,90,1)}<div class="flex flex-wrap gap-1">${[['1:1',1],['4:3',4/3],['16:9',16/9],['3:4',3/4]].map(a=>btn(`imgCropAr(${I},${a[1]})`,'Corte '+a[0])).join('')}${btn(`imgSet(${I},{cl:0,cr:0,cu:0,cd:0},0,0)`,'Limpar')}${btn(`imgBake(${I},{crop:1})`,'✂ Aplicar corte')}</div>
 ${h('Legenda e acessibilidade')}<input class="cs-in w-full" placeholder="Legenda" value="${A(m.cap)}" onchange="imgSet(${I},'cap',this.value,2)"><input class="cs-in w-full" placeholder="Texto alternativo (descrição)" value="${A(m.alt)}" onchange="imgSet(${I},'alt',this.value,2)">${ch('capOn',[[1,'Mostrar legenda'],[0,'Ocultar legenda']])}
 ${h('Ao tocar na imagem')}${ch('act',[['none','Nada'],['zoom','Ampliar'],['link','Abrir link'],['rotate','Girar 90°'],['gray','Alternar P&B'],['flip','Espelhar'],['cap','Legenda liga/desliga'],['side','Trocar lado do texto'],['full','Tela cheia'],['dl','Baixar']])}${m.act==='link'?`<input class="cs-in w-full" placeholder="https://…" value="${A(m.link)}" onchange="imgSet(${I},'link',this.value,2)">`:''}
 ${h('Arquivo')}<div class="flex flex-wrap gap-1"><label class="hm-b cursor-pointer">Substituir<input type="file" accept="image/*" class="hidden" onchange="imgRep(${I},this)"></label>${btn(`imgBake(${I},{max:1280})`,'Reduzir (1280px)')}${btn(`imgDl(${I})`,'Baixar')}${btn(`imgDup(${I})`,'Duplicar')}${btn(`imgRst(${I})`,'Redefinir')}<button class="hm-b text-rose-400" onclick="imgDel(${I})">Remover</button></div></div>`);
 const n=$('im-m');if(n)n.scrollTop=st};
const css=document.createElement('style');css.textContent='.im-f{position:relative}.im-tb{position:absolute;top:6px;right:6px;display:flex;gap:3px;opacity:.85}.im-tb button{background:rgba(0,0,0,.62);color:#fff;border-radius:6px;padding:1px 7px;font-size:12px}.im-side{outline:none;min-height:3em;line-height:1.65}.im-side:empty:before,.im-cap:empty:before{content:attr(data-ph);color:var(--text-muted)}';document.head.appendChild(css);
const _rib=renderImageBlock;renderImageBlock=(b,l)=>b.url?`<div class="my-2">${fig(b,b.id,'',0,l)}</div>`:_rib(b,l);
})();

/* ===== v7: MENUS QUE CABEM NA TELA, 20 EFEITOS, FERRAMENTAS AVANÇADAS, ORGANIZAÇÃO ===== */
(function(){
const $=i=>document.getElementById(i),E=escapeHtml,A=escapeAttr,P=()=>getCurrentPage(),pl=b=>stripHtml(b.text||b.title||''),rn=()=>{renderBlocks();scheduleSave()},DT=(()=>{try{return createDefaultBlock('zz__').type}catch(e){return 'text'}})();
const na=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,''),W=s=>na(s).replace(/([a-z])([A-Z])/g,'$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean),cap=w=>w.charAt(0).toUpperCase()+w.slice(1).toLowerCase(),L=f=>s=>s.split('\n').map(f).join('\n');
const sel=()=>{restoreRange();const s=getSelection();return s&&!s.isCollapsed?s.toString():''},put=t=>{document.execCommand('insertText',false,t);syncFocusedBlockFromDOM()},NEED='Selecione um trecho de texto primeiro';
let SR=null;const cap2=()=>{const s=getSelection();SR=s.rangeCount?s.getRangeAt(0).cloneRange():null},rs=()=>{if(SR){const s=getSelection();s.removeAllRanges();s.addRange(SR)}},ins=t=>{rs();put(t);cap2()};
const dl=(n,m,t)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t],{type:m}));a.download=n;document.body.appendChild(a);a.click();a.remove()};
/* ---- menu da barra: abas + busca + sempre dentro da tela ---- */
const RM={q:''},MEM={};
function fit(p,r){const W2=Math.min(340,innerWidth-16);p.style.width=W2+'px';p.style.left=Math.max(8,Math.min(r.left,innerWidth-W2-8))+'px';if(innerHeight-r.bottom<260&&r.top>innerHeight-r.bottom){p.style.top='auto';p.style.bottom=(innerHeight-r.top+6)+'px';p.style.maxHeight=Math.max(160,r.top-14)+'px'}else{p.style.bottom='auto';p.style.top=r.bottom+6+'px';p.style.maxHeight=Math.max(160,innerHeight-r.bottom-18)+'px'}}
function rmFill(key){const c=rbCfg(),M=RB_MENUS[key],gs=M.gs.filter(g=>RB_TOOLS.some(t=>t.g===g&&!c.off.includes(t.id))),act=gs.includes(MEM[key])?MEM[key]:gs[0],q=RM.q.toLowerCase(),
 ts=RB_TOOLS.filter(t=>!c.off.includes(t.id)&&(q?M.gs.includes(t.g)&&(t.ti||'').toLowerCase().includes(q):t.g===act));
 $('rm-tabs').innerHTML=gs.length>1&&!q?gs.map(g=>`<button class="ic-chip ${g===act?'on':''} shrink-0 whitespace-nowrap" onclick="rmTab('${key}','${g}')">${g}</button>`).join(''):'';
 $('rm-list').innerHTML=`<div class="flex flex-wrap gap-1">${ts.map(t=>rbBtn(t,'px-2 py-1',true)).join('')||'<div class="n-text-muted p-2">Nada encontrado.</div>'}</div>${key==='Efeitos'?'<button onmousedown="event.preventDefault();openFxStudio()" class="hm-b w-full justify-center n-accent-text mt-2">✦ Estúdio de efeitos</button>':''}`;lucide.createIcons()}
rbMenu=function(key,btn){let p=$('rb-pop');if(!p){p=document.createElement('div');p.id='rb-pop';document.body.appendChild(p)}
 if(!p.classList.contains('hidden')&&p.dataset.k===key){p.classList.add('hidden');return}
 p.className='fixed z-[60] n-bg-popup n-shadow border n-border-strong rounded-xl animate-pop flex flex-col overflow-hidden';p.dataset.k=key;RM.q='';
 p.innerHTML='<div id="rm-tabs" class="flex gap-1 p-2 pb-1 overflow-x-auto shrink-0"></div><div class="px-2 pb-1 shrink-0"><input class="cs-in w-full" placeholder="Buscar neste menu…" oninput="rmQ(this.value)"></div><div id="rm-list" class="p-2 pt-1 overflow-y-auto flex-1 min-h-0"></div>';
 fit(p,btn.getBoundingClientRect());rmFill(key)};
window.rmTab=(k,g)=>{MEM[k]=g;RM.q='';rmFill(k)};window.rmQ=v=>{RM.q=v;rmFill($('rb-pop').dataset.k)};
const _ofp=openFontPicker;openFontPicker=function(b){_ofp(b);const p=$('fp-pop');if(p&&!p.classList.contains('hidden')){const r=b.getBoundingClientRect(),w=Math.min(300,innerWidth-16);p.style.width=w+'px';p.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';p.style.maxHeight=Math.max(160,innerHeight-r.bottom-18)+'px'}};

/* ---- buscar ferramenta ---- */
window.openToolSearch=()=>{cap2();openCustomModal('<div class="p-3 text-xs"><input id="ts-q" class="cs-in w-full" placeholder="Buscar entre todas as ferramentas…" oninput="tsList(this.value)"><div id="ts-l" class="mt-2 max-h-[60vh] overflow-y-auto space-y-0.5"></div></div>');tsList('');setTimeout(()=>$('ts-q').focus(),40)};
window.tsList=q=>{q=q.toLowerCase();const a=RB_TOOLS.map((t,i)=>[t,i]).filter(x=>x[0].fn&&!/this/.test(x[0].fn)&&!x[0].t&&(!q||(x[0].ti+' '+x[0].g).toLowerCase().includes(q))).slice(0,80);$('ts-l').innerHTML=a.map(x=>`<button class="w-full text-left px-2 py-1.5 rounded-lg n-hover flex justify-between gap-2" onclick="tsRun(${x[1]})"><span>${E(x[0].ti)}</span><span class="n-text-muted shrink-0">${E(x[0].g)}</span></button>`).join('')||'<div class="n-text-muted p-3">Nada encontrado.</div>'};
window.tsRun=i=>{closeAllModals();setTimeout(()=>{rs();try{new Function(RB_TOOLS[i].fn)()}catch(e){showToast('Não foi possível executar')}},60)};
document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='p'){e.preventDefault();openToolSearch()}});
/* ---- 20 novos efeitos de texto ---- */
const kf='@keyframes nsP{50%{transform:scale(1.12)}}@keyframes nsB{50%{transform:translateY(-.25em)}}@keyframes nsS{20%{transform:translateX(-2px)}40%{transform:translateX(2px)}60%{transform:translateX(-2px)}80%{transform:translateX(2px)}}@keyframes nsF{50%{transform:translateY(.18em)}}@keyframes nsK{50%{opacity:.15}}@keyframes nsH{to{background-position:200% 0}}',
cg=(g,x)=>`background-image:${g};-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;${x||''}`,
FX2=[['fire','Fogo','Luz e cor',cg('linear-gradient(0deg,#f97316,#fde047)','filter:drop-shadow(0 0 4px #f9731688)')],['ice','Gelo','Luz e cor',cg('linear-gradient(180deg,#e0f2fe,#38bdf8)','filter:drop-shadow(0 0 4px #38bdf888)')],['chrome','Cromado','Luz e cor',cg('linear-gradient(180deg,#fff 0%,#9ca3af 45%,#374151 50%,#d1d5db 100%)')],['rainbow','Arco-íris','Luz e cor',cg('linear-gradient(90deg,#f43f5e,#fb923c,#facc15,#34d399,#60a5fa,#c084fc)')],
['npink','Neon rosa','Luz e cor','color:#fff;text-shadow:0 0 4px #fff,0 0 10px #f0f,0 0 22px #f0f,0 0 40px #f0f'],['ngreen','Neon verde','Luz e cor','color:#eaffea;text-shadow:0 0 4px #fff,0 0 10px #0f0,0 0 22px #0f0,0 0 40px #0f0'],['glitch','Glitch','Luz e cor','text-shadow:2px 0 #ff0044,-2px 0 #00e5ff'],['retro','Retrô 3D','Luz e cor','color:#fde047;text-shadow:2px 2px 0 #f43f5e,4px 4px 0 #6366f1'],
['pulse','Pulsar','Movimento','display:inline-block;animation:nsP 1.6s ease-in-out infinite'],['bounce','Quicar','Movimento','display:inline-block;animation:nsB 1s ease-in-out infinite'],['shake','Tremer','Movimento','display:inline-block;animation:nsS .5s linear infinite'],['float','Flutuar','Movimento','display:inline-block;animation:nsF 2.4s ease-in-out infinite'],['blink','Piscar','Movimento','animation:nsK 1.2s steps(2) infinite'],['shimmer','Brilho correndo','Movimento',cg('linear-gradient(90deg,var(--text-primary) 30%,#facc15 50%,var(--text-primary) 70%)','background-size:200% 100%;animation:nsH 2.4s linear infinite')],
['key','Tecla','Rótulos','font-family:var(--font-mono);font-size:.88em;border:1px solid var(--border-strong);border-bottom-width:3px;border-radius:6px;padding:0 .45em'],['brush','Pincel','Rótulos','background:linear-gradient(transparent 58%,#f472b688 58%)'],['pill','Etiqueta','Rótulos','background:var(--accent-color);color:#0d0d0f;padding:0 .65em;border-radius:99px;font-weight:600;font-size:.88em'],['redact','Tarja','Rótulos','background:#000;color:#000;border-radius:3px;padding:0 .2em'],['engr','Gravado','Rótulos','color:rgba(0,0,0,.4);text-shadow:0 1px 0 rgba(255,255,255,.45)'],['hollow','Vazado','Rótulos','color:transparent;-webkit-text-stroke:1.2px var(--text-primary)']];
const st=document.createElement('style');st.textContent=kf+FX2.map(f=>`.fx-${f[0]}{${f[3]}}`).join('');document.head.appendChild(st);
FX2.forEach(f=>RB_TOOLS.push(Object.assign(fxT(f[0],'fx-'+f[0],f[1]),{g:f[2]})));
/* ---- operações de texto avançadas ---- */
const SW=new Set('de da do das dos e em na no nas nos a o as os um uma para por com ou à ao'.split(' ')),U=['zero','um','dois','três','quatro','cinco','seis','sete','oito','nove','dez','onze','doze','treze','quatorze','quinze','dezesseis','dezessete','dezoito','dezenove'],D=['','','vinte','trinta','quarenta','cinquenta','sessenta','setenta','oitenta','noventa'],C=['','cento','duzentos','trezentos','quatrocentos','quinhentos','seiscentos','setecentos','oitocentos','novecentos'];
const ext=n=>{if(n<20)return U[n];if(n<100)return D[n/10|0]+(n%10?' e '+U[n%10]:'');if(n===100)return 'cem';if(n<1000)return C[n/100|0]+(n%100?' e '+ext(n%100):'');const m=n/1000|0,r=n%1000;return (m===1?'mil':ext(m)+' mil')+(r?(r<100||r%100===0?' e ':' ')+ext(r):'')},
rom=n=>{let r='';[[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']].forEach(a=>{while(n>=a[0]){r+=a[1];n-=a[0]}});return r},
unrom=s=>{const v={I:1,V:5,X:10,L:50,C:100,D:500,M:1000};let r=0;for(let i=0;i<s.length;i++){const a=v[s[i]],b=v[s[i+1]]||0;r+=a<b?-a:a}return r},
MO={a:'.-',b:'-...',c:'-.-.',d:'-..',e:'.',f:'..-.',g:'--.',h:'....',i:'..',j:'.---',k:'-.-',l:'.-..',m:'--',n:'-.',o:'---',p:'.--.',q:'--.-',r:'.-.',s:'...',t:'-',u:'..-',v:'...-',w:'.--',x:'-..-',y:'-.--',z:'--..',0:'-----',1:'.----',2:'..---',3:'...--',4:'....-',5:'.....',6:'-....',7:'--...',8:'---..',9:'----.'},RV={};Object.keys(MO).forEach(k=>RV[MO[k]]=k);
const OPS={title:s=>s.toLowerCase().replace(/(^|[\s(\-])([a-zà-ÿ]+)/g,(m,a,w)=>a+(a&&SW.has(w)?w:cap(w))),swap:s=>Array.from(s).map(c=>c===c.toUpperCase()?c.toLowerCase():c.toUpperCase()).join(''),dot:s=>W(s).join('.').toLowerCase(),train:s=>W(s).map(cap).join('-'),nopunct:s=>s.replace(/[^\w\sà-ÿÀ-ß\n]/g,''),letters:s=>s.replace(/[^A-Za-zà-ÿÀ-ß\s]/g,''),spaced:s=>Array.from(s).join(' '),revw:s=>s.split(/\s+/).reverse().join(' '),sortw:s=>s.split(/\s+/).sort((a,b)=>a.localeCompare(b,'pt-BR')).join(' '),htag:s=>W(s).map(w=>'#'+w.toLowerCase()).join(' '),
ext:s=>s.replace(/\d+/g,m=>+m<1e6?ext(+m):m),rom:s=>s.replace(/\d+/g,m=>+m>0&&+m<4000?rom(+m):m),unrom:s=>s.replace(/\b[MDCLXVI]+\b/g,m=>unrom(m)),brl:s=>s.replace(/\d+([.,]\d+)?/g,m=>(+m.replace(',','.')).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})),
bin:s=>Array.from(s).map(c=>c.charCodeAt(0).toString(2).padStart(8,'0')).join(' '),unbin:s=>s.trim().split(/\s+/).map(b=>String.fromCharCode(parseInt(b,2)||63)).join(''),hex:s=>Array.from(s).map(c=>c.charCodeAt(0).toString(16).padStart(2,'0')).join(' '),unhex:s=>s.trim().split(/\s+/).map(h=>String.fromCharCode(parseInt(h,16)||63)).join(''),
morse:s=>na(s).toLowerCase().split(' ').map(w=>Array.from(w).map(c=>MO[c]||'').filter(Boolean).join(' ')).join(' / '),unmorse:s=>s.split(/\s*\/\s*/).map(w=>w.split(/\s+/).map(c=>RV[c]||'').join('')).join(' '),esc:s=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
mail:s=>(s.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g)||[]).join('\n'),url:s=>(s.match(/https?:\/\/[^\s)]+/g)||[]).join('\n'),nums:s=>(s.match(/-?\d+(?:[.,]\d+)?/g)||[]).join('\n'),tags:s=>(s.match(/#[\wà-ÿ]+/gi)||[]).join('\n'),
l2c:s=>s.split('\n').map(x=>x.trim()).filter(Boolean).join(', '),c2l:s=>s.split(/\s*[,;]\s*/).join('\n'),pad:L((l,i)=>String(i+1).padStart(2,'0')+'. '+l),alpha:L((l,i)=>String.fromCharCode(97+i%26)+') '+l),romL:L((l,i)=>rom(i+1)+'. '+l),sortn:s=>s.split('\n').sort((a,b)=>parseFloat(a)-parseFloat(b)).join('\n'),sortl:s=>s.split('\n').sort((a,b)=>a.length-b.length).join('\n'),dup:s=>s+'\n'+s,
tomd:s=>{const r=s.split('\n').map(l=>l.split(/\t|;/).map(c=>c.trim())),n=Math.max.apply(null,r.map(x=>x.length)),f=x=>'| '+Array.from({length:n},(_,i)=>x[i]||'').join(' | ')+' |';return [f(r[0]),f(Array(n).fill('---'))].concat(r.slice(1).map(f)).join('\n')}};
window.tx2=k=>{const t=sel();if(!t)return showToast(NEED);const r=OPS[k](t);if(r===t)return showToast('Nada para alterar');put(r)};
const IN={hoje:()=>new Date().toLocaleDateString('pt-BR'),amanha:()=>new Date(Date.now()+864e5).toLocaleDateString('pt-BR'),ontem:()=>new Date(Date.now()-864e5).toLocaleDateString('pt-BR'),d7:()=>new Date(Date.now()+6048e5).toLocaleDateString('pt-BR'),d30:()=>new Date(Date.now()+2592e6).toLocaleDateString('pt-BR'),
seg:()=>{const d=new Date();d.setDate(d.getDate()+((8-d.getDay())%7||7));return d.toLocaleDateString('pt-BR')},dsem:()=>new Date().toLocaleDateString('pt-BR',{weekday:'long'}),mes:()=>new Date().toLocaleDateString('pt-BR',{month:'long',year:'numeric'}),sem:()=>{const d=new Date(),j=new Date(d.getFullYear(),0,1);return 'Semana '+Math.ceil(((d-j)/864e5+j.getDay()+1)/7)},
st:()=>'🟢 Ok  🟡 Atenção  🔴 Parado',star:()=>'★★★★☆',prog:()=>{const n=Math.max(0,Math.min(100,+prompt('Progresso (0–100):','60')||0)),f=Math.round(n/10);return '▰'.repeat(f)+'▱'.repeat(10-f)+' '+n+'%'},tbl:()=>'| Coluna 1 | Coluna 2 | Coluna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |',chk:()=>'☐ \n☐ \n☐ ',tl:()=>'● Início ─── ● Meio ─── ● Fim',todo:()=>'⚑ A FAZER: ',rev:()=>'[REVISAR] ',sig:()=>'— — — — —\nAssinado em '+new Date().toLocaleDateString('pt-BR'),qa:()=>'“Citação”\n— Autor',nh:()=>new Date().toLocaleDateString('pt-BR')+' · Título da nota\n────────────'};
window.in2=k=>{rs();put(IN[k]())};
/* ---- modais: analisar, editar linhas, gerar, Unicode, modelos ---- */
window.openAnalysis=()=>{const o=sel(),t=o||P().blocks.map(pl).join('\n'),ws=t.toLowerCase().match(/[a-zà-ÿ0-9']+/g)||[],fs=t.split(/[.!?]+\s/).filter(x=>x.trim()).length||1,ps=t.split(/\n+/).filter(x=>x.trim()).length,sy=ws.reduce((a,w)=>a+((w.match(/[aeiouáéíóúâêôãõà]+/g)||[]).length||1),0),fl=ws.length?Math.max(0,Math.min(100,Math.round(248.835-1.015*ws.length/fs-84.6*sy/ws.length))):0,fr={};ws.forEach(w=>{if(w.length>2&&!SW.has(w))fr[w]=(fr[w]||0)+1});const top=Object.keys(fr).sort((a,b)=>fr[b]-fr[a]).slice(0,12),mx=top.length?fr[top[0]]:1,lg=ws.reduce((a,w)=>w.length>a.length?w:a,'');
 const k=[['Palavras',ws.length],['Caracteres',t.length],['Sem espaços',t.replace(/\s/g,'').length],['Frases',fs],['Parágrafos',ps],['Leitura',Math.max(1,Math.round(ws.length/200))+' min'],['Fala',Math.max(1,Math.round(ws.length/130))+' min'],['Palavras/frase',(ws.length/fs).toFixed(1)],['Maior palavra',lg||'—'],['Legibilidade',fl+'/100']];
 openCustomModal(`<div class="p-4 text-xs space-y-3 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Análise do texto <span class="n-text-muted font-normal">${o?'(seleção)':'(página)'}</span></h3><button onclick="closeAllModals()" class="hm-b">×</button></div><div class="grid grid-cols-2 gap-1.5">${k.map(a=>`<div class="rounded-lg border n-border p-2"><div class="n-text-muted text-[10.5px]">${a[0]}</div><div class="font-semibold">${E(String(a[1]))}</div></div>`).join('')}</div><div class="hm-h">Palavras mais usadas</div>${top.map(w=>`<div class="flex items-center gap-2"><span class="w-24 truncate">${E(w)}</span><div class="flex-1 h-2 rounded n-bg-callout"><div class="h-2 rounded n-accent-bg" style="width:${fr[w]/mx*100}%"></div></div><span class="w-6 text-right">${fr[w]}</span></div>`).join('')||'<div class="n-text-muted">Sem texto suficiente.</div>'}</div>`)};
window.openLines=()=>{const t=sel();if(!t)return showToast(NEED);cap2();openCustomModal('<div class="p-4 text-xs space-y-2"><h3 class="font-semibold text-sm">Editar linhas da seleção</h3><input id="ln-f" class="cs-in w-full" placeholder="Localizar (regex opcional)"><input id="ln-r" class="cs-in w-full" placeholder="Substituir por"><input id="ln-p" class="cs-in w-full" placeholder="Prefixo de cada linha"><input id="ln-s" class="cs-in w-full" placeholder="Sufixo de cada linha"><div class="flex justify-end gap-1.5"><button onclick="closeAllModals()" class="hm-b">Cancelar</button><button onclick="lnGo()" class="hm-b hm-p">Aplicar</button></div></div>')};
window.lnGo=()=>{const f=$('ln-f').value,r=$('ln-r').value,p=$('ln-p').value,s=$('ln-s').value;let re=null;if(f){try{re=new RegExp(f,'g')}catch(e){re=new RegExp(f.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'g')}}rs();const t=getSelection().toString();closeAllModals();setTimeout(()=>{rs();put(t.split('\n').map(l=>p+(re?l.replace(re,r):l)+s).join('\n'))},50)};
const lor='Lorem ipsum dolor sit amet, consectetur adipiscing elit.|Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.|Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.|Duis aute irure dolor in reprehenderit in voluptate velit esse.|Excepteur sint occaecat cupidatat non proident, sunt in culpa.|Nulla pariatur, mollit anim id est laborum.'.split('|'),rnd=(a,b)=>a+Math.floor(Math.random()*(b-a+1));
const GEN={lorem:()=>Array.from({length:+$('g-l').value||1},()=>Array.from({length:4},()=>lor[rnd(0,5)]).join(' ')).join('\n\n'),pass:()=>{const n=+$('g-p').value||16,c='abcdefghijkmnopqrstuvwxyzABCDEFGHIJKLMNPQRSTUVWXYZ23456789'+($('g-ps').checked?'!@#$%&*?':''),a=new Uint32Array(n);crypto.getRandomValues(a);return Array.from(a).map(x=>c[x%c.length]).join('')},
nums:()=>Array.from({length:+$('g-nq').value||1},()=>rnd(+$('g-na').value,+$('g-nb').value)).join(', '),seq:()=>{const a=+$('g-sa').value,b=+$('g-sb').value,s=+$('g-ss').value||1,o=[];for(let i=a;(s>0?i<=b:i>=b)&&o.length<2000;i+=s)o.push(i);return o.join($('g-sj').value.replace('\\n','\n')||', ')},dice:()=>'🎲 '+rnd(1,+$('g-d').value||6),color:()=>'#'+Array.from({length:3},()=>rnd(0,255).toString(16).padStart(2,'0')).join(''),days:()=>Array.from({length:+$('g-dn').value||7},(_,i)=>new Date(Date.now()+i*864e5).toLocaleDateString('pt-BR',{weekday:'short',day:'2-digit',month:'2-digit'})).join('\n'),uuid:()=>crypto.randomUUID?crypto.randomUUID():rnd(1e9,9e9)+'-'+rnd(1e9,9e9)};
window.genGo=k=>ins(GEN[k]());
window.openGen=()=>{cap2();const r=(n,h,b)=>`<div class="rounded-xl border n-border p-2.5 space-y-1.5"><div class="hm-h">${n}</div><div class="flex flex-wrap gap-1.5 items-center">${h}<button class="hm-b hm-p" onmousedown="event.preventDefault()" onclick="genGo('${b}')">Inserir</button></div></div>`,i=(id,v,w)=>`<input id="${id}" class="cs-in" style="width:${w||70}px" value="${v}">`;
 openCustomModal(`<div class="p-4 text-xs space-y-2 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Gerador</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>${r('Texto de exemplo (parágrafos)',i('g-l',2),'lorem')}${r('Senha forte',i('g-p',16)+'<label><input id="g-ps" type="checkbox" checked> símbolos</label>','pass')}${r('Números aleatórios',i('g-na',1)+i('g-nb',100)+i('g-nq',5),'nums')}${r('Sequência (de, até, passo, separador)',i('g-sa',1,50)+i('g-sb',10,50)+i('g-ss',1,50)+i('g-sj',', ',50),'seq')}${r('Dado (lados)',i('g-d',6),'dice')}${r('Cor aleatória','','color')}${r('Próximos dias (quantidade)',i('g-dn',7),'days')}${r('ID único','','uuid')}</div>`)};
const UB=[['Setas',0x2190,0x21FF],['Matemática',0x2200,0x22FF],['Formas',0x25A0,0x25FF],['Símbolos',0x2600,0x26FF],['Dingbats',0x2700,0x27BF],['Linhas e blocos',0x2500,0x259F],['Moedas',0x20A0,0x20CF],['Sobrescritos',0x2070,0x209F],['Números circulados',0x2460,0x24FF],['Setas extras',0x2900,0x297F],['Matemática extra',0x2A00,0x2AFF],['Braille',0x2800,0x28FF],['Latim',0xA1,0xFF],['Grego',0x391,0x3C9],['Cirílico',0x410,0x44F],['Emoticons',0x1F600,0x1F64F],['Pictogramas',0x1F300,0x1F5FF],['Transporte',0x1F680,0x1F6FF],['Emojis extras',0x1F900,0x1F9FF],['Formas coloridas',0x1F780,0x1F7FF]],gb=c=>`<button onmousedown="event.preventDefault()" onclick="uniPut(${c})" class="hm-b" style="width:36px;height:36px;padding:0;font-size:18px;justify-content:center" title="U+${c.toString(16).toUpperCase()}">${String.fromCodePoint(c)}</button>`;
window.openUni=bi=>{if(bi===undefined)cap2();bi=bi||0;const b=UB[bi];let g='';for(let c=b[1];c<=b[2];c++)g+=gb(c);const rc=(AppState.uniRecent||[]).map(gb).join('');
 openCustomModal(`<div class="p-4 text-xs space-y-2"><div class="flex gap-2 items-center"><h3 class="font-semibold text-sm flex-1">Caracteres Unicode <span class="n-text-muted font-normal">(${UB.reduce((a,x)=>a+x[2]-x[1]+1,0)})</span></h3><button onclick="closeAllModals()" class="hm-b">×</button></div><select class="cs-in w-full" onchange="openUni(+this.value)">${UB.map((x,i)=>`<option value="${i}"${i===bi?' selected':''}>${x[0]} (${x[2]-x[1]+1})</option>`).join('')}</select>${rc?`<div class="hm-h">Recentes</div><div class="flex flex-wrap gap-1">${rc}</div>`:''}<div class="flex flex-wrap gap-1 overflow-y-auto" style="max-height:48vh">${g}</div></div>`)};
window.uniPut=c=>{ins(String.fromCodePoint(c));AppState.uniRecent=[c].concat((AppState.uniRecent||[]).filter(x=>x!==c)).slice(0,20);scheduleSave()};
const TPL=[['Reunião',[['h1','Reunião — '],['callout','Objetivo da reunião'],['h2','Pauta'],['numbered',''],['numbered',''],['h2','Decisões'],['bullet',''],['h2','Próximos passos'],['todo',''],['todo','']]],['Diário',[['h1','Diário'],['h2','Como me sinto'],['text',''],['h2','Três coisas boas'],['numbered',''],['numbered',''],['numbered',''],['h2','Para amanhã'],['todo','']]],['Semana',[['h1','Planejamento da semana']].concat(['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'].reduce((a,d)=>a.concat([['h3',d],['todo','']]),[]))],['Projeto',[['h1','Projeto'],['callout','Visão e objetivo'],['h2','Metas'],['bullet',''],['h2','Marcos'],['ndb_tasks','']]],['Estudo (Cornell)',[['h1','Aula — '],['h2','Perguntas-chave'],['bullet',''],['h2','Anotações'],['text',''],['h2','Resumo'],['quote','']]],['Receita',[['h1','Receita'],['callout','Porções · Tempo · Dificuldade'],['h2','Ingredientes'],['bullet',''],['h2','Modo de preparo'],['numbered','']]],['OKRs',[['h1','OKRs do trimestre'],['h2','Objetivo 1'],['todo','Resultado-chave 1'],['todo','Resultado-chave 2'],['h2','Objetivo 2'],['todo','Resultado-chave 1']]],['Retrospectiva',[['h1','Retrospectiva'],['h2','Manter'],['bullet',''],['h2','Parar'],['bullet',''],['h2','Começar'],['bullet','']]],['Viagem',[['h1','Viagem'],['h2','Documentos'],['todo',''],['h2','Mala'],['todo',''],['h2','Roteiro'],['numbered','']]],['Banco de dados',[['h1','Banco de dados'],['ndb','']]],['Contatos',[['h1','Contatos'],['ndb_crm','']]],['Mídia e voz',[['h1','Mídia'],['media','']]]];
function addBlocks(l){const p=P(),i=p.blocks.findIndex(b=>b.id===lastFocusedBlockId),n=l.map(a=>{const b=createDefaultBlock(a[0]);if(a[1]){if(b.type==='toggle')b.title=a[1];else b.text=E(a[1])}return b});p.blocks.splice(i<0?p.blocks.length:i+1,0,...n);rn()}
window.openTpl=()=>openCustomModal(`<div class="p-4 text-xs space-y-2 max-h-[88vh] overflow-y-auto"><div class="flex justify-between"><h3 class="font-semibold text-sm">Modelos de página</h3><button onclick="closeAllModals()" class="hm-b">×</button></div><div class="n-text-muted">Insere os blocos na página atual, depois do bloco em foco.</div><div class="grid grid-cols-2 gap-1.5">${TPL.map((t,i)=>`<button class="hm-b justify-start" onclick="tplGo(${i})">${t[0]}</button>`).join('')}</div></div>`);
window.tplGo=i=>{addBlocks(TPL[i][1]);closeAllModals();showToast('Modelo inserido')};
/* ---- organização da página ---- */
window.openOutline=()=>{const h=P().blocks.filter(b=>/^h[123]$/.test(b.type));openCustomModal(`<div class="p-4 text-xs space-y-1 max-h-[80vh] overflow-y-auto"><div class="flex justify-between mb-1"><h3 class="font-semibold text-sm">Navegador de títulos</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>${h.map(b=>`<button class="w-full text-left px-2 py-1.5 rounded-lg n-hover truncate" style="padding-left:${8+(+b.type[1]-1)*16}px" onclick="goBlk('${b.id}')">${E(pl(b)||'(sem título)')}</button>`).join('')||'<div class="n-text-muted p-3">Nenhum título nesta página.</div>'}</div>`)};
window.goBlk=id=>{closeAllModals();const e=document.querySelector(`.notion-editable[data-block-id="${id}"]`);if(e){e.scrollIntoView({behavior:'smooth',block:'center'});e.focus()}};
const fmtMd=()=>{const p=P();let n=0;return ['# '+(p.title||'Sem título'),''].concat(p.blocks.map(b=>{const t=pl(b),m=/^h([123])$/.exec(b.type);if(b.type!=='numbered')n=0;if(m)return '#'.repeat(+m[1])+' '+t;if(b.type==='todo')return '- ['+(b.checked?'x':' ')+'] '+t;if(b.type==='bullet')return '- '+t;if(b.type==='numbered')return (++n)+'. '+t;if(b.type==='quote')return '> '+t;if(b.type==='callout')return '> 💡 '+t;if(b.type==='toggle')return '- '+(b.title||'')+(t&&b.title?'\n  '+pl({text:b.text}):'');
 if(b.type==='ndb'){const h=b.cols.map(c=>c.name);return '| '+h.join(' | ')+' |\n|'+h.map(()=>' --- |').join('')+'\n'+b.rows.map(r=>'| '+b.cols.map(c=>String(r.v[c.id]==null?'':r.v[c.id])).join(' | ')+' |').join('\n')}return t})).join('\n')};
const htmlx=()=>'<!doctype html><meta charset="utf-8"><title>'+E(P().title||'Página')+'</title><body style="font-family:system-ui;max-width:720px;margin:2rem auto;line-height:1.6"><h1>'+E(P().title||'')+'</h1>'+P().blocks.map(b=>{const t=b.text||b.title||'';return /^h[123]$/.test(b.type)?`<${b.type}>${t}</${b.type}>`:b.type==='todo'?`<p>${b.checked?'☑':'☐'} ${t}</p>`:b.type==='bullet'?`<ul><li>${t}</li></ul>`:b.type==='quote'?`<blockquote>${t}</blockquote>`:`<p>${t}</p>`}).join('');
const slug=()=>W(P().title||'pagina').join('-').toLowerCase()||'pagina';
window.pgOp=k=>{const p=P(),bs=p.blocks,tx=/^(h[123]|todo|bullet|numbered|quote|callout)$/,isT=b=>b.type==='todo';
 const O={empty:()=>{const n=bs.length;p.blocks=bs.filter(b=>!(tx.test(b.type)||b.type===DT)||pl(b).trim());showToast((n-p.blocks.length)+' bloco(s) vazio(s) removido(s)');rn()},
 num:()=>{const c=[0,0,0];bs.forEach(b=>{const m=/^h([123])$/.exec(b.type);if(!m)return;const l=+m[1]-1;c[l]++;for(let i=l+1;i<3;i++)c[i]=0;b.text=c.slice(0,l+1).join('.')+'. '+(b.text||'').replace(/^\d+(\.\d+)*\.\s/,'')});rn()},
 unnum:()=>{bs.forEach(b=>{if(/^h[123]$/.test(b.type))b.text=(b.text||'').replace(/^\d+(\.\d+)*\.\s/,'')});rn()},
 fold:()=>{bs.forEach(b=>{if(b.type==='toggle')b.open=false});rn()},unfold:()=>{bs.forEach(b=>{if(b.type==='toggle')b.open=true});rn()},
 all:()=>{bs.forEach(b=>{if(isT(b))b.checked=true});rn()},none:()=>{bs.forEach(b=>{if(isT(b))b.checked=false});rn()},
 end:()=>{const o=[];let r=[];const f=()=>{o.push(...r.filter(b=>!b.checked),...r.filter(b=>b.checked));r=[]};bs.forEach(b=>{if(isT(b))r.push(b);else{f();o.push(b)}});f();p.blocks=o;rn()},
 deldone:()=>{p.blocks=bs.filter(b=>!(isT(b)&&b.checked));rn()},count:()=>{const t=bs.filter(isT),d=t.filter(b=>b.checked).length;showToast(d+' de '+t.length+' tarefas concluídas'+(t.length?' ('+Math.round(d/t.length*100)+'%)':''))},
 copymd:()=>{const t=fmtMd();navigator.clipboard?navigator.clipboard.writeText(t).then(()=>showToast('Markdown copiado')):showToast('Cópia indisponível')},
 md:()=>dl(slug()+'.md','text/markdown',fmtMd()),txt:()=>dl(slug()+'.txt','text/plain',(p.title||'')+'\n\n'+bs.map(pl).join('\n')),html:()=>nsDownloadHtml(),json:()=>dl(slug()+'.json','application/json',JSON.stringify(p,null,1))};O[k]()};
window.openImport=()=>openCustomModal('<div class="p-4 text-xs space-y-2"><h3 class="font-semibold text-sm">Importar texto ou Markdown</h3><div class="n-text-muted">Títulos (#), listas (-, 1.), tarefas (- [ ]) e citações (>) viram blocos.</div><textarea id="im-t" class="cs-in w-full" rows="9"></textarea><div class="flex justify-end gap-1.5"><button onclick="closeAllModals()" class="hm-b">Cancelar</button><button onclick="impGo()" class="hm-b hm-p">Inserir na página</button></div></div>');
window.impGo=()=>{const l=[];$('im-t').value.split('\n').forEach(x=>{if(!x.trim())return;let m;if(m=/^(#{1,3})\s+(.*)/.exec(x))l.push(['h'+m[1].length,m[2]]);else if(m=/^\s*[-*]\s+\[( |x)\]\s*(.*)/i.exec(x)){l.push(['todo',m[2]]);if(m[1]!==' ')l[l.length-1].push(1)}else if(m=/^\s*[-*•]\s+(.*)/.exec(x))l.push(['bullet',m[1]]);else if(m=/^\s*\d+[.)]\s+(.*)/.exec(x))l.push(['numbered',m[1]]);else if(m=/^>\s?(.*)/.exec(x))l.push(['quote',m[1]]);else l.push([DT,x])});
 const p=P(),i=p.blocks.findIndex(b=>b.id===lastFocusedBlockId),n=l.map(a=>{const b=createDefaultBlock(a[0]);b.text=E(a[1]);if(a[2])b.checked=true;return b});p.blocks.splice(i<0?p.blocks.length:i+1,0,...n);closeAllModals();rn();showToast(n.length+' bloco(s) inserido(s)')};
/* ---- registro das ferramentas e menus ---- */
const reg=(g,l,fn,ic)=>l.forEach(a=>RB_TOOLS.push({id:g+'-'+a[0],g:g,ti:a[1],fn:fn.replace('#',a[0]),i:ic||a[2],lab:1}));
reg('Caixa e código',[['title','Título (pt-BR)'],['swap','iNVERTER caixa'],['dot','dot.case'],['train','Train-Case'],['nopunct','Sem pontuação'],['letters','Só letras'],['spaced','L e t r a s'],['revw','Inverter palavras'],['sortw','Ordenar palavras'],['htag','Hashtags']],"tx2('#')");
reg('Conversão',[['ext','Número → extenso'],['rom','Número → romano'],['unrom','Romano → número'],['brl','Moeda R$'],['bin','Texto → binário'],['unbin','Binário → texto'],['hex','Texto → hex'],['unhex','Hex → texto'],['morse','Morse'],['unmorse','Morse → texto'],['esc','Escapar HTML']],"tx2('#')");
reg('Extrair',[['mail','E-mails'],['url','Links'],['nums','Números'],['tags','#Hashtags']],"tx2('#')");
reg('Listas',[['l2c','Linhas → vírgulas'],['c2l','Vírgulas → linhas'],['tomd','Tabela Markdown'],['pad','01. 02. 03.'],['alpha','a) b) c)'],['romL','I. II. III.'],['sortn','Ordenar numérico'],['sortl','Ordenar por tamanho'],['dup','Duplicar']],"tx2('#')");
reg('Datas',[['hoje','Hoje'],['amanha','Amanhã'],['ontem','Ontem'],['d7','Em 7 dias'],['d30','Em 30 dias'],['seg','Próxima segunda'],['dsem','Dia da semana'],['mes','Mês e ano'],['sem','Semana do ano']],"in2('#')");
reg('Rápidos',[['st','Status 🟢🟡🔴'],['star','Estrelas ★'],['prog','Barra de progresso'],['tbl','Tabela Markdown'],['chk','Checklist'],['tl','Linha do tempo'],['todo','⚑ A fazer'],['rev','[REVISAR]'],['sig','Assinatura'],['qa','Citação com autor'],['nh','Cabeçalho de nota']],"in2('#')");
reg('Avançado',[['a','Buscar ferramenta (Ctrl+Shift+P)','search','openToolSearch()'],['b','Analisar texto','scan-text','openAnalysis()'],['c','Editar linhas…','list','openLines()'],['d','Gerador (senha, números…)','hash','openGen()'],['e','Caracteres Unicode (3000+)','sigma','openUni()'],['f','Modelos de página','layout-list','openTpl()']].map(a=>[a[0],a[1],a[2],a[3]]),'#');
RB_TOOLS.filter(t=>t.g==='Avançado').forEach((t,i)=>{t.fn=['openToolSearch()','openAnalysis()','openLines()','openGen()','openUni()','openTpl()'][i]});
const PG=[['Página',[['outline','Navegador de títulos','openOutline()'],['num','Numerar títulos','pgOp(\'num\')'],['unnum','Remover numeração','pgOp(\'unnum\')'],['empty','Remover blocos vazios','pgOp(\'empty\')'],['fold','Recolher toggles','pgOp(\'fold\')'],['unfold','Expandir toggles','pgOp(\'unfold\')'],['imp','Importar texto/Markdown','openImport()']]],['Tarefas',[['all','Marcar todas','pgOp(\'all\')'],['none','Desmarcar todas','pgOp(\'none\')'],['end','Concluídas ao fim','pgOp(\'end\')'],['deldone','Excluir concluídas','pgOp(\'deldone\')'],['count','Contar progresso','pgOp(\'count\')']]],['Exportar',[['copymd','Copiar Markdown','pgOp(\'copymd\')'],['md','Baixar .md','pgOp(\'md\')'],['txt','Baixar .txt','pgOp(\'txt\')'],['html','Baixar .html','pgOp(\'html\')'],['json','Baixar .json','pgOp(\'json\')']]]];
PG.forEach(g=>g[1].forEach(a=>RB_TOOLS.push({id:'pg-'+a[0],g:g[0],ti:a[1],fn:a[2],lab:1})));
const mais=RB_MENUS['Mais'];delete RB_MENUS['Mais'];
RB_MENUS['Efeitos'].gs.push('Luz e cor','Movimento','Rótulos');RB_MENUS['Texto'].gs.push('Caixa e código','Conversão','Extrair');RB_MENUS['Linhas'].gs.push('Listas');RB_MENUS['Inserir'].gs.push('Datas','Rápidos');
RB_MENUS['Avançado']={i:'sparkles',gs:['Avançado']};RB_MENUS['Organizar']={i:'layout-list',gs:['Página','Tarefas','Exportar']};RB_MENUS['Mais']=mais;
})();

/* ===== v8: PAINEL DE CORES, MENUS ESTÁVEIS, NOVOS ESTILOS E FERRAMENTAS DE TEXTO ===== */
(function(){
const $=i=>document.getElementById(i),E=escapeHtml,A=escapeAttr,cl2=s=>String(s||'').replace(/["'\\<>&`$]/g,'').trim();
const sel=()=>{restoreRange();const s=getSelection();return s&&!s.isCollapsed?s.toString():''},put=t=>{document.execCommand('insertText',false,t);syncFocusedBlockFromDOM()},NEED='Selecione um trecho de texto primeiro';
/* ---- popups: um de cada vez, sem sobreposição ---- */
const POPS=['rb-pop','fp-pop','cl-pop'];
window.closePops=ex=>POPS.forEach(i=>{const p=$(i);if(p&&i!==ex)p.classList.add('hidden')});
const _rm=rbMenu;rbMenu=function(k,b){closePops('rb-pop');_rm(k,b)};
const _fp=openFontPicker;openFontPicker=function(b){closePops('fp-pop');_fp(b)};
const _oc=openCustomModal;openCustomModal=function(){closePops();return _oc.apply(this,arguments)};
document.addEventListener('click',e=>{const p=$('cl-pop');if(p&&!p.classList.contains('hidden')&&!p.contains(e.target)&&!e.target.closest('[data-clbtn]'))p.classList.add('hidden')});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePops()});
document.addEventListener('scroll',e=>{if(e.target&&e.target.id==='formatting-ribbon')closePops()},true);
let LW=innerWidth;window.addEventListener('resize',()=>{if(innerWidth!==LW){LW=innerWidth;closePops()}});
/* ---- painel de cores ---- */
const HU=[0,20,40,55,90,140,175,200,220,260,290,325],LS=[90,76,62,48,34,22],
h2x=(h,s,l)=>{s/=100;l/=100;const k=n=>(n+h/30)%12,a=s*Math.min(l,1-l),f=n=>Math.round(255*(l-a*Math.max(-1,Math.min(k(n)-3,Math.min(9-k(n),1))))).toString(16).padStart(2,'0');return '#'+f(0)+f(8)+f(4)},
x2h=c=>{const n=parseInt(c.slice(1),16),r=(n>>16)/255,g=(n>>8&255)/255,b=(n&255)/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2,d=mx-mn;let h=0,s=0;if(d){s=d/(1-Math.abs(2*l-1));h=mx===r?((g-b)/d+6)%6:mx===g?(b-r)/d+2:(r-g)/d+4;h*=60}return [Math.round(h),Math.round(s*100),Math.round(l*100)]},
ok=c=>/^#[0-9a-f]{6}$/i.test(c),rgba=(c,a)=>{const n=parseInt(c.slice(1),16);return a>=100?c:`rgba(${n>>16},${n>>8&255},${n&255},${a/100})`},
CS={tab:'t',c:'#60a5fa',c2:'#c084fc',tgt:1,ang:90,al:100,ow:1,gl:8};
const css=()=>{const c=rgba(CS.c,CS.al);return CS.tab==='t'?`color:${c};`:CS.tab==='h'?`background-color:${c};border-radius:.2em;padding:0 .1em;`:CS.tab==='g'?`background-image:linear-gradient(${CS.ang}deg,${CS.c},${CS.c2});-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;`:`${CS.ow?`-webkit-text-stroke:${CS.ow}px ${CS.c};`:''}${CS.gl?`text-shadow:0 0 ${CS.gl}px ${CS.c};`:''}`};
const RMV={t:'color:inherit;',h:'background-color:transparent;',g:'background-image:none;-webkit-text-fill-color:currentColor;',o:'-webkit-text-stroke:0;text-shadow:none;'};
function remember(c){AppState.clRecent=[c].concat((AppState.clRecent||[]).filter(x=>x!==c)).slice(0,14);scheduleSave();const i=$('clr-ind');if(i&&CS.tab==='t')i.style.borderBottomColor=c}
function apply(css){restoreRange();const s=getSelection();if(!s||s.isCollapsed||!s.toString().trim())return showToast(NEED);wrapSelectionWithStyle(css)}
const sw=c=>`<button onmousedown="event.preventDefault()" onclick="clPick('${c}')" class="cl-sw" title="${c}" style="background:${c}"></button>`;
function prev(){const p=$('cl-prev');if(p)p.setAttribute('style',css()+'font-size:15px;font-weight:600;display:inline-block;padding:2px 8px')}
window.clPick=c=>{if(CS.tab==='g'&&CS.tgt===2)CS.c2=c;else CS.c=c;if(CS.tab==='t'||CS.tab==='h'){apply(css());remember(c)}clUI()};
window.clLive=(k,v)=>{if(k==='hex'){if(!ok(v))return;CS.c=v.toLowerCase()}else if(k==='sys')CS.c=v;else if(k==='hsl'){CS.c=h2x(+$('cl-h').value,+$('cl-s').value,+$('cl-l').value)}else CS[k]=+v;
 if(k!=='hex'&&$('cl-hex'))$('cl-hex').value=CS.c;if(k!=='hsl'&&k!=='al'&&k!=='ang'&&k!=='ow'&&k!=='gl'&&ok(CS.c)){const h=x2h(CS.c);['h','s','l'].forEach((n,i)=>{const e=$('cl-'+n);if(e)e.value=h[i]})}prev();const b=$('cl-cur');if(b)b.style.background=CS.c};
window.clApply=()=>{apply(css());remember(CS.c);clUI()};window.clRemove=()=>apply(RMV[CS.tab]);
window.clTab=t=>{CS.tab=t;clUI()};window.clTgt=n=>{CS.tgt=n;clUI()};
window.clSave=()=>{const f=AppState.clFav||[];if(!f.includes(CS.c))AppState.clFav=f.concat([CS.c]).slice(-20);scheduleSave();clUI()};
window.clDel=c=>{AppState.clFav=(AppState.clFav||[]).filter(x=>x!==c);scheduleSave();clUI()};
const rng=(id,k,a,b,v,st)=>`<input id="${id}" type="range" class="ic-rng" min="${a}" max="${b}" step="${st||1}" value="${v}" oninput="clLive('${k}',this.value)">`;
function clUI(){const p=$('cl-pop');if(!p)return;const h=x2h(ok(CS.c)?CS.c:'#60a5fa'),T=[['t','Texto'],['h','Realce'],['g','Gradiente'],['o','Contorno e brilho']];
 let g='';LS.forEach(l=>HU.forEach(x=>g+=sw(h2x(x,l>80?90:78,l))));for(let i=0;i<12;i++)g+=sw(h2x(0,0,Math.round(100-i*100/11)));
 const rec=(AppState.clRecent||[]).map(sw).join(''),fav=(AppState.clFav||[]).map(c=>`<span class="relative inline-flex">${sw(c)}<b onclick="clDel('${c}')" class="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-black/70 text-white text-[9px] leading-[14px] text-center cursor-pointer">×</b></span>`).join('');
 p.innerHTML=`<div class="flex gap-1 p-2 pb-1 overflow-x-auto shrink-0">${T.map(a=>`<button class="ic-chip shrink-0 ${CS.tab===a[0]?'on':''}" onmousedown="event.preventDefault()" onclick="clTab('${a[0]}')">${a[1]}</button>`).join('')}</div><div class="p-2 pt-1 space-y-2 overflow-y-auto flex-1 min-h-0 text-[11px]">
 <div class="flex items-center gap-2"><span id="cl-prev">Aa Texto de exemplo</span><span class="flex-1"></span><button class="hm-b" onmousedown="event.preventDefault()" onclick="clRemove()">Remover</button><button class="hm-b hm-p" onmousedown="event.preventDefault()" onclick="clApply()">Aplicar</button></div>
 ${CS.tab==='g'?`<div class="flex gap-1">${[[1,'Cor 1',CS.c],[2,'Cor 2',CS.c2]].map(a=>`<button class="ic-chip ${CS.tgt===a[0]?'on':''}" onmousedown="event.preventDefault()" onclick="clTgt(${a[0]})"><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${a[2]};margin-right:4px"></i>${a[1]}</button>`).join('')}</div>`:''}
 <div class="flex flex-wrap gap-[3px]">${g}</div>
 <div class="flex items-center gap-1.5"><i id="cl-cur" style="width:26px;height:26px;border-radius:7px;background:${CS.c};border:1px solid rgba(127,127,127,.4);flex:none"></i><input id="cl-hex" class="cs-in" style="width:92px" value="${CS.c}" oninput="clLive('hex',this.value)" maxlength="7"><label class="hm-b cursor-pointer">Sistema<input type="color" class="hidden" value="${ok(CS.c)?CS.c:'#60a5fa'}" oninput="clLive('sys',this.value)"></label><button class="hm-b" onmousedown="event.preventDefault()" onclick="clSave()">★ Salvar</button></div>
 <label class="ic-row"><span class="ic-lbl" style="width:78px">Matiz</span>${rng('cl-h','hsl',0,360,h[0])}</label><label class="ic-row"><span class="ic-lbl" style="width:78px">Saturação</span>${rng('cl-s','hsl',0,100,h[1])}</label><label class="ic-row"><span class="ic-lbl" style="width:78px">Brilho</span>${rng('cl-l','hsl',0,100,h[2])}</label><label class="ic-row"><span class="ic-lbl" style="width:78px">Opacidade</span>${rng('cl-a','al',5,100,CS.al)}</label>
 ${CS.tab==='g'?`<label class="ic-row"><span class="ic-lbl" style="width:78px">Ângulo</span>${rng('cl-an','ang',0,360,CS.ang,5)}</label>`:''}${CS.tab==='o'?`<label class="ic-row"><span class="ic-lbl" style="width:78px">Contorno</span>${rng('cl-ow','ow',0,4,CS.ow,.5)}</label><label class="ic-row"><span class="ic-lbl" style="width:78px">Brilho</span>${rng('cl-gl','gl',0,30,CS.gl)}</label>`:''}
 ${rec?`<div><div class="hm-h">Recentes</div><div class="flex flex-wrap gap-[3px]">${rec}</div></div>`:''}${fav?`<div><div class="hm-h">Salvas</div><div class="flex flex-wrap gap-1">${fav}</div></div>`:''}</div>`;prev()}
window.openColors=(btn,tab)=>{let p=$('cl-pop');if(!p){p=document.createElement('div');p.id='cl-pop';document.body.appendChild(p)}
 if(!p.classList.contains('hidden')&&p.dataset.t===(tab||'t')){p.classList.add('hidden');return}
 closePops('cl-pop');p.dataset.t=tab||'t';CS.tab=tab||'t';btn.setAttribute('data-clbtn','1');p.className='fixed z-[65] n-bg-popup n-shadow border n-border-strong rounded-xl animate-pop flex flex-col overflow-hidden';
 const r=btn.getBoundingClientRect(),w=Math.min(340,innerWidth-16);p.style.width=w+'px';p.style.left=Math.max(8,Math.min(r.left,innerWidth-w-8))+'px';
 if(innerHeight-r.bottom<300&&r.top>innerHeight-r.bottom){p.style.top='auto';p.style.bottom=(innerHeight-r.top+6)+'px';p.style.maxHeight=Math.max(200,r.top-14)+'px'}else{p.style.bottom='auto';p.style.top=r.bottom+6+'px';p.style.maxHeight=Math.max(200,innerHeight-r.bottom-18)+'px'}
 clUI()};
{const i=RB_TOOLS.findIndex(t=>t.id==='txtc');if(i>=0)RB_TOOLS.splice(i,2,{id:'colors',g:'Cor',ti:'Cor do texto',l:'<b id="clr-ind" style="border-bottom:3px solid #60a5fa;line-height:1.1">A</b> ▾',fn:"openColors(this,'t')"},{id:'hlcolors',g:'Cor',ti:'Realce e mais cores',l:'<b style="background:#fde04799;padding:0 4px;border-radius:3px">ab</b> ▾',fn:"openColors(this,'h')"})}
/* ---- novos estilos (inline) ---- */
const HL=[['Amarelo','#fde047'],['Verde','#86efac'],['Azul','#93c5fd'],['Rosa','#f9a8d4'],['Laranja','#fdba74'],['Roxo','#d8b4fe'],['Cinza','#d4d4d8'],['Vermelho','#fca5a5']],
SU=[['Ondulado vermelho','underline wavy #ef4444'],['Ondulado azul','underline wavy #3b82f6'],['Ondulado verde','underline wavy #22c55e'],['Tracejado','underline dashed'],['Pontilhado','underline dotted'],['Duplo','underline double'],['Sobrelinha','overline'],['Tachado vermelho','line-through #ef4444'],['Tachado duplo','line-through double']],
STY=[].concat(HL.map(a=>['Realces',a[0],`background-color:${a[1]}aa;border-radius:.2em;padding:0 .12em`,1]),HL.map(a=>['Etiquetas',a[0],`background:${a[1]};color:#18181b;padding:0 .55em;border-radius:99px;font-size:.88em;font-weight:600`,1]),SU.map(a=>['Sublinhados',a[0],`text-decoration:${a[1]};text-underline-offset:.18em`,1]),
[['.7em','Minúsculo'],['.85em','Pequeno'],['1em','Normal'],['1.2em','Médio'],['1.5em','Grande'],['2em','Enorme'],['3em','Gigante']].map(a=>['Tamanho',a[1],`font-size:${a[0]}`]),
[['-.05em','Apertado'],['0','Normal'],['.05em','Aberto'],['.12em','Largo'],['.25em','Muito largo'],['.5em','Extra largo']].map(a=>['Letras',a[1],`letter-spacing:${a[0]}`]),
[['Maiúsculas','text-transform:uppercase'],['Minúsculas','text-transform:lowercase'],['Iniciais','text-transform:capitalize'],['Versaletes','font-variant:small-caps'],['Oblíquo','font-style:oblique 12deg'],['Normal','font-style:normal;font-weight:400;text-transform:none'],['Peso 100','font-weight:100'],['Peso 200','font-weight:200'],['Peso 800','font-weight:800'],['Peso 900','font-weight:900'],['Mono','font-family:var(--font-mono)'],['Serifa','font-family:Georgia,serif'],['Sem serifa','font-family:system-ui,sans-serif'],['Manuscrita','font-family:cursive']].map(a=>['Fonte extra',a[0],a[1],a[0].startsWith('Peso')||a[0]==='Mono'||a[0]==='Serifa'||a[0]==='Manuscrita'||a[0]==='Oblíquo'||/^[MIV]/.test(a[0])?1:0]),
[['Girar 5°','display:inline-block;transform:rotate(5deg)'],['Girar −5°','display:inline-block;transform:rotate(-5deg)'],['Girar 90°','display:inline-block;transform:rotate(90deg)'],['Girar 180°','display:inline-block;transform:rotate(180deg)'],['Espelhar','display:inline-block;transform:scaleX(-1)'],['Esticar','display:inline-block;transform:scaleX(1.3)'],['Comprimir','display:inline-block;transform:scaleX(.75)'],['Alto','display:inline-block;transform:scaleY(1.4)']].map(a=>['Giro',a[0],a[1]]),
[['Sombra suave','text-shadow:0 2px 6px rgba(0,0,0,.35)'],['Sombra dura','text-shadow:2px 2px 0 rgba(0,0,0,.5)'],['Brilho branco','text-shadow:0 0 8px #fff,0 0 16px #fff'],['Desfoque','filter:blur(2px)'],['Opaco 50%','opacity:.5'],['Opaco 25%','opacity:.25'],['Caixa fina','border:1px solid currentColor;padding:0 .35em;border-radius:.3em'],['Caixa tracejada','border:1px dashed currentColor;padding:0 .35em;border-radius:.3em'],['Faixa lateral','border-left:3px solid var(--accent-color);padding-left:.5em'],['Fundo suave','background:rgba(127,127,127,.16);padding:0 .3em;border-radius:.3em'],['Inverso','background:var(--text-primary);color:var(--bg-main);padding:0 .3em;border-radius:.2em']].map(a=>['Suaves',a[0],a[1],1]));
window.stl=i=>{restoreRange();apply(STY[i][2])};
STY.forEach((a,i)=>RB_TOOLS.push({id:'sty-'+i,g:a[0],ti:a[1],fn:`stl(${i})`,sty:a[3]?a[2]:'',lab:1}));
const _rb=rbBtn;rbBtn=function(t,p,m){return m&&t.sty?`<button onmousedown="event.preventDefault();${t.fn}" class="${p} rounded-md n-hover shrink-0 whitespace-nowrap border n-border text-[11px]"><span style="${A(t.sty)}">${E(t.ti)}</span></button>`:_rb(t,p,m)};
/* ---- mais ferramentas de texto ---- */
const nm=s=>(s.match(/-?\d+(?:[.,]\d+)?/g)||[]).map(x=>parseFloat(x.replace(',','.'))),fm=x=>(+x.toFixed(4)).toString().replace('.',','),
cv=f=>s=>s.replace(/-?\d+(?:[.,]\d+)?/g,m=>fm(f(parseFloat(m.replace(',','.'))))),
ws=(s,n)=>{const o=[];let l='';s.split(/\s+/).forEach(w=>{if(l&&(l+' '+w).length>n){o.push(l);l=w}else l=l?l+' '+w:w});if(l)o.push(l);return o.join('\n')},
ml=s=>Math.max.apply(null,s.split('\n').map(l=>l.length)),
O2={dupw:s=>s.replace(/\b([A-Za-zÀ-ÿ]+)(\s+\1\b)+/gi,'$1'),punct:s=>s.replace(/\s+([,.;:!?])/g,'$1').replace(/([,;:!?])(?=[A-Za-zÀ-ÿ])/g,'$1 '),dsp:s=>s.replace(/ {2,}/g,' '),dec2:s=>s.replace(/(\d),(\d)/g,'$1.$2'),dec3:s=>s.replace(/(\d)\.(\d)/g,'$1,$2'),sc:s=>s.replace(/([.!?]\s+)([a-zà-ÿ])/g,(m,a,b)=>a+b.toUpperCase()),
qte:s=>s.split('\n').map(l=>l.trim()?'“'+l+'”':l).join('\n'),par:s=>s.split('\n').map(l=>l.trim()?'('+l+')':l).join('\n'),w60:s=>s.split('\n').map(l=>ws(l,60)).join('\n'),w80:s=>s.split('\n').map(l=>ws(l,80)).join('\n'),
ctr:s=>{const m=ml(s);return s.split('\n').map(l=>' '.repeat(Math.max(0,Math.floor((m-l.length)/2)))+l).join('\n')},box:s=>{const m=ml(s),b='─'.repeat(m+2);return '┌'+b+'┐\n'+s.split('\n').map(l=>'│ '+l+' '.repeat(m-l.length)+' │').join('\n')+'\n└'+b+'┘'},plain:s=>s,
c2f:cv(x=>x*9/5+32),f2c:cv(x=>(x-32)*5/9),km2mi:cv(x=>x*0.621371),mi2km:cv(x=>x*1.609344),kg2lb:cv(x=>x*2.204623),lb2kg:cv(x=>x*0.453592),cm2in:cv(x=>x/2.54),in2cm:cv(x=>x*2.54),
cpf:s=>s.replace(/\b(\d{3})\.?(\d{3})\.?(\d{3})-?(\d{2})\b/g,'$1.$2.$3-$4'),tel:s=>s.replace(/\(?(\d{2})\)?\s?(9?\d{4})-?(\d{4})\b/g,'($1) $2-$3'),cep:s=>s.replace(/\b(\d{5})-?(\d{3})\b/g,'$1-$2'),mil:s=>s.replace(/\b\d{4,}\b/g,m=>(+m).toLocaleString('pt-BR')),d2i:s=>s.replace(/\b(\d{2})\/(\d{2})\/(\d{4})\b/g,'$3-$2-$1'),i2d:s=>s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g,'$3/$2/$1'),
h1:s=>s.split('\n').map(l=>'# '+l).join('\n'),h2:s=>s.split('\n').map(l=>'## '+l).join('\n'),h3:s=>s.split('\n').map(l=>'### '+l).join('\n'),fence:s=>'```\n'+s+'\n```',comm:s=>'<!-- '+s+' -->',ul:s=>s.split('\n').map(l=>l.trim()?'- '+l:l).join('\n'),mdl:s=>{const u=prompt('Endereço do link:','https://');return u?'['+s+']('+u+')':s},
calc:s=>{try{const r=calcEval(s.replace(/,/g,'.').replace(/[x×]/gi,'*').replace(/÷/g,'/'));return Number.isFinite(r)?s+' = '+fm(r):s}catch(e){return s}},sum:s=>s+'\nSoma: '+fm(nm(s).reduce((a,x)=>a+x,0)),avg:s=>{const n=nm(s);return s+'\nMédia: '+fm(n.length?n.reduce((a,x)=>a+x,0)/n.length:0)},max:s=>s+'\nMaior: '+fm(Math.max.apply(null,nm(s))),min:s=>s+'\nMenor: '+fm(Math.min.apply(null,nm(s))),cnt:s=>s+'\nQuantidade: '+nm(s).length};
window.tx3=k=>{const t=sel();if(!t)return showToast(NEED);const r=O2[k](t);if(r===t&&k!=='plain')return showToast('Nada para alterar');put(r)};
const reg=(g,l)=>l.forEach(a=>RB_TOOLS.push({id:'t3-'+a[0],g:g,ti:a[1],fn:`tx3('${a[0]}')`,lab:1}));
reg('Corrigir',[['plain','Limpar formatação'],['dupw','Palavras repetidas'],['punct','Espaços na pontuação'],['dsp','Espaços duplos'],['sc','Maiúscula após ponto'],['dec2','Vírgula → ponto'],['dec3','Ponto → vírgula'],['qte','Aspas por linha'],['par','Parênteses por linha'],['w60','Quebrar em 60'],['w80','Quebrar em 80'],['ctr','Centralizar com espaços'],['box','Moldura ┌─┐']]);
reg('Unidades',[['c2f','°C → °F'],['f2c','°F → °C'],['km2mi','km → milhas'],['mi2km','milhas → km'],['kg2lb','kg → lb'],['lb2kg','lb → kg'],['cm2in','cm → pol'],['in2cm','pol → cm']]);
reg('Formatos',[['cpf','CPF 000.000.000-00'],['tel','Telefone (00) 00000-0000'],['cep','CEP 00000-000'],['mil','Separar milhares'],['d2i','Data → AAAA-MM-DD'],['i2d','Data → DD/MM/AAAA']]);
reg('Estrutura',[['h1','# Título 1'],['h2','## Título 2'],['h3','### Título 3'],['ul','Lista - '],['fence','Bloco de código'],['comm','Comentário <!-- -->'],['mdl','Link Markdown']]);
reg('Cálculo',[['calc','Calcular expressão'],['sum','Somar números'],['avg','Média'],['max','Maior'],['min','Menor'],['cnt','Contar números']]);
/* ---- menus ---- */
const mais=RB_MENUS['Mais'];delete RB_MENUS['Mais'];
RB_MENUS['Estilos']={i:'palette',gs:['Realces','Etiquetas','Sublinhados','Tamanho','Letras','Fonte extra','Giro','Suaves']};RB_MENUS['Ajustes']={i:'wrench',gs:['Corrigir','Unidades','Formatos','Estrutura','Cálculo']};RB_MENUS['Mais']=mais;
const cs=document.createElement('style');cs.textContent='.cl-sw{width:20px;height:20px;border-radius:6px;border:1px solid rgba(127,127,127,.35);flex:none}.cl-sw:active{transform:scale(.9)}#formatting-ribbon{scrollbar-width:none}#formatting-ribbon::-webkit-scrollbar{display:none}';document.head.appendChild(cs);
})();

renderRibbon();

window.__worxBootReady = function() { return bootstrapApp(); };

;// --- NEXT PATCH ---

(function(){
'use strict';
const $=id=>document.getElementById(id),E=escapeHtml;
const na=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,''),wd=s=>na(s).match(/[A-Za-z0-9]+/g)||[],L=s=>s.split(/\n/).map(x=>x.trim()).filter(Boolean),nm=s=>na(String(s)).toLowerCase();
/* ---------- dados ---------- */
const TX={camel:['camelCase',s=>wd(s).map((w,i)=>i?w[0].toUpperCase()+w.slice(1).toLowerCase():w.toLowerCase()).join('')],snake:['snake_case',s=>wd(s).join('_').toLowerCase()],kebab:['kebab-case',s=>wd(s).join('-').toLowerCase()],slug:['slug',s=>na(s).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')],noacc:['Sem acentos',na],spon:['aLtErNaDo',s=>[...s].map((c,i)=>i%2?c.toUpperCase():c.toLowerCase()).join('')],inv:['Inverter texto',s=>[...s].reverse().join('')],sent:['Frases',s=>s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase())],trim:['Limpar espaços',s=>s.replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').trim()],
sort:['A–Z',s=>L(s).sort((a,b)=>a.localeCompare(b,'pt')).join('\n')],rsort:['Z–A',s=>L(s).sort((a,b)=>b.localeCompare(a,'pt')).join('\n')],uniq:['Sem repetidas',s=>[...new Set(L(s))].join('\n')],rev:['Inverter linhas',s=>L(s).reverse().join('\n')],num:['Numerar',s=>L(s).map((l,i)=>`${i+1}. ${l}`).join('\n')],bul:['Marcadores',s=>L(s).map(l=>'• '+l).join('\n')],join:['Juntar linhas',s=>L(s).join(' ')],
quote:['“Aspas”',s=>'“'+s+'”'],par:['(Parênteses)',s=>'('+s+')'],brk:['[Colchetes]',s=>'['+s+']']};
const INS={date:['Data de hoje',()=>new Date().toLocaleDateString('pt-BR')],time:['Hora agora',()=>new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})],hr:['Divisória',()=>'────────────'],chk:['☑ Caixa',()=>'☑ '],arr:['Seta →',()=>'→ ']};
const FX3=[['fx3-3d','3D'],['fx3-comic','Quadrinho'],['fx3-sticker','Adesivo'],['fx3-vapor','Vapor'],['fx3-lava','Lava'],['fx3-matrix','Matrix'],['fx3-blueprint','Projeto'],['fx3-emboss','Relevo'],['fx3-ghost','Fantasma'],['fx3-neonpink','Neon rosa'],['fx3-neoncyan','Neon ciano'],['fx3-glass','Vidro'],['fx3-stripe','Faixas'],['fx3-box','Caixa'],['fx3-redstrike','Riscado'],['fx3-pastel','Pastel']];
const AN=[['an-float','Flutuar'],['an-shake','Tremer'],['an-bounce','Pular'],['an-swing','Balançar'],['an-heart','Batida'],['an-jelly','Gelatina'],['an-blink','Piscar'],['an-breathe','Respirar'],['an-flicker','Neon falhando'],['an-hue','Cores girando'],['an-flow','Gradiente fluindo'],['an-glowp','Brilho pulsante'],['an-sweep','Reflexo']];
const ST=[['sparkles','Efeitos','openFxStudio'],['image','Capas','openCoverGallery'],['shapes','Ícones','openIconSymbolVaultModal'],['droplet','Temas','openThemeCustomizerModal'],['layout-template','Modelos','openTemplatesModal'],['baseline','Fontes','openFontManager'],['search','Localizar','openFindReplace'],['omega','Símbolos','openSymbols'],['timer','Pomodoro','pomoToggle'],['layout-dashboard','Hub','openToolsHub']];
const CATS=window.TL=[{k:'Texto',i:'type',g:['Fonte','Estilo','Caixa','Transformar','Limpar'],x:['tx']},{k:'Estilos',i:'palette',g:['Cor','Efeitos','Realces','Etiquetas','Sublinhados','Luz e cor','Suaves','Giro','Rótulos'],x:['fx3']},{k:'Animações',i:'wand-sparkles',g:['Movimento'],x:['an']},{k:'Parágrafo',i:'align-left',g:['Alinhar','Espaço','Recuo','Linhas','Tamanho','Letras','Fonte extra']},{k:'Organizar',i:'layout-list',g:['Página','Tarefas','Estrutura','Corrigir']},{k:'Dados',i:'calculator',g:['Unidades','Formatos','Cálculo','Avançado','Utilitários']},{k:'Estúdios',i:'boxes',x:['st']}];
const cats=()=>{const used=new Set(CATS.flatMap(c=>c.g||[])),left=[...new Set(RB_TOOLS.map(t=>t.g))].filter(g=>!used.has(g));return left.length?[...CATS,{k:'Mais',i:'ellipsis',g:left}]:CATS};
/* ---------- ações de texto ---------- */
function putText(t){restoreRange();if(!document.execCommand('insertText',false,t))showToast('Clique no texto onde quer inserir');else syncFocusedBlockFromDOM()}
function txApply(k){restoreRange();const s=getSelection(),t=s&&!s.isCollapsed?s.toString():'';if(!t)return showToast('Selecione um trecho de texto primeiro');putText(TX[k][1](t))}
/* ---------- dock de ferramentas ---------- */
let dock=null,cur='Texto',anchor=null,q='';
const S=(t,b)=>`<div class="tl-h">${t}</div><div class="tl-row">${b}</div>`;
const chips=(keys,a,map)=>keys.map(k=>`<button class="tl-chip" data-a="${a}" data-v="${k}">${E(map[k][0])}</button>`).join('');
const cls=(list,noPrev)=>list.map(([c,l])=>`<button class="tl-chip" data-a="cls" data-v="${c}"><span class="${noPrev&&noPrev.includes(c)?'':c}">${l}</span></button>`).join('');
const leg=ts=>ts.map(t=>rbBtn(t,'px-1.5 py-0.5',true)).join('');
function paneHTML(c){let h='';
  (c.g||[]).forEach(g=>{const ts=RB_TOOLS.filter(t=>t.g===g);if(ts.length)h+=S(g,leg(ts))});
  (c.x||[]).forEach(x=>{if(typeof x==='function')h+=x(c);
    if(x==='tx')h+=S('Converter',chips(['camel','snake','kebab','slug','noacc','spon','inv','sent','trim'],'tx',TX))+S('Linhas',chips(['sort','rsort','uniq','rev','num','bul','join'],'tx',TX))+S('Envolver',chips(['quote','par','brk'],'tx',TX))+S('Inserir',chips(Object.keys(INS),'ins',INS));
    if(x==='fx3')h+=S('Novos estilos',cls(FX3));
    if(x==='an')h+=S('Movimento',cls(AN,['an-blink']))+'<div class="tl-note">Selecione o texto antes. Funciona melhor em palavras curtas.</div>';
    if(x==='st')h+=S('Abrir',ST.filter(s=>typeof window[s[2]]==='function').map(([i,n,f])=>`<button class="tl-chip" data-a="fn" data-v="${f}" style="display:inline-flex;gap:5px;align-items:center"><i data-lucide="${i}" class="w-3 h-3"></i>${n}</button>`).join(''))});
  return h||'<div class="tl-empty">Nada aqui ainda.</div>'}
function searchHTML(v){const k=nm(v);let h='';
  const lt=RB_TOOLS.filter(t=>nm(t.ti||t.l||'').includes(k));if(lt.length)h+=leg(lt);
  const pick=(map,a)=>Object.keys(map).filter(x=>nm(map[x][0]).includes(k)).map(x=>`<button class="tl-chip" data-a="${a}" data-v="${x}">${E(map[x][0])}</button>`).join('');
  h+=pick(TX,'tx')+pick(INS,'ins');
  h+=[[FX3],[AN]].map(([l])=>cls(l.filter(([c,n])=>nm(n).includes(k)),['an-blink'])).join('');
  h+=(window.TLS||[]).map(f=>f(k)).join('');
  return h?`<div class="tl-row">${h}</div>`:'<div class="tl-empty">Nenhuma ferramenta encontrada.</div>'}
function show(k){const all=cats(),c=all.find(x=>x.k===k)||all[0];cur=c.k;
  dock.querySelector('.tl-rail').innerHTML=all.map(x=>`<button class="tl-cat${x.k===cur&&!q?' on':''}" data-a="cat" data-v="${x.k}" title="${x.k}"><i data-lucide="${x.i}" class="w-4 h-4"></i></button>`).join('');
  dock.querySelector('.tl-pane').innerHTML=q?searchHTML(q):paneHTML(c);
  document.querySelectorAll('[data-tl]').forEach(b=>b.classList.toggle('on',!dock.hidden&&b.dataset.tl===cur));
  lucide.createIcons()}
function build(){dock=document.createElement('div');dock.id='tl-dock';dock.hidden=true;
  dock.innerHTML='<div class="tl-top"><i data-lucide="search" class="w-3.5 h-3.5" style="color:var(--text-muted);flex:none"></i><input placeholder="Buscar ferramenta…" autocomplete="off"><button class="tl-x" data-a="x" title="Fechar (Esc)"><i data-lucide="x" class="w-3.5 h-3.5"></i></button></div><div class="tl-body"><div class="tl-rail"></div><div class="tl-pane"></div></div>';
  document.body.appendChild(dock);
  dock.addEventListener('mousedown',e=>{if(!e.target.closest('input,select'))e.preventDefault()});
  dock.addEventListener('mousedown',e=>{if(!e.target.closest('input,select'))restoreRange()},true);
  dock.querySelector('input').addEventListener('input',e=>{q=e.target.value.trim();show(cur)});
  dock.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a,v=b.dataset.v;
    if(a==='cat'){q='';dock.querySelector('input').value='';show(v)}
    else if(a==='cls'){restoreRange();wrapSelectionSpanClass(v)}
    else if(a==='tx')txApply(v);
    else if(a==='it'){restoreRange();const it=window.TLI&&TLI[v];if(it)it.a()}
    else if(a==='ins')putText(INS[v][1]());
    else if(a==='fn'){closeDock();if(typeof window[v]==='function')window[v]()}
    else if(a==='x')closeDock()})}
function place(a){const W=Math.min(376,innerWidth-16);let l=(innerWidth-W)/2,t='64px',b='auto';
  if(a){const r=a.getBoundingClientRect();l=Math.max(8,Math.min(r.left,innerWidth-W-8));
    if(innerHeight-r.bottom<330&&r.top>innerHeight-r.bottom){b=innerHeight-r.top+6+'px';t='auto'}else t=r.bottom+6+'px'}
  Object.assign(dock.style,{width:W+'px',left:l+'px',top:t,bottom:b})}
window.openDock=function(k,a){if(!dock)build();k=k||cur;
  if(!dock.hidden&&a&&a===anchor&&k===cur&&!q){closeDock();return}
  anchor=a||anchor;q='';dock.querySelector('input').value='';dock.hidden=false;place(a);show(k)};
window.closeDock=function(){if(!dock)return;dock.hidden=true;document.querySelectorAll('[data-tl]').forEach(b=>b.classList.remove('on'))};
window.rbMenu=function(k,b){const m=window.RB_MENUS&&RB_MENUS[k],all=cats(),c=m&&all.find(x=>(x.g||[]).some(g=>m.gs.includes(g)));openDock(c?c.k:'Texto',b)};
/* ---------- faixa de formatação enxuta ---------- */
const SEP='<div class="w-px h-4 bg-white/10 mx-0.5 shrink-0"></div>',KEEP=['font','size','b','i','u','s','code','link','txtc','hlc'];
window.renderRibbon=function(){const el=$('formatting-ribbon');if(!el)return;const c=rbCfg();
  const base=RB_TOOLS.filter(t=>KEEP.includes(t.id)&&!c.off.includes(t.id)).map(t=>rbBtn(t,'px-1.5 py-0.5')).join('');
  const btns=cats().filter(x=>x.rb).map(x=>`<button data-tl="${x.k}" onmousedown="event.preventDefault()" onclick="openDock('${x.k}',this)" title="${x.k}" class="tl-rb"><i data-lucide="${x.i}" class="w-3.5 h-3.5"></i><span>${x.k}</span></button>`).join('');
  el.innerHTML=base+SEP+btns+'<button onclick="openRibbonSettings()" title="Personalizar barra" class="tl-rb ml-auto"><i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i></button>';lucide.createIcons()};
/* ---------- botões de acesso ---------- */
const tg=$('toggle-ribbon-btn');
if(tg&&!$('tl-open-btn')){const b=tg.cloneNode(false);b.id='tl-open-btn';b.title='Ferramentas (Ctrl+/)';b.setAttribute('data-tl','*');b.setAttribute('onclick',"openDock(null,this)");b.removeAttribute('onmousedown');b.innerHTML='<i data-lucide="layout-grid" class="w-4 h-4"></i>';tg.after(b)}
const st=$('selection-toolbar'),cm=$('toolbar-color-menu');
if(st){const lim=[...st.querySelectorAll('button')].find(b=>(b.title||'').startsWith('Limpar formatação'));
  if(lim)lim.insertAdjacentHTML('beforebegin','<button data-tl="*" onmousedown="event.preventDefault();openDock(null,this)" title="Mais ferramentas" class="px-2 py-0.5 rounded n-hover"><i data-lucide="layout-grid" class="w-3 h-3"></i></button>')}
/* ---------- correção: menus que somem ---------- */
let pin=false,inClick=false,inPop=0;const wasOpen={};
addEventListener('pointerdown',e=>{pin=!!e.target.closest('#selection-toolbar,#tl-dock');inPop=e.target.closest('#fp-pop,#cl-pop')?Date.now()+700:0;
  if(dock&&!dock.hidden&&!e.target.closest('#tl-dock,[data-tl]'))closeDock()},true);
addEventListener('click',()=>{inClick=true;setTimeout(()=>{inClick=false})},true);
addEventListener('keydown',e=>{if(e.key==='Escape'){pin=false;closeDock()}
  else if((e.ctrlKey||e.metaKey)&&e.key==='/'){e.preventDefault();openDock(null,$('tl-open-btn'))}
  else if(!e.ctrlKey&&!e.metaKey&&(e.key.length===1||e.key==='Backspace'))pin=false},true);
new MutationObserver(ms=>{for(const m of ms){const t=m.target,id=t.id;if(!id)continue;const h=t.classList.contains('hidden');
  if(id==='selection-toolbar'){if(h&&pin)t.classList.remove('hidden')}
  else if(id==='toolbar-color-menu'){if(h&&wasOpen[id]&&inClick&&pin)t.classList.remove('hidden');wasOpen[id]=!t.classList.contains('hidden')}
  else if(id==='cl-pop'){if(h&&wasOpen[id]&&inClick&&Date.now()<inPop)t.classList.remove('hidden');wasOpen[id]=!t.classList.contains('hidden')}}
}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
window.toggleToolbarColorMenu=function(e){e.stopPropagation();if(cm)cm.classList.toggle('hidden')};
document.addEventListener('selectionchange',()=>requestAnimationFrame(()=>{if(!st||st.classList.contains('hidden'))return;
  const r=st.getBoundingClientRect(),s=getSelection();let l=r.left,t=r.top;l=Math.max(8,Math.min(l,innerWidth-r.width-8));
  if(t<8&&s&&s.rangeCount&&!s.isCollapsed)t=s.getRangeAt(0).getBoundingClientRect().bottom+8;
  st.style.left=l+'px';st.style.top=Math.max(8,t)+'px'}));
renderRibbon();lucide.createIcons();
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
const $=id=>document.getElementById(id),E=escapeHtml,NEED='Selecione um trecho de texto primeiro',nm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
/* ===== desfazer / refazer (histórico por página) ===== */
const H={};let tmr;
const pg=()=>getCurrentPage(),snap=()=>{const p=pg();return p?JSON.stringify(p):null};
function ent(){const p=pg();if(!p)return null;return H[p.id]||(H[p.id]={u:[],r:[],c:snap()})}
function cap(){const h=ent();if(!h)return;const s=snap();if(s===h.c)return;h.u.push(h.c);if(h.u.length>(s.length>1.5e6?15:80))h.u.shift();h.c=s;h.r=[]}
function go(from,to){cap();const h=ent();if(!h||!h[from].length)return showToast(from==='u'?'Nada para desfazer':'Nada para refazer');
  const bid=getTargetBlockForFormatting();h[to].push(h.c);h.c=h[from].pop();const p=pg(),o=JSON.parse(h.c);
  Object.keys(p).forEach(k=>delete p[k]);Object.assign(p,o);renderAll();scheduleSave();showToast(from==='u'?'Desfeito':'Refeito');
  setTimeout(()=>{try{if(bid)focusBlockEnd(bid)}catch{}},30)}
const undo=()=>go('u','r'),redo=()=>go('r','u');
const _ss=scheduleSave;window.scheduleSave=function(){clearTimeout(tmr);tmr=setTimeout(cap,600);return _ss.apply(this,arguments)};
addEventListener('beforeinput',ent,true);addEventListener('keydown',ent,true);addEventListener('pointerdown',()=>{ent();cap()},true);
/* ===== utilidades ===== */
const seg=s=>window.Intl&&Intl.Segmenter?Array.from(new Intl.Segmenter('pt',{granularity:'grapheme'}).segment(s),x=>x.segment):[...s];
const selT=()=>{restoreRange();const s=getSelection();return s&&!s.isCollapsed?s.toString():''};
function putT(t){if(!document.execCommand('insertText',false,t))showToast('Clique no texto onde quer inserir');else syncFocusedBlockFromDOM()}
const blk=()=>getTargetBlockForFormatting(),L=s=>s.split('\n').map(x=>x.trim()).filter(Boolean),NUM=/-?\d+(?:[.,]\d+)?/g,nums=s=>(s.match(NUM)||[]).map(x=>+x.replace(',','.'));
const I=window.TLI=[],add=(k,g,l,a,p)=>I.push({k,g,l,a,p});
const sty=(k,g,l,css,p)=>add(k,g,l,()=>{if(!selT())return showToast(NEED);wrapSelectionWithStyle(css)},p||css);
const tx=(g,l,f)=>add('Converter',g,l,()=>{const t=selT();if(!t)return showToast(NEED);putT(f(t))});
const ins=(k,g,l,f,p)=>add(k,g,l,()=>{restoreRange();putT(String(f()))},p);
const call=(k,g,l,n,...a)=>add(k,g,l,()=>typeof window[n]==='function'?window[n](...a):showToast('Indisponível nesta versão'));
/* ===== cores, brilhos, gradientes ===== */
const C='Vermelho:ef4444,Laranja:f97316,Âmbar:f59e0b,Amarelo:eab308,Lima:84cc16,Verde:22c55e,Esmeralda:10b981,Turquesa:14b8a6,Ciano:06b6d4,Céu:0ea5e9,Azul:3b82f6,Índigo:6366f1,Violeta:8b5cf6,Roxo:a855f7,Magenta:d946ef,Rosa:ec4899,Carmim:f43f5e,Marrom:a16207,Cinza:94a3b8,Grafite:475569,Preto:111111,Branco:ffffff,Coral:ff7f50,Menta:98ffd0,Lavanda:c4b5fd,Pêssego:fdba74,Ouro:d4af37,Bordô:9f1239,Marinho:1e3a8a,Oliva:65a30d'.split(',').map(x=>x.split(':'));
C.forEach(([n,h])=>{h='#'+h;sty('Cores','Cor do texto',n,'color:'+h);sty('Cores','Realce',n,`background:${h}66;border-radius:3px;padding:0 2px`);
  sty('Brilho','Neon',n,`color:${h};text-shadow:0 0 6px ${h},0 0 14px ${h},0 0 28px ${h}`);sty('Brilho','Contorno',n,`-webkit-text-stroke:1.2px ${h};color:transparent`);sty('Brilho','Sombra dura',n,`text-shadow:2px 2px 0 ${h}`)});
const G='Aurora:60a5fa,c084fc;Pôr do sol:f97316,ec4899;Oceano:06b6d4,3b82f6;Ouro:fde047,d97706;Esmeralda:34d399,059669;Lavanda:c4b5fd,f0abfc;Fogo:fde047,f97316,dc2626;Gelo:e0f2fe,38bdf8;Menta:a7f3d0,22d3ee;Rosé:fbcfe8,f472b6;Neon:22d3ee,a855f7;Floresta:86efac,166534;Crepúsculo:6366f1,ec4899,f97316;Cereja:fb7185,9f1239;Céu:7dd3fc,818cf8;Pêssego:fed7aa,fb7185;Cobre:fdba74,92400e;Galáxia:312e81,a855f7,ec4899;Limão:fde047,84cc16;Mar:0ea5e9,14b8a6;Uva:8b5cf6,4c1d95;Vulcão:ef4444,7f1d1d;Algodão:fbcfe8,bfdbfe;Prata:e2e8f0,94a3b8;Tropical:facc15,22c55e,06b6d4;Sakura:fbcfe8,fda4af;Mistério:0f172a,6366f1;Outono:f59e0b,b45309;Arco-íris:ef4444,f59e0b,22c55e,3b82f6,a855f7;Candy:f472b6,60a5fa'.split(';').map(x=>x.split(':'));
G.forEach(([n,c])=>{const g=`linear-gradient(90deg,${c.split(',').map(x=>'#'+x)})`;
  sty('Gradientes','Texto',n,`background:${g};-webkit-background-clip:text;background-clip:text;color:transparent`);
  sty('Gradientes','Fundo',n,`background:${g};color:#fff;text-shadow:0 1px 2px rgba(0,0,0,.45);border-radius:4px;padding:0 5px`)});
/* ===== bordas, fontes, medidas, giros ===== */
[['solid','Linha'],['dotted','Pontos'],['dashed','Traços'],['wavy','Onda'],['double','Dupla']].forEach(([s,l])=>C.slice(0,12).forEach(([n,h])=>sty('Bordas','Sublinhado '+l,n,`text-decoration:underline ${s} #${h};text-underline-offset:3px;text-decoration-thickness:2px`)));
['solid','dashed','dotted','double'].forEach(s=>C.slice(0,8).forEach(([n,h])=>sty('Bordas','Moldura '+s,n,`border:${s==='double'?3:2}px ${s} #${h};border-radius:6px;padding:0 5px`)));
const FN='Roboto,Poppins,Montserrat,Lato,Open Sans,Nunito,Raleway,Oswald,Bebas Neue,Lobster,Pacifico,Dancing Script,Satisfy,Great Vibes,Permanent Marker,Press Start 2P,Orbitron,Righteous,Fredoka,Comfortaa,Abril Fatface,Cinzel,Lora,Crimson Text,EB Garamond,Space Grotesk,DM Serif Display,Archivo Black,Anton,Bangers,Special Elite,Courier Prime,Fira Code,Source Code Pro,Rubik,Quicksand,Josefin Sans,Cormorant Garamond,Shadows Into Light,Indie Flower'.split(',');
FN.forEach(n=>sty('Fontes','Família',n,`font-family:'${n}',sans-serif`));
[10,11,12,13,14,16,18,20,24,28,32,40,48,64,80,96].forEach(n=>sty('Medidas','Tamanho',n+' px','font-size:'+n+'px',''));
[100,200,300,400,500,600,700,800,900].forEach(n=>sty('Medidas','Peso','Peso '+n,'font-weight:'+n,'font-weight:'+n));
[-.05,-.02,.04,.08,.12,.2,.3,.5].forEach(n=>sty('Medidas','Espaço entre letras',n+' em','letter-spacing:'+n+'em',''));
[.2,.4,.6,.8].forEach(n=>sty('Medidas','Opacidade',n*100+'%','opacity:'+n,'opacity:'+n));
[['uppercase','CAIXA ALTA'],['lowercase','caixa baixa'],['capitalize','Capitalizar']].forEach(([v,l])=>sty('Medidas','Caixa visual',l,'text-transform:'+v,''));
sty('Medidas','Caixa visual','Versalete','font-variant:small-caps','');sty('Medidas','Caixa visual','Oblíquo','font-style:oblique 12deg','');
[-45,-12,-6,-3,3,6,12,45,90,180].forEach(n=>sty('Girar','Girar','Girar '+n+'°',`display:inline-block;transform:rotate(${n}deg)`,''));
[['scaleX(-1)','Espelhar ↔'],['scaleY(-1)','Espelhar ↕'],['skewX(-12deg)','Inclinar ←'],['skewX(12deg)','Inclinar →'],['translateY(-3px)','Elevar'],['translateY(3px)','Abaixar'],['scale(1.2)','Ampliar 120%'],['scale(.8)','Reduzir 80%']].forEach(([t,l])=>sty('Girar','Transformar',l,`display:inline-block;transform:${t}`,''));
/* ===== edição de texto (Converter) ===== */
const mp=(u,l,d)=>s=>[...s].map(c=>{const n=c.codePointAt(0);return n>64&&n<91?String.fromCodePoint(u+n-65):n>96&&n<123?String.fromCodePoint(l+n-97):d&&n>47&&n<58?String.fromCodePoint(d+n-48):c}).join('');
const SMC='ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ',UPD='ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz',
rom=n=>[[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']].reduce((r,[v,s])=>{while(n>=v){r+=s;n-=v}return r},''),
MO='a .-,b -...,c -.-.,d -..,e .,f ..-.,g --.,h ....,i ..,j .---,k -.-,l .-..,m --,n -.,o ---,p .--.,q --.-,r .-.,s ...,t -,u ..-,v ...-,w .--,x -..-,y -.--,z --..,0 -----,1 .----,2 ..---,3 ...--,4 ....-,5 .....,6 -....,7 --...,8 ---..,9 ----.'.split(',').map(x=>x.split(' ')),
tr=(f)=>s=>{try{return f(s)}catch{return s}},fm=(s,f)=>s.replace(NUM,m=>f(+m.replace(',','.'))),
st=(s,f)=>{const n=nums(s);return n.length?s+' = '+f(n):s};
[['Fontes unicode',[['Negrito serifado',mp(0x1D400,0x1D41A,0x1D7CE)],['Negrito',mp(0x1D5D4,0x1D5EE,0x1D7EC)],['Itálico',mp(0x1D608,0x1D622)],['Negrito itálico',mp(0x1D63C,0x1D656)],['Monoespaçado',mp(0x1D670,0x1D68A,0x1D7F6)],['Largura total',mp(0xFF21,0xFF41,0xFF10)],['Círculos',mp(0x24B6,0x24D0)],['Quadrados',mp(0x1F130,0x1F130)],['Riscado',s=>[...s].map(c=>c+'\u0336').join('')],['Sublinhado',s=>[...s].map(c=>c+'\u0332').join('')],['Versalete',s=>[...s.toLowerCase()].map(c=>/[a-z]/.test(c)?SMC[c.charCodeAt(0)-97]:c).join('')],['De cabeça p/ baixo',s=>[...s.toLowerCase()].reverse().map(c=>/[a-z]/.test(c)?UPD[c.charCodeAt(0)-97]:c).join('')],['Espaçado',s=>[...s].join(' ')]]],
['Caixa',[['MAIÚSCULAS',s=>s.toUpperCase()],['minúsculas',s=>s.toLowerCase()],['Cada Palavra',s=>s.toLowerCase().replace(/(^|\s)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase())],['iNVERTER',s=>[...s].map(c=>c===c.toUpperCase()?c.toLowerCase():c.toUpperCase()).join('')]]],
['Linhas',[['Por tamanho',s=>L(s).sort((a,b)=>a.length-b.length).join('\n')],['Embaralhar',s=>L(s).sort(()=>Math.random()-.5).join('\n')],['Sem linhas vazias',s=>s.split('\n').filter(x=>x.trim()).join('\n')],['Aparar linhas',s=>s.split('\n').map(x=>x.trim()).join('\n')],['☐ Caixas',s=>L(s).map(l=>'☐ '+l).join('\n')],['> Citar',s=>L(s).map(l=>'> '+l).join('\n')],['Recuar',s=>s.split('\n').map(l=>'    '+l).join('\n')],['Traço -',s=>L(s).map(l=>'- '+l).join('\n')],['Romanos',s=>L(s).map((l,i)=>rom(i+1)+'. '+l).join('\n')],['Ponto final',s=>L(s).map(l=>/[.!?]$/.test(l)?l:l+'.').join('\n')],['Inverter palavras',s=>s.split(/\s+/).reverse().join(' ')],['Linhas → vírgulas',s=>L(s).join(', ')],['Vírgulas → linhas',s=>s.split(/\s*,\s*/).join('\n')]]],
['Limpeza',[['Espaços duplos',s=>s.replace(/ {2,}/g,' ')],['Sem quebras',s=>s.replace(/\s*\n\s*/g,' ')],['Sem emojis',s=>s.replace(/\p{Extended_Pictographic}\uFE0F?/gu,'')],['Sem números',s=>s.replace(/\d+/g,'')],['Sem pontuação',s=>s.replace(/[^\p{L}\p{N}\s]/gu,'')],['Sem HTML',s=>s.replace(/<[^>]*>/g,'')],['Aspas retas',s=>s.replace(/[“”]/g,'"').replace(/[‘’]/g,"'")],['Aspas curvas',s=>s.replace(/"([^"]*)"/g,'“$1”').replace(/'/g,'’')],['Reticências …',s=>s.replace(/\.{3}/g,'…')],['Travessão —',s=>s.replace(/ - /g,' — ')],['Sem links',s=>s.replace(/https?:\/\/\S+/g,'')],['Sem hashtags',s=>s.replace(/#\p{L}[\p{L}\p{N}_]*/gu,'')],['Aparar',s=>s.trim()],['Sem espaços',s=>s.replace(/\s+/g,'')]]],
['Codificar',[['Base64',tr(s=>btoa(unescape(encodeURIComponent(s))))],['De Base64',tr(s=>decodeURIComponent(escape(atob(s))))],['URL',s=>encodeURIComponent(s)],['De URL',tr(s=>decodeURIComponent(s))],['Entidades HTML',s=>E(s)],['De entidades',s=>{const t=document.createElement('textarea');t.innerHTML=s;return t.value}],['ROT13',s=>s.replace(/[a-z]/gi,c=>String.fromCharCode((c<='Z'?90:122)>=(c=c.charCodeAt(0)+13)?c:c-26))],['Binário',s=>[...s].map(c=>c.charCodeAt(0).toString(2).padStart(8,'0')).join(' ')],['Hexadecimal',s=>[...s].map(c=>c.charCodeAt(0).toString(16)).join(' ')],['Morse',s=>[...nm(s)].map(c=>(MO.find(m=>m[0]===c)||[0,c==' '?'/':''])[1]).join(' ')],['Texto JSON',s=>JSON.stringify(s)]]],
['Números',[['Somar',s=>st(s,n=>+n.reduce((a,b)=>a+b,0).toFixed(6))],['Média',s=>st(s,n=>+(n.reduce((a,b)=>a+b,0)/n.length).toFixed(6))],['Máximo',s=>st(s,n=>Math.max(...n))],['Mínimo',s=>st(s,n=>Math.min(...n))],['Contar números',s=>st(s,n=>n.length)],['Em R$',s=>fm(s,n=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))],['Milhares',s=>fm(s,n=>n.toLocaleString('pt-BR'))],['Em %',s=>fm(s,n=>n+'%')]]],
['Envolver',[['**Negrito**',s=>'**'+s+'**'],['_Itálico_',s=>'_'+s+'_'],['`Código`',s=>'`'+s+'`'],['~~Riscado~~',s=>'~~'+s+'~~'],['==Marca==',s=>'=='+s+'=='],['# Título',s=>'# '+s],['## Subtítulo',s=>'## '+s],['{ Chaves }',s=>'{'+s+'}'],['« Francesas »',s=>'«'+s+'»'],['‘ Simples ’',s=>'‘'+s+'’'],['<b>',s=>'<b>'+s+'</b>'],['<i>',s=>'<i>'+s+'</i>']]]].forEach(([g,l])=>l.forEach(([n,f])=>tx(g,n,f)));
/* ===== inserir: símbolos, emojis, data, textos ===== */
const SY={'Setas':'←↑→↓↔↕↖↗↘↙⇐⇑⇒⇓⇔➜➤➔↩↪⟲⟳⇄⇅','Matemática':'±×÷≠≈≤≥∞√∑∏∫∂∆∇∈∉∪∩⊂⊃⊆⊇∧∨¬∀∃∅°‰¼½¾²³','Moedas':'$€£¥₹₽₩₿¢₺₴₪','Grego':'αβγδεζηθικλμνξοπρστυφχψωΩΣΔΠΦΨΘΛ','Formas':'●○◆◇■□▲△▼▽★☆♥♦♠♣✓✔✗✘☑☒☐✦✧','Pontuação':'…–—•·«»“”‘’§¶†‡©®™№'};
Object.entries(SY).forEach(([g,s])=>seg(s).forEach(c=>ins('Símbolos',g,c,()=>c,'font-size:14px')));
seg('😀😂😍🥰😎🤔😅😭😡🥳🙏👍👎👏💪🔥✨🎉💡📌📎📝📅⏰✅❌⚠️❗❓💬📢🚀🎯📈📉💰🏆⭐🌟🌈☀️🌙🍀🌸🍎☕🎵🎧📚🔒🔑🧠❤️💙💚💛💜🖤').forEach(c=>ins('Emojis','Populares',c,()=>c,'font-size:15px'));
const D=new Date(),LO='Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.';
[['Data curta',()=>new Date().toLocaleDateString('pt-BR')],['Data longa',()=>new Date().toLocaleDateString('pt-BR',{day:'numeric',month:'long',year:'numeric'})],['Dia da semana',()=>new Date().toLocaleDateString('pt-BR',{weekday:'long'})],['Data ISO',()=>new Date().toISOString().slice(0,10)],['Hora',()=>new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})],['Data e hora',()=>new Date().toLocaleString('pt-BR')],['Timestamp',()=>Date.now()],['UUID',()=>crypto.randomUUID()],['Número 1–100',()=>1+Math.floor(Math.random()*100)],['Lorem curto',()=>LO.split(',')[0]+'.'],['Lorem médio',()=>LO],['Lorem longo',()=>LO+' Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.'],['Saudação',()=>{const h=new Date().getHours();return h<12?'Bom dia':h<18?'Boa tarde':'Boa noite'}],['Divisória',()=>'────────────']].forEach(([n,f])=>ins('Inserir','Dinâmico',n,f));
/* ===== blocos, edição, página, temas ===== */
[['paragraph','Parágrafo'],['h1','Título 1'],['h2','Título 2'],['h3','Título 3'],['todo','Tarefa'],['bullet','Lista'],['numbered','Lista numerada'],['toggle','Alternável'],['callout','Destaque'],['quote','Citação'],['divider','Divisor'],['toc','Índice'],['simpletable','Tabela'],['spreadsheet','Planilha'],['database','Banco de dados'],['code','Código'],['math','Equação'],['image','Imagem'],['bookmark','Favorito'],['timer','Cronômetro'],['progress','Progresso'],['canvas','Desenho']].forEach(([t,l],i)=>{call('Blocos','Adicionar no fim',l,'insertQuickBlockAtEnd',t);if(i<10)add('Blocos','Converter bloco atual em',l,()=>{const b=blk();b?transformBlockById(b,t):showToast('Clique em um bloco')})});
const bk=f=>()=>{const b=blk();b?f(b):showToast('Clique em um bloco')},tg=()=>{const b=blk(),o=b&&pg().blocks.find(x=>x.id===b);o&&o.type==='todo'?toggleTodoBlock(b,!o.checked):showToast('Clique em uma tarefa')};
[['Desfazer',undo],['Refazer',redo],['Copiar',()=>{restoreRange();document.execCommand('copy')}],['Recortar',()=>{restoreRange();document.execCommand('cut');syncFocusedBlockFromDOM()}],['Colar',()=>navigator.clipboard.readText().then(putT,()=>showToast('Permita o acesso à área de transferência'))],['Selecionar tudo',()=>{restoreRange();document.execCommand('selectAll')}],['Duplicar bloco',bk(duplicateBlockById)],['Excluir bloco',bk(deleteBlockById)],['Mover bloco ↑',bk(b=>moveBlockStep(b,-1))],['Mover bloco ↓',bk(b=>moveBlockStep(b,1))],['Concluir tarefa',tg],['Limpar formatação',()=>clearSelectionFormatting()],['Pincel de formatação',()=>rbPainter()]].forEach(([n,f])=>add('Editar','Ações',n,f));
[['Salvar agora',()=>{StorageEngine.saveState(AppState);showToast('Salvo')}],['Instantâneo',()=>createManualSnapshot()],['Backup JSON',()=>exportWorkspaceJSON()],['Nova página',()=>createNewPage(null)],['Favoritar página',()=>toggleCurrentPageFavorite()],['Busca rápida',()=>openQuickFind()],['Localizar e substituir',()=>toggleFindReplaceBar()],['Barra lateral',()=>toggleSidebar()],['Modo foco',()=>toggleFocusMode()],['Modo TDAH',()=>toggleADHDMode()],['Lixeira',()=>openTrashModal()],['Modelos',()=>openTemplatesModal()],['Assistente',()=>toggleAssistantHub(true)],['Atalhos de teclado',()=>openShortcuts()]].forEach(([n,f])=>add('Página','Documento',n,f));
[['dark','Escuro'],['light','Claro'],['sepia','Sépia'],['jade','Jade'],['ruby','Rubi'],['indigo','Índigo'],['dracula','Drácula'],['midnight','Meia-noite'],['sunset','Entardecer'],['ocean','Oceano'],['cyber','Cyber'],['rose','Rosa'],['lavender','Lavanda'],['mint','Menta'],['sky','Céu']].forEach(([t,l])=>call('Página','Tema',l,'setTheme',t));
/* ===== categorias novas no painel ===== */
const chip=(it,i)=>`<button class="tl-chip" data-a="it" data-v="${i}" title="${E(it.g+' · '+it.l)}">${it.p?`<span style="${E(it.p)}">${E(it.l)}</span>`:E(it.l)}</button>`;
const pane=k=>{const g={};I.forEach((it,i)=>{if(it.k===k)(g[it.g]=g[it.g]||[]).push(chip(it,i))});return Object.entries(g).map(([n,c])=>`<div class="tl-h">${n}</div><div class="tl-row">${c.join('')}</div>`).join('')};
const TL=window.TL;
[['Editar','pencil'],['Converter','case-sensitive'],['Cores','droplet'],['Gradientes','blend'],['Brilho','sun'],['Bordas','frame'],['Fontes','baseline'],['Medidas','ruler'],['Girar','rotate-cw'],['Símbolos','omega'],['Emojis','smile'],['Inserir','plus'],['Blocos','blocks'],['Página','file-text']].forEach(([k,i])=>TL.push({k,i,x:[()=>pane(k)]}));
const ORD='Editar,Texto,Converter,Estilos,Cores,Gradientes,Brilho,Bordas,Fontes,Medidas,Girar,Animações,Parágrafo,Símbolos,Emojis,Inserir,Blocos,Organizar,Dados,Página,Estúdios'.split(',');
TL.sort((a,b)=>ORD.indexOf(a.k)-ORD.indexOf(b.k));['Editar','Texto','Estilos','Animações','Parágrafo'].forEach(k=>{const c=TL.find(x=>x.k===k);if(c)c.rb=1});
(window.TLS=window.TLS||[]).push(k=>{const m=[];I.forEach((it,i)=>{if(m.length<90&&nm(it.l+' '+it.g).includes(k))m.push(chip(it,i))});return m.length?`<div class="tl-row">${m.join('')}</div>`:''});
const _rr=renderRibbon;window.renderRibbon=function(){_rr();const el=$('formatting-ribbon');if(el)el.insertAdjacentHTML('afterbegin','<button onmousedown="event.preventDefault();TLK.undo()" title="Desfazer (Ctrl+Z)" class="tl-rb"><i data-lucide="undo-2" class="w-3.5 h-3.5"></i></button><button onmousedown="event.preventDefault();TLK.redo()" title="Refazer (Ctrl+Y)" class="tl-rb"><i data-lucide="redo-2" class="w-3.5 h-3.5"></i></button>');lucide.createIcons()};
/* ===== atalhos de teclado ===== */
const al=a=>()=>setFocusedBlockAlign(a),bt=t=>()=>{const b=blk();b?transformBlockById(b,t):showToast('Clique em um bloco')},fx=c=>()=>{if(selT())wrapSelectionSpanClass(c);else showToast(NEED)};
const SC=[['ctrl+z','Desfazer',undo],['ctrl+y','Refazer',redo],['ctrl+shift+z','Refazer',redo,0,1],['ctrl+s','Salvar agora',()=>{StorageEngine.saveState(AppState);showToast('Salvo')},1],
['ctrl+e','Código inline',()=>wrapSelectionCode()],['ctrl+shift+x','Tachado',()=>execFormat('strikeThrough')],['ctrl+shift+h','Realce amarelo',()=>{restoreRange();execFormat('hiliteColor','#facc1566')}],
['shift+f3','Alternar maiúsculas',()=>{const t=selT();if(!t)return showToast(NEED);putT(t===t.toUpperCase()?t.toLowerCase():t===t.toLowerCase()?t.replace(/(^|\s)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase()):t.toUpperCase())}],
['ctrl+shift+>','Aumentar fonte',()=>rbStep(2)],['ctrl+shift+<','Diminuir fonte',()=>rbStep(-2)],
['ctrl+shift+0','Bloco: parágrafo',bt('paragraph')],['ctrl+shift+1','Bloco: título 1',bt('h1')],['ctrl+shift+2','Bloco: título 2',bt('h2')],['ctrl+shift+3','Bloco: título 3',bt('h3')],['ctrl+shift+4','Bloco: tarefa',bt('todo')],['ctrl+shift+5','Bloco: lista',bt('bullet')],['ctrl+shift+6','Bloco: citação',bt('quote')],['ctrl+shift+7','Bloco: destaque',bt('callout')],
['ctrl+shift+l','Alinhar à esquerda',al('left')],['ctrl+shift+e','Centralizar',al('center')],['ctrl+shift+r','Alinhar à direita',al('right')],['ctrl+shift+j','Justificar',al('justify')],
['ctrl+]','Aumentar recuo',()=>adjustFocusedBlockIndent(1)],['ctrl+[','Diminuir recuo',()=>adjustFocusedBlockIndent(-1)],
['ctrl+d','Duplicar bloco',bk(duplicateBlockById)],['ctrl+shift+backspace','Excluir bloco',bk(deleteBlockById)],['alt+arrowup','Mover bloco para cima',bk(b=>moveBlockStep(b,-1))],['alt+arrowdown','Mover bloco para baixo',bk(b=>moveBlockStep(b,1))],
['ctrl+enter','Novo bloco no fim',()=>insertQuickBlockAtEnd('paragraph')],['ctrl+shift+enter','Concluir tarefa',tg],
['ctrl+shift+f','Modo foco',()=>toggleFocusMode(),1],['ctrl+shift+s','Instantâneo da página',()=>createManualSnapshot(),1],['ctrl+shift+y','Alternar tema claro/escuro',()=>setTheme(document.documentElement.getAttribute('data-theme')==='light'?'dark':'light'),1],['f1','Lista de atalhos',()=>openShortcuts(),1]]
.map(([k,l,f,g,h])=>{const p=k.split('+'),key=p.pop();return{k,l,f,g,h,c:p.includes('ctrl'),s:p.includes('shift'),a:p.includes('alt'),key}});
const hit=(x,e)=>(e.ctrlKey||e.metaKey)===x.c&&e.shiftKey===x.s&&e.altKey===x.a&&(/^\d$/.test(x.key)?e.code==='Digit'+x.key:e.key.toLowerCase()===x.key);
addEventListener('keydown',e=>{if(e.isComposing)return;const t=e.target,typing=/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  for(const x of SC)if(hit(x,e)){if(typing&&!x.g)return;e.preventDefault();e.stopImmediatePropagation();try{x.f()}catch(err){console.error(err)}return}},true);
const LEG=[['ctrl+k','Busca rápida'],['ctrl+h','Localizar e substituir'],['ctrl+n','Nova página'],['ctrl+\\','Barra lateral'],['ctrl+shift+a','Modo TDAH'],['ctrl+space','Limpar formatação'],['ctrl+/','Painel de ferramentas'],['ctrl+b','Negrito'],['ctrl+i','Itálico'],['ctrl+u','Sublinhado'],['/','Menu de blocos'],['esc','Fechar menus']];
const fk=k=>k.split('+').map(x=>({arrowup:'↑',arrowdown:'↓',backspace:'⌫',enter:'Enter',esc:'Esc',space:'Espaço'}[x]||(x.length>1?x[0].toUpperCase()+x.slice(1):x.toUpperCase()))).join(' + ');
window.openShortcuts=function(){openCustomModal(`<div class="p-4 text-xs space-y-3"><div class="flex justify-between items-center border-b n-border pb-2"><h3 class="font-bold text-sm">Atalhos de teclado</h3><button onclick="closeAllModals()" class="text-base leading-none">×</button></div><div class="grid grid-cols-1 gap-x-6 max-h-[65vh] overflow-y-auto">${[...SC.filter(x=>!x.h).map(x=>[x.k,x.l]),...LEG].map(([k,l])=>`<div class="flex justify-between items-center gap-3 py-1 border-b n-border"><span>${l}</span><span class="font-mono n-text-muted whitespace-nowrap">${fk(k)}</span></div>`).join('')}</div><div class="n-text-muted">No Mac, use ⌘ no lugar de Ctrl.</div></div>`)};
window.TLK={undo,redo};
renderRibbon();lucide.createIcons();
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
const $=i=>document.getElementById(i),E=escapeHtml,sv=()=>{try{scheduleSave()}catch(e){}},TL=window.TL;
if(!TL||typeof window.openDock!=='function')return;
const _od=window.openDock,at=()=>{try{return AppState}catch(e){return {}}};
let curTab=at().rb2t||'Texto',mo=null,pn=null;
/* ---- nova categoria: Utilidades (revisar, criar, exportar, ambiente) ---- */
const U=[['Revisar',[['spell-check','Analisar texto','openAnalysis'],['replace','Localizar e substituir','toggleFindReplaceBar'],['list-ordered','Sumário','openOutline'],['text-cursor-input','Editar linhas','openLines']]],['Criar',[['dices','Gerador','openGen'],['omega','Unicode','openUni'],['layout-template','Modelos de página','openTpl']]],['Área de transferência',[['clipboard-copy','Copiar','rb2Cp'],['scissors','Recortar','rb2Ct'],['clipboard-paste','Colar texto','rb2Ps'],['text-select','Selecionar tudo','rb2Sa']]],['Exportar',[['copy','Copiar texto','rb2Copy'],['file-down','Markdown','rb2Md'],['file-text','Texto simples','rb2Txt']]],['Ambiente',[['focus','Modo foco','rb2Focus'],['palette','Tema','openThemeCustomizerModal'],['timer','Pomodoro','pomoToggle'],['brain','Modo TDAH','toggleADHDMode']]]];
const uHTML=()=>U.map(([t,a])=>{const b=a.filter(x=>typeof window[x[2]]==='function').map(([i,n,f])=>`<button class="tl-chip rb2-c" data-a="fn" data-v="${f}"><i data-lucide="${i}" class="w-3 h-3"></i>${n}</button>`).join('');return b?`<div class="tl-h">${t}</div><div class="tl-row">${b}</div>`:''}).join('');
if(!TL.some(c=>c.k==='Utilidades')){const i=TL.findIndex(c=>c.k==='Dados');TL.splice(i<0?TL.length:i+1,0,{k:'Utilidades',i:'wrench',g:[],x:[uHTML]})}
const pg=()=>{try{return getCurrentPage()}catch(e){return null}},txt=()=>{const p=pg();return p?p.blocks.map(b=>stripHtml(b.text||b.title||'')):[]};
const dl=(n,m,t)=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([t],{type:m}));a.download=n;document.body.appendChild(a);a.click();a.remove()};
const nm=()=>((pg()||{}).title||'pagina').replace(/[\\/:*?"<>|]+/g,'-').trim()||'pagina';
window.rb2Copy=()=>{const t=txt().join('\n');if(!t.trim())return showToast('A página está vazia');(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>showToast('Texto copiado'),()=>showToast('Não foi possível copiar'))};
window.rb2Txt=()=>{const t=txt().join('\n');if(!t.trim())return showToast('A página está vazia');dl(nm()+'.txt','text/plain',t)};
window.rb2Md=()=>{const p=pg();if(!p)return showToast('Abra uma página primeiro');let n=0;const o=['# '+(p.title||'Sem título'),''];p.blocks.forEach(b=>{const t=stripHtml(b.text||b.title||''),m=/^h([123])$/.exec(b.type);if(b.type!=='numbered')n=0;o.push(m?'#'.repeat(+m[1])+' '+t:b.type==='todo'?'- ['+(b.checked?'x':' ')+'] '+t:b.type==='bullet'?'- '+t:b.type==='numbered'?(++n)+'. '+t:b.type==='quote'?'> '+t:t)});dl(nm()+'.md','text/markdown',o.join('\n\n'))};
window.rb2Focus=()=>{try{rb2Close()}catch(e){}const on=document.body.classList.toggle('rb2-focus');showToast(on?'Modo foco ativado (Ctrl+Shift+F para sair)':'Modo foco desativado')};
/* ---- abas e faixa ---- */
const tabs=()=>{const u=new Set(TL.flatMap(c=>c.g||[])),l=[...new Set(RB_TOOLS.map(t=>t.g))].filter(g=>!u.has(g));return l.length?TL.concat([{k:'Mais',g:l}]):TL};
const pane=()=>{const d=$('tl-dock');return d&&d.querySelector('.tl-pane')};
let curCat='';const nz=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const IC=[['negrito','bold'],['italic','italic'],['sublinh','underline'],['tachad|riscad','strikethrough'],['codigo','code'],['remover link','unlink'],['link','link'],['camel','case-sensitive'],['snake','baseline'],['kebab','minus'],['slug','link-2'],['acento','eraser'],['alternad|inverter|inverso','arrow-up-down'],['sentenca','type'],['espaco|trim','scissors'],['a.z','arrow-down-a-z'],['z.a','arrow-down-z-a'],['repetid','filter'],['numer','list-ordered'],['marcador|lista','list'],['juntar','merge'],['aspas','quote'],['parent','parentheses'],['colchete','brackets'],['data','calendar'],['hora','clock'],['divis','separator-horizontal'],['caixa','square-check'],['seta','arrow-right'],['titulo|cabecalho','heading'],['tarefa','list-todo'],['citac','text-quote'],['destaque|callout','message-square-warning'],['tabela','table'],['imagem|foto','image'],['alternar|toggle','chevron-right'],['equac','sigma'],['video','video'],['coluna','columns-2'],['embed|mapa','globe'],['duplic','copy'],['exclu|apag|remov|lixeira','trash-2'],['mover','move'],['bloque','lock'],['favorit','star'],['export|baixar','download'],['imprim','printer'],['copiar','copy'],['colar','clipboard'],['limpar','eraser'],['buscar|localiz','search'],['substit','replace'],['ordenar','arrow-down-up'],['girar|rotac','rotate-cw'],['espelh','flip-horizontal'],['recuo','indent-increase'],['alinh','align-left']];
function iconize(p){p.querySelectorAll('.tl-row>button').forEach(b=>{if(b.classList.contains('rb2-c'))return;
 const lab=b.textContent.trim(),sp=b.querySelector('span[style],span[class]');if(!b.title&&lab)b.title=lab;
 if(b.querySelector('svg,i[data-lucide]')){[...b.childNodes].forEach(n=>{if(n.nodeType===3)n.remove()});return}
 if(sp&&lab.length>2&&/\p{L}/u.test(lab)&&curCat!=='Fontes'){sp.textContent='Aa';b.classList.add('rb2-sw');return}
 if(lab.length<=2||!/[\p{L}\p{N}]/u.test(lab))return;
 const k=nz(lab),r=IC.find(x=>new RegExp(x[0]).test(k));
 if(r){b.innerHTML='<i data-lucide="'+r[1]+'"></i>';b.classList.add('rb2-ic')}else b.classList.add('rb2-tx')});
 try{lucide.createIcons()}catch(e){}
 p.querySelectorAll('.tl-row i[data-lucide]').forEach(i=>{const b=i.closest('button');i.replaceWith(document.createTextNode(((b&&b.title)||'?').slice(0,2)))})}
function regroup(){const p=pane();if(!p||!p.firstElementChild||p.firstElementChild.classList.contains('rb2-g'))return;
 if(mo)mo.disconnect();const G=[];let g=null;
 [...p.children].forEach(k=>{const h=k.classList.contains('tl-h');if(h||!g){g={h:null,a:[]};G.push(g)}if(h)g.h=k;else g.a.push(k)});
 p.textContent='';
 G.forEach(x=>{const d=document.createElement('div'),r=x.a.find(a=>a.classList&&a.classList.contains('tl-row')),n=r?r.children.length:0;d.className='rb2-g';d.style.setProperty('--r',n>14?3:2);if(x.a.some(a=>a.querySelector&&a.querySelector('.rb2-c')))d.classList.add('big');x.a.forEach(a=>d.appendChild(a));if(x.h){x.h.className='rb2-gl';d.appendChild(x.h)}p.appendChild(d)});
 iconize(p);p.scrollLeft=0;if(mo)mo.observe(p,{childList:true})}
function mount(){const d=$('tl-dock'),s=$('rb2-strip');if(!d||!s)return;if(d.parentNode!==s)s.appendChild(d);const p=pane();if(p&&pn!==p){pn=p;mo=new MutationObserver(regroup);mo.observe(p,{childList:true})}regroup()}
let MS=[],op=-1,pi=0;const SM={k:'Buscar',i:'search',s:1,p:[{t:'Buscar',g:[]}]},gm=j=>j===-2?SM:MS[j];
const MENUS=[{k:'Fonte',i:'type',p:[{t:'Fonte',g:['Fonte','Espaço'],c:'Fontes'},{t:'Medidas',c:'Medidas'}]},
{k:'Texto',i:'bold',p:[{t:'Formato',g:['Estilo','Alinhar','Caixa','Recuo','Utilitários']},{t:'Transformar',c:'Texto'},{t:'Converter',c:'Converter'},{t:'Editar',c:'Editar'}]},
{k:'Parágrafo',i:'align-left',p:[{t:'Parágrafo',c:'Parágrafo'}]},
{k:'Cores',i:'droplet',p:[{t:'Cores',g:['Cor'],c:'Cores'},{t:'Gradientes',c:'Gradientes'},{t:'Brilho',c:'Brilho'},{t:'Bordas',c:'Bordas'}]},
{k:'Efeitos',i:'sparkles',p:[{t:'Estilos',c:'Estilos'},{t:'Animações',c:'Animações'},{t:'Partículas',c:'Partículas'},{t:'Girar',c:'Girar'}]},
{k:'Inserir',i:'plus',p:[{t:'Inserir',c:'Inserir'},{t:'Blocos',c:'Blocos'},{t:'Símbolos',c:'Símbolos'},{t:'Emojis',c:'Emojis'}]},
{k:'Organizar',i:'layout-list',p:[{t:'Organizar',c:'Organizar'},{t:'Página',c:'Página'}]},
{k:'Dados',i:'calculator',p:[{t:'Dados',c:'Dados'}]},
{k:'Extras',i:'boxes',p:[{t:'Extras',c:'Extras'}]},
{k:'Estúdios',i:'boxes',p:[{t:'Estúdios',c:'Estúdios'}]},
{k:'Utilidades',i:'wrench',p:[{t:'Utilidades',c:'Utilidades'}]}];
function buildMS(){const T=tabs(),has=k=>T.some(c=>c.k===k),gh=g=>RB_TOOLS.some(t=>t.g===g),used=new Set();
 const M=MENUS.map(m=>({k:m.k,i:m.i,p:m.p.map(q=>({t:q.t,g:(q.g||[]).filter(gh),c:q.c&&has(q.c)?q.c:null})).filter(q=>q.g.length||q.c)})).filter(m=>m.p.length);
 M.forEach(m=>m.p.forEach(q=>q.c&&used.add(q.c)));const ex=T.filter(c=>!used.has(c.k));
 if(ex.length)M.push({k:'Mais',i:'ellipsis',p:ex.map(c=>({t:c.k,g:[],c:c.k}))});MS=M}
function ensurePop(){let P=$('rb2-pop');if(P)return P;P=document.createElement('div');P.id='rb2-pop';P.setAttribute('onmousedown',"if(!event.target.closest('input,select'))event.preventDefault()");
 P.innerHTML='<div class="rb2-pt" id="rb2-pt"></div><div class="rb2-pb"><div id="rb2-cust"></div><div id="rb2-strip"></div></div>';
 P.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('[data-a="fn"]'))setTimeout(()=>rb2Close(),0)});document.body.appendChild(P);return P}
const anchor=()=>document.querySelector(op===-2?'#rb2-s':'.rb2-m[data-i="'+op+'"]');
function place(){const P=$('rb2-pop');if(!P||op===-1)return;const a=anchor(),r=a?a.getBoundingClientRect():{left:8,bottom:40},w=P.offsetWidth||372,l=Math.max(8,Math.min(r.left,innerWidth-w-8)),t=r.bottom+6;const an=l+','+t;if(P._an===an&&P.style.left)return;P._an=an;P.style.left=l+'px';P.style.top=t+'px';P.style.maxHeight=Math.max(180,Math.min(480,innerHeight-t-12))+'px'}
function mark(){document.querySelectorAll('.rb2-m').forEach(b=>b.classList.toggle('on',+b.dataset.i===op));const s=$('rb2-s');if(s)s.classList.toggle('on',op===-2)}
function clearPane(){const x=pane();if(x)x.textContent=''}
function groupsHTML(gs){return gs.map(g=>{const ts=RB_TOOLS.filter(t=>t.g===g);if(!ts.length)return'';return `<div class="rb2-g"><div class="rb2-gl">${E(g)}</div><div class="tl-row">${ts.map(t=>{try{return rbBtn(t,'',false)}catch(e){return''}}).join('')}</div></div>`}).join('')}
function show(j,g){buildMS();const M=gm(j);if(!M)return;op=j;pi=Math.max(0,Math.min(g||0,M.p.length-1));const P=ensurePop(),q=M.p[pi],cu=$('rb2-cust'),st=$('rb2-strip');curCat=q.c||'';
 P.className='open'+(M.s?' srch':'')+(q.c==='Fontes'?' lst':'');
 $('rb2-pt').innerHTML=M.s?'<input id="rb2-q" class="rb2-q" placeholder="Buscar ferramenta…" oninput="rb2Find(this.value)" autocomplete="off"><button class="rb2-i" onclick="rb2Close()" title="Fechar (Esc)"><i data-lucide="x"></i></button>':`<div class="rb2-mt"><i data-lucide="${E(M.i)}"></i>${E(M.k)}</div>${M.p.length>1?M.p.map((x,n)=>`<button class="rb2-pg${n===pi?' on':''}" onclick="rb2Pg(${n})">${E(x.t)}</button>`).join(''):''}<button class="rb2-i" onclick="rb2Close()" title="Fechar (Esc)"><i data-lucide="x"></i></button>`;
 cu.style.display='';cu.innerHTML=M.s?'<div class="rb2-empty">Digite o nome de uma ferramenta</div>':groupsHTML(q.g||[]);iconize(cu);
 if(q.c||M.s){_od(q.c||'Texto',null);mount();st.style.display='';if(M.s)clearPane()}else{clearPane();st.style.display='none'}
 lucide.createIcons();mark();place();if(M.s)setTimeout(()=>{const i=$('rb2-q');if(i)i.focus()},0)}
window.rb2M=j=>op===j?rb2Close():show(j,0);
window.rb2S=()=>op===-2?rb2Close():show(-2,0);
window.rb2Pg=n=>show(op,n);
window.rb2Close=()=>{op=-1;const P=$('rb2-pop');if(P){P.className='';P._an=null}mark()};
window.rb2Find=v=>{if(op!==-2)return;const k=!String(v).trim(),cu=$('rb2-cust');cu.style.display=k?'':'none';if(k){clearPane();return}
 if(!$('tl-dock')){_od('Texto',null);mount()}const i=$('tl-dock').querySelector('.tl-top input');if(!i)return;i.value=v;i.dispatchEvent(new Event('input',{bubbles:true}));mount()};
function findM(k){buildMS();for(let j=0;j<MS.length;j++){if(MS[j].k===k)return[j,0];const n=MS[j].p.findIndex(q=>q.c===k||q.t===k);if(n>=0)return[j,n]}return null}
window.openDock=k=>{if(at().ribbonOpen===false&&typeof toggleFormattingRibbon==='function')toggleFormattingRibbon(true);
 if(!k){if(op!==-1)return rb2Close();buildMS();return show(Math.max(0,MS.findIndex(m=>m.k==='Texto')),0)}const f=findM(k)||[0,0];show(f[0],f[1])};
window.closeDock=()=>{};
if(typeof window.toggleFormattingRibbon==='function'){const _t=window.toggleFormattingRibbon;window.toggleFormattingRibbon=function(){rb2Close();return _t.apply(this,arguments)}}
window.rb2U=()=>{try{TLK.undo()}catch(e){}};window.rb2R=()=>{try{TLK.redo()}catch(e){}};
const QU=['b','i','u','s','code','link'];
function quick(){let c;try{c=rbCfg()}catch(e){c={off:[]}}const off=c.off||[];return QU.map(id=>RB_TOOLS.find(t=>t.id===id)).filter(t=>t&&!off.includes(t.id)).map(t=>{try{return rbBtn(t,'',false)}catch(e){return''}}).join('')}
window.renderRibbon=function(){const el=$('formatting-ribbon');if(!el)return;buildMS();
 const mb=MS.map((m,j)=>`<button class="rb2-m" data-i="${j}" onclick="rb2M(${j})" title="${E(m.k)}"><i data-lucide="${E(m.i)}"></i><span>${E(m.k)}</span><i data-lucide="chevron-down" class="ch"></i></button>`).join('');
 el.innerHTML=`<div class="rb2-row" onmousedown="if(!event.target.closest('input,select'))event.preventDefault()"><div class="rb2-q1"><button onclick="rb2U()" title="Desfazer (Ctrl+Z)"><i data-lucide="undo-2"></i></button><button onclick="rb2R()" title="Refazer (Ctrl+Y)"><i data-lucide="redo-2"></i></button><span class="rb2-sep"></span>${quick()}<span class="rb2-sep"></span>${mb}</div><div class="rb2-act"><span id="rb2-wc" class="rb2-wc"></span><button id="rb2-s" class="rb2-i" onclick="rb2S()" title="Buscar ferramenta"><i data-lucide="search"></i></button></div></div>`;
 const q1=el.querySelector('.rb2-q1');if(q1)q1.addEventListener('scroll',place);lucide.createIcons();mark()};
addEventListener('mousedown',e=>{if(op===-1)return;const t=e.target;if(t&&t.closest&&t.closest('#rb2-pop,#formatting-ribbon,#modal-backdrop,.n-bg-popup,[data-tl]'))return;rb2Close()},true);
addEventListener('keydown',e=>{if(e.key==='Escape'&&op!==-1)rb2Close()});
addEventListener('resize',place);
/* ---- rolagem horizontal com a roda do mouse, contador e atalhos ---- */
addEventListener('wheel',e=>{const el=e.target.closest&&e.target.closest('.rb2-tabs,.rb2-q1,#rb2-strip .tl-pane');if(el&&el.scrollWidth>el.clientWidth&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){el.scrollLeft+=e.deltaY;e.preventDefault()}},{passive:false});
addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='f'){e.preventDefault();rb2Focus()}else if(e.key==='Escape'&&document.body.classList.contains('rb2-focus'))rb2Focus()},true);
setInterval(()=>{const e=$('rb2-wc');if(!e)return;try{const n=txt().join(' ').trim().split(/\s+/).filter(Boolean).length;e.textContent=pg()?n+' palavras':''}catch(x){}},1500);
const fmt=()=>{try{syncFocusedBlockFromDOM()}catch(e){}};
window.rb2Cp=()=>{document.execCommand('copy')||showToast('Selecione um trecho primeiro')};
window.rb2Ct=()=>{document.execCommand('cut')?fmt():showToast('Selecione um trecho primeiro')};
window.rb2Ps=()=>{(navigator.clipboard&&navigator.clipboard.readText?navigator.clipboard.readText():Promise.reject()).then(t=>{try{restoreRange()}catch(e){}document.execCommand('insertText',false,t);fmt()},()=>showToast('Permita o acesso à área de transferência'))};
window.rb2Sa=()=>{document.execCommand('selectAll')};
if(!RB_TOOLS.some(t=>t.id==='unlink'))RB_TOOLS.push({id:'unlink',g:'Estilo',i:'unlink',ti:'Remover link',fn:"execFormat('unlink')"});
/* ---- Configurações (único lugar para ajustes do app) ---- */
const labels=()=>document.body.classList.toggle('rb2-nolabel',!!at().rb2n);const dense=()=>document.body.classList.toggle('rb2-dense',!!at().rb2d);
const SWt=(on,f)=>`<button class="st-sw${on?' on':''}" onclick="${f}" role="switch" aria-checked="${!!on}"><i></i></button>`;
const GO=(f,l)=>typeof window[f.split('(')[0]]==='function'?`<button class="hm-b" onclick="closeAllModals();setTimeout(()=>{${f}},60)">${l||'Abrir'}</button>`:'';
const R=(ic,t,d,c)=>c?`<div class="st-row"><i data-lucide="${ic}" class="w-4 h-4"></i><div class="st-tx"><b>${t}</b>${d?`<span>${d}</span>`:''}</div>${c}</div>`:'';
window.rb2St=k=>{const a=at();if(k==='bar')toggleFormattingRibbon(a.ribbonOpen===false);else if(k==='lab'){a.rb2n=!a.rb2n;labels();sv()}else{a.rb2d=!a.rb2d;dense();sv()}openSettings()};
window.openSettings=()=>{const a=at(),K=[['Ctrl + /','Abrir ferramentas'],['Ctrl + Shift + P','Buscar ferramenta'],['Ctrl + H','Localizar e substituir'],['Ctrl + Shift + F','Modo foco'],['Ctrl + Shift + A','Modo TDAH'],['Ctrl + \\','Barra lateral']];
 openCustomModal(`<div class="p-4 text-xs max-h-[88vh] overflow-y-auto" style="width:min(520px,92vw)"><div class="flex items-center justify-between mb-1"><h3 class="text-sm font-semibold">Configurações</h3><button onclick="closeAllModals()" class="rb2-i" title="Fechar"><i data-lucide="x"></i></button></div>
<div class="st-h">Estúdios & Assistente</div>${R('shapes','Estúdio de Ícones (SVG)','Personalize símbolos, ícones, cores e molduras',GO('openIconSymbolVaultModal()'))}${R('bot','Assistente & Plugins (Studio)','Ferramentas flutuantes e ações rápidas do estúdio',GO('toggleAssistantHub(true)'))}${R('image','Estúdio de Capas','Gradientes gerados e upload de capa de página',GO('openCoverGallery()'))}
<div class="st-h">Barra de ferramentas</div>${R('panel-top','Mostrar barra de ferramentas','Abas por categoria acima da página',SWt(a.ribbonOpen!==false,"rb2St('bar')"))}${R('tag','Nomes nos menus','Mostra o nome ao lado do ícone de cada menu',SWt(!a.rb2n,"rb2St('lab')"))}${R('minimize-2','Botões compactos','Reduz a altura da faixa de ferramentas',SWt(!!a.rb2d,"rb2St('den')"))}${R('sliders-horizontal','Personalizar ferramentas','Escolher ferramentas visíveis e abrir os estúdios',GO('openRibbonSettings()'))}
<div class="st-h">Aparência</div>${R('palette','Tema e cores','Claro, escuro e cor de destaque',GO('openThemeCustomizerModal()'))}${R('type','Fontes','Gerenciar famílias tipográficas',GO('openFontManager()'))}${R('focus','Modo foco','Esconde menus para escrever sem distração',GO('rb2Focus()','Ativar'))}${R('brain','Modo TDAH','Interface simplificada e leitura facilitada',GO('toggleADHDMode()','Alternar'))}
<div class="st-h">Dados</div>${R('download','Exportar workspace','Baixa tudo em um arquivo JSON',GO('exportWorkspaceJSON()','Exportar'))}${R('layout-template','Modelos','Modelos de página prontos',GO('openTemplatesModal()'))}${R('trash-2','Lixeira','Recuperar páginas excluídas',GO('openTrashModal()'))}
<div class="st-h">Atalhos</div><div class="st-k">${K.map(x=>`<div><kbd>${x[0]}</kbd>${x[1]}</div>`).join('')}</div></div>`)};
const th=document.querySelector('#sidebar button[title="Temas & Cores"]');
if(th&&!$('st-btn')){const w=document.createElement('div');w.className='flex items-center gap-1 shrink-0';th.replaceWith(w);const g=document.createElement('button');g.id='st-btn';g.title='Configurações';g.setAttribute('onclick','openSettings()');g.className='p-1 rounded-md n-hover n-text-sec';g.innerHTML='<i data-lucide="settings" class="w-3.5 h-3.5"></i>';w.append(th,g)}
dense();
window.renderRibbon();labels();
})();

;// --- NEXT PATCH ---

(function(){
if(window.__dd)return;window.__dd=1;
const $=i=>document.getElementById(i),NS='http://www.w3.org/2000/svg',T=m=>{try{showToast(m)}catch(e){}};
const pas=n=>n.replace(/(^|-)(\w)/g,(m,a,b)=>b.toUpperCase()),has=n=>{try{return!!lucide.icons[pas(n)]}catch(e){return false}},I=n=>has(n)?n:'circle';
const nz=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase(),nid=()=>Math.random().toString(36).slice(2,8);
/* ===== 1. Ícones únicos nos menus ===== */
const ICD=[[/alinhar left|esquerd/,['align-left']],[/alinhar center|centraliz/,['align-center']],[/alinhar right|direit/,['align-right']],[/justif/,['align-justify']],
[/negrito/,['bold']],[/italic/,['italic']],[/sublinh/,['underline']],[/tachad/,['strikethrough']],[/remover link/,['unlink']],[/link/,['link','link-2']],[/codigo/,['code-xml','code']],[/sobrescr/,['superscript']],[/subscr/,['subscript']],
[/aumentar fonte/,['a-arrow-up','zoom-in']],[/diminuir fonte/,['a-arrow-down','zoom-out']],[/aumentar recuo/,['indent-increase']],[/diminuir recuo/,['indent-decrease']],
[/pincel de form/,['paintbrush']],[/moldura/,['square-dashed','frame']],[/limpar form/,['remove-formatting','eraser']],[/maiusc/,['case-upper','arrow-big-up']],[/minusc/,['case-lower','arrow-big-down']],[/capitaliz/,['case-sensitive']],
[/altura da linha/,['rows-3','between-horizontal-start']],[/espacamento de letras/,['move-horizontal']],[/cor do texto|cor do realce/,['baseline','highlighter']],[/realce/,['highlighter']],
[/desfazer/,['undo-2']],[/refazer/,['redo-2']],[/selecionar tudo/,['text-select','box-select']],[/recortar/,['scissors']],[/colar/,['clipboard-paste','clipboard']],[/copiar/,['copy','clipboard-copy']],[/rabisco/,['pen-tool']],
[/numerada|numer/,['list-ordered']],[/marcador|lista/,['list']],[/citac/,['quote','text-quote']],[/tabela/,['table']],[/imagem|foto/,['image']],[/video/,['video','film']],[/equac/,['sigma']],[/divis/,['separator-horizontal']],[/tarefa/,['list-todo','square-check']],
[/titulo 1/,['heading-1']],[/titulo 2/,['heading-2']],[/titulo 3/,['heading-3']],[/alternar|toggle/,['chevron-right']],[/destaque|callout/,['message-square-warning','megaphone']],[/coluna/,['columns-2']],[/mapa|embed/,['map','globe']],
[/data/,['calendar']],[/hora/,['clock']],[/emoji/,['smile']],[/simbolo/,['omega']],[/buscar|localiz/,['search']],[/substit/,['replace']],[/ordenar/,['arrow-down-up']],[/girar|rotac/,['rotate-cw']],[/espelh/,['flip-horizontal']],
[/exclu|apag|lixeira/,['trash-2']],[/duplic/,['copy-plus','copy']],[/mover/,['move']],[/bloque|trava/,['lock']],[/favorit/,['star']],[/export|baixar/,['download']],[/imprim/,['printer']],[/sombra/,['moon']],[/brilho|glow/,['sun']],[/neon/,['zap']]];
const POOL=['gem','crown','flame','leaf','cloud','anchor','compass','key','bell','gift','flag','bookmark','tag','heart','hexagon','triangle','diamond','puzzle','rocket','feather','sprout','snowflake','umbrella','coffee','music','camera','wand-2','shapes','box','bird','cat','dog','fish','apple','cherry','lightbulb','trophy','shield','magnet','scan'];
function fixIcons(root){if(!root)return;
 const bs=[...root.querySelectorAll('.tl-row>button')].filter(b=>!b.classList.contains('rb2-sw')&&!b.classList.contains('rb2-c')&&!b.querySelector('span[style]'));
 const used=new Set();bs.forEach(b=>{if(b.dataset.ic2)used.add(b.dataset.ic2)});
 bs.forEach(b=>{if(b.dataset.ic2)return;const lab=(b.dataset.tip||b.title||b.textContent||'').trim();if(!lab)return;
  const k=nz(lab);let c=[];for(const[r,l]of ICD)if(r.test(k)){c=l;break}
  let pick=c.find(n=>has(n)&&!used.has(n));
  if(!pick){let h=7;for(const ch of k)h=(h*31+ch.charCodeAt(0))>>>0;for(let j=0;j<POOL.length&&!pick;j++){const n=POOL[(h+j)%POOL.length];if(has(n)&&!used.has(n))pick=n}}
  if(!pick)return;used.add(pick);b.dataset.ic2=pick;b.dataset.tip=lab;b.removeAttribute('title');b.classList.remove('rb2-tx');b.innerHTML='<i data-lucide="'+pick+'"></i>'});
 try{lucide.createIcons()}catch(e){}}
setInterval(()=>{const p=$('rb2-pop');if(p&&p.classList.contains('open'))fixIcons(p)},200);
/* ===== 2. Mais ferramentas nos menus ===== */
try{if(typeof RB_TOOLS!=='undefined'){const X=[
{id:'cut',g:'Utilitários',i:'scissors',ti:'Recortar',fn:'rb2Ct()'},{id:'cp',g:'Utilitários',i:'copy',ti:'Copiar',fn:'rb2Cp()'},{id:'ps',g:'Utilitários',i:'clipboard-paste',ti:'Colar',fn:'rb2Ps()'},{id:'sa',g:'Utilitários',i:'text-select',ti:'Selecionar tudo',fn:'rb2Sa()'},{id:'ddb',g:'Utilitários',i:'pencil',ti:'Modo rabisco',fn:'ddToggle()'},
{id:'tc2',g:'Cor',t:'color',ti:'Texto vermelho',fn:"rbColor('foreColor',this.value)",v:'#f87171'},{id:'tc3',g:'Cor',t:'color',ti:'Texto verde',fn:"rbColor('foreColor',this.value)",v:'#4ade80'},{id:'tc4',g:'Cor',t:'color',ti:'Texto roxo',fn:"rbColor('foreColor',this.value)",v:'#c084fc'},{id:'hl2',g:'Cor',t:'color',ti:'Realce rosa',fn:"rbColor('hiliteColor',this.value)",v:'#f472b6'},{id:'hl3',g:'Cor',t:'color',ti:'Realce verde',fn:"rbColor('hiliteColor',this.value)",v:'#4ade80'},
{id:'font2',g:'Fonte',t:'select',ti:'Mais fontes',fn:'applyRibbonFontFamily',opts:[['inherit','Mais fontes…'],['Atkinson Hyperlegible','Atkinson'],['Georgia','Georgia'],['Courier New','Courier'],['Caveat','Caveat'],['Playfair Display','Playfair']]}];
X.forEach(t=>{if(!RB_TOOLS.some(r=>r.id===t.id))RB_TOOLS.push(t)})}}catch(e){}
/* ===== 3. Rabisco ===== */
const wrap=$('page-content-wrapper');if(!wrap)return;
let SC=wrap.parentElement;while(SC&&SC!==document.body){const o=getComputedStyle(SC).overflowY;if(o==='auto'||o==='scroll')break;SC=SC.parentElement}
if(!SC||SC===document.body)SC=wrap.parentElement;if(getComputedStyle(SC).position==='static')SC.style.position='relative';
const COL=['#ffffff','#9ca3af','#374151','#000000','#f87171','#ef4444','#fb923c','#facc15','#a3e635','#4ade80','#22d3ee','#60a5fa','#3b82f6','#818cf8','#c084fc','#f472b6','#fda4af','#fde68a','#86efac','#93c5fd','#a16207','#7c2d12','#14532d','#1e3a8a'];
const PENS=[['pen','Caneta'],['ball','Esferográfica'],['mark','Marcador'],['brush','Pincel'],['cal','Caligráfica'],['chalk','Giz'],['neon','Neon'],['rain','Arco-íris'],['dash','Tracejada'],['dot','Pontilhada'],['dbl','Dupla'],['spray','Spray'],['star','Estrelas'],['heart','Corações'],['wat','Aquarela']];
const PM={pen:{},ball:{v:'p'},mark:{o:.4,ws:3.5,cap:'butt'},brush:{v:'s'},cal:{v:'a',ang:-.8},chalk:{f:'chalk'},neon:{f:'glow',neon:1},rain:{r:1},dash:{d:1},dot:{d:2},dbl:{dbl:1},spray:{sp:1},star:{st:'★'},heart:{st:'♥'},wat:{f:'wat',o:.5,ws:3}};
const FX=[['','Nenhum','ban'],['glow','Brilho','sun'],['shadow','Sombra','copy'],['chalk','Granulado','grip'],['rough','Tremido','activity'],['wat','Suave','droplets']];
const DEFS='<defs><filter id="dd-glow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter><filter id="dd-shadow" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="3" dy="4" stdDeviation="2.5" flood-color="#000" flood-opacity=".55"/></filter><filter id="dd-chalk"><feTurbulence baseFrequency=".85" numOctaves="2" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="4"/></filter><filter id="dd-rough"><feTurbulence baseFrequency=".03" numOctaves="2" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="7"/></filter><filter id="dd-wat" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>';
const S={on:0,tool:'pen',pen:'pen',c:'#60a5fa',w:4,o:1,fx:'',tab:'p',sel:new Set(),hid:new Set(),stamp:null,sc:1,sameC:0,spd:1,rec:[],hist:[],fut:[],d:null,rp:null,clip:null,pc:0,lp:null},BG={v:'#fff'};
const rnd=i=>{const x=Math.sin(i*12.9898)*43758.5453;return x-Math.floor(x)};
function P(p){if(p.length<2)return'M'+p[0][0]+' '+p[0][1]+'h.01';let d='M'+p[0][0]+' '+p[0][1];for(let i=1;i<p.length-1;i++){const a=p[i],b=p[i+1];d+='Q'+a[0]+' '+a[1]+' '+(a[0]+b[0])/2+' '+(a[1]+b[1])/2}const l=p[p.length-1];return d+'L'+l[0]+' '+l[1]}
function V(p,wf){const A=[],B=[];for(let i=0;i<p.length;i++){const a=p[Math.max(0,i-1)],b=p[Math.min(p.length-1,i+1)];let dx=b[0]-a[0],dy=b[1]-a[1];const n=Math.hypot(dx,dy)||1;dx/=n;dy/=n;const w=wf(i,dx,dy)/2;A.push([p[i][0]-dy*w,p[i][1]+dx*w]);B.push([p[i][0]+dy*w,p[i][1]-dx*w])}return'M'+A.concat(B.reverse()).map(q=>q[0].toFixed(1)+' '+q[1].toFixed(1)).join('L')+'Z'}
function R(s,pts){pts=pts||s.pts;const k=PM[s.pen]||PM.pen,w=s.w,c=s.c,f=s.fx||k.f||'',sp='stroke="'+c+'" fill="none" stroke-linecap="'+(k.cap||'round')+'" stroke-linejoin="round"';let b='';
 if(k.v){const wf=k.v==='p'?i=>w*(.7+.5*Math.abs(Math.sin(i*.3))):k.v==='s'?i=>{const a=pts[i-1]||pts[i];return Math.max(w*.3,w*1.7-Math.hypot(pts[i][0]-a[0],pts[i][1]-a[1])*.14)}:(i,dx,dy)=>Math.max(w*.25,w*2.4*Math.abs(Math.sin(Math.atan2(dy,dx)-k.ang)));b='<path d="'+V(pts,wf)+'" fill="'+c+'" stroke="'+c+'" stroke-width=".6" stroke-linejoin="round"/>'}
 else if(k.r){for(let i=1;i<pts.length;i++)b+='<path d="M'+pts[i-1]+'L'+pts[i]+'" stroke="hsl('+(i*9%360)+' 90% 60%)" stroke-width="'+w+'" stroke-linecap="round" fill="none"/>'}
 else if(k.sp){for(let i=0;i<pts.length;i++)for(let j=0;j<5;j++){const a=rnd(s.sd+i*3+j)*6.28,d=rnd(s.sd+i*7+j+3)*w*3.5;b+='<circle cx="'+(pts[i][0]+Math.cos(a)*d).toFixed(1)+'" cy="'+(pts[i][1]+Math.sin(a)*d).toFixed(1)+'" r="'+(.6+rnd(i+j+s.sd)*w/5).toFixed(1)+'" fill="'+c+'"/>'}}
 else if(k.st){let acc=1e9;for(let i=1;i<pts.length;i++){acc+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);if(acc>w*3.2+8){acc=0;b+='<text x="'+pts[i][0]+'" y="'+pts[i][1]+'" font-size="'+(w*3+8)+'" fill="'+c+'" text-anchor="middle" dominant-baseline="central">'+k.st+'</text>'}}}
 else{const d=P(pts);
  if(k.dbl)b='<path d="'+d+'" '+sp+' stroke-width="'+w*3+'"/><path d="'+d+'" fill="none" stroke="'+BG.v+'" stroke-width="'+w+'" stroke-linecap="round"/>';
  else if(k.neon)b='<path d="'+d+'" '+sp+' stroke-width="'+w*1.6+'"/><path d="'+d+'" fill="none" stroke="#fff" stroke-width="'+w*.5+'" stroke-linecap="round" opacity=".85"/>';
  else b='<path d="'+d+'" '+sp+' stroke-width="'+w*(k.ws||1)+'"'+(k.d?' stroke-dasharray="'+(k.d===1?w*2+' '+w*2:'.1 '+w*2)+'"':'')+'/>'}
 return'<g opacity="'+s.o*(k.o||1)+'"'+(f?' filter="url(#dd-'+f+')"':'')+'>'+b+'</g>'}
/* camada SVG */
const svg=document.createElementNS(NS,'svg');svg.id='dd-svg';svg.setAttribute('style','position:absolute;left:0;top:0;z-index:15;pointer-events:none;overflow:visible');
svg.innerHTML=DEFS+'<g id="dd-root"><g id="dd-g"></g><g id="dd-lv"></g><g id="dd-ui"></g></g>';SC.appendChild(svg);
const RT=$('dd-root'),G=$('dd-g'),LV=$('dd-lv'),U=$('dd-ui');
const pgo=()=>{try{return getCurrentPage()}catch(e){return null}},D=()=>{const p=pgo();return p?(p.dd=p.dd||[]):[]},SV=()=>{try{scheduleSave()}catch(e){}};
const snap=()=>JSON.stringify(D()),cl=o=>JSON.parse(JSON.stringify(o)),sels=()=>D().filter(s=>S.sel.has(s.g));
function H(){S.hist.push(snap());if(S.hist.length>80)S.hist.shift();S.fut=[]}
function setD(j){const p=pgo();if(p){p.dd=JSON.parse(j);S.sel.clear();draw();SV();UI()}}
const dUndo=()=>{if(!S.hist.length)return;S.fut.push(snap());setD(S.hist.pop())},dRedo=()=>{if(!S.fut.length)return;S.hist.push(snap());setD(S.fut.pop())};
function bb(a){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;a.forEach(s=>{const m=s.w*((PM[s.pen]||{}).ws||1)/2+2;s.pts.forEach(p=>{x0=Math.min(x0,p[0]-m);y0=Math.min(y0,p[1]-m);x1=Math.max(x1,p[0]+m);y1=Math.max(y1,p[1]+m)})});return a.length?{x:x0,y:y0,w:Math.max(1,x1-x0),h:Math.max(1,y1-y0)}:null}
function ox(){const r=wrap.getBoundingClientRect(),s=SC.getBoundingClientRect();return r.left+r.width/2-s.left+SC.scrollLeft}
function fit(){const w=SC.clientWidth,wr=wrap.getBoundingClientRect(),sr=SC.getBoundingClientRect(),h=Math.max(SC.clientHeight,wr.bottom-sr.top+SC.scrollTop+40,(S.my||0)+60),o=Math.round(ox());
 if(svg._w!==w||svg._h!==h){svg._w=w;svg._h=h;svg.setAttribute('width',w);svg.setAttribute('height',h)}if(svg._o!==o){svg._o=o;RT.setAttribute('transform','translate('+o+' 0)')}}
function draw(){const A=D();S.my=0;A.forEach(s=>s.pts.forEach(q=>{if(q[1]>S.my)S.my=q[1]}));BG.v=getComputedStyle(document.documentElement).getPropertyValue('--bg-main').trim()||'#fff';fit();G.innerHTML=A.filter(s=>!S.hid.has(s.g)).map(s=>R(s)).join('');sui()}
const CUR={nw:'nwse-resize',se:'nwse-resize',ne:'nesw-resize',sw:'nesw-resize',n:'ns-resize',s:'ns-resize',e:'ew-resize',w:'ew-resize'};
function sui(){const b=!S.on||S.rp?null:bb(sels());let h='';
 if(b){h='<rect x="'+b.x+'" y="'+b.y+'" width="'+b.w+'" height="'+b.h+'" fill="none" stroke="#60a5fa" stroke-width="1.2" stroke-dasharray="5 4"/>';
  [['nw',0,0],['n',.5,0],['ne',1,0],['e',1,.5],['se',1,1],['s',1,1],['sw',0,1],['w',0,.5]].forEach(([n,fx,fy],i)=>{if(i===5){fx=.5}h+='<rect data-h="'+n+'" x="'+(b.x+b.w*fx-5)+'" y="'+(b.y+b.h*fy-5)+'" width="10" height="10" rx="2" fill="#fff" stroke="#60a5fa" stroke-width="1.5" style="cursor:'+CUR[n]+'"/>'})}
 if(S.mq){const[a,c]=S.mq;h+='<rect x="'+Math.min(a[0],c[0])+'" y="'+Math.min(a[1],c[1])+'" width="'+Math.abs(a[0]-c[0])+'" height="'+Math.abs(a[1]-c[1])+'" fill="#60a5fa22" stroke="#60a5fa" stroke-dasharray="3 3"/>'}
 U.innerHTML=h}
function pt(e){const r=SC.getBoundingClientRect();return[Math.round((e.clientX-r.left+SC.scrollLeft-svg._o)*10)/10,Math.round((e.clientY-r.top+SC.scrollTop)*10)/10]}
function dseg(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy||1;let t=((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l;t=Math.max(0,Math.min(1,t));return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)}
function hit(p,ex){const A=D();for(let i=A.length-1;i>=0;i--){const s=A[i];if(S.hid.has(s.g))continue;const r=s.w*((PM[s.pen]||{}).ws||1)/2+6+(ex||0),q=s.pts;if(q.length===1){if(Math.hypot(p[0]-q[0][0],p[1]-q[0][1])<=r)return s;continue}for(let j=1;j<q.length;j++)if(dseg(p,q[j-1],q[j])<=r)return s}return null}
function er(p){const gs=new Set();let s,g=0;while((s=hit(p,S.w+4))&&g++<50){gs.add(s.g);const A=D().filter(x=>x.g!==s.g);if(A.length===D().length)break;pgo().dd=A}if(gs.size){gs.forEach(x=>S.sel.delete(x));draw()}}
svg.addEventListener('pointerdown',e=>{if(!S.on||S.rp||e.button)return;e.preventDefault();try{const ae=document.activeElement;if(ae&&ae!==document.body&&ae.isContentEditable)ae.blur()}catch(_){}svg.setPointerCapture(e.pointerId);const p=pt(e);S.d=null;
 if(S.tool==='pen'){H();S.cur={id:nid(),g:nid(),pts:[p],pen:S.pen,c:S.c,w:S.w,o:S.o,fx:S.fx,sd:Math.random()*1e3|0};D().push(S.cur);S.sel.clear();S.d={t:'draw'};live()}
 else if(S.tool==='erase'){H();S.d={t:'er'};er(p)}
 else if(S.tool==='stamp')putStamp(p);
 else{const hn=e.target.dataset&&e.target.dataset.h;
  if(hn){H();S.d={t:'rs',h:hn,B:bb(sels()),o:cl(sels()),p0:p}}
  else{const hs=hit(p),b=bb(sels()),inb=b&&p[0]>=b.x&&p[0]<=b.x+b.w&&p[1]>=b.y&&p[1]<=b.y+b.h;
   if(hs&&e.shiftKey){S.sel.has(hs.g)?S.sel.delete(hs.g):S.sel.add(hs.g)}
   else if(hs||inb){if(hs&&!S.sel.has(hs.g)){S.sel.clear();S.sel.add(hs.g)}H();S.d={t:'mv',p0:p,o:cl(sels())}}
   else{if(!e.shiftKey)S.sel.clear();S.d={t:'mq',p0:p}}}}
 draw();UI()});
function live(){LV.innerHTML=S.cur?R(S.cur):''}
svg.addEventListener('pointermove',e=>{const p=pt(e);S.lp=p;S.pc=0;const d=S.d;if(!d)return;
 if(d.t==='draw'){const l=S.cur.pts[S.cur.pts.length-1];if(Math.hypot(p[0]-l[0],p[1]-l[1])<(S.cur.pen==='spray'?3:2))return;S.cur.pts.push(p);live()}
 else if(d.t==='er')er(p);
 else if(d.t==='mv'){const dx=p[0]-d.p0[0],dy=p[1]-d.p0[1];sels().forEach(s=>{const o=d.o.find(x=>x.id===s.id);if(o)s.pts=o.pts.map(q=>[q[0]+dx,q[1]+dy])});draw()}
 else if(d.t==='rs'){const B=d.B,hn=d.h;let x0=B.x,y0=B.y,x1=B.x+B.w,y1=B.y+B.h;
  if(hn.includes('w'))x0+=p[0]-d.p0[0];if(hn.includes('e'))x1+=p[0]-d.p0[0];if(hn.includes('n'))y0+=p[1]-d.p0[1];if(hn.includes('s'))y1+=p[1]-d.p0[1];
  let sx=(x1-x0)/B.w,sy=(y1-y0)/B.h;if(hn.length===2&&!e.altKey){const k=Math.max(Math.abs(sx),Math.abs(sy));sx=sx<0?-k:k;sy=sy<0?-k:k}
  if(hn==='n'||hn==='s')sx=1;if(hn==='e'||hn==='w')sy=1;const ax=hn.includes('w')?B.x+B.w:B.x,ay=hn.includes('n')?B.y+B.h:B.y;
  sels().forEach(s=>{const o=d.o.find(x=>x.id===s.id);if(!o)return;s.pts=o.pts.map(q=>[ax+(q[0]-ax)*sx,ay+(q[1]-ay)*sy]);s.w=Math.max(.5,o.w*Math.sqrt(Math.abs(sx*sy)))});draw()}
 else if(d.t==='mq'){S.mq=[d.p0,p];sui()}});
function up(){const d=S.d;if(!d)return;S.d=null;
 if(d.t==='draw'){S.cur=null;LV.innerHTML='';const i=S.rec.indexOf(S.c);if(i>=0)S.rec.splice(i,1);S.rec.unshift(S.c);S.rec=S.rec.slice(0,8)}
 if(d.t==='mq'&&S.mq){const[a,c]=S.mq,x0=Math.min(a[0],c[0]),x1=Math.max(a[0],c[0]),y0=Math.min(a[1],c[1]),y1=Math.max(a[1],c[1]);D().forEach(s=>{if(S.hid.has(s.g))return;const q=bb([s]);if(q&&q.x<x1&&q.x+q.w>x0&&q.y<y1&&q.y+q.h>y0)S.sel.add(s.g)});S.mq=null}
 draw();SV();UI()}
svg.addEventListener('pointerup',up);svg.addEventListener('pointercancel',up);
/* ações sobre a seleção */
function chg(fn){const a=sels();if(!a.length)return T('Selecione traços com a ferramenta Selecionar');H();fn(a);draw();SV();UI()}
const ctr=a=>{const b=bb(a);return[b.x+b.w/2,b.y+b.h/2]};
function ord(m){chg(()=>{let gs=[...new Set(D().map(s=>s.g))];const sl=g=>S.sel.has(g);
 if(m==='f')gs=gs.filter(g=>!sl(g)).concat(gs.filter(sl));else if(m==='b')gs=gs.filter(sl).concat(gs.filter(g=>!sl(g)));
 else if(m==='u'){for(let i=gs.length-2;i>=0;i--)if(sl(gs[i])&&!sl(gs[i+1]))[gs[i],gs[i+1]]=[gs[i+1],gs[i]]}
 else{for(let i=1;i<gs.length;i++)if(sl(gs[i])&&!sl(gs[i-1]))[gs[i],gs[i-1]]=[gs[i-1],gs[i]]}
 const A=D();pgo().dd=gs.flatMap(g=>A.filter(s=>s.g===g))})}
const esc=x=>String(x).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function mkStamp(st,w,h){const L=(AppState.ddStamps=AppState.ddStamps||[]);const o={id:nid(),n:'Carimbo '+(L.length+1),w:w,h:h,s:st};L.push(o);return o}
const rel=(a,b)=>cl(a).map(s=>({...s,pts:s.pts.map(q=>[q[0]-b.x,q[1]-b.y])}));
function saveStamp(){const a=sels();if(!a.length)return T('Selecione rabiscos primeiro (ferramenta Selecionar)');const b=bb(a);
 const o=mkStamp(rel(a,b),b.w,b.h);S.stamp=o.id;SV();T('Salvo em Carimbos! Renomeie na aba Carimbos');S.tab='t';UI()}
function clipToStamp(){const c=S.clip;if(!c||!c.s.length)return T('Copie rabiscos primeiro (Ctrl+C)');const o=mkStamp(cl(c.s),c.w,c.h);S.stamp=o.id;SV();T('Cópia salva em Carimbos!');S.tab='t';UI()}
function copySel(quiet){const a=sels();if(!a.length)return T('Selecione rabiscos com a ferramenta Selecionar');const b=bb(a);
 S.clip={x:b.x,y:b.y,w:b.w,h:b.h,s:rel(a,b)};S.pc=0;if(!quiet)T('Copiado: '+S.sel.size+' item(ns)');UI()}
function cutSel(){const a=sels();if(!a.length)return T('Selecione rabiscos com a ferramenta Selecionar');copySel(1);
 const ids=new Set(a.map(s=>s.id));H();pgo().dd=D().filter(s=>!ids.has(s.id));S.sel.clear();draw();SV();UI();T('Recortado — use Colar (Ctrl+V)')}
function pasteClip(kb){const c=S.clip;if(!c||!c.s.length)return T('Nada copiado ainda. Selecione rabiscos e use Copiar');
 let cx,cy;const top=SC.scrollTop,bot=top+SC.clientHeight;
 if(kb&&S.lp&&S.lp[1]>=top&&S.lp[1]<=bot){cx=S.lp[0];cy=S.lp[1]}else{cx=SC.scrollLeft+SC.clientWidth/2-(svg._o||0);cy=top+SC.clientHeight/2}
 const off=(S.pc++)*18;let px=cx-c.w/2+off,py=cy-c.h/2+off;
 if(Math.abs(px-c.x)<8&&Math.abs(py-c.y)<8){px+=24;py+=24}
 H();const m={};c.s.forEach(s=>{m[s.g]=m[s.g]||nid()});
 c.s.forEach(s=>D().push({...cl(s),id:nid(),g:m[s.g],pts:s.pts.map(q=>[px+q[0],py+q[1]])}));
 S.sel=new Set(Object.values(m));S.tool='sel';draw();SV();UI();T('Colado')}
function putStamp(p){const st=(AppState.ddStamps||[]).find(x=>x.id===S.stamp);if(!st){T('Escolha um carimbo na aba Carimbos');S.tab='t';UI();return}H();const g=nid(),k=S.sc;
 st.s.forEach(s=>D().push({...cl(s),id:nid(),g,c:S.sameC?S.c:s.c,w:s.w*k,pts:s.pts.map(q=>[p[0]-st.w*k/2+q[0]*k,p[1]-st.h*k/2+q[1]*k])}));S.sel=new Set([g]);S.tool='sel';draw();SV();UI()}
/* reprodução */
function rpDraw(n){let a=0,h='';for(const s of D()){const L=s.pts.length;if(a+L<=n)h+=R(s);else if(a<n)h+=R(s,s.pts.slice(0,Math.max(1,Math.ceil(n-a))));a+=L}G.innerHTML=h}
const tot=()=>D().reduce((a,s)=>a+s.pts.length,0);
function loop(){const r=S.rp;if(!r||!r.run)return;r.n=Math.min(r.T,r.n+1.6*S.spd);rpDraw(r.n);const pr=$('dd-prog');if(pr)pr.value=r.n/r.T*1000;if(r.n>=r.T){r.run=0;setTimeout(()=>{if(S.rp===r)stopRp()},700);return}requestAnimationFrame(loop)}
function stopRp(){if(S.rp){S.rp=null;draw();UI()}}
function dl(n,s,t){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([s],{type:t}));a.download=n;a.click()}
const ACT={close:()=>ddToggle(0),tab:v=>{S.tab=v;UI()},tool:v=>{S.tool=v;S.mq=null;UI();sui()},pen:v=>{S.pen=v;S.tool='pen';UI()},fx:v=>{S.fx=v;UI()},undo:dUndo,redo:dRedo,
 col:v=>{S.c=v;if(S.tool==='sel'&&S.sel.size)chg(a=>a.forEach(s=>s.c=v));else UI()},
 sfx:v=>chg(a=>a.forEach(s=>s.fx=v)),rot:v=>chg(a=>{const[c0,c1]=ctr(a),t=v*Math.PI/180,co=Math.cos(t),si=Math.sin(t);a.forEach(s=>s.pts=s.pts.map(q=>{const x=q[0]-c0,y=q[1]-c1;return[c0+x*co-y*si,c1+x*si+y*co]}))}),
 fh:()=>chg(a=>{const c0=ctr(a)[0];a.forEach(s=>s.pts=s.pts.map(q=>[2*c0-q[0],q[1]]))}),fv:()=>chg(a=>{const c1=ctr(a)[1];a.forEach(s=>s.pts=s.pts.map(q=>[q[0],2*c1-q[1]]))}),
 sz:v=>chg(a=>{const[c0,c1]=ctr(a),k=+v;a.forEach(s=>{s.w=Math.max(.5,s.w*k);s.pts=s.pts.map(q=>[c0+(q[0]-c0)*k,c1+(q[1]-c1)*k])})}),
 dup:()=>chg(a=>{const m={};a.forEach(s=>m[s.g]=m[s.g]||nid());a.forEach(s=>D().push({...cl(s),id:nid(),g:m[s.g],pts:s.pts.map(q=>[q[0]+24,q[1]+24])}));S.sel=new Set(Object.values(m))}),
 join:()=>chg(a=>{const g=nid();a.forEach(s=>s.g=g);S.sel=new Set([g])}),split:()=>chg(a=>{S.sel=new Set();a.forEach(s=>{s.g=nid();S.sel.add(s.g)})}),
 del:()=>chg(a=>{const ids=new Set(a.map(s=>s.id));pgo().dd=D().filter(s=>!ids.has(s.id));S.sel.clear()}),ord:v=>ord(v),all:()=>{D().forEach(s=>S.sel.add(s.g));S.tool='sel';draw();UI()},none:()=>{S.sel.clear();draw();UI()},
 stamp:saveStamp,stclip:clipToStamp,copy:()=>copySel(),cut:cutSel,paste:v=>pasteClip(v==='kb'),stp:v=>{S.stamp=v;S.tool='stamp';UI()},stdel:v=>{AppState.ddStamps=(AppState.ddStamps||[]).filter(x=>x.id!==v);if(S.stamp===v)S.stamp=null;SV();UI()},
 lsel:v=>{S.sel=new Set([v]);S.tool='sel';draw();UI()},leye:v=>{S.hid.has(v)?S.hid.delete(v):S.hid.add(v);S.sel.delete(v);draw();UI()},
 play:()=>{if(!D().length)return T('Nada para reproduzir ainda');S.sel.clear();const T0=tot(),r=S.rp;S.rp={n:r&&r.n<T0?r.n:0,T:T0,run:1};sui();loop()},pause:()=>{if(S.rp)S.rp.run=0},stop:stopRp,spd:v=>{S.spd=+v;UI()},
 svgdl:()=>{const b=bb(D());if(!b)return T('Nada para baixar');const m=20;dl('rabisco.svg','<svg xmlns="'+NS+'" viewBox="'+(b.x-m)+' '+(b.y-m)+' '+(b.w+2*m)+' '+(b.h+2*m)+'" width="'+(b.w+2*m)+'" height="'+(b.h+2*m)+'">'+DEFS+D().map(s=>R(s)).join('')+'</svg>','image/svg+xml')},
 clear:()=>{if(D().length&&confirm('Apagar todos os rabiscos desta página?')){H();pgo().dd=[];S.sel.clear();draw();SV();UI()}}};
/* painel */
const B=(a,v,ic,l,x)=>'<button class="dd-b'+(x?' on':'')+'" data-a="'+a+'" data-v="'+(v==null?'':v)+'" title="'+l+'"><i data-lucide="'+I(ic)+'"></i><span>'+l+'</span></button>';
const BA=(a,ic,l,t,dis)=>'<button class="dd-b'+(dis?' dis':'')+'" '+(dis?'disabled':'data-a="'+a+'" data-v=""')+' title="'+t+'"><i data-lucide="'+I(ic)+'"></i><span>'+l+'</span></button>';
const Gp=(t,h)=>'<div class="dd-g"><div class="dd-gl">'+t+'</div><div class="dd-r">'+h+'</div></div>';
const SL=(i,l,mn,mx,v,f)=>'<label class="dd-sl"><span>'+l+'</span><input type="range" data-i="'+i+'" min="'+mn+'" max="'+mx+'" value="'+v+'"><b id="dd-v-'+i+'">'+v+(f||'')+'</b></label>';
const SWs=(l,cur)=>l.map(c=>'<button class="dd-sw'+(cur===c?' on':'')+'" data-a="col" data-v="'+c+'" style="background:'+c+'" title="'+c+'"></button>').join('');
const FXb=(a,cur)=>FX.map(([k,n,i])=>B(a,k,i,n,cur===k)).join('');
const WAVE=Array.from({length:24},(_,i)=>[4+i*2.2,12+Math.sin(i*.55)*7]);
const prev=(id)=>'<svg viewBox="0 0 58 24" width="58" height="24">'+R({pen:id,c:S.c,w:Math.min(S.w,5),o:1,fx:'',sd:3},WAVE)+'</svg>';
const TABS=[['p','Canetas','pen-tool'],['c','Cores','palette'],['e','Editar','sliders-horizontal'],['l','Camadas','layers'],['t','Carimbos','stamp'],['r','Reproduzir','play']];
const TLS=[['pen','Caneta','pen-tool'],['erase','Borracha','eraser'],['sel','Selecionar','mouse-pointer-2'],['stamp','Carimbar','stamp']];
function body(){const t=S.tab,a=sels();
 if(t==='p')return Gp('Pontas','<div class="dd-pens">'+PENS.map(([i,n])=>'<button class="dd-pen'+(S.pen===i?' on':'')+'" data-a="pen" data-v="'+i+'" title="'+n+'">'+prev(i)+'<span>'+n+'</span></button>').join('')+'</div>')+Gp('Tamanho e opacidade',SL('w','Tamanho',1,40,S.w)+SL('o','Opacidade',5,100,Math.round(S.o*100),'%'));
 if(t==='c')return Gp('Cor atual','<input type="color" class="dd-clr" data-i="c" value="'+S.c+'"><span id="dd-hex" style="color:var(--text-secondary)">'+S.c+'</span>')+Gp('Paleta',SWs(COL,S.c))+(S.rec.length?Gp('Recentes',SWs(S.rec,S.c)):'')+Gp('Efeito da caneta',FXb('fx',S.fx))+'<div class="dd-hint" style="padding:6px 0 0;text-align:left">Com a ferramenta Selecionar ativa, tocar numa cor também recolore o rabisco selecionado.</div>';
 if(t==='e'){if(!a.length)return'<div class="dd-hint">Escolha <b>Selecionar</b> e clique num rabisco (ou arraste uma caixa) para editar cor, tamanho, efeito e posição.<br><br>'+B('all','','box-select','Selecionar tudo')+'</div>';
  const w0=Math.round(a.reduce((x,s)=>x+s.w,0)/a.length),o0=Math.round(a[0].o*100);
  return'<div class="dd-hint" style="padding:8px 0 0;text-align:left">'+S.sel.size+' item(ns) · '+a.length+' traço(s)</div>'+Gp('Aparência','<input type="color" class="dd-clr" data-i="sc" value="'+(/^#[0-9a-f]{6}$/i.test(a[0].c)?a[0].c:'#60a5fa')+'"><select class="dd-sel" data-i="sp">'+PENS.map(([i,n])=>'<option value="'+i+'"'+(a[0].pen===i?' selected':'')+'>'+n+'</option>').join('')+'</select>'+SL('sw','Espessura',1,60,w0)+SL('so','Opacidade',5,100,o0,'%')+FXb('sfx',a[0].fx||''))
  +Gp('Transformar',B('rot','-15','rotate-ccw','Girar −15°')+B('rot','15','rotate-cw','Girar +15°')+B('fh','','flip-horizontal-2','Espelhar H')+B('fv','','flip-vertical-2','Espelhar V')+B('sz','1.15','zoom-in','Aumentar')+B('sz','.87','zoom-out','Diminuir')+B('dup','','copy-plus','Duplicar'))
  +Gp('Organizar',B('join','','combine','Unir traços')+B('split','','split','Separar')+B('ord','f','bring-to-front','Frente')+B('ord','b','send-to-back','Trás')+B('ord','u','arrow-up-from-line','Subir')+B('ord','d','arrow-down-from-line','Descer')+B('del','','trash-2','Excluir'))
  +Gp('Reutilizar',B('stamp','','stamp','Salvar como carimbo'))+'<div class="dd-hint" style="padding:8px 0 0;text-align:left">Atalhos: <b>Ctrl+C</b> copiar · <b>Ctrl+X</b> recortar · <b>Ctrl+V</b> colar · <b>Ctrl+D</b> duplicar · <b>Ctrl+A</b> tudo</div>'}
 if(t==='l'){const gs=[...new Set(D().map(s=>s.g))].reverse();return Gp('Camadas (topo primeiro)',gs.length?gs.map((g,i)=>{const m=D().filter(s=>s.g===g),f=m[0];return'<div class="dd-row'+(S.sel.has(g)?' on':'')+'" data-a="lsel" data-v="'+g+'"><span class="d" style="background:'+f.c+'"></span><span class="n">Traço '+(gs.length-i)+' · '+(PENS.find(p=>p[0]===f.pen)||['','Caneta'])[1]+(m.length>1?' (+'+(m.length-1)+')':'')+'</span><button data-a="leye" data-v="'+g+'" title="Mostrar/ocultar"><i data-lucide="'+(S.hid.has(g)?'eye-off':'eye')+'"></i></button></div>'}).join(''):'<div class="dd-hint">Nenhum rabisco nesta página ainda.</div>')}
 if(t==='t'){const L=AppState.ddStamps||[];return Gp('Criar carimbo',B('stamp','','stamp','Salvar seleção')+B('stclip','','clipboard-paste','Salvar o copiado'))+Gp('Meus carimbos',L.length?'<div class="dd-st">'+L.map(x=>'<div class="dd-stc'+(S.stamp===x.id?' on':'')+'" data-a="stp" data-v="'+x.id+'" title="Clique para carimbar"><svg class="p" viewBox="-6 -6 '+(x.w+12)+' '+(x.h+12)+'">'+x.s.map(s=>R(s)).join('')+'</svg><input class="dd-stn" data-i="stn" data-v="'+x.id+'" value="'+esc(x.n)+'" title="Renomear"><button class="rm" data-a="stdel" data-v="'+x.id+'" title="Excluir carimbo"><i data-lucide="x"></i></button></div>').join('')+'</div>':'<div class="dd-hint">Nenhum carimbo ainda.<br>Escolha <b>Selecionar</b>, marque um rabisco e toque em <b>Carimbo</b> (barra acima) ou em <b>Salvar seleção</b>.</div>')+Gp('Ao carimbar',SL('ks','Tamanho',20,400,Math.round(S.sc*100),'%')+'<label style="display:flex;gap:6px;align-items:center;color:var(--text-secondary)"><input type="checkbox" data-i="kc"'+(S.sameC?' checked':'')+'> Usar a cor atual</label>')}
 return Gp('Reprodução',B('play','','play','Reproduzir')+B('pause','','pause','Pausar')+B('stop','','square','Parar'))+Gp('Velocidade',[.5,1,2,4].map(v=>B('spd',v,'gauge',v+'×',S.spd===v)).join('')+'<input id="dd-prog" type="range" data-i="pr" min="0" max="1000" value="0" style="width:100%;margin-top:4px">')+Gp('Arquivo',B('svgdl','','download','Baixar SVG')+B('clear','','trash-2','Limpar tudo'))}
let PN=null;
function mount(){if(PN)return PN;PN=document.createElement('div');PN.id='dd-pop';document.body.appendChild(PN);
 const rb=$('formatting-ribbon'),r=rb?rb.getBoundingClientRect():{bottom:50};PN.style.top=Math.round(r.bottom+8)+'px';PN.style.left=Math.max(8,innerWidth-392)+'px';
 PN.addEventListener('click',e=>{if(e.target.closest('.dd-stn'))return;const a=e.target.closest('[data-a]');if(a&&ACT[a.dataset.a])ACT[a.dataset.a](a.dataset.v,e)});
 PN.addEventListener('pointerdown',e=>{const t=e.target;if(t.dataset&&/^(sw|so|sc)$/.test(t.dataset.i||''))H();
  const h=t.closest('.dd-h');if(h&&!t.closest('button')){const r=PN.getBoundingClientRect(),dx=e.clientX-r.left,dy=e.clientY-r.top,mv=ev=>{PN.style.left=Math.max(0,Math.min(innerWidth-120,ev.clientX-dx))+'px';PN.style.top=Math.max(0,Math.min(innerHeight-40,ev.clientY-dy))+'px'},u=()=>{removeEventListener('pointermove',mv);removeEventListener('pointerup',u)};addEventListener('pointermove',mv);addEventListener('pointerup',u)}});
 PN.addEventListener('input',e=>{const t=e.target,i=t.dataset.i,v=t.value;if(!i)return;
  if(i==='w')S.w=+v;else if(i==='o')S.o=v/100;else if(i==='c'){S.c=v;const h=$('dd-hex');if(h)h.textContent=v}
  else if(i==='sw'){sels().forEach(s=>s.w=+v);draw()}else if(i==='so'){sels().forEach(s=>s.o=v/100);draw()}else if(i==='sc'){sels().forEach(s=>s.c=v);draw()}
  else if(i==='ks')S.sc=v/100;else if(i==='kc')S.sameC=t.checked?1:0;
  else if(i==='pr'){const T0=tot();S.sel.clear();S.rp={n:v/1000*T0,T:T0,run:0};rpDraw(S.rp.n);sui()}
  const o=$('dd-v-'+i);if(o)o.textContent=v+(/^(o|so|ks)$/.test(i)?'%':'')});
 PN.addEventListener('change',e=>{const t=e.target,i=t.dataset.i;if(!i)return;if(i==='sp'){const v=t.value;chg(a=>a.forEach(s=>s.pen=v))}else if(i==='c'){S.rec=[t.value].concat(S.rec.filter(x=>x!==t.value)).slice(0,8);UI()}else if(/^(sw|so|sc)$/.test(i)){SV();UI()}else if(i==='stn'){const o=(AppState.ddStamps||[]).find(x=>x.id===t.dataset.v);if(o){o.n=t.value.trim()||o.n;SV();UI()}}});
 return PN}
function UI(){if(!PN||!S.on)return;const sc=PN.querySelector('.dd-bd'),st=sc?sc.scrollTop:0,nsel=sels().length;
 PN.innerHTML='<div class="dd-h"><div class="dd-t"><i data-lucide="pen-tool"></i>Rabisco</div><button class="dd-x" data-a="close" title="Fechar (Esc)"><i data-lucide="x"></i></button></div><div class="dd-tools">'+TLS.map(([k,n,i])=>B('tool',k,i,n,S.tool===k)).join('')+B('undo','','undo-2','Desfazer')+B('redo','','redo-2','Refazer')+'</div><div class="dd-act">'+BA('copy','copy','Copiar','Copiar seleção (Ctrl+C)',!nsel)+BA('cut','scissors','Recortar','Recortar seleção (Ctrl+X)',!nsel)+BA('paste','clipboard-paste','Colar','Colar (Ctrl+V)',!S.clip)+BA('dup','copy-plus','Duplicar','Duplicar seleção (Ctrl+D)',!nsel)+BA('stamp','stamp','Carimbo','Salvar seleção como carimbo',!nsel)+'</div><div class="dd-tabs">'+TABS.map(([k,n,i])=>'<button class="dd-tab'+(S.tab===k?' on':'')+'" data-a="tab" data-v="'+k+'"><i data-lucide="'+I(i)+'"></i>'+n+'</button>').join('')+'</div><div class="dd-bd">'+body()+'</div>';
 try{lucide.createIcons()}catch(e){}const nb=PN.querySelector('.dd-bd');if(nb)nb.scrollTop=st;
 svg.style.cursor=S.tool==='sel'?'default':S.tool==='stamp'?'copy':'crosshair';sui()}
window.ddToggle=function(on){S.on=on===undefined?!S.on:!!on;try{rb2Close()}catch(e){}
 if(S.on){mount();PN.style.display='flex'}else{if(PN)PN.style.display='none';S.d=null;S.sel.clear();stopRp()}
 svg.style.pointerEvents=S.on?'auto':'none';svg.style.touchAction=S.on?'none':'';const b=$('dd-btn');if(b)b.classList.toggle('dd-on',S.on);draw();UI()};
const _rr=window.renderRibbon;window.renderRibbon=function(){if(_rr)_rr.apply(this,arguments);const q=document.querySelector('.rb2-q1');if(q&&!$('dd-btn')){q.insertAdjacentHTML('beforeend','<span class="rb2-sep"></span><button id="dd-btn" class="rb2-m'+(S.on?' dd-on':'')+'" onclick="ddToggle()" title="Modo rabisco (Ctrl+Shift+D)"><i data-lucide="pen-tool"></i><span>Rabisco</span></button>');try{lucide.createIcons()}catch(e){}}};
try{window.renderRibbon()}catch(e){}
addEventListener('keydown',e=>{const k=e.key.toLowerCase(),c=e.ctrlKey||e.metaKey;if(c&&e.shiftKey&&k==='d'){e.preventDefault();ddToggle();return}if(!S.on)return;
 const t=e.target,ty=/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable;
 const fld=/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName),txs=t.isContentEditable&&String(getSelection()).length>0;
 if(c&&!e.shiftKey&&!e.altKey&&!fld&&!txs&&k.length===1&&'cxvda'.indexOf(k)>=0){let ok=0;
  if(k==='c'&&S.sel.size){copySel();ok=1}else if(k==='x'&&S.sel.size){cutSel();ok=1}else if(k==='v'&&S.clip){pasteClip(1);ok=1}else if(k==='d'&&S.sel.size){ACT.dup();ok=1}else if(k==='a'){ACT.all();ok=1}
  if(ok){e.preventDefault();e.stopImmediatePropagation();return}}
 if(c&&(k==='z'||k==='y')&&!ty){e.preventDefault();e.stopImmediatePropagation();(k==='y'||e.shiftKey)?dRedo():dUndo()}
 else if(ty||c)return;else if(k==='escape')ddToggle(0);else if((k==='delete'||k==='backspace')&&S.sel.size){e.preventDefault();ACT.del()}
 else{const m={b:'pen',e:'erase',v:'sel',s:'stamp'}[k];if(m){S.tool=m;UI()}}},true);
let lastP=null;setInterval(()=>{const p=pgo(),vm=typeof AppState!=='undefined'&&AppState.viewMode;if(vm!=='page'||!p){svg.style.display='none';if(S.on)ddToggle(0);return}svg.style.display='';
 if(p.id!==lastP){lastP=p.id;S.sel.clear();S.hist=[];S.fut=[];S.hid.clear();S.rp=null;draw();UI()}else fit()},300);
addEventListener('resize',fit);
})();

;// --- NEXT PATCH ---

(function(){
if(window.__sp)return;window.__sp=1;
const $=i=>document.getElementById(i),st=$('selection-toolbar'),cm=$('toolbar-color-menu');if(!st)return;
const nh=e=>!e.classList.contains('hidden'),PO={'rb2-pop':e=>e.classList.contains('open'),'fp-pop':nh,'cl-pop':nh,'rb-pop':nh,'toolbar-color-menu':nh};
const G=10,PAD=6,cl=(v,a,b)=>Math.max(a,Math.min(b,v));
function selRects(){const s=getSelection();if(!s||!s.rangeCount||s.isCollapsed)return[];const n=s.anchorNode,el=n&&(n.nodeType===1?n:n.parentElement);if(!el||!el.closest||!el.closest('.notion-editable'))return[];const r=s.getRangeAt(0);let a=[...r.getClientRects()].filter(x=>x.width>0&&x.height>0);if(!a.length)a=[r.getBoundingClientRect()];return a.length>150?a.filter((_,i)=>i%Math.ceil(a.length/150)===0):a}
let LR=[];function editRects(){const r=selRects();if(r.length){LR=r;return r}return LR}
function union(a){const u={l:1e9,t:1e9,r:-1e9,b:-1e9};a.forEach(r=>{u.l=Math.min(u.l,r.left);u.t=Math.min(u.t,r.top);u.r=Math.max(u.r,r.right);u.b=Math.max(u.b,r.bottom)});return u}
const ov=(l,t,w,h,av)=>av.reduce((s,r)=>s+Math.max(0,Math.min(l+w,r.right+PAD)-Math.max(l,r.left-PAD))*Math.max(0,Math.min(t+h,r.bottom+PAD)-Math.max(t,r.top-PAD)),0);
/* escolhe a posição que não cobre o texto, a mais próxima da preferida */
function solve(w,h,av,C,o){let best=null,bs=1e18;C.forEach((c,i)=>{const hh=Math.min(h,c.H==null?1e9:c.H);if(hh<Math.min(h,c.min||150))return;const p=c.f(hh),l=cl(p[0],8,Math.max(8,innerWidth-w-8)),t=cl(p[1],o.top,Math.max(o.top,innerHeight-hh-8)),sc=ov(l,t,w,hh,av)*1000+Math.hypot(l-p[0],t-p[1])+i*.5;if(sc<bs){bs=sc;best={l,t,h:hh}}});return best}
const ov0=(l,t,w,h,av)=>av.reduce((s,r)=>s+Math.max(0,Math.min(l+w,r.right)-Math.max(l,r.left))*Math.max(0,Math.min(t+h,r.bottom)-Math.max(t,r.top)),0);
const minTop=()=>{const r=$('formatting-ribbon'),b=r&&r.offsetParent?r.getBoundingClientRect().bottom:0;return Math.max(8,b+6)};
/* ---- barra rápida da seleção ---- */
function placeTB(){if(st.classList.contains('hidden')||st._drag)return;
 if(st._man&&st._pos){st.style.left=st._pos[0]+'px';st.style.top=st._pos[1]+'px';return}
 const rs=selRects();if(!rs.length)return;let F=rs[0],L=rs[0];
 rs.forEach(r=>{if(r.top<F.top-1||(Math.abs(r.top-F.top)<=1&&r.left<F.left))F=r;if(r.bottom>L.bottom+1||(Math.abs(r.bottom-L.bottom)<=1&&r.right>L.right))L=r});
 const u=union(rs),w=st.offsetWidth,h=st.offsetHeight,cx=r=>r.left+Math.min(r.width,w)/2-w/2;
 if(window.__wxFix&&st._ok)return;
 if(st._ok){const c=st.getBoundingClientRect();if(c.left<u.r+240&&c.right>u.l-240&&c.top<u.b+200&&c.bottom>u.t-200&&ov0(c.left,c.top,c.width,c.height,rs)<30&&c.top>=0&&c.bottom<=innerHeight){st.style.visibility=(u.b<0||u.t>innerHeight)?'hidden':'';return}}
 const b=solve(w,h,rs,[{f:()=>[cx(F),F.top-h-G]},{f:()=>[cx(L),L.bottom+G]},{f:()=>[u.r+G,F.top]},{f:()=>[u.l-w-G,F.top]}],{top:minTop()});
 if(b){st.style.left=b.l+'px';st.style.top=b.t+'px';st._ok=1}st.style.visibility=(u.b<0||u.t>innerHeight)?'hidden':''}
/* ---- menus que abrem junto ao texto ---- */
function adjust(el){if(!el||!PO[el.id]||!PO[el.id](el)||window.__wxFix)return;
 if(el._man&&el._pos&&el!==cm){el.style.left=el._pos[0]+'px';el.style.top=el._pos[1]+'px';el.style.bottom='auto';return}
 const av=editRects();if(!av.length)return;const r=el.getBoundingClientRect(),w=r.width,h=r.height;if(ov0(r.left,r.top,w,h,av)<60)return;
 const u=union(av),nat=el===cm?Math.min(el.scrollHeight+2,innerHeight*.7):h;let C;
 if(el===cm){const t=st.getBoundingClientRect();C=[{H:t.top-G-8,f:hh=>[t.left,t.top-G-hh]},{H:innerHeight-16,f:()=>[t.right+G,t.top]},{H:innerHeight-16,f:()=>[t.left-w-G,t.top]},{H:innerHeight-t.bottom-G-8,f:()=>[t.left,t.bottom+G]}]}
 else C=[{f:()=>[8,r.top]},{f:()=>[innerWidth-w-8,r.top]},{f:()=>[u.r+G,r.top]},{f:()=>[u.l-w-G,r.top]},{H:innerHeight-u.b-G-8,min:200,f:()=>[r.left,u.b+G]},{H:u.t-G-8,min:200,f:hh=>[r.left,u.t-G-hh]}];
 const b=solve(w,nat,av,C,{top:8});if(!b)return;
 if(el===cm){const o=(el.offsetParent||st).getBoundingClientRect();el.style.left=(b.l-o.left)+'px';el.style.top=(b.t-o.top)+'px';el.style.right='auto';el.style.bottom='auto';el.style.maxHeight=b.h+'px'}
 else{el.style.left=b.l+'px';el.style.top=b.t+'px';el.style.bottom='auto';if(b.h<h)el.style.maxHeight=b.h+'px'}}
let pend=new Set(),raf=0;
function q(el){if(el)pend.add(el);if(raf)return;raf=requestAnimationFrame(()=>{raf=0;placeTB();const a=pend;pend=new Set();Object.keys(PO).forEach(k=>a.add($(k)));a.forEach(adjust)})}
const ro=new ResizeObserver(es=>es.forEach(x=>q(x.target)));
new MutationObserver(ms=>{for(const m of ms){const el=m.target,f=PO[el.id];if(!f)continue;const o=!!f(el);
 if(o&&!el._o){el._o=1;el._man=0;if(el===cm)['left','top','right','bottom','maxHeight'].forEach(k=>el.style[k]='');if(!el._ro){el._ro=1;ro.observe(el)}}
 else if(!o){el._o=0;el._man=0;continue}
 q(el)}}).observe(document.body,{subtree:true,attributes:true,attributeFilter:['class']});
new MutationObserver(()=>{if(st.classList.contains('hidden')){st._man=0;st._pos=null;st._ok=0;st.style.visibility=''}else q()}).observe(st,{attributes:true,attributeFilter:['class']});
document.addEventListener('selectionchange',()=>q());addEventListener('resize',()=>q());{let t0;addEventListener('scroll',()=>{clearTimeout(t0);t0=setTimeout(q,140)},{capture:true,passive:true})};
/* ---- arrastar (barra rápida e menus da faixa) ---- */
function drag(el,e,extra){const r=el.getBoundingClientRect(),dx=e.clientX-r.left,dy=e.clientY-r.top,w=r.width;el._drag=1;el._man=1;el._pos=[r.left,r.top];el.classList.add('stb-dragging');try{el.setPointerCapture(e.pointerId)}catch(x){}
 const mv=ev=>{const l=cl(ev.clientX-dx,0,innerWidth-w),t=cl(ev.clientY-dy,0,innerHeight-40);el.style.left=l+'px';el.style.top=t+'px';el.style.bottom='auto';el._pos=[l,t];if(extra)extra()},
 up=ev=>{el._drag=0;el.classList.remove('stb-dragging');el.removeEventListener('pointermove',mv);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);try{el.releasePointerCapture(ev.pointerId)}catch(x){}};
 el.addEventListener('pointermove',mv);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)}
const gr=document.createElement('span');gr.className='stb-grip';gr.title='Arrastar menu';gr.innerHTML='<i data-lucide="grip-vertical"></i>';st.insertBefore(gr,st.firstChild);try{lucide.createIcons()}catch(e){}
st.addEventListener('mousedown',e=>{if(!e.target.closest('select,input,textarea'))e.preventDefault()},true);
st.addEventListener('pointerdown',e=>{if(e.button||e.target.closest('button,select,input,#toolbar-color-menu'))return;drag(st,e,()=>{if(cm&&PO['toolbar-color-menu'](cm))q(cm)})});
document.addEventListener('pointerdown',e=>{const h=e.target.closest&&e.target.closest('#rb2-pop .rb2-pt'),p=$('rb2-pop');if(!h||!p||e.button||e.target.closest('button,input,select'))return;drag(p,e)},true);
})();

;// --- NEXT PATCH ---

/* ===== v13: LINK COMPACTO (externo / título / página) + EXPORTAÇÃO HTML COMPLETA ===== */
(function(){
var $=function(i){return document.getElementById(i)},P=function(){return getCurrentPage()},E=escapeHtml,A=escapeAttr;
var st=document.createElement('style');
st.textContent='.notion-editable a[href]{color:inherit!important;text-decoration:none!important;border-bottom:1px dotted rgba(150,150,150,.75);cursor:pointer}'
+'.notion-editable a[data-g]::after{content:attr(data-g);font-size:.58em;opacity:.5;margin-left:1px;vertical-align:super;line-height:0}'
+'.nsl-flash{outline:2px solid rgba(250,204,21,.6);outline-offset:2px;border-radius:6px}'
+'.nsl-pop,.nsl-c{position:fixed;z-index:9999;background:var(--bg-main,#111);color:var(--text-primary,#eee);border:1px solid rgba(128,128,128,.3);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.35);font-size:12px;-webkit-tap-highlight-color:transparent}'
+'.nsl-pop{padding:4px}.nsl-r{display:flex;gap:2px;align-items:center}'
+'.nsl-i{flex:1;min-width:0;background:transparent;border:0;outline:0;color:inherit;font-size:16px;padding:4px 6px}'
+'.nsl-b{width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:inherit;opacity:.75;cursor:pointer;font-size:13px}'
+'.nsl-l{max-height:168px;overflow:auto;-webkit-overflow-scrolling:touch}'
+'.nsl-it{display:flex;gap:6px;align-items:center;padding:5px 6px;border-radius:7px;cursor:pointer}.nsl-it:hover{background:rgba(128,128,128,.18)}'
+'.nsl-it span{opacity:.6;width:12px;text-align:center}.nsl-it em{font-style:normal;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
+'.nsl-c{display:flex;align-items:center;padding:2px;gap:1px}.nsl-c button{border:0;background:transparent;color:inherit;padding:4px 8px;border-radius:7px;font-size:11.5px;cursor:pointer;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}';
document.head.appendChild(st);
var pop=null,chip=null,CUR=null,LI=[],RC=null,T0=0,G={x:'↗',b:'§',p:'▸'};
function edOf(n){n=n&&n.nodeType===3?n.parentNode:n;return n&&n.closest?n.closest('.notion-editable'):null}
function linkOf(n){n=n&&n.nodeType===3?n.parentNode:n;return n&&n.closest?n.closest('.notion-editable a[href]'):null}
function sync(ed){if(!ed)return;var id=ed.getAttribute('data-block-id'),b=P().blocks.filter(function(x){return x.id===id})[0];if(b){b[ed.getAttribute('data-field')||'text']=ed.innerHTML;scheduleSave()}}
function kind(a){var k=a.getAttribute('data-nsl'),h=a.getAttribute('href')||'';return k||(/^#b-/.test(h)?'b':/^#p-/.test(h)?'p':'x')}
function tgt(a){var k=kind(a),h=a.getAttribute('href')||'';return a.getAttribute('data-t')||(k==='x'?h:h.slice(3))}
function close(){if(pop){pop.remove();pop=null}if(chip){chip.remove();chip=null}}
function place(el,rc,above){var w=el.offsetWidth,h=el.offsetHeight,x=Math.max(8,Math.min(rc.left,innerWidth-w-8)),y=above||rc.bottom>innerHeight*.5?rc.top-h-6:rc.bottom+6;if(y<8)y=Math.min(rc.bottom+6,innerHeight-h-8);el.style.left=x+'px';el.style.top=y+'px'}
function items(q){q=(q||'').trim();var ql=q.toLowerCase(),o=[],p=P();
 if(q&&/^\S+\.\S+$|^[a-z][a-z0-9+.-]*:|^\//i.test(q))o.push({k:'x',v:/^[a-z][a-z0-9+.-]*:/i.test(q)?q:'https://'+q.replace(/^\/\//,''),l:q});
 p.blocks.forEach(function(b){var t=stripHtml(b.text||b.title||'').trim();if(!t)return;var h=/^h[123]$/.test(b.type);if(q?t.toLowerCase().indexOf(ql)>-1:h)o.push({k:'b',v:b.id,l:t.slice(0,60)})});
 Object.keys(AppState.pages).forEach(function(id){var g=AppState.pages[id];if(g.inTrash||g.workspaceId!==AppState.activeWorkspaceId||id===p.id)return;var t=g.title||'Sem título';if(!q||t.toLowerCase().indexOf(ql)>-1)o.push({k:'p',v:id,l:t})});
 return o.slice(0,40)}
function list(){var q=pop.querySelector('input').value;LI=items(q);pop.querySelector('.nsl-l').innerHTML=LI.length?LI.map(function(t,i){return '<div class="nsl-it" data-n="'+i+'"><span>'+G[t.k]+'</span><em>'+E(t.l)+'</em></div>'}).join(''):'<div style="padding:6px;opacity:.5">'+(q?'Nada encontrado':'Sem títulos nesta página')+'</div>';place(pop,RC)}
function mark(a,t){a.setAttribute('data-nsl',t.k);a.setAttribute('data-t',t.v);a.setAttribute('data-g',G[t.k]);a.title=t.k==='x'?t.v:'Ir para: '+t.l;if(t.k==='x'){a.target='_blank';a.rel='noopener'}else{a.removeAttribute('target');a.removeAttribute('rel')}}
function apply(t){var href=t.k==='x'?t.v:'#'+t.k+'-'+t.v,c=CUR,ed;
 if(c.a){ed=edOf(c.a);c.a.setAttribute('href',href);mark(c.a,t)}
 else{ed=edOf(c.r.commonAncestorContainer);if(!ed)return close();ed.focus();var s=getSelection();s.removeAllRanges();s.addRange(c.r);document.execCommand('createLink',false,href);
  Array.prototype.forEach.call(ed.querySelectorAll('a'),function(a){if(a.getAttribute('href')===href&&!a.hasAttribute('data-nsl'))mark(a,t)})}
 sync(ed);close();showToast(c.a?'Link ajustado':'Link criado · toque nele para ajustar ou remover')}
function unwrap(a){var ed=edOf(a);while(a.firstChild)a.parentNode.insertBefore(a.firstChild,a);a.remove();sync(ed);close();showToast('Link removido')}
function build(c){close();CUR=c;T0=Date.now();var r=(c.r||c.a).getBoundingClientRect();RC={top:r.top,bottom:r.bottom,left:r.left};
 var x=c.a&&kind(c.a)==='x';pop=document.createElement('div');pop.className='nsl-pop';
 pop.innerHTML='<div class="nsl-r"><input class="nsl-i" placeholder="Endereço ou título desta página" value="'+A(x?c.a.getAttribute('href'):'')+'"><button class="nsl-b" data-a="ok" title="Aplicar">✓</button>'+(c.a?'<button class="nsl-b" data-a="rm" title="Remover link">✕</button>':'')+'</div><div class="nsl-l"></div>';
 document.body.appendChild(pop);pop.style.width=Math.min(300,innerWidth-16)+'px';list();var i=pop.querySelector('input');
 pop.addEventListener('input',function(e){if(e.target===i)list()});
 pop.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();if(i.value.trim()&&LI[0])apply(LI[0])}else if(e.key==='Escape')close()});
 pop.addEventListener('mousedown',function(e){if(e.target!==i)e.preventDefault()});
 pop.addEventListener('click',function(e){var n=e.target.closest('[data-n]'),b=e.target.closest('[data-a]');if(n)apply(LI[+n.getAttribute('data-n')]);else if(b){var a=b.getAttribute('data-a');if(a==='ok'){if(i.value.trim()&&LI[0])apply(LI[0])}else if(a==='rm')unwrap(CUR.a)}});
 setTimeout(function(){i.focus()},30)}
function go(a){var k=kind(a),t=tgt(a);
 if(k==='b'){var w=document.querySelector('[data-wrapper-id="'+t+'"]');if(!w)return showToast('O destino deste link não existe mais');w.scrollIntoView({behavior:'smooth',block:'center'});w.classList.add('nsl-flash');setTimeout(function(){w.classList.remove('nsl-flash')},1600)}
 else if(k==='p'){if(AppState.pages[t])selectPage(t);else showToast('Página não encontrada')}
 else window.open(a.getAttribute('href'),'_blank')}
function showChip(a){close();T0=Date.now();var k=kind(a),lab=G[k]+' '+(k==='x'?a.getAttribute('href').replace(/^https?:\/\/(www\.)?/,''):(a.title||'').replace(/^Ir para: /,'')),lk=P().locked;
 chip=document.createElement('div');chip.className='nsl-c';chip.innerHTML='<button data-a="go" title="Abrir">'+E(lab)+'</button>'+(lk?'':'<button data-a="ed" title="Ajustar">✎</button><button data-a="rm" title="Remover link">✕</button>');
 document.body.appendChild(chip);place(chip,a.getBoundingClientRect(),true);
 chip.addEventListener('mousedown',function(e){e.preventDefault()});
 chip.addEventListener('click',function(e){var b=e.target.closest('[data-a]');if(!b)return;var x=b.getAttribute('data-a');if(x==='go'){close();go(a)}else if(x==='ed')build({a:a,r:null});else if(x==='rm')unwrap(a)})}
window.promptSelectionLink=function(){close();var s=getSelection(),r=null,a=null;
 if(s.rangeCount&&!s.isCollapsed)r=s.getRangeAt(0).cloneRange();
 else{try{restoreRange()}catch(e){}s=getSelection();if(s.rangeCount&&!s.isCollapsed)r=s.getRangeAt(0).cloneRange();else if(s.rangeCount)a=linkOf(s.anchorNode)}
 if(r){a=linkOf(r.commonAncestorContainer);if(!a&&!edOf(r.commonAncestorContainer))return showToast('Selecione o texto que vai receber o link')}
 if(!r&&!a)return showToast('Selecione o texto que vai receber o link');
 build({a:a,r:a?null:r})};
document.addEventListener('click',function(e){var t=e.target;if(t.closest&&t.closest('.nsl-pop,.nsl-c'))return;if(Date.now()-T0<400)return;
 var a=linkOf(t);if(a){e.preventDefault();if(e.metaKey||e.ctrlKey)go(a);else showChip(a);return}close()},true);
document.addEventListener('keydown',function(e){if(e.key==='Escape')close()});
document.addEventListener('scroll',function(){if(chip){chip.remove();chip=null}},true);

/* ---- exportação HTML completa: página inteira, igual ao que está na tela ---- */
var RUN='document.addEventListener("click",function(e){var t=e.target,b=t.closest&&t.closest("[data-tg]");if(b){var w=b.closest(".notion-block"),c=w&&w.querySelector("[data-tgc]");if(c)c.style.display=c.style.display==="none"?"":"none";return}var a=t.closest&&t.closest(\'a[href^="#b-"]\');if(a){var d=document.getElementById(a.getAttribute("href").slice(1));if(d){e.preventDefault();d.scrollIntoView({behavior:"smooth",block:"center"});d.classList.add("nsl-flash");setTimeout(function(){d.classList.remove("nsl-flash")},1600)}}});';
function sheets(){var o='';Array.prototype.forEach.call(document.styleSheets,function(s){try{var r=s.cssRules,t='';for(var i=0;i<r.length;i++)t+=r[i].cssText+'\n';o+='<style>'+t.replace(/<\/style/gi,'<\\/style')+'</style>'}catch(e){if(s.href)o+='<link rel="stylesheet" href="'+A(s.href)+'">'}});return o}
window.nsHtml=function(){var pg=P(),ed=$('document-editor-view'),opened=[];
 pg.blocks.forEach(function(b){if(b.type==='toggle'&&!b.open){opened.push(b);b.open=true}});if(opened.length)renderBlocks();
 var live=ed.querySelectorAll('canvas,input,textarea,select'),cl=ed.cloneNode(true),cc=cl.querySelectorAll('canvas,input,textarea,select');
 for(var i=0;i<live.length&&i<cc.length;i++){var L=live[i],C=cc[i],t=L.tagName;
  if(t==='CANVAS'){try{var im=document.createElement('img');im.src=L.toDataURL('image/png');im.className=C.className;im.style.cssText=C.style.cssText;im.style.width=L.clientWidth+'px';im.style.height=L.clientHeight+'px';C.parentNode.replaceChild(im,C)}catch(e){}}
  else if(t==='TEXTAREA')C.textContent=L.value;
  else if(t==='SELECT'){Array.prototype.forEach.call(C.options,function(o,j){if(L.options[j]&&L.options[j].selected)o.setAttribute('selected','');else o.removeAttribute('selected')})}
  else if(L.type==='checkbox'||L.type==='radio'){if(L.checked)C.setAttribute('checked','');else C.removeAttribute('checked')}
  else C.setAttribute('value',L.value)}
 var dd=$('dd-svg'),dc=dd?dd.cloneNode(true):null;
 if(dc)['dd-ui','dd-lv'].forEach(function(id){var n=dc.querySelector('#'+id);if(n)n.innerHTML=''});
 ['.block-controls','#page-header-actions','#page-cover-container>.absolute','#page-icon-wrapper>button:not(#page-icon-btn)','#page-content-wrapper>.h-32'].forEach(function(q){Array.prototype.forEach.call(cl.querySelectorAll(q),function(n){n.remove()})});
 Array.prototype.forEach.call(cl.querySelectorAll('[data-wrapper-id]'),function(w){w.id='b-'+w.getAttribute('data-wrapper-id')});
 pg.blocks.forEach(function(b){if(b.type!=='toggle')return;var w=cl.querySelector('[data-wrapper-id="'+b.id+'"]');if(!w)return;var bt=w.querySelector('button'),c=w.querySelector('.border-l');if(bt&&c){bt.setAttribute('data-tg','1');c.setAttribute('data-tgc','1');if(opened.indexOf(b)>-1)c.style.display='none'}});
 Array.prototype.forEach.call(cl.querySelectorAll('a[href]'),function(a){var h=a.getAttribute('href');if(kind(a)==='p'){a.removeAttribute('href');a.title='Link para outra página (disponível dentro do app)'}else if(!/^#b-/.test(h)){a.target='_blank';a.rel='noopener'}});
 Array.prototype.forEach.call(cl.querySelectorAll('[data-placeholder]'),function(n){n.removeAttribute('data-placeholder')});
 Array.prototype.forEach.call(cl.querySelectorAll('*'),function(n){Array.prototype.slice.call(n.attributes).forEach(function(a){if(/^on/i.test(a.name)||a.name==='contenteditable'||a.name==='draggable')n.removeAttribute(a.name)})});
 opened.forEach(function(b){b.open=false});if(opened.length)renderBlocks();
 var H=document.documentElement,B=document.body,at=Array.prototype.map.call(H.attributes,function(a){return a.name==='class'||a.name==='style'?'':' '+a.name+'="'+A(a.value)+'"'}).join('');
 return '<!DOCTYPE html><html lang="pt-BR" class="'+A(H.className)+'"'+at+' style="'+A(H.getAttribute('style')||'')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+E(pg.title||'Página')+'</title>'+sheets()
 +'<style>html,body{height:auto!important;overflow:auto!important;-webkit-user-select:text!important;user-select:text!important}#document-editor-view{height:auto!important;overflow:visible!important}#ns-sc{position:relative;min-height:100vh;background:var(--bg-main);color:var(--text-primary)}</style></head><body class="'+A(B.className.replace('select-none','').trim())+'" style="'+A(B.getAttribute('style')||'')+'"><div id="ns-sc">'+cl.outerHTML+(dc?dc.outerHTML:'')+'</div><scr'+'ipt>'+RUN+'</scr'+'ipt></body></html>'};
window.nsDownloadHtml=function(){if(AppState.viewMode!=='page')return showToast('Abra uma página para baixar');var pg=P(),h=nsHtml(),n=(pg.title||'pagina').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'pagina',a=document.createElement('a');
 a.href=URL.createObjectURL(new Blob([h],{type:'text/html'}));a.download=n+'.html';document.body.appendChild(a);a.click();a.remove();showToast('HTML completo baixado')};
var oe=window.exportCurrentPage;window.exportCurrentPage=function(f){if(f==='html'){var m=$('page-more-menu');if(m)m.classList.add('hidden');return nsDownloadHtml()}return oe.apply(this,arguments)};
})();

;// --- NEXT PATCH ---

/* ===== v14 · WorxStudios: marca, tabelas estilo Notion, planilha conectada, tela cheia, espaços ===== */
(function(){
var $=function(i){return document.getElementById(i)},P=function(){return getCurrentPage()},E=escapeHtml,A=escapeAttr,L=colIndexToLetter,X={};
var st=document.createElement('style');
st.textContent=`
.wx-lg{position:relative;width:20px;height:20px;flex:none;color:var(--text-primary,#fff);filter:drop-shadow(0 0 3px currentColor);animation:wxg 3s ease-in-out infinite}
.wx-lg i,.wx-lg b{position:absolute;left:0;top:0;right:0;bottom:0;border-radius:50%;-webkit-mask:radial-gradient(circle closest-side,transparent 56%,#000 60%);mask:radial-gradient(circle closest-side,transparent 56%,#000 60%)}
.wx-lg i{background:conic-gradient(from 0deg,currentColor,transparent 35%,currentColor 55%,transparent 80%,currentColor);animation:wxs 2.4s linear infinite}
.wx-lg b{left:3px;top:3px;right:3px;bottom:3px;background:conic-gradient(from 180deg,transparent,currentColor 30%,transparent 55%);opacity:.6;animation:wxs 4s linear infinite reverse}
@keyframes wxs{to{transform:rotate(360deg)}}@keyframes wxg{50%{filter:drop-shadow(0 0 8px currentColor)}}
.wx-brand{display:flex;align-items:center;gap:9px;padding:12px 16px 0;font-size:11px;font-weight:600;letter-spacing:.26em;text-transform:uppercase;opacity:.9}
.wxt{margin:8px 0;font-size:13px;position:relative}.wx-bar{display:flex;align-items:center;gap:6px;padding:0 2px 4px}
.wx-ti{flex:1;min-width:0;background:transparent;border:0;outline:0;font-weight:600;font-size:13px;color:inherit;opacity:.9}
.wx-tb{display:flex;gap:2px;opacity:.55}.wxt:hover .wx-tb,.wx-tb:focus-within{opacity:1}
.wx-tb button{border:0;background:transparent;color:inherit;padding:3px 7px;border-radius:6px;font-size:12px;cursor:pointer;white-space:nowrap}.wx-tb button:hover,.wx-tb button.on{background:rgba(128,128,128,.22)}
.wx-sc{display:flex;align-items:flex-start;overflow-x:auto;-webkit-overflow-scrolling:touch}.wx-t{border-collapse:collapse}
.wx-t td,.wx-t th{border:1px solid rgba(128,128,128,.25);padding:0;position:relative;min-width:110px;vertical-align:top}
.wx-g-h .wx-t td,.wx-g-h .wx-t th{border-left:0;border-right:0}.wx-g-v .wx-t td,.wx-g-v .wx-t th{border-top:0;border-bottom:0}.wx-g-none .wx-t td,.wx-g-none .wx-t th{border:0}
.wx-t td.wx-g,.wx-t th.wx-g{min-width:28px;width:28px;border:0!important;text-align:center;font-size:10px;opacity:.5;cursor:pointer;vertical-align:middle}
.wx-g:hover .wx-n{font-size:0}.wx-g:hover .wx-n::after{content:'⋮⋮';font-size:10px}
.wx-in,.wx-hi{width:100%;box-sizing:border-box;background:transparent;border:0;outline:0;color:inherit;font:inherit;padding:7px 9px}.wx-d .wx-in{padding:3px 9px}
.wx-th{font-weight:600;background:rgba(128,128,128,.07)}.wx-hi{font-weight:600;opacity:.85;padding-right:20px}.wx-l{display:block;padding:6px 20px 6px 9px;font-size:11px;opacity:.7;cursor:pointer}
.wx-hd .wx-in{font-weight:700;background:rgba(128,128,128,.07)}.wx-z tbody tr:nth-child(even) td.wx-td{background:rgba(128,128,128,.05)}
.wx-in:focus{box-shadow:inset 0 0 0 2px rgba(59,130,246,.75)}.wx-f{color:#34d399}
.wx-td input[type=checkbox]{margin:8px 10px;width:15px;height:15px}
.wx-td.wx-on{background:rgba(59,130,246,.24)!important;box-shadow:inset 0 0 0 1px rgba(59,130,246,.8)}
.wx-sel .wx-in,.wx-sel input[type=checkbox]{pointer-events:none}.wx-sel td.wx-td,.wx-sel th{cursor:cell}
.wx-cm{position:absolute;right:1px;top:50%;margin-top:-10px;border:0;background:transparent;color:inherit;opacity:.45;font-size:11px;padding:3px 5px;cursor:pointer}
.wx-ac{align-self:stretch;border:0;background:transparent;color:inherit;opacity:.35;font-size:16px;width:28px;cursor:pointer;flex:none}
.wx-ar{display:block;width:100%;text-align:left;background:transparent;border:0;color:inherit;opacity:.45;padding:6px 30px;font-size:12px;cursor:pointer}.wx-ar:hover,.wx-ac:hover{opacity:.95;background:rgba(128,128,128,.1)}
#wx-pm{position:fixed;z-index:9998;max-height:70vh;overflow:auto;background:var(--bg-main,#111);color:var(--text-primary,#eee);border:1px solid rgba(128,128,128,.3);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.4);padding:6px;font-size:12px}
.wx-mi{padding:8px 9px;border-radius:7px;cursor:pointer}.wx-mi:hover{background:rgba(128,128,128,.18)}.wx-mi.r{color:#f87171}
.wx-ms{padding:6px 9px 2px;opacity:.5;font-size:10px;text-transform:uppercase;letter-spacing:.08em}.wx-cr{display:flex;flex-wrap:wrap;gap:4px;padding:2px 6px 4px;align-items:center}
.wx-ch{padding:5px 10px;border-radius:7px;border:1px solid rgba(128,128,128,.3);cursor:pointer}.wx-ch.on{background:rgba(59,130,246,.25);border-color:rgba(59,130,246,.75)}
.wx-dot{width:20px;height:20px;border-radius:50%;display:inline-block;cursor:pointer;border:2px solid transparent;text-align:center;font-size:11px;line-height:16px}.wx-dot.on{border-color:#fff}
#wx-calc{position:fixed;left:50%;bottom:14px;-webkit-transform:translateX(-50%);transform:translateX(-50%);z-index:9990;max-width:calc(100vw - 16px);background:var(--bg-main,#111);color:var(--text-primary,#eee);border:1px solid rgba(128,128,128,.35);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.45);padding:6px;font-size:12px}
.wx-cs,.wx-cf{display:flex;flex-wrap:wrap;gap:4px;justify-content:center}.wx-cf{margin-top:4px;opacity:.85}
#wx-calc button{border:0;border-radius:9px;background:rgba(128,128,128,.16);color:inherit;padding:5px 9px;cursor:pointer;display:flex;flex-direction:column;align-items:center;min-width:56px}
#wx-calc button i{font-style:normal;font-size:9.5px;opacity:.6}#wx-calc .wx-cf button{flex-direction:row;min-width:0}.wx-h{padding:6px 10px;opacity:.7}
#wx-cfs{position:fixed;left:0;top:0;right:0;bottom:0;z-index:10000;background:#05070c;display:flex;flex-direction:column}
.wx-cb{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;color:#e5e7eb;font-size:13px;border-bottom:1px solid rgba(255,255,255,.1)}.wx-cb button{background:transparent;border:0;color:inherit;font-size:16px;padding:4px 9px;cursor:pointer}
.wx-cf2{flex:1;display:flex;justify-content:center;overflow:auto;background:#0b1020}.wx-cf2 iframe{border:0;background:#fff;width:100%;height:100%}
.wx-ws{border:1px solid rgba(128,128,128,.25);border-radius:10px;padding:8px;margin:6px 0}.wx-ws-h{display:flex;gap:4px;align-items:center}
.wx-ws-i{width:24px;height:24px;border-radius:7px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:12px;flex:none}
.wx-ws-r{display:flex;flex-wrap:wrap;gap:3px;margin-top:6px;align-items:center}.wx-ws button{min-width:26px;height:26px;border-radius:6px;border:1px solid rgba(128,128,128,.25);background:transparent;color:inherit;cursor:pointer}
.wx-ws .wx-dot{min-width:0;height:20px;border-radius:50%}.wx-ws-r input{width:50px}`;
document.head.appendChild(st);
var ic=document.createElement('link');ic.rel='icon';ic.href='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#000"/><circle cx="16" cy="16" r="8" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="36 14"/></svg>');document.head.appendChild(ic);
document.title='WorxStudios';
var wb=$('workspace-btn');if(wb&&!document.querySelector('.wx-brand'))wb.parentElement.insertAdjacentHTML('beforebegin','<div class="wx-brand"><span class="wx-lg"><i></i><b></b></span><span>WorxStudios</span></div>');

/* ---- espaços de trabalho (ícone, cor, nome, ordem) ---- */
var COL=['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899','#64748b'],ICS=['N','W','◆','●','▲','★','☾','⚡','✦','🚀','📚','💼','🎨','🏠'];
window.renderWorkspaceHeader=function(){
 AppState.workspaces.forEach(function(w){if(w.name==='Notion Studio Pro')w.name='WorxStudios'});
 var ws=AppState.workspaces.filter(function(w){return w.id===AppState.activeWorkspaceId})[0]||AppState.workspaces[0],av=$('ws-avatar');
 $('ws-name').textContent=ws.name;av.textContent=ws.icon||ws.name[0].toUpperCase();av.style.background=ws.color||'';av.style.color=ws.color?'#fff':'';
 $('workspace-list').innerHTML=AppState.workspaces.map(function(w){return '<button onclick="switchWorkspace(\''+w.id+'\')" class="w-full flex items-center justify-between px-2 py-1 rounded-md n-hover text-left '+(w.id===ws.id?'n-active font-semibold':'')+'"><span class="flex items-center gap-2 truncate"><span class="w-4 h-4 rounded n-accent-bg text-neutral-950 text-[10px] font-bold flex items-center justify-center" style="'+(w.color?'background:'+w.color+';color:#fff':'')+'">'+E(w.icon||w.name[0])+'</span><span class="truncate">'+E(w.name)+'</span></span>'+(w.id===ws.id?'<i data-lucide="check" class="w-3 h-3 n-accent-text"></i>':'')+'</button>'}).join('');
 if(window.lucide)lucide.createIcons()};
function reopen(){var m=$('modal-box'),y=m?m.scrollTop:0;openSettings();m=$('modal-box');if(m)m.scrollTop=y}
window.wxWs=function(id,k,v){var w=AppState.workspaces.filter(function(x){return x.id===id})[0];if(!w)return;if(k==='name'&&!v.trim())return;w[k]=v;scheduleSave();renderWorkspaceHeader();reopen()};
window.wxWsMv=function(id,d){var a=AppState.workspaces,i=a.map(function(x){return x.id}).indexOf(id),j=i+d;if(j<0||j>=a.length)return;var t=a[i];a[i]=a[j];a[j]=t;scheduleSave();renderWorkspaceHeader();reopen()};
window.wxWsAdd=function(){AppState.workspaces.push({id:uid(),name:'Novo espaço',icon:'N'});scheduleSave();renderWorkspaceHeader();reopen()};
window.wxWsDel=function(id){var a=AppState.workspaces;if(a.length<2)return showToast('Mantenha ao menos um espaço');if(!confirm('Excluir este espaço? As páginas dele vão para o primeiro espaço restante.'))return;var rest=a.filter(function(x){return x.id!==id});Object.keys(AppState.pages).forEach(function(k){if(AppState.pages[k].workspaceId===id)AppState.pages[k].workspaceId=rest[0].id});AppState.workspaces=rest;if(AppState.activeWorkspaceId===id){AppState.activeWorkspaceId=rest[0].id;getCurrentPage();renderAll()}scheduleSave();renderWorkspaceHeader();reopen()};
function wsSec(){return '<div class="st-h">Espaço de trabalho</div>'+AppState.workspaces.map(function(w){var q='\''+w.id+'\'';return '<div class="wx-ws"><div class="wx-ws-h"><span class="wx-ws-i" style="background:'+(w.color||'#6b7280')+'">'+E(w.icon||w.name[0])+'</span><input class="cs-in" style="flex:1;min-width:0" value="'+A(w.name)+'" onchange="wxWs('+q+',\'name\',this.value)"><button onclick="wxWsMv('+q+',-1)" title="Subir">↑</button><button onclick="wxWsMv('+q+',1)" title="Descer">↓</button><button onclick="wxWsDel('+q+')" title="Excluir">✕</button></div><div class="wx-ws-r">'+ICS.map(function(c){return '<button onclick="wxWs('+q+',\'icon\',\''+c+'\')">'+c+'</button>'}).join('')+'<input class="cs-in" maxlength="2" placeholder="Ab" value="'+A(w.icon||'')+'" onchange="wxWs('+q+',\'icon\',this.value)"></div><div class="wx-ws-r">'+COL.map(function(c){return '<span class="wx-dot'+(w.color===c?' on':'')+'" style="background:'+c+'" onclick="wxWs('+q+',\'color\',\''+c+'\')"></span>'}).join('')+'<span class="wx-dot" style="border-color:rgba(128,128,128,.5)" onclick="wxWs('+q+',\'color\',\'\')" title="Cor padrão">⌀</span></div></div>'}).join('')+'<button class="hm-b" onclick="wxWsAdd()">+ Novo espaço</button>'}
function fsOn(){return !!(document.fullscreenElement||document.webkitFullscreenElement)}
window.wxFs=function(){var d=document,e=d.documentElement,rq=e.requestFullscreen||e.webkitRequestFullscreen,ex=d.exitFullscreen||d.webkitExitFullscreen;
 if(!rq)return showToast('Este aparelho não libera tela cheia no navegador · use "Adicionar à Tela de Início"');
 try{fsOn()?ex.call(d):rq.call(e)}catch(x){}setTimeout(function(){var bd=$('modal-backdrop');if(bd&&!bd.classList.contains('hidden'))reopen()},300)};
var os=window.openSettings;window.openSettings=function(){os.apply(this,arguments);var hs=document.querySelectorAll('#modal-box .st-h'),i;
 for(i=0;i<hs.length;i++)if(/^Dados/.test(hs[i].textContent)){hs[i].insertAdjacentHTML('beforebegin',wsSec());break}
 for(i=0;i<hs.length;i++)if(/^Aparência/.test(hs[i].textContent)){hs[i].insertAdjacentHTML('afterend','<div class="st-row"><i data-lucide="maximize" class="w-4 h-4"></i><div class="st-tx"><b>Tela cheia</b><span>Ocupa toda a tela do aparelho</span></div><button class="st-sw'+(fsOn()?' on':'')+'" onclick="wxFs()" role="switch"><i></i></button></div>');break}
 if(window.lucide)lucide.createIcons()};

/* ---- código: pré-visualização em tela cheia ---- */
var rcs=renderCodeStudioBlock;renderCodeStudioBlock=function(b,l){return rcs(b,l).replace(/(<button onclick="copyCodeStudioFile)/,'<button onclick="wxCodeFs(\''+b.id+'\')" class="px-2 py-0.5 rounded border n-border n-hover" title="Pré-visualização em tela cheia">⛶ Tela cheia</button>$1')};
window.wxCodeFs=function(bid){var b=P().blocks.filter(function(x){return x.id===bid})[0];if(!b||!b.files)return;
 var hf=b.files.filter(function(f){return /\.html$/.test(f.name)})[0]||b.files[b.activeFileIdx||0],m=function(re,w){return b.files.filter(function(f){return re.test(f.name)}).map(w).join('')},
 doc=(/\.html$/.test(hf.name)||hf.language==='html')?'<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+m(/\.css$/,function(f){return '<style>'+f.content+'</style>'})+'</head><body style="margin:0;padding:8px;background:#090d16;color:#f8fafc">'+hf.content+m(/\.js$/,function(f){return '<script>'+f.content+'<\/script>'})+'</body></html>':'<pre style="margin:0;padding:12px;white-space:pre-wrap;background:#0f172a;color:#e2e8f0;font:12px monospace">'+E(hf.content)+'</pre>';
 var o=document.createElement('div');o.id='wx-cfs';o.innerHTML='<div class="wx-cb"><b>'+E(b.studioTitle||'Pré-visualização')+'</b><span><button data-w="360" title="Celular">📱</button><button data-w="820" title="Tablet">▭</button><button data-w="0" title="Largura total">🖥</button><button data-a="rf" title="Atualizar">↻</button><button data-a="fs" title="Tela cheia do aparelho">⛶</button><button data-a="x" title="Fechar">✕</button></span></div><div class="wx-cf2"><iframe sandbox="allow-scripts allow-modals allow-forms"></iframe></div>';
 document.body.appendChild(o);var fr=o.querySelector('iframe');fr.srcdoc=doc;
 var off=function(){var ex=document.exitFullscreen||document.webkitExitFullscreen;if(fsOn()&&ex)try{ex.call(document)}catch(e){}o.remove();document.removeEventListener('keydown',kd)},kd=function(e){if(e.key==='Escape')off()};document.addEventListener('keydown',kd);
 o.addEventListener('click',function(e){var t=e.target.closest('button');if(!t)return;var w=t.getAttribute('data-w'),a=t.getAttribute('data-a');if(w!==null)fr.style.width=(+w?w+'px':'100%');else if(a==='x')off();else if(a==='rf')fr.srcdoc=doc;else if(a==='fs'){var rq=o.requestFullscreen||o.webkitRequestFullscreen;if(rq)try{rq.call(o)}catch(x){}else showToast('Tela cheia do aparelho indisponível aqui')}})};

/* ---- tabelas estilo Notion + planilha conectada ---- */
var SEL={b:null,on:false,m:'range',s:{},a:null};
function BL(id){return P().blocks.filter(function(x){return x.id===id})[0]}
function isS(b){return b.type==='spreadsheet'}
function rn(){renderBlocks();scheduleSave()}
function norm(b){if(isS(b)){b.cells=b.cells||{};b.rowsCount=b.rowsCount||5;b.colsCount=b.colsCount||4}else{b.headers=b.headers||['Coluna 1','Coluna 2','Coluna 3'];b.rows=b.rows||[['','',''],['','','']];b.rows.forEach(function(r){while(r.length<b.headers.length)r.push('')})}
 b.ct=b.ct||{};b.al=b.al||{};b.cc=b.cc||{};b.cw=b.cw||{};if(b.hdr===undefined)b.hdr=true;
 if(isS(b)&&b.formatCurrency&&!b._m){b._m=1;for(var c=1;c<b.colsCount-1;c++)if(!b.ct[c])b.ct[c]='cur'}return b}
function RC(b){return isS(b)?[b.rowsCount,b.colsCount]:[b.rows.length,b.headers.length]}
function raw(b,r,c){var v=isS(b)?b.cells[L(c)+(r+1)]:b.rows[r][c];return v==null?'':String(v)}
function put(b,r,c,v){if(isS(b))b.cells[L(c)+(r+1)]=v;else b.rows[r][c]=v}
function sh(b){if(isS(b))return b;var t={cells:{},rowsCount:b.rows.length,colsCount:b.headers.length};b.rows.forEach(function(row,r){row.forEach(function(v,c){t.cells[L(c)+(r+1)]=v})});return t}
function val(b,r,c,s){var v=raw(b,r,c);return v.charAt(0)==='='?evaluateSpreadsheetCell(s,L(c)+(r+1)):v}
function num(v){v=String(v).replace(/R\$|\s|%/g,'');if(v.indexOf(',')>-1)v=v.replace(/\./g,'').replace(',','.');return /^-?\d*\.?\d+$/.test(v)?parseFloat(v):null}
function fmt(b,c,v){var t=b.ct[c]||'text',n;if(t==='text'||t==='check'||v==='')return v;n=num(v);if(n===null)return v;if(t==='num')return n.toLocaleString('pt-BR');if(t==='cur')return n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});return n.toLocaleString('pt-BR')+'%'}
function grid(b){var R=RC(b),g=[],r,c;for(r=0;r<R[0];r++){g[r]=[];for(c=0;c<R[1];c++)g[r][c]=raw(b,r,c)}return g}
function setG(b,g){if(isS(b)){b.cells={};b.rowsCount=g.length;b.colsCount=(g[0]||[]).length;g.forEach(function(row,r){row.forEach(function(v,c){if(v!=='')b.cells[L(c)+(r+1)]=v})})}else b.rows=g}
function metaMove(b,at,d){['ct','al','cc','cw'].forEach(function(k){var o=b[k],n={};Object.keys(o).forEach(function(i){i=+i;if(d>0)n[i>=at?i+1:i]=o[i];else if(i<at)n[i]=o[i];else if(i>at)n[i-1]=o[i]});b[k]=n})}
function ens(b,r,c){if(isS(b)){b.rowsCount=Math.max(b.rowsCount,r+1);b.colsCount=Math.min(26,Math.max(b.colsCount,c+1))}else{while(b.rows.length<=r)b.rows.push(b.headers.map(function(){return ''}));while(b.headers.length<=c&&b.headers.length<26){b.headers.push('Coluna '+(b.headers.length+1));b.rows.forEach(function(row){row.push('')})}}}
function cellH(b,r,c,lk,s){var rw=raw(b,r,c),f=rw.charAt(0)==='=',ev=f?evaluateSpreadsheetCell(s,L(c)+(r+1)):rw,hd=isS(b)&&r===0&&b.hdr,t=b.ct[c]||'text',al=b.al[c]||(t==='num'||t==='cur'||t==='pct'?'right':'left'),on=SEL.b===b.id&&SEL.s[r+','+c],id=b.id,
 td='<td data-r="'+r+'" data-c="'+c+'" class="wx-td'+(on?' wx-on':'')+(hd?' wx-hd':'')+'" style="text-align:'+al+(b.cc[c]?';color:'+b.cc[c]:'')+(b.cw[c]?';min-width:'+b.cw[c]+'px;width:'+b.cw[c]+'px':'')+'">';
 if(t==='check')return td+'<input type="checkbox" '+(rw==='1'?'checked ':'')+(lk?'disabled ':'')+'onchange="wxPut(\''+id+'\','+r+','+c+',this.checked?\'1\':\'\')"></td>';
 return td+'<input class="wx-in'+(f?' wx-f':'')+'" '+(lk?'disabled ':'')+'value="'+A(hd?ev:fmt(b,c,ev))+'" data-raw="'+A(rw)+'" onfocus="wxF(this)" onblur="wxB(this,\''+id+'\','+r+','+c+')" onkeydown="wxK(event,this)"></td>'}
function render(b,lk){norm(b);var rc=RC(b),R=rc[0],C=rc[1],s=sh(b),id=b.id,on=SEL.b===id&&SEL.on,r,c,h='<tr><th class="wx-g"></th>',body='';
 for(c=0;c<C;c++){h+='<th data-hc="'+c+'" class="wx-th" style="'+(b.cw[c]?'min-width:'+b.cw[c]+'px;width:'+b.cw[c]+'px':'')+'">'+(isS(b)?'<span class="wx-l" '+(lk?'':'onclick="wxCol(event,\''+id+'\','+c+')"')+'>'+L(c)+'</span>':'<input class="wx-hi" '+(lk?'disabled ':'')+'value="'+A(b.headers[c])+'" onchange="wxHd(\''+id+'\','+c+',this.value)" style="text-align:'+(b.al[c]||'left')+(b.cc[c]?';color:'+b.cc[c]:'')+'">')+(lk?'':'<button class="wx-cm" onclick="wxCol(event,\''+id+'\','+c+')">⌄</button>')+'</th>'}
 h+='</tr>';
 for(r=0;r<R;r++){body+='<tr><td class="wx-g" data-gr="'+r+'" '+(lk?'':'onclick="wxRow(event,\''+id+'\','+r+')"')+'><span class="wx-n">'+(r+1)+'</span></td>';for(c=0;c<C;c++)body+=cellH(b,r,c,lk,s);body+='</tr>'}
 return '<div class="wxt wx-g-'+(b.grid||'all')+(b.stripe?' wx-z':'')+(b.dense?' wx-d':'')+(on?' wx-sel':'')+'" data-b="'+id+'"><div class="wx-bar"><input class="wx-ti" '+(lk?'disabled ':'')+'value="'+A((isS(b)?b.sheetTitle:b.tt)||'')+'" placeholder="'+(isS(b)?'Planilha':'Tabela')+' sem título" oninput="wxT(\''+id+'\',this.value)">'
 +(lk?'':'<span class="wx-tb"><button class="'+(on?'on':'')+'" onclick="wxSelMode(\''+id+'\')" title="Selecionar células e calcular">☑ Calcular</button>'+(isS(b)?'<button onclick="openSpreadsheetChartModal(\''+id+'\')" title="Gráfico">📊</button>':'')+'<button onclick="wxConv(\''+id+'\')" title="'+(isS(b)?'Converter em tabela':'Converter em planilha (fórmulas)')+'">⇄</button><button onclick="wxOpt(event,\''+id+'\')" title="Personalizar">⚙</button></span>')
 +'</div><div class="wx-sc"><table class="wx-t"><thead'+(!isS(b)&&!b.hdr?' style="display:none"':'')+'>'+h+'</thead><tbody>'+body+'</tbody></table>'+(lk?'':'<button class="wx-ac" onclick="wxAddC(\''+id+'\')" title="Nova coluna">+</button>')+'</div>'+(lk?'':'<button class="wx-ar" onclick="wxAddR(\''+id+'\')">+ Nova linha</button>')+'</div>'}
renderSimpleTableBlock=render;renderSpreadsheetBlock=render;
function refresh(id){var b=BL(id),el=document.querySelector('.wxt[data-b="'+id+'"]');if(!b||!el)return;var s=sh(b);Array.prototype.forEach.call(el.querySelectorAll('input.wx-in'),function(i){if(i===document.activeElement)return;var td=i.parentNode,r=+td.getAttribute('data-r'),c=+td.getAttribute('data-c'),rw=raw(b,r,c),ev=rw.charAt(0)==='='?evaluateSpreadsheetCell(s,L(c)+(r+1)):rw;i.value=(isS(b)&&r===0&&b.hdr)?ev:fmt(b,c,ev);i.setAttribute('data-raw',rw);i.classList.toggle('wx-f',rw.charAt(0)==='=')});if(SEL.b===id)calc()}
window.wxF=function(i){i.value=i.getAttribute('data-raw')};
window.wxB=function(i,id,r,c){var b=BL(id);if(!b)return;var v=i.value;if(v!==i.getAttribute('data-raw')){put(b,r,c,v);scheduleSave()}i.setAttribute('data-raw',v);refresh(id)};
window.wxK=function(e,i){if(e.key==='Enter'){e.preventDefault();var td=i.parentNode,n=td.parentNode.parentNode.querySelector('td[data-r="'+(+td.getAttribute('data-r')+1)+'"][data-c="'+td.getAttribute('data-c')+'"] input');i.blur();if(n)n.focus()}};
window.wxPut=function(id,r,c,v){var b=BL(id);if(b){put(b,r,c,v);scheduleSave();if(SEL.b===id)calc()}};
window.wxHd=function(id,c,v){var b=BL(id);if(b){b.headers[c]=v;scheduleSave()}};
window.wxT=function(id,v){var b=BL(id);if(b){b[isS(b)?'sheetTitle':'tt']=v;scheduleSave()}};
window.wxAddR=function(id){var b=BL(id);norm(b);ens(b,RC(b)[0],0);rn()};
window.wxAddC=function(id){var b=BL(id);norm(b);if(RC(b)[1]>=26)return showToast('Máximo de 26 colunas');ens(b,0,RC(b)[1]);rn()};
/* menus */
function closePm(){var d=$('wx-pm');if(d)d.remove()}
function pm(html,ev){closePm();var d=document.createElement('div');d.id='wx-pm';d.innerHTML=html;document.body.appendChild(d);var r=ev.currentTarget.getBoundingClientRect(),w=Math.min(250,innerWidth-16),x=Math.max(8,Math.min(r.left,innerWidth-w-8)),y=r.bottom+4;d.style.width=w+'px';if(y+d.offsetHeight>innerHeight-8)y=Math.max(8,r.top-d.offsetHeight-4);d.style.left=x+'px';d.style.top=y+'px';
 d.addEventListener('click',function(e){var x=e.target.closest('[data-x]');if(!x)return;var p=x.getAttribute('data-x').split('|'),f=X[p[0]];closePm();if(f)f.apply(null,p.slice(1))})}
document.addEventListener('mousedown',function(e){if(!e.target.closest('#wx-pm,.wx-cm,.wx-g,.wx-l,.wx-tb'))closePm()},true);
var mi=function(x,l,r){return '<div class="wx-mi'+(r?' r':'')+'" data-x="'+x+'">'+l+'</div>'},ch=function(x,l,on){return '<span class="wx-ch'+(on?' on':'')+'" data-x="'+x+'">'+l+'</span>'};
window.wxCol=function(ev,id,c){var b=BL(id);norm(b);var t=b.ct[c]||'text',al=b.al[c]||'',w=String(b.cw[c]||0),k=id+'|'+c;
 pm('<div class="wx-ms">Tipo</div><div class="wx-cr">'+[['text','Aa'],['num','123'],['cur','R$'],['pct','%'],['check','☑']].map(function(a){return ch('colSet|'+k+'|ct|'+a[0],a[1],t===a[0])}).join('')+'</div><div class="wx-ms">Alinhar</div><div class="wx-cr">'+[['left','⇤'],['center','↔'],['right','⇥']].map(function(a){return ch('colSet|'+k+'|al|'+a[0],a[1],al===a[0])}).join('')+'</div><div class="wx-ms">Largura</div><div class="wx-cr">'+[['0','Auto'],['90','P'],['150','M'],['240','G']].map(function(a){return ch('colSet|'+k+'|cw|'+a[0],a[1],w===a[0])}).join('')+'</div><div class="wx-ms">Cor</div><div class="wx-cr">'+COL.map(function(x){return '<span class="wx-dot'+(b.cc[c]===x?' on':'')+'" style="background:'+x+'" data-x="colSet|'+k+'|cc|'+x+'"></span>'}).join('')+'<span class="wx-dot" style="border-color:rgba(128,128,128,.5)" data-x="colSet|'+k+'|cc|">⌀</span></div>'
 +mi('colOp|'+k+'|asc','↑ Ordenar A→Z')+mi('colOp|'+k+'|desc','↓ Ordenar Z→A')+mi('colSel|'+k,'☑ Selecionar coluna')+mi('colOp|'+k+'|il','Inserir à esquerda')+mi('colOp|'+k+'|ir','Inserir à direita')+mi('colOp|'+k+'|dup','Duplicar coluna')+mi('colOp|'+k+'|clr','Limpar coluna')+mi('colOp|'+k+'|del','Excluir coluna',1),ev)};
window.wxRow=function(ev,id,r){if(SEL.on&&SEL.b===id)return;var k=id+'|'+r;pm(mi('rowOp|'+k+'|ia','Inserir acima')+mi('rowOp|'+k+'|ib','Inserir abaixo')+mi('rowOp|'+k+'|dup','Duplicar linha')+mi('rowOp|'+k+'|up','Mover para cima')+mi('rowOp|'+k+'|dn','Mover para baixo')+mi('rowOp|'+k+'|sel','☑ Selecionar linha')+mi('rowOp|'+k+'|del','Excluir linha',1),ev)};
window.wxOpt=function(ev,id){var b=BL(id);norm(b);var c=function(k,l){return mi('opt|'+id+'|'+k,(b[k]?'☑ ':'☐ ')+l)};
 pm(c('hdr',isS(b)?'Primeira linha como cabeçalho':'Linha de cabeçalho')+c('stripe','Linhas zebradas')+c('dense','Modo compacto')+'<div class="wx-ms">Bordas</div><div class="wx-cr">'+[['all','Todas'],['h','Linhas'],['v','Colunas'],['none','Sem']].map(function(a){return ch('optSet|'+id+'|grid|'+a[0],a[1],(b.grid||'all')===a[0])}).join('')+'</div>'+mi('conv|'+id,'⇄ '+(isS(b)?'Converter em tabela':'Converter em planilha')),ev)};
X.colSet=function(id,c,k,v){var b=BL(id);norm(b);if(v===''||v==='0')delete b[k][+c];else b[k][+c]=v;rn()};
X.opt=function(id,k){var b=BL(id);norm(b);b[k]=!b[k];rn()};X.optSet=function(id,k,v){BL(id)[k]=v;rn()};X.conv=function(id){wxConv(id)};
X.colSel=function(id,c){var b=BL(id);norm(b);SEL={b:id,on:true,m:SEL.m,s:{},a:null};for(var r=0;r<RC(b)[0];r++)SEL.s[r+','+c]=1;mark();calc()};
X.colOp=function(id,c,op){var b=BL(id);norm(b);c=+c;var g=grid(b),R=g.length,C=RC(b)[1],o=isS(b)&&b.hdr?1:0,r;
 if(op==='il'||op==='ir'||op==='dup'){if(C>=26)return showToast('Máximo de 26 colunas');var at=op==='il'?c:c+1;g.forEach(function(row){row.splice(at,0,op==='dup'?row[c]:'')});if(!isS(b))b.headers.splice(at,0,op==='dup'?b.headers[c]+' (cópia)':'Coluna '+(C+1));setG(b,g);metaMove(b,at,1);if(op==='dup')['ct','al','cc','cw'].forEach(function(k){if(b[k][c]!==undefined)b[k][at]=b[k][c]})}
 else if(op==='del'){if(C<2)return showToast('Mantenha ao menos 1 coluna');g.forEach(function(row){row.splice(c,1)});if(!isS(b))b.headers.splice(c,1);setG(b,g);metaMove(b,c,-1)}
 else if(op==='clr'){for(r=o;r<R;r++)g[r][c]='';setG(b,g)}
 else{var s=sh(b),k=g.slice(o).map(function(row,i){return {row:row,k:val(b,o+i,c,s)}});k.sort(function(x,y){var a=num(x.k),d=num(y.k),z=(a!==null&&d!==null)?a-d:String(x.k).localeCompare(String(y.k),'pt-BR');return op==='asc'?z:-z});setG(b,g.slice(0,o).concat(k.map(function(x){return x.row})))}
 rn()};
X.rowOp=function(id,r,op){var b=BL(id);norm(b);r=+r;var g=grid(b),W=(g[0]||[]).length,e=function(){var a=[];for(var i=0;i<W;i++)a.push('');return a},t;
 if(op==='sel'){SEL={b:id,on:true,m:SEL.m,s:{},a:null};for(var c=0;c<W;c++)SEL.s[r+','+c]=1;mark();calc();return}
 if(op==='ia')g.splice(r,0,e());else if(op==='ib')g.splice(r+1,0,e());else if(op==='dup')g.splice(r+1,0,g[r].slice());
 else if(op==='del'){if(g.length<2)return showToast('Mantenha ao menos 1 linha');g.splice(r,1)}
 else if(op==='up'&&r>0){t=g[r];g[r]=g[r-1];g[r-1]=t}else if(op==='dn'&&r<g.length-1){t=g[r];g[r]=g[r+1];g[r+1]=t}
 setG(b,g);rn()};
window.wxConv=function(id){var b=BL(id);norm(b);var R=RC(b),C=R[1],r,c,sf=function(f){return f.replace(/([A-Z]{1,2})(\d+)/g,function(m,l,n){return l+(+n+1)})};
 if(isS(b)){var s=sh(b),out=[];for(r=0;r<R[0];r++){out[r]=[];for(c=0;c<C;c++)out[r][c]=String(val(b,r,c,s))}
  b.type='simpletable';b.headers=out[0].map(function(h,i){return h||'Coluna '+(i+1)});b.rows=out.slice(1);if(!b.rows.length)b.rows=[b.headers.map(function(){return ''})];b.tt=b.sheetTitle||'';b.hdr=true;delete b.cells;delete b.rowsCount;delete b.colsCount;showToast('Convertida em tabela · fórmulas viraram valores')}
 else{var cl={};b.headers.forEach(function(h,i){cl[L(i)+'1']=h});b.rows.forEach(function(row,i){row.forEach(function(v,j){if(v!=='')cl[L(j)+(i+2)]=String(v).charAt(0)==='='?sf(String(v)):v})});
  b.type='spreadsheet';b.cells=cl;b.rowsCount=b.rows.length+1;b.colsCount=Math.min(26,C);b.sheetTitle=b.tt||'';b.hdr=true;delete b.headers;delete b.rows;showToast('Convertida em planilha · use =SUM(B2:B4), =IF…')}
 SEL={b:null,on:false,m:SEL.m,s:{},a:null};rn()};
/* seleção + cálculo ao toque */
function mark(){Array.prototype.forEach.call(document.querySelectorAll('.wxt'),function(el){var on=SEL.b===el.getAttribute('data-b');el.classList.toggle('wx-sel',on&&SEL.on);var bt=el.querySelector('.wx-tb button');if(bt)bt.classList.toggle('on',on&&SEL.on);Array.prototype.forEach.call(el.querySelectorAll('td.wx-td'),function(td){td.classList.toggle('wx-on',on&&!!SEL.s[td.getAttribute('data-r')+','+td.getAttribute('data-c')])})})}
window.wxSelMode=function(id){var off=SEL.b===id&&SEL.on;SEL={b:off?null:id,on:!off,m:SEL.m||'range',s:{},a:null};mark();calc()};
function stats(){var b=BL(SEL.b);if(!b)return null;var s=sh(b),v=[],R=RC(b),ks=Object.keys(SEL.s);ks.forEach(function(k){var p=k.split(','),r=+p[0],c=+p[1];if(r>=R[0]||c>=R[1])return;var x=val(b,r,c,s);if((b.ct[c]||'')==='check'){v.push(x==='1'?1:0);return}var n=num(x);if(n!==null)v.push(n)});
 var sum=v.reduce(function(a,n){return a+n},0);return {n:ks.length,SUM:sum,AVG:v.length?sum/v.length:0,MIN:v.length?Math.min.apply(null,v):0,MAX:v.length?Math.max.apply(null,v):0,COUNT:v.length}}
var fm=function(n){return Number(n).toLocaleString('pt-BR',{maximumFractionDigits:4})};
function calc(){var el=$('wx-calc');if(!SEL.on||!SEL.b||!BL(SEL.b)){if(el)el.remove();return}var s=stats();if(!el){el=document.createElement('div');el.id='wx-calc';document.body.appendChild(el);
 el.addEventListener('click',function(e){var x=e.target.closest('[data-x]');if(!x)return;var p=x.getAttribute('data-x').split('|');if(p[0]==='ins')insF(p[1]);else if(p[0]==='mode'){SEL.m=SEL.m==='range'?'cell':'range';SEL.a=null;calc()}
  else if(p[0]==='all'){var b=BL(SEL.b),R=RC(b);SEL.s={};for(var r=0;r<R[0];r++)for(var c=0;c<R[1];c++)SEL.s[r+','+c]=1;mark();calc()}else if(p[0]==='off'){SEL={b:null,on:false,m:SEL.m,s:{},a:null};mark();calc()}})}
 el.innerHTML='<div class="wx-cs">'+(s.n?[['SUM','Soma'],['AVG','Média'],['MIN','Mín'],['MAX','Máx'],['COUNT','Contagem']].map(function(a){return '<button data-x="ins|'+a[0]+'" title="Toque para inserir a fórmula"><i>'+a[1]+'</i><b>'+fm(s[a[0]])+'</b></button>'}).join(''):'<span class="wx-h">Toque nas células, linhas ou colunas para calcular</span>')+'</div><div class="wx-cf"><button data-x="mode">'+(SEL.m==='range'?'▭ Intervalo':'• Células soltas')+'</button><button data-x="all">Tudo</button><button data-x="off">✕ Sair</button></div>'}
function insF(op){var b=BL(SEL.b),st=stats();if(!b||!st||!st.n)return;var ks=Object.keys(SEL.s).map(function(k){return k.split(',').map(Number)}),f=function(i){return ks.map(function(a){return a[i]})},r0=Math.min.apply(null,f(0)),r1=Math.max.apply(null,f(0)),c0=Math.min.apply(null,f(1)),c1=Math.max.apply(null,f(1));
 if(ks.length!==(r1-r0+1)*(c1-c0+1)){if(navigator.clipboard)navigator.clipboard.writeText(fm(st[op]));return showToast('Seleção solta · valor '+fm(st[op])+' copiado')}
 var rg=function(a,z,c,d){return L(c)+(a+1)+':'+L(d)+(z+1)};
 if(r0===r1&&c1>c0){ens(b,r0,c1+1);put(b,r0,c1+1,'='+op+'('+rg(r0,r0,c0,c1)+')')}else for(var c=c0;c<=c1;c++){ens(b,r1+1,c);put(b,r1+1,c,'='+op+'('+rg(r0,r1,c,c)+')')}
 rn();showToast('Fórmula '+op+' inserida')}
document.addEventListener('click',function(e){var t=e.target,el=t.closest&&t.closest('.wxt');if(!el||!SEL.on||SEL.b!==el.getAttribute('data-b')||t.closest('button,.wx-ti'))return;
 var b=BL(SEL.b),R=RC(b),td=t.closest('td.wx-td'),th=t.closest('th[data-hc]'),g=t.closest('td[data-gr]'),r,c,i,j;
 if(th){c=+th.getAttribute('data-hc');SEL.s={};for(r=0;r<R[0];r++)SEL.s[r+','+c]=1;SEL.a=null}
 else if(g){r=+g.getAttribute('data-gr');SEL.s={};for(c=0;c<R[1];c++)SEL.s[r+','+c]=1;SEL.a=null}
 else if(td){r=+td.getAttribute('data-r');c=+td.getAttribute('data-c');var k=r+','+c,an=SEL.a,n=Object.keys(SEL.s).length;
  if(SEL.m==='cell'||e.metaKey||e.ctrlKey){if(SEL.s[k])delete SEL.s[k];else SEL.s[k]=1;SEL.a=[r,c]}
  else if(an&&(n===1||e.shiftKey)){var r0=Math.min(an[0],r),r1=Math.max(an[0],r),c0=Math.min(an[1],c),c1=Math.max(an[1],c);SEL.s={};for(i=r0;i<=r1;i++)for(j=c0;j<=c1;j++)SEL.s[i+','+j]=1}
  else{SEL.s={};SEL.s[k]=1;SEL.a=[r,c]}}
 else return;
 e.preventDefault();e.stopPropagation();mark();calc()},true);
var rb0=window.renderBlocks;window.renderBlocks=function(){var r=rb0.apply(this,arguments);try{calc()}catch(e){}return r};
setTimeout(function(){try{renderWorkspaceHeader();if(AppState.viewMode==='page')renderBlocks()}catch(e){}},700);
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
var $=function(i){return document.getElementById(i)},E=function(s){return escapeHtml(s)},A=function(s){return escapeAttr(s)};
var nz=function(s){return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()};
var cl=function(s){return String(s||'').replace(/["'\\<>&`$]/g,'').replace(/\s+/g,' ').trim().slice(0,60)};
var CATN={sans:'Sem serifa',serif:'Serifada',mono:'Monoespaçada',script:'Manuscrita',display:'Display'};
var CSSF={sans:'sans-serif',serif:'serif',mono:'monospace',script:'cursive',display:'fantasy'};
var TABS=[['fav','★ Favoritas'],['sys','Sistema'],['google','Google'],['extra','Extras'],['upload','Upload']];
var SRC={sys:'Sistema',generic:'Sistema (genérica)',google:'Google Fonts',extra:'Extras',file:'Upload'};

/* ---------- catálogo ---------- */
function pk(kind,extra,s){return s.split(',').map(function(x){var p=x.split(':');return {name:p[0],cat:p[1].replace('!',''),kind:kind,extra:extra,single:/!$/.test(p[1])}})}
function mk(cat,s){return s.split('|').map(function(n){return {name:n,cat:cat,kind:'sys'}})}
function gen(n,c,css){return {name:n,cat:c,kind:'generic',css:css}}
var APP=pk('google',false,'Inter:sans,Plus Jakarta Sans:sans,Atkinson Hyperlegible:sans,Merriweather:serif,Playfair Display:display,JetBrains Mono:mono,Caveat:script');
var APPN={};APP.forEach(function(f){APPN[f.name]=1});
var GOOG=pk('google',false,'Roboto:sans,Open Sans:sans,Lato:sans,Montserrat:sans,Poppins:sans,Nunito:sans,Raleway:sans,Rubik:sans,Quicksand:sans,Josefin Sans:sans,Work Sans:sans,DM Sans:sans,Manrope:sans,Outfit:sans,Sora:sans,Lexend:sans,Barlow:sans,Karla:sans,Source Sans 3:sans,Titillium Web:sans,Cabin:sans,IBM Plex Sans:sans,Space Grotesk:sans,Comfortaa:sans,Fredoka:sans,Oswald:sans,Lora:serif,Crimson Text:serif,EB Garamond:serif,Cormorant Garamond:serif,Libre Baskerville:serif,Bitter:serif,Spectral:serif,Noto Serif:serif,Cinzel:serif,Fira Code:mono,Source Code Pro:mono,Roboto Mono:mono,IBM Plex Mono:mono,Inconsolata:mono,Space Mono:mono,Courier Prime:mono');
var EXTRA=pk('google',true,'Dancing Script:script,Kalam:script,Amatic SC:script,Lobster:script!,Pacifico:script!,Satisfy:script!,Great Vibes:script!,Permanent Marker:script!,Shadows Into Light:script!,Indie Flower:script!,Patrick Hand:script!,Sacramento:script!,Yellowtail:script!,Rock Salt:script!,Orbitron:display,Bebas Neue:display!,Abril Fatface:display!,DM Serif Display:display!,Archivo Black:display!,Anton:display!,Bangers:display!,Righteous:display!,Press Start 2P:display!,Special Elite:display!,Monoton:display!');
var SYS=[].concat(
 mk('sans','Arial|Helvetica|Helvetica Neue|Verdana|Tahoma|Trebuchet MS|Segoe UI|Calibri|Candara|Century Gothic|Gill Sans|Futura|Avenir|Avenir Next|Optima|Lucida Grande|Geneva|Arial Narrow|Franklin Gothic Medium|Ubuntu|Noto Sans|Cantarell'),
 mk('serif','Times New Roman|Times|Georgia|Palatino|Palatino Linotype|Book Antiqua|Garamond|Baskerville|Didot|Hoefler Text|Cambria|Constantia|Bodoni 72|Rockwell|Charter|Iowan Old Style|New York'),
 mk('mono','Courier New|Courier|Menlo|Monaco|Consolas|Lucida Console|SF Mono|Andale Mono|Cascadia Code'),
 mk('script','Brush Script MT|Snell Roundhand|Bradley Hand|Segoe Script|Segoe Print|Apple Chancery|Zapfino|Noteworthy|Marker Felt|Chalkduster|Comic Sans MS|Lucida Handwriting'),
 mk('display','Impact|Arial Black|Copperplate|Papyrus|Big Caslon|American Typewriter|Luminari|Herculanum|Trattatello'));
var GEN=[gen('Sistema (San Francisco)','sans','-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif'),gen('ui-sans-serif','sans','ui-sans-serif,system-ui,sans-serif'),gen('ui-serif','serif','ui-serif,Georgia,serif'),gen('ui-monospace','mono','ui-monospace,Menlo,monospace'),gen('ui-rounded','sans','ui-rounded,"SF Pro Rounded",sans-serif'),gen('serif','serif','serif'),gen('sans-serif','sans','sans-serif'),gen('monospace','mono','monospace'),gen('cursive','script','cursive'),gen('fantasy','display','fantasy')];
var BUILT=[].concat(APP,GOOG,EXTRA,SYS,GEN);

/* ---------- estado persistido (AppState.fonts) ---------- */
function FS(){var f=AppState.fonts=AppState.fonts||{};f.custom=f.custom||[];f.favs=f.favs||[];f.hidden=f.hidden||[];f.recent=f.recent||[];return f}
var CACHE=null;function inval(){CACHE=null}
function allFonts(){var F=FS();if(CACHE&&CACHE.k===F)return CACHE.l;var cn={};F.custom.forEach(function(x){cn[x.name]=1});
 var l=BUILT.filter(function(b){return F.hidden.indexOf(b.name)<0&&!cn[b.name]}).concat(F.custom);CACHE={k:F,l:l};return l}
function findF(n){var a=allFonts(),i;for(i=0;i<a.length;i++)if(a[i].name===n)return a[i];for(i=0;i<BUILT.length;i++)if(BUILT[i].name===n)return BUILT[i];return null}
function tabOf(f){return f.kind==='file'?'upload':(f.kind==='sys'||f.kind==='generic')?'sys':f.extra?'extra':'google'}
function exists(n){return allFonts().some(function(x){return nz(x.name)===nz(n)})}
window.fontStack=function(n){var f=findF(n);if(f&&f.css)return f.css;return "'"+String(n).replace(/['"\\]/g,'')+"',"+CSSF[(f&&f.cat)||'sans']};

/* ---------- detecção de fonte instalada ---------- */
var _cv=document.createElement('canvas').getContext('2d'),_ok={};
function fontOk(n){if(n in _ok)return _ok[n];var r=false;['monospace','serif','sans-serif'].forEach(function(b){_cv.font='72px '+b;var w=_cv.measureText('mmmmmmlliWW@').width;_cv.font='72px "'+n+'",'+b;if(_cv.measureText('mmmmmmlliWW@').width!==w)r=true});return _ok[n]=r}

/* ---------- Google Fonts: carrega sem erro 400 em fontes de peso único ---------- */
var GL={};
function gfUrl(ch,plain){return 'https://fonts.googleapis.com/css2?'+ch.map(function(f){return 'family='+encodeURIComponent(f.name).replace(/%20/g,'+')+(plain||f.single?'':':wght@400;700')}).join('&')+'&display=swap'}
function gfLink(ch,plain){var l=document.createElement('link');l.rel='stylesheet';l.href=gfUrl(ch,plain);
 l.onerror=function(){l.remove();if(!plain)ch.forEach(function(f){gfLink([f],true)})};document.head.appendChild(l)}
function gfLoad(items){var todo=items.filter(function(f){return f&&f.name&&!APPN[f.name]&&!GL[f.name]});
 for(var i=0;i<todo.length;i+=8){var ch=todo.slice(i,i+8);ch.forEach(function(f){GL[f.name]=1});gfLink(ch,false)}}
function probe(name){return new Promise(function(res){var f={name:name};
 (function t(plain){var l=document.createElement('link');l.rel='stylesheet';l.href=gfUrl([f],plain);
  l.onload=function(){GL[name]=1;document.fonts.load('16px "'+name+'"').then(function(r){res(r.length>0)},function(){res(false)})};
  l.onerror=function(){l.remove();plain?res(false):t(true)};document.head.appendChild(l)})(false)})}
window.loadUserFonts=function(){var F=FS(),css='';inval();
 F.custom.forEach(function(f){if(f.kind==='file'&&f.data)css+='@font-face{font-family:"'+f.name+'";src:url("'+f.data+'");font-display:swap}'});
 var s=$('usr-ff');if(!s){s=document.createElement('style');s.id='usr-ff';document.head.appendChild(s)}s.textContent=css;
 var blob='';try{blob=JSON.stringify(AppState.pages||{})}catch(e){}
 gfLoad(GOOG.concat(EXTRA).filter(function(g){return F.favs.indexOf(g.name)>=0||F.recent.indexOf(g.name)>=0||blob.indexOf(g.name)>=0}).concat(F.custom.filter(function(f){return f.kind==='google'})))};

/* ---------- aplicar fonte ---------- */
function edHost(n){var el=n&&(n.nodeType===1?n:n.parentElement);return el&&el.closest?el.closest('.notion-editable'):null}
function wrapFont(st){var s=getSelection();if(!s.rangeCount)return false;var r=s.getRangeAt(0),h=edHost(r.startContainer);
 if(!h||h!==edHost(r.endContainer)){showToast('Selecione o texto dentro de um único bloco');return false}
 var frag=r.extractContents();
 [].forEach.call(frag.querySelectorAll('[style]'),function(el){el.style.removeProperty('font-family');if(!el.getAttribute('style'))el.removeAttribute('style')});
 var sp=document.createElement('span');sp.style.fontFamily=st;
 if(!sp.style.fontFamily){r.insertNode(frag);showToast('Pilha CSS da fonte inválida');return false}
 sp.appendChild(frag);r.insertNode(sp);
 var nr=document.createRange();nr.selectNodeContents(sp);s.removeAllRanges();s.addRange(nr);syncFocusedBlockFromDOM();return true}
window.applyFont=function(n){var f=findF(n);if(!f)return showToast('Fonte não encontrada');
 restoreRange();var s=getSelection(),ok=false;
 if(s&&s.rangeCount&&!s.isCollapsed&&s.toString().trim()&&edHost(s.anchorNode))ok=wrapFont(fontStack(n));
 else{var bid=getTargetBlockForFormatting(),pg=getCurrentPage(),b=bid&&pg&&pg.blocks.find(function(x){return x.id===bid});
  if(!b)return showToast('Clique em um texto ou selecione um trecho');b.fontFamily=n;renderBlocks();ok=true}
 if(!ok)return;if(f.kind==='google')gfLoad([f]);
 var F=FS();F.recent=[n].concat(F.recent.filter(function(x){return x!==n})).slice(0,8);scheduleSave();closePop();renderAll()};
window.applyRibbonFontFamily=function(n){window.applyFont(n)};
window.favFont=function(n){var F=FS(),i=F.favs.indexOf(n);if(i<0)F.favs.push(n);else F.favs.splice(i,1);var f=findF(n);if(f&&f.kind==='google')gfLoad([f]);scheduleSave();renderAll()};

/* ---------- gerenciar ---------- */
var ST={tab:null,q:'',mgr:false,all:false,edit:null,an:'',ac:'sans',busy:false};
function delFont(n){var F=FS(),i=F.custom.findIndex(function(x){return x.name===n});
 if(i>=0){if(!confirm('Apagar a fonte "'+n+'"? Textos já formatados com ela voltam à fonte padrão.'))return;F.custom.splice(i,1)}else if(F.hidden.indexOf(n)<0)F.hidden.push(n);
 F.favs=F.favs.filter(function(x){return x!==n});F.recent=F.recent.filter(function(x){return x!==n});inval();loadUserFonts();scheduleSave();renderAll()}
function addSys(){var n=cl(ST.an);if(!n)return showToast('Digite o nome da fonte');if(exists(n))return showToast('Essa fonte já está na lista');
 FS().custom.push({id:uid(),name:n,cat:ST.ac,kind:'sys'});inval();ST.an='';scheduleSave();renderAll();showToast(fontOk(n)?'Fonte adicionada':'Adicionada, mas não detectada neste aparelho')}
function addGoogle(){var n=cl(ST.an);if(!n)return showToast('Digite o nome da fonte');if(exists(n))return showToast('Essa fonte já está na lista');
 ST.busy=true;renderAll();showToast('Procurando no Google Fonts…');
 probe(n).then(function(ok){ST.busy=false;if(!ok){renderAll();return showToast('Não encontrei "'+n+'" no Google Fonts (ou você está sem internet)')}
  FS().custom.push({id:uid(),name:n,cat:ST.ac,kind:'google'});inval();ST.an='';scheduleSave();renderAll();showToast('Fonte do Google adicionada')})}
function readFile(f){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){ok(r.result)};r.onerror=no;r.readAsDataURL(f)})}
async function addFiles(files){files=[].slice.call(files);var n=0,one=files.length===1;
 for(var i=0;i<files.length;i++){var f=files[i];
  if(!/\.(ttf|otf|woff2?)$/i.test(f.name)){showToast(f.name+': formato não suportado');continue}
  if(f.size>6e6){showToast(f.name+': maior que 6 MB');continue}
  var name=cl((one&&ST.an)||f.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' '));
  if(!name||exists(name)){showToast('"'+(name||f.name)+'" já existe — mude o nome e tente de novo');continue}
  try{var data=await readFile(f);await new FontFace(name,'url('+data+')').load();
   FS().custom.push({id:uid(),name:name,cat:ST.ac,kind:'file',data:data});n++}
  catch(e){showToast(f.name+': arquivo de fonte inválido')}}
 if(n){ST.an='';inval();loadUserFonts();scheduleSave();ST.tab='upload';renderAll();showToast(n+' fonte(s) enviada(s)')}}
function saveEdit(h){var F=FS(),old=ST.edit,f=F.custom.find(function(x){return x.name===old});if(!f){ST.edit=null;return renderAll()}
 var nn=cl(h.querySelector('.fb-en').value);if(!nn)return showToast('Digite um nome');
 if(nn!==old&&exists(nn))return showToast('Já existe uma fonte com esse nome');
 f.name=nn;f.cat=h.querySelector('.fb-ec').value;f.css=h.querySelector('.fb-es').value.trim()||undefined;
 F.favs=F.favs.map(function(x){return x===old?nn:x});F.recent=F.recent.map(function(x){return x===old?nn:x});
 ST.edit=null;inval();loadUserFonts();scheduleSave();renderAll();showToast('Fonte salva')}

/* ---------- interface ---------- */
function catSel(cls,v){return '<select class="cs-in '+cls+'">'+Object.keys(CATN).map(function(k){return '<option value="'+k+'"'+(k===v?' selected':'')+'>'+CATN[k]+'</option>'}).join('')+'</select>'}
function row(f){var F=FS(),n=f.name,fav=F.favs.indexOf(n)>=0,ok=f.kind!=='sys'||fontOk(n),ctl=ST.mgr||f.kind==='file',cust=!!f.id,
 sub=(ST.q||ST.tab==='fav'?SRC[tabOf(f)==='sys'&&f.kind==='generic'?'generic':tabOf(f)]:'')+(ok?'':(ST.q||ST.tab==='fav'?' · ':'')+'não detectada neste aparelho');
 return '<div class="fb-row" data-act="use" data-n="'+A(n)+'" tabindex="0"><button class="fb-star'+(fav?' on':'')+'" data-act="fav" data-n="'+A(n)+'" title="'+(fav?'Remover dos favoritos':'Favoritar')+'">'+(fav?'★':'☆')+'</button>'
 +'<div class="fb-main"><div class="fb-name" style="font-family:'+A(fontStack(n))+'">'+E(n)+'</div>'+(sub?'<div class="fb-sub">'+E(sub)+'</div>':'')+'</div>'
 +(ctl?(cust?'<button class="fb-ic" data-act="edit" data-n="'+A(n)+'" title="Editar">✎</button>':'')+'<button class="fb-ic fb-del" data-act="del" data-n="'+A(n)+'" title="'+(cust?'Apagar':'Ocultar da lista')+'">'+(cust?'🗑':'🙈')+'</button>':'')+'</div>'}
function sec(t,l){return l.length?'<div class="fb-h">'+E(t)+'</div>'+l.map(row).join(''):''}
function grp(l){return Object.keys(CATN).map(function(k){return sec(CATN[k],l.filter(function(f){return f.cat===k}))}).join('')}
function empty(t){return '<div class="fb-empty">'+t+'</div>'}
function addBox(kind){var g=kind==='google';return '<div class="fb-box"><div class="fb-line"><input class="cs-in fb-an flex-1" style="flex:1" placeholder="'+(g?'Nome no Google Fonts (ex.: Playfair Display)':'Nome da fonte instalada (ex.: Helvetica Neue)')+'" value="'+A(ST.an)+'">'+catSel('fb-ac',ST.ac)+'</div><div class="fb-line"><button class="hm-b hm-p" data-act="'+(g?'addg':'adds')+'">'+(g?'Adicionar do Google Fonts':'Adicionar fonte do sistema')+'</button></div><div class="fb-note" style="padding:0">'+(g?'Precisa de internet na 1ª vez; depois fica no cache do navegador.':'Use o nome exato de uma fonte já instalada neste aparelho.')+'</div></div>'}
function bodyHTML(){var F=FS(),all=allFonts(),q=nz(ST.q.trim()),h='';
 if(ST.edit){var f=F.custom.find(function(x){return x.name===ST.edit});if(!f)ST.edit=null;else
  return '<div class="fb-box"><div class="fb-h" style="padding:0">Editar fonte</div><input class="cs-in fb-en" value="'+A(f.name)+'" placeholder="Nome (família)">'+catSel('fb-ec',f.cat)+'<input class="cs-in fb-es" value="'+A(f.css||'')+'" placeholder="Pilha CSS opcional: \'Minha Fonte\', Georgia, serif"><div class="fb-line"><button class="hm-b hm-p" data-act="saveedit">Salvar</button><button class="hm-b" data-act="canceledit">Cancelar</button></div></div>'}
 if(q){var l=all.filter(function(f){return nz(f.name).indexOf(q)>=0});ensure(l);return l.length?sec('Resultados ('+l.length+')',l):empty('Nenhuma fonte encontrada.<br>Adicione-a nas abas Sistema, Google ou Upload.')}
 var t=ST.tab;
 if(t==='fav'){var fl=F.favs.map(findF).filter(Boolean),rl=F.recent.map(findF).filter(Boolean);ensure(fl.concat(rl));
  h=sec('★ Favoritas ('+fl.length+')',fl)+sec('Usadas recentemente',rl);return h||empty('Nenhuma favorita ainda.<br>Toque na ☆ ao lado de qualquer fonte para guardá-la aqui.')}
 if(t==='sys'){var sys=all.filter(function(f){return f.kind==='sys'}),miss=sys.filter(function(f){return !f.id&&!fontOk(f.name)}).length,
  ok=sys.filter(function(f){return f.id||ST.all||fontOk(f.name)});
  return addBox('sys')+grp(ok)+(miss?'<div class="fb-note"><label><input type="checkbox" data-act="showall"'+(ST.all?' checked':'')+'> Mostrar também as '+miss+' fontes não detectadas neste aparelho</label></div>':'')+sec('Famílias genéricas do sistema',all.filter(function(f){return f.kind==='generic'}))}
 if(t==='google'){var g=all.filter(function(f){return f.kind==='google'&&!f.extra});ensure(g);return addBox('google')+grp(g)}
 if(t==='extra'){var x=all.filter(function(f){return f.extra});ensure(x);return '<div class="fb-note">Fontes decorativas: manuscritas e de título. Carregam do Google Fonts (precisa de internet na 1ª vez).</div>'+grp(x)}
 if(t==='upload'){var u=all.filter(function(f){return f.kind==='file'});
  return '<div class="fb-box"><div class="fb-line"><input class="cs-in fb-an" style="flex:1" placeholder="Nome (opcional, 1 arquivo)" value="'+A(ST.an)+'">'+catSel('fb-ac',ST.ac)+'</div><label class="fb-drop"><b>Enviar fonte do seu aparelho</b><span>Toque aqui ou arraste arquivos .ttf .otf .woff .woff2 (até 6 MB)</span><input type="file" class="fb-file" accept=".ttf,.otf,.woff,.woff2" multiple hidden></label></div>'+(u.length?sec('Suas fontes enviadas ('+u.length+')',u):empty('Nenhuma fonte enviada ainda.'))}
 return ''}
function ensure(l){gfLoad(l.filter(function(f){return f.kind==='google'}))}
function renderHost(h){var b=h.querySelector('.fb-body'),F=FS();if(!ST.tab)ST.tab=(F.favs.length||F.recent.length)?'fav':'google';
 h.querySelector('.fb-tabs').innerHTML=TABS.map(function(t){var c=t[0]==='fav'?F.favs.length:t[0]==='upload'?allFonts().filter(function(f){return f.kind==='file'}).length:0;
  return '<button class="fb-tab'+(t[0]===ST.tab&&!ST.q?' on':'')+'" data-act="tab" data-n="'+t[0]+'">'+t[1]+(c?'<small>'+c+'</small>':'')+'</button>'}).join('');
 var sc=b.scrollTop;b.innerHTML=bodyHTML();b.scrollTop=sc;b.classList.toggle('fb-busy',ST.busy);
 var qi=h.querySelector('.fb-q');if(qi!==document.activeElement)qi.value=ST.q;
 h.querySelector('.fb-foot').innerHTML='<button class="hm-b'+(ST.mgr?' hm-p':'')+'" data-act="mgr">⚙ Gerenciar</button>'+(F.hidden.length?'<button class="hm-b" data-act="restore">Restaurar ocultas ('+F.hidden.length+')</button>':'')}
function renderAll(){[].forEach.call(document.querySelectorAll('.fb-host'),function(h){if(h._r)h._r()})}
function mount(h){if(h._m)return;h._m=1;h.dataset.m=1;
 h.innerHTML='<div class="fb-tabs"></div><input class="cs-in fb-q" placeholder="Buscar em todas as fontes…" autocomplete="off" spellcheck="false" style="margin-bottom:4px"><div class="fb-body"></div><div class="fb-foot"></div>';
 h._r=function(){renderHost(h)};
 h.addEventListener('mousedown',function(e){if(!e.target.closest('input,select,textarea,label'))e.preventDefault()});
 h.addEventListener('click',function(e){var b=e.target.closest('[data-act]');if(!b||!h.contains(b))return;var a=b.dataset.act,n=b.dataset.n;
  if(a==='fav'){e.stopPropagation();return favFont(n)}
  if(a==='use')return applyFont(n);
  if(a==='tab'){ST.tab=n;ST.q='';ST.edit=null;h.querySelector('.fb-body').scrollTop=0;return renderAll()}
  if(a==='edit'){e.stopPropagation();ST.edit=n;return renderAll()}
  if(a==='del'){e.stopPropagation();return delFont(n)}
  if(a==='mgr'){ST.mgr=!ST.mgr;return renderAll()}
  if(a==='restore'){FS().hidden=[];inval();scheduleSave();renderAll();return showToast('Fontes restauradas')}
  if(a==='adds')return addSys();if(a==='addg')return addGoogle();
  if(a==='saveedit')return saveEdit(h);if(a==='canceledit'){ST.edit=null;return renderAll()}});
 h.addEventListener('change',function(e){var t=e.target;
  if(t.classList.contains('fb-file')){addFiles(t.files);t.value=''}
  else if(t.dataset.act==='showall'){ST.all=t.checked;renderAll()}
  else if(t.classList.contains('fb-ac'))ST.ac=t.value});
 h.addEventListener('input',function(e){var t=e.target;
  if(t.classList.contains('fb-q')){ST.q=t.value;renderAll()}else if(t.classList.contains('fb-an'))ST.an=t.value});
 h.addEventListener('keydown',function(e){var t=e.target;
  if(e.key==='Enter'&&t.classList.contains('fb-an')){e.preventDefault();ST.tab==='google'?addGoogle():ST.tab==='sys'?addSys():0}
  else if((e.key==='Enter'||e.key===' ')&&t.classList.contains('fb-row')){e.preventDefault();applyFont(t.dataset.n)}});
 h.addEventListener('dragover',function(e){var d=e.target.closest('.fb-drop');if(d){e.preventDefault();d.classList.add('over')}});
 h.addEventListener('dragleave',function(e){var d=e.target.closest('.fb-drop');if(d)d.classList.remove('over')});
 h.addEventListener('drop',function(e){var d=e.target.closest('.fb-drop');if(d){e.preventDefault();d.classList.remove('over');addFiles(e.dataTransfer.files)}});
 renderHost(h)}
function mountAll(){[].forEach.call(document.querySelectorAll('.fb-host:not([data-m])'),mount)}

/* ---------- popover ancorado + gerenciador em modal ---------- */
function pop(){var p=$('fb-pop');if(!p){p=document.createElement('div');p.id='fb-pop';p.className='n-bg-popup';p.innerHTML='<div class="fb-host"></div>';document.body.appendChild(p);mountAll()}return p}
function closePop(){var p=$('fb-pop');if(p)p.classList.remove('open')}
window.openFontPicker=function(btn){var p=pop();btn=btn&&btn.getBoundingClientRect?btn:($('formatting-ribbon')||document.body);
 if(p.classList.contains('open')&&p._b===btn){closePop();return}
 p._b=btn;btn.setAttribute('data-fbbtn','1');ST.mgr=false;ST.edit=null;ST.q='';
 var r=btn.getBoundingClientRect(),W=Math.min(360,innerWidth-16),below=innerHeight-r.bottom,above=r.top;
 p.style.width=W+'px';p.style.left=Math.max(8,Math.min(r.left,innerWidth-W-8))+'px';
 if(below<340&&above>below){p.style.top='auto';p.style.bottom=(innerHeight-r.top+6)+'px';p.style.maxHeight=Math.max(240,above-14)+'px'}
 else{p.style.bottom='auto';p.style.top=(r.bottom+6)+'px';p.style.maxHeight=Math.max(240,below-14)+'px'}
 p.classList.add('open');renderAll();var q=p.querySelector('.fb-q');if(q&&innerWidth>720)setTimeout(function(){q.focus()},30)};
window.openFontManager=function(){closePop();ST.mgr=true;ST.edit=null;ST.q='';
 openCustomModal('<div class="p-4 text-xs"><div class="flex items-center justify-between mb-2"><div><h3 class="font-semibold text-sm">Fontes</h3><div class="n-text-muted text-[10.5px]">Favoritas, sistema, Google, extras e uploads — salvo neste aparelho</div></div><button onclick="closeAllModals()" class="hm-b">×</button></div><div class="fb-host"></div></div>','36rem');
 mountAll()};
var _oc=window.openCustomModal;window.openCustomModal=function(){closePop();return _oc.apply(this,arguments)};
addEventListener('pointerdown',function(e){var p=$('fb-pop');if(p&&p.classList.contains('open')&&!p.contains(e.target)&&!(e.target.closest&&e.target.closest('[data-fbbtn]')))closePop()},true);
addEventListener('keydown',function(e){if(e.key==='Escape')closePop()},true);
var LW=innerWidth;addEventListener('resize',function(){if(innerWidth!==LW){LW=innerWidth;closePop()}});

/* ---------- integração com o resto do app ---------- */
var tlc=window.TL&&window.TL.filter(function(c){return c.k==='Fontes'})[0];
if(tlc)tlc.x=[function(){return '<div class="fb-host"></div>'}];
if(window.TLI)for(var i=window.TLI.length;i--;)if(window.TLI[i].k==='Fontes')window.TLI.splice(i,1);
new MutationObserver(function(){if(document.querySelector('.fb-host:not([data-m])'))mountAll()}).observe(document.body,{childList:true,subtree:true});
var _tc=window.openThemeCustomizerModal;
if(typeof _tc==='function')window.openThemeCustomizerModal=function(){_tc.apply(this,arguments);var F=FS(),el=[].filter.call(document.querySelectorAll('#modal-box .n-text-sec'),function(x){return /fontes ·/.test(x.textContent)})[0];
 if(el)el.textContent=allFonts().length+' fontes · '+F.favs.length+' favoritas · '+F.custom.length+' suas'};
if(typeof RB_TOOLS!=='undefined'){var k2=RB_TOOLS.findIndex(function(t){return t.id==='font2'});if(k2>=0)RB_TOOLS.splice(k2,1)}
/* barra flutuante: troca o <select> antigo (6 fontes) pelo menu completo */
var tb=$('selection-toolbar'),oldSel=tb&&tb.querySelector('select[onchange*="applyRibbonFontFamily"]');
if(oldSel){var bt=document.createElement('button');bt.setAttribute('onmousedown','event.preventDefault();openFontPicker(this)');bt.title='Fonte do trecho';bt.className='px-2 py-0.5 rounded n-hover text-[11px] font-medium';bt.textContent='Fonte ▾';oldSel.replaceWith(bt)}
})();

;// --- NEXT PATCH ---

(function(){
if(window.__wx)return;window.__wx=1;
const $=i=>document.getElementById(i),esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),plain=h=>{const d=document.createElement('div');d.innerHTML=h||'';return d.textContent||''};
const T=m=>{try{showToast(m)}catch(e){}};
/* ===== SDK injetado em todo plugin (roda dentro do iframe) ===== */
function SDK(){var P=parent,n=0,pend={},ev={};
 function call(m,a){return new Promise(function(ok,no){var i=++n;pend[i]=[ok,no];P.postMessage({__wx:1,id:i,m:m,a:a||{}},'*')})}
 addEventListener('message',function(e){var d=e.data;if(!d||!d.__wx)return;if(d.r){var p=pend[d.r];if(!p)return;delete pend[d.r];d.err?p[1](new Error(d.err)):p[0](d.v)}else if(d.ev)(ev[d.ev]||[]).forEach(function(f){try{f(d.v)}catch(x){console.error(x)}})});
 var W=window.Worx={version:'1.0',call:call,
  on:function(e,f){(ev[e]=ev[e]||[]).push(f);call('subscribe',{e:e});return W},
  off:function(e,f){ev[e]=(ev[e]||[]).filter(function(x){return x!==f})},
  ready:function(f){return call('win.info').then(f||function(){})},
  selection:{get:function(){return call('sel.get')},
   replace:function(t,o){return call('sel.replace',{text:String(t),keep:!(o&&o.keep===false)})},
   replaceHTML:function(h){return call('sel.replaceHTML',{html:String(h)})},
   wrap:function(b,a){return call('sel.wrap',{before:String(b),after:String(a)})},
   transform:function(fn){return W.selection.get().then(function(s){if(s.empty)throw new Error('Selecione um texto no editor primeiro');return Promise.resolve(fn(s.text,s)).then(function(r){return W.selection.replace(r)})})}},
  editor:{insertText:function(t){return call('ed.insertText',{text:String(t)})},
   getPage:function(){return call('ed.page')},getBlocks:function(){return call('ed.page').then(function(p){return p.blocks})},
   insertBlock:function(b,after){return call('ed.insert',{b:b,after:after})},updateBlock:function(id,p){return call('ed.update',{id:id,p:p})},
   deleteBlock:function(id){return call('ed.del',{id:id})},setPageTitle:function(t){return call('ed.title',{t:String(t)})}},
  window:{info:function(){return call('win.info')},setTitle:function(t){return call('win.set',{title:String(t)})},setIcon:function(i){return call('win.set',{icon:String(i)})},
   resize:function(w,h){return call('win.set',{width:w,height:h})},move:function(x,y){return call('win.set',{x:x,y:y})},setOpacity:function(o){return call('win.set',{opacity:o})},
   minimize:function(){return call('win.act',{a:'min'})},maximize:function(s){return call('win.act',{a:'max',s:s})},close:function(){return call('win.act',{a:'close'})},focus:function(){return call('win.act',{a:'focus'})},
   fit:function(){var d=document.documentElement;return call('win.set',{width:Math.max(d.scrollWidth,240),height:d.scrollHeight+34})}},
  ui:{toast:function(m){return call('ui.toast',{m:String(m)})},copy:function(t){return call('ui.copy',{t:String(t)})}},
  storage:{get:function(k){return call('st.get',{k:k})},set:function(k,v){return call('st.set',{k:k,v:v})},remove:function(k){return call('st.del',{k:k})},keys:function(){return call('st.keys')}}};
}
const SDKTAG='<script>('+SDK.toString()+')();<\/script>';
window.wxInject=function(code){code=String(code||'');if(code.indexOf('window.Worx=')>-1)return code;
 const m=code.match(/<head[^>]*>/i);if(m)return code.replace(m[0],m[0]+SDKTAG);
 const h=code.match(/<html[^>]*>/i);if(h)return code.replace(h[0],h[0]+'<head>'+SDKTAG+'</head>');return SDKTAG+code};
/* ===== seleção do editor (guardada, pois clicar na janela do plugin tira o foco) ===== */
let LS=null,LC=null,tm=0;
const edOf=n=>{const e=n&&(n.nodeType===1?n:n.parentElement);return e&&e.closest&&e.closest('.notion-editable')};
const rhtml=r=>{const d=document.createElement('div');d.appendChild(r.cloneContents());return d.innerHTML};
document.addEventListener('selectionchange',()=>{const s=getSelection();if(!s||!s.rangeCount)return;const ed=edOf(s.anchorNode);if(!ed)return;
 LC={range:s.getRangeAt(0).cloneRange(),ed};
 if(s.isCollapsed)LS=null;else{const r=s.getRangeAt(0).cloneRange();LS={range:r,ed,text:s.toString(),html:rhtml(r),blockId:ed.dataset.blockId||(ed.closest('[data-block-id]')||{dataset:{}}).dataset.blockId}}
 clearTimeout(tm);tm=setTimeout(()=>emit('selection',selInfo()),120)});
const selInfo=()=>LS&&LS.ed.isConnected?{empty:false,text:LS.text,html:LS.html,blockId:LS.blockId||null}:{empty:true,text:'',html:'',blockId:null};
function restore(o){const x=o||LS;if(!x||!x.ed.isConnected)throw new Error('Nenhum texto selecionado no editor');x.ed.focus({preventScroll:true});const s=getSelection();s.removeAllRanges();s.addRange(x.range);}
function afterEdit(){try{syncFocusedBlockFromDOM()}catch(e){}scheduleSave()}
function replaceSel(v,keep,html){restore();if(html)document.execCommand('insertHTML',false,v);else document.execCommand('insertText',false,v);
 if(keep&&!html&&v.length&&v.length<4000&&v.indexOf('\n')<0){const s=getSelection();for(let i=0;i<v.length;i++)s.modify('extend','backward','character')}
 afterEdit();const s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed&&edOf(s.anchorNode)){LS={range:s.getRangeAt(0).cloneRange(),ed:edOf(s.anchorNode),text:s.toString(),html:rhtml(s.getRangeAt(0)),blockId:LS&&LS.blockId}}else LS=null;
 return selInfo()}
/* ===== anfitrião: responde às chamadas dos plugins ===== */
const pg=()=>{const p=getCurrentPage();if(!p)throw new Error('Nenhuma página aberta');return p};
const need=c=>{if(!c.w)throw new Error('Disponível apenas na janela flutuante (salve e abra o plugin)');return c.w};
const stor=c=>{AppState.pluginData=AppState.pluginData||{};return AppState.pluginData[c.pid]=AppState.pluginData[c.pid]||{}};
const API={
 'subscribe':(c,a)=>{c.subs.add(a.e);return true},
 'sel.get':()=>selInfo(),'sel.replace':(c,a)=>replaceSel(a.text,a.keep!==false,false),'sel.replaceHTML':(c,a)=>replaceSel(a.html,false,true),
 'sel.wrap':(c,a)=>{restore();return replaceSel(a.before+LS.html+a.after,false,true)},
 'ed.insertText':(c,a)=>{if(!LC)throw new Error('Clique no texto do editor primeiro');restore(LC);document.execCommand('insertText',false,a.text);afterEdit();return true},
 'ed.page':()=>{const p=pg();return{id:p.id,title:p.title||'',blocks:(p.blocks||[]).map(b=>({id:b.id,type:b.type,text:plain(b.text||b.title||''),html:b.text||b.title||'',checked:!!b.checked}))}},
 'ed.insert':(c,a)=>{const p=pg(),d=a.b||{},b=createDefaultBlock(d.type||'paragraph'),h=d.html!=null?String(d.html):esc(d.text);
  if(b.type==='toggle')b.title=h;else b.text=h;if(d.checked!=null)b.checked=!!d.checked;
  let i=a.after?p.blocks.findIndex(x=>x.id===a.after):(lastFocusedBlockId?p.blocks.findIndex(x=>x.id===lastFocusedBlockId):-1);if(i<0)i=p.blocks.length-1;p.blocks.splice(i+1,0,b);renderBlocks();scheduleSave();return b.id},
 'ed.update':(c,a)=>{const b=pg().blocks.find(x=>x.id===a.id);if(!b)throw new Error('Bloco não encontrado');const p=a.p||{};if(p.html!=null||p.text!=null){const h=p.html!=null?String(p.html):esc(p.text);if(b.type==='toggle')b.title=h;else b.text=h}if(p.checked!=null)b.checked=!!p.checked;renderBlocks();scheduleSave();return true},
 'ed.del':(c,a)=>{const p=pg(),n=p.blocks.length;p.blocks=p.blocks.filter(x=>x.id!==a.id);if(p.blocks.length===n)throw new Error('Bloco não encontrado');if(!p.blocks.length)p.blocks.push(createDefaultBlock('paragraph'));renderBlocks();scheduleSave();return true},
 'ed.title':(c,a)=>{const p=pg();p.title=a.t;try{selectPage(p.id)}catch(e){}scheduleSave();return true},
 'win.info':c=>{const w=c.w;return w?{id:w.id,title:w.title,x:w.x,y:w.y,width:w.width,height:w.height,opacity:w.opacity,maximized:!!w.maximized,screen:{width:innerWidth,height:innerHeight}}:{draft:true,screen:{width:innerWidth,height:innerHeight}}},
 'win.set':(c,a)=>{const w=need(c),n=v=>Number.isFinite(+v)?+v:null;
  if(n(a.width)!=null)w.width=Math.round(Math.max(200,Math.min(innerWidth-8,+a.width)));if(n(a.height)!=null)w.height=Math.round(Math.max(120,Math.min(innerHeight-8,+a.height)));
  if(n(a.x)!=null)w.x=Math.round(Math.max(-w.width+80,Math.min(innerWidth-80,+a.x)));if(n(a.y)!=null)w.y=Math.round(Math.max(0,Math.min(innerHeight-40,+a.y)));
  if(n(a.opacity)!=null)w.opacity=Math.max(.3,Math.min(1,+a.opacity));if(a.title!=null)w.title=String(a.title).slice(0,80);if(a.icon!=null)w.icon=String(a.icon).slice(0,8);
  w.maximized=false;renderFloatingWindows();return API['win.info'](c)},
 'win.act':(c,a)=>{const w=need(c);if(a.a==='min')minimizeFloatingWindow(w.id);else if(a.a==='max'){w.maximized=a.s===undefined?!w.maximized:!!a.s;renderFloatingWindows()}else if(a.a==='close')closeFloatingWindow(w.id);else if(a.a==='focus')focusFloatingWindow(w.id);return true},
 'ui.toast':(c,a)=>{T(a.m);return true},
 'ui.copy':(c,a)=>{const t=document.createElement('textarea');t.value=a.t;t.style.cssText='position:fixed;opacity:0';document.body.appendChild(t);t.select();let ok=false;try{ok=document.execCommand('copy')}catch(e){}t.remove();if(!ok)throw new Error('Não foi possível copiar');return true},
 'st.get':(c,a)=>stor(c)[a.k]===undefined?null:stor(c)[a.k],'st.keys':c=>Object.keys(stor(c)),
 'st.set':(c,a)=>{const s=stor(c),o=s[a.k];s[a.k]=a.v;if(JSON.stringify(s).length>200000){if(o===undefined)delete s[a.k];else s[a.k]=o;throw new Error('Limite de 200 KB do plugin excedido')}scheduleSave();return true},
 'st.del':(c,a)=>{delete stor(c)[a.k];scheduleSave();return true}};
function ctxOf(src){for(const f of document.querySelectorAll('#floating-windows-layer iframe,#plg-draft-iframe')){if(f.contentWindow!==src)continue;const el=f.closest('.floating-plugin-window'),w=el&&FloatingWindows.find(x=>x.id===el.id);return{f,w,pid:w?w.sourceId:'draft',subs:f._wxs||(f._wxs=new Set())}}return null}
addEventListener('message',e=>{const d=e.data;if(!d||d.__wx!==1||!d.m)return;const c=ctxOf(e.source);if(!c)return;
 const rep=(v,err)=>{try{e.source.postMessage({__wx:1,r:d.id,v,err},'*')}catch(x){}};
 try{const f=API[d.m];if(!f)throw new Error('Método desconhecido: Worx.'+d.m);rep(f(c,d.a||{}))}catch(x){rep(undefined,x&&x.message||String(x))}});
function emit(ev,v){document.querySelectorAll('#floating-windows-layer iframe,#plg-draft-iframe').forEach(f=>{if(f._wxs&&f._wxs.has(ev)&&f.contentWindow)f.contentWindow.postMessage({__wx:1,ev,v},'*')})}
let lp=null;setInterval(()=>{try{const p=getCurrentPage(),id=p&&p.id;if(id!==lp){lp=id;emit('page',p?{id:p.id,title:p.title||''}:null)}}catch(e){}},500);
/* ===== janelas: aplicar sem recarregar os iframes (mantém o estado do plugin) ===== */
window.wxApplyWindows=function(layer,html){const t=document.createElement('template');t.innerHTML=html;const nw=[...t.content.children],keep=new Set(nw.map(n=>n.id));
 [...layer.children].forEach(c=>{if(!keep.has(c.id))c.remove()});
 nw.forEach(n=>{const o=layer.querySelector(':scope > [id="'+n.id+'"]');if(!o){layer.appendChild(n);return}o.setAttribute('style',n.getAttribute('style'));const h=o.firstElementChild,nh=n.firstElementChild;if(h&&nh)h.replaceWith(nh)})};
/* ===== modelo para a IA ===== */
window.wxPrompt=function(req){return `Você vai criar um PLUGIN para o app WorxStudios. Responda SOMENTE com um único bloco de código HTML completo (<!DOCTYPE html> ... </html>), sem explicações antes ou depois.

## Como o plugin funciona
- É um arquivo HTML único (HTML + CSS + JS, canvas liberado) que roda dentro de um iframe isolado (sandbox "allow-scripts") em uma janela flutuante redimensionável do app.
- NÃO use localStorage, sessionStorage, IndexedDB, cookies, window.parent, window.top nem fetch para o app: eles não funcionam no iframe isolado.
- O app injeta automaticamente o objeto global Worx. Toda função de Worx devolve uma Promise: use async/await ou .then e trate erros com try/catch (mostre o erro com Worx.ui.toast).
- Tema escuro: fundo #121216, texto #f4f4f5, destaque #60a5fa, fonte Inter/sans-serif. Layout fluido (100% da largura/altura), sem barras de rolagem desnecessárias.
- Não carregue bibliotecas externas, a menos que seja indispensável.
- alert/confirm/prompt e downloads (<a download>) funcionam. Para copiar texto use Worx.ui.copy(texto).

## API Worx (v1.0)
TEXTO SELECIONADO NO EDITOR
- Worx.selection.get() -> {empty, text, html, blockId}  (empty=true quando nada está selecionado)
- Worx.selection.replace(texto, {keep:true}) -> troca o trecho por texto puro e mantém o novo texto selecionado (keep:false para soltar a seleção)
- Worx.selection.replaceHTML(html) -> troca o trecho por HTML (ex.: '<b>oi</b>', '<mark>x</mark>')
- Worx.selection.wrap(htmlAntes, htmlDepois) -> envolve o trecho (ex.: wrap('<u>','</u>'))
- Worx.selection.transform(async (texto, sel) => novoTexto) -> atalho: lê, transforma e substitui
PÁGINA / BLOCOS
- Worx.editor.getPage() -> {id, title, blocks:[{id,type,text,html,checked}]};  Worx.editor.getBlocks()
- Worx.editor.insertBlock({type:'paragraph'|'h1'|'h2'|'h3'|'todo'|'quote'|'code'..., text|html, checked}, idDoBlocoAnterior?) -> id do novo bloco (sem 2º argumento insere após o bloco em foco)
- Worx.editor.updateBlock(id, {text|html, checked});  Worx.editor.deleteBlock(id)
- Worx.editor.insertText(texto) -> insere no cursor;  Worx.editor.setPageTitle(titulo)
JANELA DO PLUGIN
- Worx.window.info() -> {id,title,x,y,width,height,opacity,maximized,screen:{width,height}}
- Worx.window.setTitle(t) / setIcon(emoji) / resize(largura,altura) / move(x,y) / setOpacity(0.3 a 1)
- Worx.window.fit() -> ajusta a janela ao conteúdo;  minimize() / maximize(true|false) / close() / focus()
INTERFACE E DADOS
- Worx.ui.toast(msg);  Worx.ui.copy(texto)
- Worx.storage.get(chave) / set(chave, valorJSON) / remove(chave) / keys()  (guarda por plugin, até 200 KB)
EVENTOS
- Worx.on('selection', fn) -> fn({empty,text,html,blockId}) sempre que a seleção do editor muda;  Worx.on('page', fn) -> troca de página;  Worx.off(evento, fn)

## Regras de qualidade
1. Ao abrir, chame Worx.selection.get() e também assine Worx.on('selection', ...) para refletir a seleção ao vivo.
2. Se a ação precisa de texto selecionado e empty=true, avise com Worx.ui.toast('Selecione um texto no editor').
3. Botões com ícone/emoji e rótulo curto; feedback visual após cada ação.
4. Código sem erros de sintaxe, sem dependências, comentado onde necessário.

## Exemplo mínimo
<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:12px;background:#121216;color:#f4f4f5;font:13px Inter,sans-serif}button{background:#60a5fa;color:#09090b;border:0;border-radius:8px;padding:7px 12px;font-weight:700;cursor:pointer}</style></head><body>
<button id="b">MAIÚSCULAS</button><p id="s">Nada selecionado</p>
<script>
Worx.on('selection',s=>{document.getElementById('s').textContent=s.empty?'Nada selecionado':s.text});
document.getElementById('b').onclick=()=>Worx.selection.transform(t=>t.toUpperCase()).catch(e=>Worx.ui.toast(e.message));
<\/script></body></html>

## PEDIDO DO USUÁRIO
${req||'(descreva aqui o plugin que você quer)'}
`};
window.wxCopyPrompt=function(){const t=window.wxPrompt();const done=()=>T('Modelo copiado! Cole na sua IA e descreva o plugin no final.');
 if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(done,()=>{API['ui.copy']({},{t});done()});else{try{API['ui.copy']({},{t});done()}catch(e){wxShowDocs()}}};
window.wxShowDocs=function(){let o=$('wx-docs');if(o)o.remove();o=document.createElement('div');o.id='wx-docs';
 o.innerHTML='<div><div style="display:flex;align-items:center;gap:8px"><b style="font-size:13px">📖 Modelo de plugin para enviar à IA</b><span style="color:var(--text-muted);font-size:11px;flex:1">Copie, cole na IA e escreva o pedido no final.</span><button class="wx-btn" id="wx-c">📋 Copiar</button><button class="wx-btn" id="wx-x">✕ Fechar</button></div><textarea readonly></textarea></div>';
 document.body.appendChild(o);const ta=o.querySelector('textarea');ta.value=window.wxPrompt();
 o.querySelector('#wx-c').onclick=()=>{ta.select();window.wxCopyPrompt()};o.querySelector('#wx-x').onclick=()=>o.remove();o.addEventListener('mousedown',e=>{if(e.target===o)o.remove()})};
const STARTER=`<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
body{margin:0;padding:12px;background:#121216;color:#f4f4f5;font:13px Inter,sans-serif;display:flex;flex-direction:column;gap:8px}
.box{padding:8px;border-radius:8px;background:#09090b;border:1px solid rgba(255,255,255,.1);min-height:42px;white-space:pre-wrap;word-break:break-word}
.row{display:flex;flex-wrap:wrap;gap:6px}button{background:#60a5fa;color:#09090b;border:0;border-radius:7px;padding:6px 10px;font-weight:700;cursor:pointer}
button.g{background:#1e1e24;color:#f4f4f5;border:1px solid rgba(255,255,255,.12)}small{color:#a1a1aa}
</style></head><body>
<strong>✍️ Editor de Texto Selecionado</strong>
<div id="sel" class="box">Selecione um texto no editor…</div>
<div class="row">
<button onclick="tx(t=>t.toUpperCase())">MAIÚSCULAS</button><button onclick="tx(t=>t.toLowerCase())">minúsculas</button>
<button onclick="tx(t=>t.replace(/\\b\\w/g,c=>c.toUpperCase()))">Título</button><button onclick="tx(t=>t.replace(/\\s+/g,' ').trim())">Limpar espaços</button>
<button class="g" onclick="Worx.selection.wrap('<mark>','</mark>').catch(err)">Realçar</button>
</div>
<div class="row"><button class="g" onclick="ins()">Inserir bloco com contagem</button>
<button class="g" onclick="Worx.window.fit()">Ajustar janela</button>
<label><small>Opacidade</small> <input type="range" min="30" max="100" value="96" oninput="Worx.window.setOpacity(this.value/100)"></label></div>
<script>
function err(e){Worx.ui.toast(e.message)}
function tx(f){Worx.selection.transform(f).catch(err)}
function show(s){document.getElementById('sel').textContent=s.empty?'Selecione um texto no editor…':s.text}
Worx.selection.get().then(show);Worx.on('selection',show);
function ins(){Worx.selection.get().then(s=>{if(s.empty)throw new Error('Selecione um texto primeiro');
 return Worx.editor.insertBlock({type:'quote',text:s.text.trim().split(/\\s+/).length+' palavras selecionadas'})}).catch(err)}
<\/script></body></html>`;
window.wxStarter=function(){const ta=$('plg-code');if(!ta)return;if(ta.value.trim()&&!confirm('Substituir o código atual pelo modelo inicial com API?'))return;ta.value=STARTER;ta.dispatchEvent(new Event('input'))};
const OK={selection:'get replace replaceHTML wrap transform',editor:'insertText getPage getBlocks insertBlock updateBlock deleteBlock setPageTitle',window:'info setTitle setIcon resize move setOpacity fit minimize maximize close focus',ui:'toast copy',storage:'get set remove keys',on:'',off:'',ready:'',call:'',version:''};
function lint(){const ta=$('plg-code'),el=$('wx-lint');if(!ta||!el)return;const c=ta.value,w=[],u=new Set();
 if(/localStorage|sessionStorage|indexedDB|document\.cookie/.test(c))w.push('use Worx.storage em vez de localStorage');
 if(/(window\.)?(parent|top)\.(document|Worx|AppState)/.test(c))w.push('o plugin não acessa o app direto; use Worx.*');
 if(!/<html|<body/i.test(c))w.push('faltou <html>/<body>');
 for(const m of c.matchAll(/Worx\.(\w+)(?:\.(\w+))?/g)){const a=m[1],b=m[2];if(!(a in OK))w.push('Worx.'+a+' não existe');else if(b&&OK[a]&&!OK[a].split(' ').includes(b))w.push('Worx.'+a+'.'+b+' não existe');else u.add(a+(b?'.'+b:''))}
 el.style.color=w.length?'#fbbf24':'#4ade80';el.textContent=w.length?'⚠ '+[...new Set(w)].slice(0,3).join(' · '):(u.size?'✓ API usada: '+[...u].slice(0,5).join(', '):'✓ código válido (sem uso da API Worx)')}
const _o=window.openPluginCreatorModal;
window.openPluginCreatorModal=function(id){_o.apply(this,arguments);setTimeout(()=>{const ta=$('plg-code');if(!ta||$('wx-bar'))return;
 const bar=document.createElement('div');bar.id='wx-bar';bar.style.cssText='display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:6px';
 bar.innerHTML='<button type="button" class="wx-btn" onclick="wxCopyPrompt()">📋 Copiar modelo para IA</button><button type="button" class="wx-btn" onclick="wxStarter()">✨ Modelo inicial com API</button><button type="button" class="wx-btn" onclick="wxShowDocs()">📖 Documentação da API</button><span id="wx-lint" style="font-size:10.5px;margin-left:auto"></span>';
 ta.parentElement.insertBefore(bar,ta);ta.addEventListener('input',lint);lint();
 const p=id&&(AppState.customPlugins||[]).find(x=>x.id===id),sz=$('plg-size');if(p&&sz){const v=(p.width||480)+'x'+(p.height||380);if(![...sz.options].some(o=>o.value===v)){const o=document.createElement('option');o.value=v;o.textContent='Atual ('+(p.width||480)+'×'+(p.height||380)+')';sz.appendChild(o)}sz.value=v}
 try{lucide.createIcons()}catch(e){}},60)};
const _s=window.saveCustomPlugin;
window.saveCustomPlugin=function(editId,openAfter){const sz=$('plg-size'),code=$('plg-code')?$('plg-code').value:'';_s.apply(this,arguments);
 if(editId){const p=(AppState.customPlugins||[]).find(x=>x.id===editId);FloatingWindows.forEach(w=>{if(w.sourceId===editId&&p){w.title=p.name;w.icon=p.icon||'🧩';w.srcdoc=wxInject(p.code);const f=document.querySelector('#'+w.id+' iframe');if(f)f.srcdoc=w.srcdoc}});try{renderFloatingWindows()}catch(e){}}};
const _p=window.previewPluginDraft;window.previewPluginDraft=function(){const c=$('plg-code'),f=$('plg-draft-iframe');if(f)f.srcdoc=wxInject(c?c.value:'')};
const _h=window.renderAssistantHubBody;
window.renderAssistantHubBody=function(){_h.apply(this,arguments);const b=$('assistant-hub-body');if(!b||typeof activeAssistantTab==='undefined'||activeAssistantTab!=='plugins'||$('wx-hubbar'))return;
 const d=document.createElement('div');d.id='wx-hubbar';d.style.cssText='display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px';
 d.innerHTML='<button class="wx-btn" onclick="openPluginCreatorModal()">➕ Criar plugin</button><button class="wx-btn" onclick="wxCopyPrompt()">📋 Modelo para IA</button><button class="wx-btn" onclick="wxShowDocs()">📖 API</button>';b.insertBefore(d,b.firstChild);
 if(!(AppState.customPlugins||[]).length){const e=document.createElement('div');e.className='text-[11px] n-text-muted';e.style.padding='8px 2px';e.textContent='Nenhum plugin ainda. Crie um ou copie o modelo para pedir à sua IA.';b.appendChild(e)}};
})();

;// --- NEXT PATCH ---

(function(){if(window.__cbfix)return;window.__cbfix=1;try{var c=navigator.clipboard;if(c&&c.writeText){var w=c.writeText.bind(c);c.writeText=function(t){return w(t).catch(function(){var x=document.createElement('textarea');x.value=t;x.style.cssText='position:fixed;opacity:0';document.body.appendChild(x);x.select();try{document.execCommand('copy')}catch(e){}x.remove()})}}}catch(e){}})();

;// --- NEXT PATCH ---

(function(){
if(window.__pcx)return;window.__pcx=1;
var $=function(i){return document.getElementById(i)},T=function(m){try{showToast(m)}catch(e){}},E=escapeHtml,A=escapeAttr;
var auto=true,tm=0,dtm=0,dirt=0,editId='',lastRun='';

/* ---------- modelos e trechos ---------- */
var HEAD='<!DOCTYPE html>\n<html><head><meta charset="utf-8"><style>\nbody{margin:0;padding:14px;background:#121216;color:#f4f4f5;font:13px Inter,sans-serif}\nbutton{background:#60a5fa;color:#09090b;border:0;border-radius:7px;padding:6px 12px;font-weight:700;cursor:pointer}\ncanvas{width:100%;height:150px;background:#09090b;border-radius:8px;display:block;margin-top:8px}\n</style></head><body>\n';
var TPL={
 blank:['Em branco',HEAD+'<strong>🧩 Meu plugin</strong>\n<script>\n\n<\/script></body></html>'],
 canvas:['Canvas animado',HEAD+'<strong>🎨 Canvas</strong> <button onclick="go=!go;if(go)loop()">Pausar/Retomar</button>\n<canvas id="cv" width="320" height="150"></canvas>\n<script>\nvar c=document.getElementById("cv"),x=c.getContext("2d"),t=0,go=true;\nfunction loop(){if(!go)return;t+=.03;x.clearRect(0,0,320,150);\nfor(var i=0;i<12;i++){x.fillStyle="hsl("+(i*30+t*40)+",75%,60%)";x.beginPath();x.arc(160+Math.cos(t+i)*110,75+Math.sin(t*1.3+i)*50,9,0,7);x.fill()}\nrequestAnimationFrame(loop)}\nloop();\n<\/script></body></html>'],
 notes:['Notas salvas (storage)',HEAD+'<strong>📝 Notas</strong>\n<textarea id="n" style="width:100%;height:110px;margin-top:8px;background:#09090b;color:#f4f4f5;border:1px solid #333;border-radius:8px;padding:8px;box-sizing:border-box"></textarea>\n<button onclick="save()" style="margin-top:6px">Salvar</button> <small id="s"></small>\n<script>\nfunction err(e){Worx.ui.toast(e.message)}\nWorx.storage.get("nota").then(function(v){document.getElementById("n").value=v||""}).catch(err);\nfunction save(){Worx.storage.set("nota",document.getElementById("n").value).then(function(){document.getElementById("s").textContent="✓ salvo";Worx.ui.toast("Nota salva")}).catch(err)}\n<\/script></body></html>']
};
var SN=[['Transformar seleção','Worx.selection.transform(function(t){return t.toUpperCase()}).catch(function(e){Worx.ui.toast(e.message)});'],
 ['Inserir bloco','Worx.editor.insertBlock({type:"paragraph",text:"Olá!"}).catch(function(e){Worx.ui.toast(e.message)});'],
 ['Ouvir seleção','Worx.on("selection",function(s){console.log(s.empty?"nada":s.text)});'],
 ['Salvar / ler dado','Worx.storage.set("chave",{n:1}).then(function(){return Worx.storage.get("chave")}).then(function(v){console.log(v)});'],
 ['Ajustar janela','Worx.window.fit();']];

/* ---------- rascunho (localStorage; sobrevive a travamentos) ---------- */
function draft(k,v){try{var o=JSON.parse(localStorage.getItem('wx_plg_drafts')||'{}');if(v===undefined)return o[k]||null;if(v===null)delete o[k];else o[k]=v;localStorage.setItem('wx_plg_drafts',JSON.stringify(o))}catch(e){}return null}
function fields(){return{name:($('plg-name')||{}).value||'',icon:($('plg-icon')||{}).value||'',desc:($('plg-desc')||{}).value||'',size:($('plg-size')||{}).value||'480x380',code:($('plg-code')||{}).value||''}}
function saveDraft(){if($('plg-code'))draft(editId||'new',fields())}

/* ---------- validação ---------- */
var OK={selection:'get replace replaceHTML wrap transform',editor:'insertText getPage getBlocks insertBlock updateBlock deleteBlock setPageTitle',window:'info setTitle setIcon resize move setOpacity fit minimize maximize close focus',ui:'toast copy',storage:'get set remove keys',on:'',off:'',ready:'',call:'',version:''};
var RISK=/while\s*\(\s*(true|1)\s*\)|for\s*\(\s*;\s*;\s*\)/;
function lint(){var el=$('pc-lint'),c=($('plg-code')||{}).value||'',w=[],m,re=/Worx\.(\w+)(?:\.(\w+))?/g;if(!el)return;
 if(/localStorage|sessionStorage|indexedDB|document\.cookie/.test(c))w.push('use Worx.storage no lugar de localStorage');
 if(/(window\.)?(parent|top)\.(document|Worx|AppState)/.test(c))w.push('plugin não acessa o app direto; use Worx.*');
 if(!/<html|<body/i.test(c))w.push('faltou <html>/<body>');
 if(RISK.test(c))w.push('possível loop infinito');
 while((m=re.exec(c))){if(!(m[1] in OK))w.push('Worx.'+m[1]+' não existe');else if(m[2]&&OK[m[1]]&&OK[m[1]].split(' ').indexOf(m[2])<0)w.push('Worx.'+m[1]+'.'+m[2]+' não existe')}
 w=w.filter(function(x,i){return w.indexOf(x)===i});
 el.style.color=w.length?'#fbbf24':'#4ade80';el.textContent=w.length?'⚠ '+w.slice(0,3).join(' · '):'✓ código sem avisos';
 var n=$('pc-count');if(n)n.textContent=c.split('\n').length+' linhas · '+c.length+' caracteres'}

/* ---------- preview seguro ---------- */
var HOOK='<script>(function(){function s(t,a){try{parent.postMessage({__pc:1,t:t,a:[].map.call(a,function(x){try{return typeof x==="string"?x:JSON.stringify(x)}catch(e){return String(x)}}).join(" ")},"*")}catch(e){}}["log","info","warn","error"].forEach(function(k){var o=console[k];console[k]=function(){s(k,arguments);if(o)o.apply(console,arguments)}});addEventListener("error",function(e){s("error",[e.message+(e.lineno?" (linha "+e.lineno+")":"")])});addEventListener("unhandledrejection",function(e){s("error",["Promise: "+(e.reason&&e.reason.message||e.reason)])})})()<\/script>';
function inj(c,t){var m=c.match(/<head[^>]*>/i);if(m)return c.replace(m[0],function(){return m[0]+t});m=c.match(/<html[^>]*>/i);if(m)return c.replace(m[0],function(){return m[0]+'<head>'+t+'</head>'});return t+c}
function st(t,col){var e=$('pc-st');if(e){e.textContent=t;e.style.color=col||'var(--text-muted)'}}
function con(t,m){var c=$('pc-con');if(!c)return;var d=document.createElement('div');d.className=t;d.textContent='› '+m;c.appendChild(d);while(c.children.length>80)c.removeChild(c.firstChild);c.scrollTop=1e9}
function run(manual){var f=$('plg-draft-iframe'),c=($('plg-code')||{}).value||'';if(!f)return;
 if(RISK.test(c)){if(!manual){st('⏸ Auto-execução pausada (possível loop infinito). Use ▶ Executar.','#fbbf24');return}
  saveDraft();if(!confirm('Este código parece ter um loop infinito. Executar mesmo assim? Se travar, recarregue a página: seu rascunho está salvo.'))return}
 var k=$('pc-con');if(k)k.innerHTML='';lastRun=c;
 f.srcdoc=inj(window.wxInject(c),HOOK);st('▶ Executando','#4ade80')}
function stop(){var f=$('plg-draft-iframe');if(f){f.srcdoc='<body style="background:#0b0d12;color:#71717a;font:12px sans-serif;padding:12px">⏹ Execução parada</body>';st('⏹ Parado')}}
function onInput(){dirt=1;lint();clearTimeout(tm);clearTimeout(dtm);dtm=setTimeout(saveDraft,1200);
 if(auto)tm=setTimeout(function(){if(($('plg-code')||{}).value!==lastRun)run(false)},1000)}
addEventListener('message',function(e){var d=e.data,f=$('plg-draft-iframe');if(d&&d.__pc===1&&f&&e.source===f.contentWindow)con(d.t,d.a)});

/* ---------- ações do criador ---------- */
var P=window.pcx={
 run:run,stop:stop,dirty:function(){dirt=1;clearTimeout(dtm);dtm=setTimeout(saveDraft,1200)},
 auto:function(b){auto=!!b.checked;if(auto)onInput();else st('Auto-execução desligada')},
 pane:function(p){var r=$('pc');if(r)r.setAttribute('data-p',p)},
 tpl:function(s){var k=s.value;s.value='';if(!k)return;var ta=$('plg-code');if(ta.value.trim()&&!confirm('Substituir o código atual pelo modelo selecionado?'))return;
  if(k==='api'){ta.value='';window.wxStarter()}else ta.value=TPL[k][1];onInput();run(true)},
 snip:function(s){var i=s.value;s.value='';if(i==='')return;var ta=$('plg-code'),t='\n'+SN[+i][1]+'\n',a=ta.selectionStart;ta.value=ta.value.slice(0,a)+t+ta.value.slice(ta.selectionEnd);ta.selectionStart=ta.selectionEnd=a+t.length;ta.focus();onInput()},
 open:function(inp){var f=inp.files&&inp.files[0];if(!f)return;var r=new FileReader();r.onload=function(){$('plg-code').value=String(r.result);var n=$('plg-name');if(n&&/^(Meu Mini App)?$/.test(n.value))n.value=f.name.replace(/\.[^.]+$/,'');onInput();run(true);T('Arquivo carregado')};r.readAsText(f);inp.value=''},
 copy:function(){var t=$('plg-code').value;if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){T('Código copiado')});else{var x=document.createElement('textarea');x.value=t;x.style.cssText='position:fixed;opacity:0';document.body.appendChild(x);x.select();try{document.execCommand('copy');T('Código copiado')}catch(e){}x.remove()}},
 close:function(){if(dirt&&!confirm('Descartar as alterações não salvas?'))return;draft(editId||'new',null);closeAllModals()},
 dup:function(){var f=fields(),wh=f.size.split('x').map(Number);AppState.customPlugins.unshift({id:uid(),name:(f.name||'Plugin')+' (cópia)',icon:f.icon||'🧩',desc:f.desc,code:f.code,width:wh[0],height:wh[1]});updateOrbPluginBadge();scheduleSave();T('Plugin duplicado')}
};

window.saveCustomPlugin=function(id,openAfter){var f=fields(),wh=f.size.split('x').map(Number),list=AppState.customPlugins=AppState.customPlugins||[],tid=id||editId;
 f.name=f.name.trim()||'Plugin sem nome';f.icon=f.icon.trim()||'🧩';
 var o={name:f.name,icon:f.icon,desc:f.desc.trim(),code:f.code,width:wh[0]||480,height:wh[1]||380},i=tid?list.findIndex(function(p){return p.id===tid}):-1;
 if(i>=0)list[i]=Object.assign({},list[i],o);else{tid=uid();list.unshift(Object.assign({id:tid},o))}
 FloatingWindows.forEach(function(w){if(w.sourceId!==tid||w.kind!=='plugin')return;w.title=o.name;w.icon=o.icon;w.srcdoc=window.wxInject(o.code);var fr=document.querySelector('#'+w.id+' iframe');if(fr)fr.srcdoc=w.srcdoc});
 draft(id||editId||'new',null);dirt=0;updateOrbPluginBadge();closeAllModals();scheduleSave();renderFloatingWindows();T('Plugin "'+o.name+'" salvo');
 if(openAfter)launchPluginWindow(tid)};

window.deleteCustomPlugin=function(id){var p=(AppState.customPlugins||[]).find(function(x){return x.id===id});if(!p||!confirm('Excluir o plugin "'+p.name+'"? Os dados salvos por ele também serão apagados.'))return;
 FloatingWindows=FloatingWindows.filter(function(w){return w.sourceId!==id});if(AppState.pluginData)delete AppState.pluginData[id];
 AppState.customPlugins=AppState.customPlugins.filter(function(x){return x.id!==id});updateOrbPluginBadge();renderFloatingWindows();renderAssistantHubBody();scheduleSave();T('Plugin removido')};

var _cm=window.closeAllModals;window.closeAllModals=function(){clearTimeout(tm);clearTimeout(dtm);var f=$('plg-draft-iframe');if(f){saveDraft();f.src='about:blank';f.remove()}return _cm.apply(this,arguments)};

window.openPluginCreatorModal=function(id){
 try{toggleAssistantHub(false)}catch(e){}
 var p=id?(AppState.customPlugins||[]).find(function(x){return x.id===id}):null;editId=p?p.id:'';dirt=0;lastRun='';
 var d={name:p?p.name:'Meu Mini App',icon:p?p.icon:'⚡',desc:p?p.desc:'Ferramenta interativa personalizada',size:(p?p.width||480:480)+'x'+(p?p.height||380:380),code:p?p.code:TPL.canvas[1]};
 var dr=draft(editId||'new');if(dr&&dr.code&&dr.code!==d.code){if(confirm('Há um rascunho não salvo '+(p?'deste plugin':'de um plugin novo')+'. Restaurar?')){d=dr;dirt=1}else draft(editId||'new',null)}
 var sizes=[['360x320','Compacto (360×320)'],['480x380','Médio (480×380)'],['640x460','Amplo (640×460)'],['760x520','Grande (760×520)']];
 if(!sizes.some(function(s){return s[0]===d.size}))sizes.push([d.size,'Atual ('+d.size.replace('x','×')+')']);
 var tb='<button class="wx-btn" onclick="pcx.pane(\'code\')">✏️ Código</button><button class="wx-btn" onclick="pcx.pane(\'prev\')">👁 Preview</button>';
 openCustomModal('<div id="pc" class="pc" data-p="code">'+
 '<div class="pc-head"><div><h3 style="font-size:14px;font-weight:700;margin:0">🧩 '+(p?'Editar plugin':'Criar plugin')+'</h3><div style="color:var(--text-muted);font-size:11px">HTML + CSS + JS + Canvas em janela flutuante, com a API Worx</div></div><button class="wx-btn" onclick="pcx.close()">✕</button></div>'+
 '<div class="pc-meta"><div><label>Nome</label><input id="plg-name" value="'+A(d.name)+'" oninput="pcx.dirty()"></div><div><label>Ícone</label><input id="plg-icon" value="'+A(d.icon)+'" style="text-align:center" oninput="pcx.dirty()"></div>'+
 '<div><label>Tamanho inicial</label><select id="plg-size" onchange="pcx.dirty()">'+sizes.map(function(s){return'<option value="'+s[0]+'"'+(s[0]===d.size?' selected':'')+'>'+s[1]+'</option>'}).join('')+'</select></div>'+
 '<div class="d"><label>Descrição curta</label><input id="plg-desc" value="'+A(d.desc)+'" oninput="pcx.dirty()"></div></div>'+
 '<div class="pc-tabs">'+tb+'</div><div class="pc-main">'+
 '<div class="pc-pane pc-code"><div class="pc-tools"><select onchange="pcx.tpl(this)"><option value="">📄 Modelos…</option><option value="blank">Em branco</option><option value="canvas">Canvas animado</option><option value="notes">Notas salvas (storage)</option><option value="api">Editor de seleção (API)</option></select>'+
 '<select onchange="pcx.snip(this)"><option value="">{ } Inserir trecho…</option>'+SN.map(function(s,i){return'<option value="'+i+'">'+s[0]+'</option>'}).join('')+'</select>'+
 '<label class="wx-btn" style="cursor:pointer">📂 Abrir .html<input type="file" accept=".html,.htm,.txt" style="display:none" onchange="pcx.open(this)"></label><button class="wx-btn" onclick="pcx.copy()">📋 Copiar</button><button class="wx-btn" onclick="wxCopyPrompt()">🤖 Modelo p/ IA</button><button class="wx-btn" onclick="wxShowDocs()">📖 API</button></div>'+
 '<textarea id="plg-code" spellcheck="false" autocapitalize="off" autocorrect="off" wrap="off">'+E(d.code)+'</textarea><div class="pc-foot"><span id="pc-lint"></span><span id="pc-count"></span></div></div>'+
 '<div class="pc-pane pc-prev"><div class="pc-tools"><button class="wx-btn" onclick="pcx.run(1)">▶ Executar</button><button class="wx-btn" onclick="pcx.stop()">⏹ Parar</button><label style="display:flex;align-items:center;color:var(--text-muted)"><input type="checkbox" checked onchange="pcx.auto(this)" style="margin-right:4px;padding:0">Auto</label><span id="pc-st" style="font-size:10.5px;color:var(--text-muted)"></span></div>'+
 '<iframe id="plg-draft-iframe" sandbox="allow-scripts allow-modals allow-downloads"></iframe><div id="pc-con"></div></div></div>'+
 '<div class="pc-act"><button class="wx-btn" onclick="pcx.close()">Cancelar</button>'+(p?'<button class="wx-btn" onclick="pcx.dup()">⧉ Duplicar</button>':'')+
 '<button class="wx-btn" onclick="saveCustomPlugin(\''+editId+'\',false)">💾 Salvar</button><button class="wx-btn n-accent-bg" style="color:#09090b;background:var(--accent-color)" onclick="saveCustomPlugin(\''+editId+'\',true)">Salvar & Abrir</button></div></div>','62rem');
 var ta=$('plg-code');ta.addEventListener('input',onInput);
 ta.addEventListener('keydown',function(e){if(e.key!=='Tab')return;e.preventDefault();if(!document.execCommand('insertText',false,'  ')){var a=ta.selectionStart;ta.setRangeText('  ',a,ta.selectionEnd,'end')}onInput()});
 st('');lint();P.lay();setTimeout(function(){run(false)},60)};
P.lay=function(){var r=$('pc');if(r)r.classList.toggle('narrow',innerWidth<900)};
addEventListener('resize',P.lay);

/* ---------- janelas flutuantes: toque (iPad), proteção do iframe e limites ---------- */
function pt(e){var t=(e.touches&&e.touches[0])||e;return{x:t.clientX,y:t.clientY}}
function track(move){var L=[['mousemove',mv],['touchmove',mv],['mouseup',up],['touchend',up],['touchcancel',up]];document.body.classList.add('wx-dragging');
 function mv(ev){if(ev.cancelable)ev.preventDefault();move(pt(ev))}
 function up(){document.body.classList.remove('wx-dragging');L.forEach(function(a){removeEventListener(a[0],a[1],{passive:false})})}
 L.forEach(function(a){addEventListener(a[0],a[1],{passive:false})})}
window.startWindowDrag=function(e,id){if(e.type==='mousedown'&&e.button!==0)return;var w=FloatingWindows.find(function(x){return x.id===id});if(!w||w.maximized)return;focusFloatingWindow(id);
 var p=pt(e),sx=p.x-w.x,sy=p.y-w.y;
 track(function(q){w.x=Math.round(Math.max(-w.width+90,Math.min(innerWidth-90,q.x-sx)));w.y=Math.round(Math.max(40,Math.min(innerHeight-50,q.y-sy)));var el=$(id);if(el){el.style.left=w.x+'px';el.style.top=w.y+'px'}})};
window.startWindowResize=function(e,id,dir){if(e.stopPropagation)e.stopPropagation();var w=FloatingWindows.find(function(x){return x.id===id});if(!w||w.maximized)return;focusFloatingWindow(id);
 var p=pt(e),sw=w.width,sh=w.height;
 track(function(q){if(dir.indexOf('e')>-1)w.width=Math.round(Math.max(240,Math.min(innerWidth-w.x-6,sw+q.x-p.x)));if(dir.indexOf('s')>-1)w.height=Math.round(Math.max(160,Math.min(innerHeight-w.y-6,sh+q.y-p.y)));
  var el=$(id);if(el){el.style.width=w.width+'px';el.style.height=w.height+'px'}})};
var Ly=$('floating-windows-layer');
if(Ly)Ly.addEventListener('touchstart',function(e){var t=e.target,win=t.closest&&t.closest('.floating-plugin-window');if(!win)return;
 var r=t.closest('[class*="win-resize-"]');if(r){startWindowResize(e,win.id,/win-resize-(\w+)/.exec(r.className)[1]);return}
 if(t.closest('button,input'))return;var h=t.closest('.cursor-move');if(h)startWindowDrag(e,win.id);else focusFloatingWindow(win.id)},{passive:true});
})();

;// --- NEXT PATCH ---

(function(){
if(window.__wxs2)return;window.__wxs2=1;
var E=escapeHtml,T=function(m){showToast(m)},NEED='Selecione um trecho de texto primeiro',I=window.TLI,TL=window.TL;
if(!I||!TL)return;
function hasSel(){restoreRange();var s=getSelection();return !!(s&&!s.isCollapsed&&s.rangeCount)}
function selTxt(){restoreRange();var s=getSelection();return s&&!s.isCollapsed?s.toString():''}
function put(t){if(!document.execCommand('insertText',false,t))T('Clique no texto onde quer inserir');else syncFocusedBlockFromDOM()}
function css(c){if(!hasSel())return T(NEED);wrapSelectionWithStyle(c)}
function cls(c){if(!hasSel())return T(NEED);wrapSelectionSpanClass(c)}
function add(k,g,l,a,p,ic){I.push({k:k,g:g,l:l,a:a,p:p||'',ic:ic})}
function parse(s){return s.split(';').map(function(x){var a=x.split(':');return[a[0],a[1].split(',').map(function(h){return'#'+h})]})}

/* ---------- gradientes estáticos ---------- */
var TXT='-webkit-background-clip:text;background-clip:text;color:transparent';
function gs(g,x){return'background-image:'+g+';'+TXT+(x||'')}
function stat(g,list,f){parse(list).forEach(function(o){var c=gs(f(o[1]));add('Gradientes',g,o[0],function(){css(c)},c)})}
stat('Diagonais','Aurora boreal:34d399,3b82f6,a855f7;Pôr do sol tropical:facc15,f97316,ec4899;Mar profundo:0ea5e9,1e3a8a;Bosque:a3e635,15803d;Vinho:f43f5e,581c87;Chiclete:f9a8d4,c084fc,93c5fd;Cítrico:fde047,fb923c,f43f5e;Lagoa:5eead4,0ea5e9,6366f1;Carvão:94a3b8,0f172a;Brasa:fbbf24,ef4444,7f1d1d;Violeta neon:e879f9,6366f1,22d3ee;Primavera:bef264,4ade80,22d3ee',function(c){return'linear-gradient(135deg,'+c+')'});
stat('Radiais','Sol:fef08a,f97316;Lua:f8fafc,64748b;Esfera azul:93c5fd,1d4ed8;Esfera rosa:fbcfe8,be185d;Fogo:fde047,dc2626;Jade:a7f3d0,047857;Névoa:e9d5ff,6d28d9;Ametista:ddd6fe,5b21b6',function(c){return'radial-gradient(circle,'+c+')'});
stat('Cônicos','Roda de cores:ef4444,eab308,22c55e,06b6d4,a855f7;Disco:f472b6,60a5fa;Pavão:10b981,3b82f6,8b5cf6;Chama:fde047,ef4444,fde047;Prisma:f43f5e,fbbf24,34d399,60a5fa;Opala:a5f3fc,fbcfe8,fde68a;Noite:1e1b4b,6366f1,1e1b4b;Cobre cônico:fdba74,9a3412,fdba74',function(c){return'conic-gradient(from 45deg,'+c+')'});
stat('Metálicos','Ouro polido:fef08a,ca8a04,fde047,a16207;Prata escovada:f8fafc,94a3b8,e2e8f0,64748b;Bronze:fcd34d,92400e,fbbf24,78350f;Cobre:fdba74,c2410c,fb923c,7c2d12;Titânio:e5e7eb,6b7280,d1d5db,374151;Ouro rosé:fecdd3,be185d,fda4af,9f1239',function(c){return'linear-gradient(180deg,'+c+')'});
stat('Pastel','Algodão doce:fbcfe8,bfdbfe;Pêssego suave:fed7aa,fecdd3;Menta suave:bbf7d0,a5f3fc;Lilás suave:e9d5ff,c7d2fe;Limão suave:fef9c3,d9f99d;Baunilha:fef3c7,fde68a;Céu da manhã:bae6fd,e0e7ff;Rosa chá:fecdd3,fbcfe8',function(c){return'linear-gradient(90deg,'+c+')'});

/* ---------- gradientes animados (cores se movendo) ---------- */
parse('Aurora fluida:60a5fa,c084fc,34d399;Fogo vivo:fde047,f97316,dc2626;Oceano em ondas:22d3ee,3b82f6,6366f1;Neon pulsante:22d3ee,a855f7,f472b6;Arco-íris:ef4444,f59e0b,eab308,22c55e,3b82f6,a855f7;Holográfico:a5f3fc,f0abfc,fde68a,a7f3d0;Pôr do sol vivo:fb923c,f43f5e,a855f7;Lava:ef4444,facc15,7f1d1d;Gelo cintilante:e0f2fe,38bdf8,818cf8;Esmeralda:34d399,a7f3d0,059669;Ouro líquido:fde047,b45309,fef9c3;Cromado:f8fafc,94a3b8,475569;Galáxia:818cf8,a855f7,ec4899;Candy:f472b6,60a5fa,fde047;Sakura:fbcfe8,f9a8d4,e9d5ff;Matrix:15803d,22c55e,bbf7d0').forEach(function(o){
 var c=gs('linear-gradient(90deg,'+o[1].concat(o[1][0]).join(',')+')',';background-size:200% 100%;background-repeat:repeat-x;animation:wxgf 4s linear infinite');add('Gradientes','Animados · fluindo',o[0],function(){css(c)},c)});
[['Brilho prata','94a3b8'],['Brilho ouro','d97706'],['Brilho azul','3b82f6']].forEach(function(o){var h='#'+o[1],c=gs('linear-gradient(110deg,'+h+' 35%,#fff 50%,'+h+' 65%)',';background-size:250% 100%;animation:wxgs 2.6s linear infinite');
 add('Gradientes','Animados · brilho',o[0],function(){css(c)},c)});
[['Matiz girando','#f43f5e,#a855f7,#3b82f6'],['Matiz tropical','#facc15,#22c55e,#06b6d4']].forEach(function(o){var c=gs('linear-gradient(90deg,'+o[1]+')',';display:inline-block;animation:wxgh 5s linear infinite');add('Gradientes','Animados · brilho',o[0],function(){css(c)},c)});

/* ---------- partículas ---------- */
var PK={star:['★','#fde047','b','Estrelas','star'],heart:['❤','#fb7185','r','Corações','heart'],spark:['✦','#67e8f9','b','Brilhos','sparkle'],snow:['❄','#bae6fd','f','Neve','snowflake'],petal:['✿','#f9a8d4','f','Pétalas','flower-2'],note:['♪','#c084fc','r','Notas musicais','music'],bubble:['○','#7dd3fc','r','Bolhas','circle'],ember:['•','#fb923c','r','Brasas','flame'],confetti:['■','','b','Confete','party-popper'],bolt:['⚡','#facc15','b','Raios','zap'],leaf:['❦','#4ade80','f','Folhas','leaf'],moon:['☾','#fef08a','r','Luas','moon'],clover:['☘','#4ade80','f','Trevos','clover'],coin:['●','#facc15','f','Moedas','coins'],ghost:['👻','','r','Fantasmas','ghost']};
Object.keys(PK).forEach(function(k){var d=PK[k];add('Partículas','Soltar partículas',d[3],function(){cls('wxp wxp-'+k)},d[1]?'color:'+d[1]:'',d[4])});
add('Partículas','Remover','Remover partículas',function(){restoreRange();var s=getSelection();if(!s||!s.rangeCount)return T(NEED);var r=s.getRangeAt(0),n=r.commonAncestorContainer;n=n.nodeType===1?n:n.parentElement;
 var els=[].slice.call(n.querySelectorAll('[class*="wxp-"]'));var up=n.closest('[class*="wxp-"]');if(up)els.push(up);els=els.filter(function(x){return r.intersectsNode(x)});
 if(!els.length)return T('Nenhuma partícula na seleção');els.forEach(function(x){while(x.firstChild)x.parentNode.insertBefore(x.firstChild,x);x.remove()});syncFocusedBlockFromDOM()},'','eraser');
/* v5: o gerador de partículas agora é o wxRuntime (bloco wx-v5 no fim do arquivo) */

/* ---------- Extras: ferramentas novas (cada uma com ícone próprio) ---------- */
function tr(f){return function(){var t=selTxt();if(!t)return T(NEED);put(f(t))}}
var ZG=['\u0300','\u0301','\u0302','\u0303','\u0306','\u0308','\u030A','\u0323'],STOP=/^(de|da|do|das|dos|e|em|a|o|para|por|com|um|uma)$/;
[['Transformar texto',[
 ['Letras alternadas','arrow-left-right',tr(function(s){return[].map.call(s,function(c,i){return i%2?c.toLowerCase():c.toUpperCase()}).join('')})],
 ['Texto ao contrário','undo-2',tr(function(s){return Array.from(s).reverse().join('')})],
 ['Palavra por linha','wrap-text',tr(function(s){return s.split(/\s+/).filter(Boolean).join('\n')})],
 ['Ordenar palavras','arrow-down-a-z',tr(function(s){return s.split(/\s+/).filter(Boolean).sort(function(a,b){return a.localeCompare(b,'pt')}).join(' ')})],
 ['Remover repetidas','list-filter',tr(function(s){var u={};return s.split(/\s+/).filter(function(w){var k=w.toLowerCase();return u[k]?0:(u[k]=1)}).join(' ')})],
 ['Título inteligente','heading',tr(function(s){return s.toLowerCase().split(/\s+/).map(function(w,i){return i&&STOP.test(w)?w:w.charAt(0).toUpperCase()+w.slice(1)}).join(' ')})],
 ['Zalgo leve','zap',tr(function(s){return Array.from(s).map(function(c){return c+ZG[(Math.random()*8)|0]+ZG[(Math.random()*8)|0]}).join('')})],
 ['Bolhas ⓐ','circle-dot',tr(function(s){return s.replace(/[a-z]/gi,function(c){var n=c.charCodeAt(0);return String.fromCodePoint(n<97?0x24B6+n-65:0x24D0+n-97)})})],
 ['Calcular expressão','calculator',tr(function(s){var x=s.replace(/,/g,'.').replace(/\^/g,'**').replace(/=\s*$/,'');if(!/^[\d\s+\-*\/().%]+$/.test(x))return s;try{var r=Function('"use strict";return ('+x+')')();return isFinite(r)?s.replace(/=\s*$/,'')+' = '+(+r.toFixed(8)):s}catch(e){return s}})],
 ['Contar palavras','hash',function(){var t=selTxt();if(!t)return T(NEED);T((t.trim().split(/\s+/).length)+' palavras · '+t.length+' caracteres')}]]],
['Estilos rápidos',[
 ['Marca-texto inferior','highlighter',function(){css('background:linear-gradient(transparent 58%,#fde04799 58%)')}],
 ['Carimbo','stamp',function(){css('display:inline-block;border:2px solid #ef4444;color:#ef4444;padding:0 .4em;border-radius:4px;transform:rotate(-4deg);text-transform:uppercase;font-weight:800;letter-spacing:.08em')}],
 ['Sombra longa','layers',function(){css('text-shadow:1px 1px #0003,2px 2px #0003,3px 3px #0003,4px 4px #0003,5px 5px #0003,6px 6px #0003')}],
 ['Letra capital','pilcrow',function(){css('float:left;font-size:3em;line-height:.85;font-weight:800;padding:0 .08em 0 0')}],
 ['Texto vertical','move-vertical',function(){css('display:inline-block;writing-mode:vertical-rl')}]]],
['Gerar e inserir',[
 ['Senha forte','key-round',function(){var a='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*',r=new Uint32Array(16),o='';crypto.getRandomValues(r);for(var i=0;i<16;i++)o+=a[r[i]%a.length];restoreRange();put(o)}],
 ['Cor aleatória','pipette',function(){restoreRange();put('#'+('000000'+Math.floor(Math.random()*16777216).toString(16)).slice(-6))}],
 ['Barra de progresso','gauge',function(){var n=Math.round(Math.random()*10);restoreRange();put('▓'.repeat(n)+'░'.repeat(10-n)+' '+n*10+'%')}],
 ['Ornamento','flower-2',function(){restoreRange();put('❦ ❦ ❦')}],
 ['Cara ou coroa','coins',function(){restoreRange();put(Math.random()<.5?'Cara':'Coroa')}],
 ['Dado','dices',function(){restoreRange();put('🎲 '+(1+Math.floor(Math.random()*6)))}]]]
].forEach(function(G){G[1].forEach(function(t){add('Extras',G[0],t[0],t[2],'',t[1])})});

/* ---------- Medidas reorganizada ---------- */
var M=window.wxM={css:function(c){restoreRange();css(c)},
 el:function(){restoreRange();var s=getSelection();if(!s||!s.rangeCount)return null;var r=s.getRangeAt(0),n=r.startContainer;if(n.nodeType===1)n=n.childNodes[r.startOffset]||n;return n.nodeType===1?n:n.parentElement},
 size:function(){var n=M.el();return n?parseFloat(getComputedStyle(n).fontSize)||16:16},
 step:function(d){var v=Math.max(6,Math.min(200,Math.round(M.size())+d));M.css('font-size:'+v+'px');M.lbl(v+' px')},
 ls:function(d){var n=M.el();if(!n)return T(NEED);var c=getComputedStyle(n),em=(parseFloat(c.letterSpacing)||0)/(parseFloat(c.fontSize)||16),v=Math.round((em+d)*100)/100;M.css('letter-spacing:'+v+'em');M.lbl(v+' em')},
 lh:function(v){if(typeof setFocusedBlockLineHeight==='function')setFocusedBlockLineHeight(String(v));else T('Indisponível nesta versão')},
 lbl:function(t){var e=document.getElementById('wm-v');if(e)e.textContent=t}};
function mb(ic,l,js,tt){return'<button class="tl-chip rb2-c'+(ic?'':' wm-n')+'" onclick="'+js+'" title="'+E(tt||l)+'">'+(ic?'<i data-lucide="'+ic+'"></i>':'')+l+'</button>'}
function mg(t,b){return'<div class="tl-h">'+t+'</div><div class="tl-row">'+b+'</div>'}
function mHTML(){var h='';
 h+=mg('Tamanho da fonte',mb('minus','','wxM.step(-1)','Diminuir 1 px')+'<span class="wm-v" id="wm-v">'+Math.round(M.size())+' px</span>'+mb('plus','','wxM.step(1)','Aumentar 1 px')+[12,14,16,18,20,24,32,40,48,64,80,96].map(function(n){return mb('',n,'wxM.css(\'font-size:'+n+'px\')',n+' px')}).join(''));
 h+=mg('Peso da letra',[[200,'Fino'],[300,'Leve'],[400,'Normal'],[500,'Médio'],[600,'Semi'],[700,'Forte'],[800,'Extra'],[900,'Black']].map(function(w){return'<button class="tl-chip rb2-c" style="font-weight:'+w[0]+'" onclick="wxM.css(\'font-weight:'+w[0]+'\')" title="Peso '+w[0]+'">'+w[1]+'</button>'}).join(''));
 h+=mg('Espaço entre letras',mb('chevrons-right-left','','wxM.ls(-.02)','Apertar letras')+mb('chevrons-left-right','','wxM.ls(.02)','Afastar letras')+[['Apertado',-.05],['Normal',0],['Amplo',.08],['Largo',.2],['Extra',.4]].map(function(a){return mb('',a[0],'wxM.css(\'letter-spacing:'+a[1]+'em\')','letter-spacing '+a[1]+'em')}).join(''));
 h+=mg('Espaço entre palavras',[['Curto',.15],['Médio',.3],['Largo',.6],['Extra',1]].map(function(a){return mb('',a[0],'wxM.css(\'word-spacing:'+a[1]+'em\')','word-spacing '+a[1]+'em')}).join(''));
 h+=mg('Altura da linha (bloco)',[1.2,1.4,1.6,1.8,2.2].map(function(n){return mb('',n,'wxM.lh('+n+')','Altura '+n)}).join(''));
 h+=mg('Opacidade',[20,40,60,80,100].map(function(n){return mb('',n+'%','wxM.css(\'opacity:'+n/100+'\')','Opacidade '+n+'%')}).join(''));
 h+=mg('Caixa e inclinação',mb('case-upper','MAIÚSCULAS','wxM.css(\'text-transform:uppercase\')')+mb('case-lower','minúsculas','wxM.css(\'text-transform:lowercase\')')+mb('case-sensitive','Capitalizar','wxM.css(\'text-transform:capitalize\')')+mb('a-large-small','Versalete','wxM.css(\'font-variant:small-caps\')')+mb('italic','Oblíquo','wxM.css(\'font-style:oblique 12deg\')')+mb('rotate-ccw','Normal','wxM.css(\'text-transform:none;font-variant:normal;font-style:normal\')'));
 return h}
function ipane(k){var g={},o=[];I.forEach(function(it,i){if(it.k===k&&it.ic){(g[it.g]=g[it.g]||[]).push('<button class="tl-chip rb2-c" data-a="it" data-v="'+i+'" title="'+E(it.l)+'"'+(it.p?' style="'+E(it.p)+'"':'')+'><i data-lucide="'+it.ic+'"></i>'+E(it.l)+'</button>')}});
 return Object.keys(g).map(function(n){return mg(E(n),g[n].join(''))}).join('')}
function mk(k,i,x){var c=TL.filter(function(o){return o.k===k})[0];if(c)c.x=[x];else TL.push({k:k,i:i,x:[x]})}
mk('Medidas','ruler',mHTML);mk('Extras','boxes',function(){return ipane('Extras')});mk('Partículas','party-popper',function(){return ipane('Partículas')});

/* ---------- ícones relevantes e sem repetir ---------- */
var nz=function(s){return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()};
var ICX=[['duplic',['copy-plus','files']],['copiar',['clipboard-copy','copy']],['colar',['clipboard-paste','clipboard']],['limpar|acento',['eraser','brush']],['link',['link','link-2','external-link']],['ordenar|a.z',['arrow-down-up','list-ordered']],['invers|alternad',['repeat','refresh-cw']],['numer',['list-ordered','hash']],['espaco|trim|aparar',['scissors','move-horizontal']],['maiusc|caixa alta',['case-upper','arrow-up']],['minusc|caixa baixa',['case-lower','arrow-down']],['sentenc|titulo',['heading','type']],['aspas|citar',['quote','message-square-quote']],['repetid|unic',['list-filter','filter']],['marcador|lista|traco',['list','list-checks']],['tabela',['table','table-2']],['exclu|apag|remov',['trash-2','x-circle']],['mover',['move','arrow-up-down']],['favorit',['star','bookmark']],['recuar|recuo',['indent-increase','arrow-right-to-line']],['romano',['landmark','list-ordered']],['emoji',['smile','smile-plus']],['html',['code-xml','code']],['base64|binario|hex|morse|rot13|codific',['binary','lock-keyhole']],['soma|media|maximo|minimo|contar',['sigma','calculator']]];
function iname(b){var s=b.querySelector('svg,i[data-lucide]');if(!s)return'';var a=s.getAttribute('data-lucide');if(a)return a;var m=/lucide-([\w-]+)/.exec(s.getAttribute('class')||'');return m?m[1]:''}
function pick(lab,used){var k=nz(lab);for(var i=0;i<ICX.length;i++)if(new RegExp(ICX[i][0]).test(k))for(var j=0;j<ICX[i][1].length;j++)if(!used[ICX[i][1][j]])return ICX[i][1][j];return''}
function lbl(b){return(b.title||b.textContent||'').split(' · ').pop()}
function revert(b){b.textContent=lbl(b);b.classList.remove('rb2-ic');b.classList.add('rb2-tx')}
function fixIcons(){var P=document.getElementById('rb2-pop');if(!P)return;var used={},ch=[];
 [].forEach.call(P.querySelectorAll('.tl-row>button'),function(b){if(b.classList.contains('rb2-c')||b.querySelector('.rb2-sw,span[style]'))return;var n=iname(b);
  if(n&&!used[n]){used[n]=1;return}
  if(!n&&!b.classList.contains('rb2-tx'))return;
  var a=pick(lbl(b),used);if(a){used[a]=1;b.innerHTML='<i data-lucide="'+a+'"></i>';b.classList.remove('rb2-tx');b.classList.add('rb2-ic');if(!b.title)b.title=lbl(b);ch.push(b)}else if(n)revert(b)});
 if(ch.length){try{lucide.createIcons()}catch(e){}ch.forEach(function(b){if(b.querySelector('i[data-lucide]'))revert(b)})}}
['openDock','rb2M','rb2Pg','rb2Find'].forEach(function(n){var o=window[n];if(typeof o!=='function')return;window[n]=function(){var r=o.apply(this,arguments);setTimeout(fixIcons,90);setTimeout(fixIcons,350);return r}});
})();

;// --- NEXT PATCH ---

window.WXE14=[["Relevo e 3D", [["wxe-3dpop", "3D índigo", 0], ["wxe-3dred", "3D vermelho", 0], ["wxe-longshadow", "Sombra longa", 0], ["wxe-retropop", "Pop retrô", 0], ["wxe-bubble3d", "Balão inflado", 0], ["wxe-comicpow", "POW!", 0], ["wxe-outlinebold", "Contorno grosso", 0], ["wxe-hollow", "Vazado", 0], ["wxe-sketch", "Rascunho", 0]]], ["Metais", [["wxe-chrome", "Cromado", 0], ["wxe-gold", "Ouro", 0], ["wxe-silver", "Prata", 0], ["wxe-rosegold", "Ouro rosé", 0], ["wxe-goldshine", "Ouro brilhando", 1]]], ["Cyber e glitch", [["wxe-cyberpunk", "Cyberpunk", 0], ["wxe-anaglyph", "Anáglifo 3D", 0], ["wxe-glitch2", "RGB tremido", 1], ["wxe-scan", "Scanner", 1], ["wxe-police", "Sirene", 1], ["wxe-disco", "Disco", 1], ["wxe-lightning", "Relâmpago", 1]]], ["Gradientes vivos", [["wxe-aurora2", "Aurora", 1], ["wxe-sunset2", "Entardecer", 1], ["wxe-ocean2", "Oceano", 1], ["wxe-lava2", "Lava", 1], ["wxe-candy2", "Algodão-doce", 1], ["wxe-mint2", "Menta", 1], ["wxe-galaxy3", "Galáxia", 1], ["wxe-spotlight", "Holofote", 1]]], ["Marcadores e etiquetas", [["wxe-pill", "Pílula", 0], ["wxe-tape", "Fita adesiva", 0], ["wxe-marker", "Marcador amarelo", 0], ["wxe-markerpink", "Marcador rosa", 0], ["wxe-markerblue", "Marcador azul", 0], ["wxe-markergreen", "Marcador verde", 0], ["wxe-papercut", "Recorte", 0], ["wxe-spoiler", "Spoiler (passe o mouse)", 0]]], ["Linhas decorativas", [["wxe-wavyul", "Sublinhado ondulado", 0], ["wxe-dotul", "Sublinhado pontilhado", 0], ["wxe-dblul", "Sublinhado duplo", 0], ["wxe-strikewave", "Riscado ondulado", 0], ["wxe-marching", "Formigas marchando", 1], ["wxe-radar", "Radar", 1], ["wxe-glowborder", "Borda colorida", 1]]], ["Enfeites", [["wxe-brackets", "Colchetes ⟦ ⟧", 0], ["wxe-quotes", "Aspas grandes", 0], ["wxe-sparkdeco", "Brilhos laterais", 0], ["wxe-arrowdeco", "Seta na frente", 0], ["wxe-stardeco", "Estrelas laterais", 0], ["wxe-flowerdeco", "Flores laterais", 0]]], ["Transformar", [["wxe-mirror", "Espelhado", 0], ["wxe-upside", "De cabeça para baixo", 0], ["wxe-skew", "Inclinado", 0], ["wxe-wide", "Largo", 0], ["wxe-smallgold", "Versalete dourado", 0], ["wxe-blur", "Desfocado", 0], ["wxe-frost", "Gelo fosco", 0]]], ["Luz e vida", [["wxe-pulseglow", "Brilho respirando", 1], ["wxe-ghostly", "Assombrado", 1], ["wxe-flicker2", "Vela tremulante", 1], ["wxe-slime", "Gosma", 1], ["wxe-heartbeat2", "Coração batendo", 1], ["wxe-swingdrop", "Pendurado", 1], ["wxe-spiny", "Giro vertical 3D", 1], ["wxe-sway", "Balançando", 1]]]];
try{[{ id: 'dracula', name: 'Drácula', bg: '#282A36', sidebar: '#21222C', accent: '#BD93F9', desc: 'Roxo vibrante clássico dos editores.' },{ id: 'midnight', name: 'Meia-noite OLED', bg: '#000000', sidebar: '#050507', accent: '#38BDF8', desc: 'Preto absoluto, economiza bateria.' },{ id: 'sunset', name: 'Entardecer', bg: '#1A0F0B', sidebar: '#22140E', accent: '#FB923C', desc: 'Brasa quente de fim de tarde.' },{ id: 'ocean', name: 'Oceano Profundo', bg: '#06121F', sidebar: '#0A1B2E', accent: '#22D3EE', desc: 'Azul marinho com brilho ciano.' },{ id: 'cyber', name: 'Cyber Neon', bg: '#0A0014', sidebar: '#10001F', accent: '#FF2BD6', desc: 'Noite neon rosa e roxo.' },{ id: 'rose', name: 'Rosa Quartzo', bg: '#FFF7F8', sidebar: '#FDECEF', accent: '#E11D48', desc: 'Claro e delicado em tons de rosa.' },{ id: 'lavender', name: 'Lavanda', bg: '#FAF7FF', sidebar: '#F1EBFC', accent: '#7C3AED', desc: 'Claro e calmo em lilás.' },{ id: 'mint', name: 'Menta Fresca', bg: '#F3FBF7', sidebar: '#E4F5EC', accent: '#059669', desc: 'Claro e refrescante em verde.' },{ id: 'sky', name: 'Céu Aberto', bg: '#F2F9FF', sidebar: '#E3F1FC', accent: '#0284C7', desc: 'Claro e limpo em azul-céu.' }].forEach(function(t){if(!THEMES_CATALOG.some(function(x){return x.id===t.id}))THEMES_CATALOG.push(t)})}catch(e){console.warn("temas",e)}

(function(){
'use strict';
var I=window.TLI;if(!I||window.__wx14tools)return;window.__wx14tools=1;
var NEED='Selecione um trecho de texto primeiro';
function T(m){try{showToast(m)}catch(e){}}
function selTxt(){try{restoreRange()}catch(e){}var s=getSelection();return s&&!s.isCollapsed?s.toString():''}
function put(t){try{restoreRange()}catch(e){}if(!document.execCommand('insertText',false,t))T('Clique no texto onde quer inserir');else{try{syncFocusedBlockFromDOM()}catch(e){}}}
function tr(f){return function(){var t=selTxt();if(!t)return T(NEED);put(f(t))}}
function ins(f){return function(){put(f())}}
function mapc(s,f){return Array.from(s).map(f).join('')}
function rng(base,lo,hi,off){return function(c){var n=c.codePointAt(0);return n>=lo&&n<=hi?String.fromCodePoint(base+n-lo):c}}
function uni(up,lo,dg,ex){return function(s){return mapc(s,function(c){if(ex&&ex[c])return ex[c];var n=c.codePointAt(0);
 if(n>=65&&n<=90&&up)return String.fromCodePoint(up+n-65);if(n>=97&&n<=122&&lo)return String.fromCodePoint(lo+n-97);if(n>=48&&n<=57&&dg)return String.fromCodePoint(dg+n-48);return c})}}
var SC='ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ',SUP='ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖᑫʳˢᵗᵘᵛʷˣʸᶻ',FLIP='ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz';
var MORSE={a:'.-',b:'-...',c:'-.-.',d:'-..',e:'.',f:'..-.',g:'--.',h:'....',i:'..',j:'.---',k:'-.-',l:'.-..',m:'--',n:'-.',o:'---',p:'.--.',q:'--.-',r:'.-.',s:'...',t:'-',u:'..-',v:'...-',w:'.--',x:'-..-',y:'-.--',z:'--..','0':'-----','1':'.----','2':'..---','3':'...--','4':'....-','5':'.....','6':'-....','7':'--...','8':'---..','9':'----.'};
var UNM={};Object.keys(MORSE).forEach(function(k){UNM[MORSE[k]]=k});
function words(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,' ').trim().split(' ').filter(Boolean)}
function cap(w){return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()}
function lines(f){return function(s){return f(s.split(/\r?\n/)).join('\n')}}
function b64e(s){var b=new TextEncoder().encode(s),o='';b.forEach(function(x){o+=String.fromCharCode(x)});return btoa(o)}
function b64d(s){try{var o=atob(s.trim()),a=new Uint8Array(o.length);for(var i=0;i<o.length;i++)a[i]=o.charCodeAt(i);return new TextDecoder().decode(a)}catch(e){T('Não é um Base64 válido');return s}}
var LOREM='Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.';
function p2(n){return(n<10?'0':'')+n}
var G=[
['Fontes unicode extra',[
 ['Negrito sans 𝗔','bold',tr(uni(0x1D5D4,0x1D5EE,0x1D7EC))],
 ['Itálico sans 𝘈','italic',tr(uni(0x1D608,0x1D622,0))],
 ['Gótico negrito 𝕬','type',tr(uni(0x1D56C,0x1D586,0))],
 ['Script negrito 𝓐','pen-tool',tr(uni(0x1D4D0,0x1D4EA,0))],
 ['Duplo 𝔸','type',tr(uni(0x1D538,0x1D552,0x1D7D8,{C:'ℂ',H:'ℍ',N:'ℕ',P:'ℙ',Q:'ℚ',R:'ℝ',Z:'ℤ'}))],
 ['Monoespaçado 𝙰','terminal',tr(uni(0x1D670,0x1D68A,0x1D7F6))],
 ['Largura total Ａ','move-horizontal',tr(function(s){return mapc(s,function(c){var n=c.charCodeAt(0);return n===32?'\u3000':n>32&&n<127?String.fromCharCode(n+0xFEE0):c})})],
 ['Quadrado 🅰','square',tr(function(s){return mapc(s.toUpperCase(),function(c){var n=c.charCodeAt(0);return n>=65&&n<=90?String.fromCodePoint(0x1F130+n-65):c})})],
 ['Versalete ᴀʙᴄ','case-sensitive',tr(function(s){return mapc(s.toLowerCase(),function(c){var n=c.charCodeAt(0);return n>=97&&n<=122?SC[n-97]:c})})],
 ['Sobrescrito ᵃᵇᶜ','superscript',tr(function(s){var d='⁰¹²³⁴⁵⁶⁷⁸⁹';return mapc(s.toLowerCase(),function(c){var n=c.charCodeAt(0);return n>=97&&n<=122?SUP[n-97]:n>=48&&n<=57?d[n-48]:c})})],
 ['Subscrito ₀₁₂','subscript',tr(function(s){var d='₀₁₂₃₄₅₆₇₈₉';return mapc(s,function(c){var n=c.charCodeAt(0);return n>=48&&n<=57?d[n-48]:c})})],
 ['De cabeça p/ baixo ɐ','refresh-cw',tr(function(s){return Array.from(s.toLowerCase()).reverse().map(function(c){var n=c.charCodeAt(0);return n>=97&&n<=122?FLIP[n-97]:c}).join('')})],
 ['Letras espaçadas','move-horizontal',tr(function(s){return Array.from(s).join(' ')})]]],
['Caixa e nomes',[
 ['snake_case','case-lower',tr(function(s){return words(s).map(function(w){return w.toLowerCase()}).join('_')})],
 ['kebab-case','minus',tr(function(s){return words(s).map(function(w){return w.toLowerCase()}).join('-')})],
 ['camelCase','case-sensitive',tr(function(s){return words(s).map(function(w,i){return i?cap(w):w.toLowerCase()}).join('')})],
 ['PascalCase','case-sensitive',tr(function(s){return words(s).map(cap).join('')})],
 ['CONSTANTE_CAIXA','case-upper',tr(function(s){return words(s).map(function(w){return w.toUpperCase()}).join('_')})],
 ['Slug de URL','link',tr(function(s){return words(s).map(function(w){return w.toLowerCase()}).join('-')})],
 ['Inverter maiúsc./minúsc.','arrow-left-right',tr(function(s){return mapc(s,function(c){return c===c.toUpperCase()?c.toLowerCase():c.toUpperCase()})})],
 ['Frase (1ª maiúscula)','heading',tr(function(s){return s.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu,function(m,a,b){return a+b.toUpperCase()})})],
 ['Sem acentos','eraser',tr(function(s){return s.normalize('NFD').replace(/[\u0300-\u036f]/g,'')})]]],
['Linhas',[
 ['Ordenar linhas A→Z','arrow-up-a-z',tr(lines(function(a){return a.slice().sort(function(x,y){return x.localeCompare(y,'pt')})}))],
 ['Ordenar linhas Z→A','arrow-down-z-a',tr(lines(function(a){return a.slice().sort(function(x,y){return y.localeCompare(x,'pt')})}))],
 ['Inverter ordem das linhas','arrow-up-down',tr(lines(function(a){return a.slice().reverse()}))],
 ['Embaralhar linhas','shuffle',tr(lines(function(a){a=a.slice();for(var i=a.length-1;i>0;i--){var j=Math.random()*(i+1)|0,t=a[i];a[i]=a[j];a[j]=t}return a}))],
 ['Remover linhas repetidas','list-filter',tr(lines(function(a){var u={};return a.filter(function(l){return u[l]?0:(u[l]=1)})}))],
 ['Remover linhas vazias','scissors',tr(lines(function(a){return a.filter(function(l){return l.trim()})}))],
 ['Numerar linhas','list-ordered',tr(lines(function(a){return a.map(function(l,i){return(i+1)+'. '+l})}))],
 ['Marcar com traços','list',tr(lines(function(a){return a.map(function(l){return '— '+l})}))],
 ['Checklist ☐','list-checks',tr(lines(function(a){return a.map(function(l){return '☐ '+l})}))],
 ['Aparar espaços','scissors',tr(lines(function(a){return a.map(function(l){return l.replace(/\s+/g,' ').trim()})}))],
 ['Juntar em uma linha','wrap-text',tr(function(s){return s.split(/\r?\n/).map(function(l){return l.trim()}).filter(Boolean).join(' ')})],
 ['Vírgulas → linhas','wrap-text',tr(function(s){return s.split(/\s*,\s*/).join('\n')})]]],
['Codificar e converter',[
 ['Base64 codificar','binary',tr(b64e)],
 ['Base64 decodificar','binary',tr(b64d)],
 ['URL codificar','link',tr(function(s){return encodeURIComponent(s)})],
 ['URL decodificar','link',tr(function(s){try{return decodeURIComponent(s)}catch(e){T('URL inválida');return s}})],
 ['ROT13','repeat',tr(function(s){return s.replace(/[a-z]/gi,function(c){var b=c<='Z'?65:97;return String.fromCharCode((c.charCodeAt(0)-b+13)%26+b)})})],
 ['Texto → Morse','radio',tr(function(s){return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').split('').map(function(c){return c===' '?'/':(MORSE[c]||'')}).filter(function(x){return x!==''}).join(' ')})],
 ['Morse → texto','radio',tr(function(s){return s.trim().split(/\s*\/\s*/).map(function(w){return w.split(/\s+/).map(function(c){return UNM[c]||''}).join('')}).join(' ')})],
 ['Texto → binário','binary',tr(function(s){return Array.from(new TextEncoder().encode(s)).map(function(b){return ('00000000'+b.toString(2)).slice(-8)}).join(' ')})],
 ['Binário → texto','binary',tr(function(s){try{return new TextDecoder().decode(new Uint8Array(s.trim().split(/\s+/).map(function(b){return parseInt(b,2)})))}catch(e){return s}})],
 ['Texto → hexadecimal','hash',tr(function(s){return Array.from(new TextEncoder().encode(s)).map(function(b){return ('0'+b.toString(16)).slice(-2)}).join(' ')})],
 ['Hexadecimal → texto','hash',tr(function(s){try{return new TextDecoder().decode(new Uint8Array(s.trim().split(/\s+/).map(function(b){return parseInt(b,16)})))}catch(e){return s}})]]],
['Estatísticas',[
 ['Estatísticas do texto','chart-bar',function(){var t=selTxt();if(!t)return T(NEED);var w=t.trim()?t.trim().split(/\s+/).length:0;T(w+' palavras · '+t.length+' caracteres · '+t.replace(/\s/g,'').length+' sem espaços · '+t.split(/\r?\n/).length+' linhas · ~'+Math.max(1,Math.round(w/200))+' min de leitura')}],
 ['Palavra mais usada','trophy',function(){var t=selTxt();if(!t)return T(NEED);var c={},b='',n=0;(t.toLowerCase().match(/\p{L}{3,}/gu)||[]).forEach(function(w){c[w]=(c[w]||0)+1;if(c[w]>n){n=c[w];b=w}});T(b?'“'+b+'” aparece '+n+'×':'Sem palavras suficientes')}]]],
['Gerar e inserir mais',[
 ['Data de hoje','calendar',ins(function(){var d=new Date();return p2(d.getDate())+'/'+p2(d.getMonth()+1)+'/'+d.getFullYear()})],
 ['Hora atual','clock',ins(function(){var d=new Date();return p2(d.getHours())+':'+p2(d.getMinutes())})],
 ['Data por extenso','calendar-days',ins(function(){return new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'})})],
 ['Data e hora','calendar-clock',ins(function(){return new Date().toLocaleString('pt-BR')})],
 ['UUID','fingerprint',ins(function(){return crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,function(c){var r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16)})})],
 ['Lorem ipsum','text',ins(function(){return LOREM})],
 ['Número de 1 a 100','dices',ins(function(){return String(1+Math.floor(Math.random()*100))})],
 ['Divisor ━━━','minus',ins(function(){return '━━━━━━━━━━━━━━━━━━━━'})],
 ['Divisor ✦ ✦ ✦','sparkles',ins(function(){return '✦ ✦ ✦'})],
 ['Seta de fluxo →','arrow-right',ins(function(){return ' ⟶ '})],
 ['Emoji aleatório','smile',ins(function(){var a='😀😎🤩🥳😍🤔😴🤯🔥✨🌈🍀🚀🎯💡🎉🌟💎🎈🦄🍕'.match(/\p{Extended_Pictographic}\uFE0F?/gu);return a[Math.random()*a.length|0]})]]]
];
G.forEach(function(g){g[1].forEach(function(t){I.push({k:'Extras',g:g[0],l:t[0],a:t[2],p:'',ic:t[1]})})});
})();


;// --- NEXT PATCH ---

/* =====================================================================
   WorxStudios v5 — Partículas + Efeitos (app e HTML exportado)
   ---------------------------------------------------------------------
   wxRuntime() é 100% autônomo: usa só a Web Animations API, sem depender
   de CSS nem de variáveis do app. O mesmo código roda dentro do editor
   e é embutido (via toString) no arquivo .html baixado.
   ===================================================================== */
function wxRuntime(){
  if(window.__wxpRT||!Element.prototype.animate)return;
  window.__wxpRT=1;
  var R=Math.random,TAU=6.2832,PAL=['#f87171','#fbbf24','#4ade80','#60a5fa','#c084fc','#f472b6'];
  var KC=[0,'#f87171','#fb923c','#fbbf24','#4ade80','#22d3ee','#60a5fa','#a78bfa','#f472b6','#ffffff','multi'];
  var C1='Brilho e magia',C2='Amor',C3='Natureza',C4='Fogo e energia',C5='Festa e dinheiro',C6='Noite e mistério',C7='Música e tech';
  var C8='Animais',C9='Espaço',C10='Comida e bebida',C11='Esportes e jogos',C12='Emojis e reações';
  /* chave:[glifos,cores,modo,nome,categoria,opções]
     modos: b=explosão r=sobe f=cai w=voa pela frase t=cintila z=vagueia e=explode+gravidade o=órbita
            v=espiral u=fonte (arco) d=diagonal p=onda/anel g=cai e quica i=atraída pro texto x=anda na linha */
  var P={
    star:['★','#fde047','b','Estrelas',C1],
    spark:['✦','#67e8f9','b','Brilhos',C1],
    glitter:['✧|✦|·','#fef3c7|#fde047|#ffffff','t','Glitter',C1],
    sparkles:['✨','','t','Cintilantes',C1],
    orbit:['✦|✧','#a5b4fc|#f0abfc','o','Órbita',C1],
    comet:['☄','#fdba74','w','Cometas',C1],
    prism:['◆|◇|▲','multi','b','Prisma',C1],
    shootstar:['★|✦|✧','#fde68a|#ffffff|#fbbf24','d','Estrela cadente',C1],
    ripple:['◌|○|◎','#a5f3fc|#c4b5fd|#f0abfc','p','Ondas de luz',C1],
    vortex:['✦|✧|·|✶','#a78bfa|#60a5fa|#f0abfc','v','Redemoinho',C1],
    absorb:['✦|✧|•','#fde047|#fbbf24|#ffffff','i','Energia atraída',C1],
    fountain:['●|◆|★','multi','u','Fonte colorida',C1],
    wand:['🪄','','t','Varinha mágica',C1],
    crystal:['🔮','','z','Cristais',C1],
    dizzy:['💫','','v','Tontura',C1],
    sparkrain:['✨','','f','Chuva de brilho',C1],
    starfall:['⭐|🌟','','d','Chuva de estrelas',C1],
    magicdust:['·|•|✦','#fde68a|#fbcfe8|#bae6fd','z','Pó mágico',C1],
    rainbowtrail:['●','multi','x','Trilha arco-íris',C1],
    heart:['❤','#fb7185','r','Corações',C2],
    sparkheart:['💖','','r','Amor brilhante',C2],
    hearts2:['💕','','r','Casal',C2],
    kiss:['💋','','b','Beijos',C2],
    rose:['🌹','','f','Rosas',C2],
    heartpulse:['♥|♡','#f43f5e|#fb7185','p','Pulso de amor',C2],
    cupid:['💘','','b','Cupido',C2],
    loveletter:['💌','','r','Cartas de amor',C2],
    heartfountain:['❤|💗|💓|💞|💕','','u','Fonte de corações',C2],
    heartvortex:['💖|💗','','v','Corações girando',C2],
    ring:['💍','','t','Alianças',C2],
    blowkiss:['😘','','r','Beijinhos',C2],
    hearteyes:['😍|🥰','','g','Apaixonado',C2],
    bouquet:['💐','','g','Buquês',C2],
    leaf:['❦','#4ade80','f','Folhas',C3],
    petal:['✿','#f9a8d4','f','Pétalas',C3],
    cherry:['🌸','','f','Cerejeira',C3],
    clover:['☘','#4ade80','f','Trevos',C3],
    snow:['❄','#bae6fd','f','Neve',C3],
    flake:['❅|❆','#e0f2fe','f','Flocos',C3],
    rain:['💧','','f','Chuva',C3,{t:.6,sw:.2}],
    bubble:['○','#7dd3fc','r','Bolhas',C3],
    butterfly:['🦋','','z','Borboletas',C3],
    bee:['🐝','','z','Abelhas',C3],
    firefly:['•','#fde047','z','Vaga-lumes',C3],
    fish:['🐟','','w','Peixes',C3],
    blossomstorm:['🌸|🌺|🌷','','d','Tempestade de flores',C3],
    autumn:['🍂|🍁','','f','Outono',C3],
    sunflower:['🌻','','r','Girassóis',C3],
    dandelion:['❀|✾|✿','#fef3c7|#ffffff','z','Dente-de-leão',C3],
    windrain:['💧','','d','Chuva de vento',C3,{t:.7}],
    blizzard:['❄|❅|❆','#e0f2fe|#bae6fd|#ffffff','d','Nevasca',C3],
    fog:['☁','#cbd5e1','z','Névoa',C3,{s:2,t:1.8,o:.35,ng:1}],
    tide:['🌊','','x','Ondas do mar',C3],
    mushroom:['🍄','','g','Cogumelos',C3],
    sprout:['🌱','','r','Brotos',C3],
    feather:['🪶','','f','Penas',C3],
    rainbow:['🌈','','r','Arco-íris',C3,{s:1.6}],
    cactus:['🌵','','g','Cactos',C3],
    palm:['🌴','','g','Palmeiras',C3],
    grass:['🌿|🍃','','f','Folhagem',C3],
    ember:['•','#fb923c','r','Brasas',C4],
    fire:['🔥','','r','Fogo',C4],
    flare:['✺','#f97316','b','Faíscas',C4],
    smoke:['☁','#94a3b8','r','Fumaça',C4,{s:1.8,t:1.6,o:.45,ng:1}],
    bolt:['⚡','#facc15','b','Raios',C4],
    sun:['☀','#fbbf24','r','Sol',C4],
    fireworks:['✺|✹|✸|✷','multi','b','Fogos de artifício',C4],
    sparkler:['·|✦|•','#fde047|#fb923c|#ffffff','b','Estrelinhas de fogo',C4],
    meteor:['☄|●','#f97316|#fbbf24','d','Meteoros',C4],
    boom:['💥','','b','Explosões',C4],
    storm:['⚡','#fde047','d','Tempestade',C4],
    plasma:['◉|●','#22d3ee|#a855f7|#f472b6','z','Plasma',C4],
    lavafountain:['●','#f97316|#ef4444|#fbbf24','u','Jorro de lava',C4],
    torch:['🔥','','u','Chamas jorrando',C4],
    gust:['〰|≈','#cbd5e1|#e2e8f0','w','Rajadas de vento',C4,{s:1.2}],
    spark2:['*','#fde047|#fb923c','e','Fagulhas',C4],
    shock:['◯|○','#22d3ee|#a5f3fc','p','Onda de choque',C4],
    freeze:['❄|◇','#7dd3fc|#e0f2fe','i','Congelando',C4],
    confetti:['■','multi','e','Confete',C5],
    party:['🎉','','e','Festa',C5],
    balloon:['🎈','','r','Balões',C5,{s:1.4,t:1.4}],
    coin:['●','#facc15','f','Moedas',C5],
    money:['💸','','f','Dinheiro',C5],
    dollar:['$','#4ade80','r','Cifrões',C5],
    gem:['💎','','t','Gemas',C5],
    gift:['🎁','','g','Presentes',C5],
    cake:['🎂|🧁','','r','Bolos',C5],
    toast:['🍾|🥂','','u','Brinde',C5],
    streamer:['〰|~|∿','multi','e','Serpentinas',C5],
    trophy:['🏆','','t','Troféus',C5],
    medal:['🥇|🥈|🥉','','g','Medalhas',C5],
    crown:['👑','','r','Coroas',C5],
    goldrain:['●|◆|■','#fde047|#facc15|#f59e0b','f','Chuva de ouro',C5],
    bill:['💵|💶|💷','','f','Notas',C5],
    diamond:['◆|◇','#67e8f9|#a5f3fc|#ffffff','t','Diamantes',C5],
    dice:['🎲','','g','Dados',C5],
    cards:['♠|♥|♦|♣','#e5e7eb|#ef4444','e','Naipes',C5],
    lucky:['🍀','','f','Sorte',C5],
    fireshow:['🎆|🎇','','b','Show de fogos',C5],
    ticket:['🎟','','e','Ingressos',C5],
    moon:['☾','#fef08a','r','Luas',C6],
    ghost:['👻','','r','Fantasmas',C6],
    bat:['🦇','','w','Morcegos',C6],
    skull:['💀','','r','Caveiras',C6],
    spider:['🕷','','f','Aranhas',C6],
    nightsky:['✦|·|✧','#fef9c3|#ffffff|#e0e7ff','t','Céu estrelado',C6],
    ufo:['🛸','','w','OVNIs',C6],
    alien:['👽','','z','Alienígenas',C6],
    pumpkin:['🎃','','g','Abóboras',C6],
    eye:['👁','','t','Olhos',C6],
    potion:['🧪','','r','Poções',C6],
    zzz:['💤|z|Z','#a5b4fc|#c7d2fe','r','Sono',C6],
    witch:['🧙','','w','Bruxas',C6],
    cobweb:['🕸','','f','Teias',C6],
    shadow:['●','#0f172a|#1e293b|#334155','z','Sombras',C6,{ng:1,o:.55,s:1.5}],
    candle:['🕯','','r','Velas',C6],
    note:['♪','#c084fc','r','Notas musicais',C7],
    notes2:['♫|♬|♩','#f0abfc|#c084fc|#818cf8','r','Melodia',C7],
    matrix:['1|0|ｱ|ﾊ|ﾐ|ﾑ','#22c55e','f','Matrix',C7,{s:.9,t:.8}],
    pixel:['▪|▫','#22d3ee|#a78bfa|#f472b6','b','Pixels',C7],
    code:['{|}|<|>|/|;|=','#38bdf8|#818cf8|#34d399','f','Código',C7],
    hex:['A|B|C|D|E|F|0|1|2|3|4|5|6|7|8|9','#a3e635|#84cc16','f','Hexadecimal',C7,{s:.9,t:.8}],
    blocks:['█|▓|▒|░','multi','b','Blocos',C7],
    robot:['🤖','','z','Robôs',C7],
    invaders:['👾','','x','Invasores',C7],
    bytes:['01|10|11|00','#22d3ee|#38bdf8','r','Bytes',C7],
    headphones:['🎧','','t','Fones',C7],
    guitar:['🎸','','z','Guitarras',C7],
    musicfount:['🎶|🎵|♪|♫','','u','Fonte de músicas',C7],
    vinyl:['💿|📀','','o','Discos',C7],
    wifi:['📶','','t','Sinal',C7],
    bug:['🐛','','x','Bugs',C7],
    paw:['🐾','','x','Pegadas',C8],
    ant:['🐜','','x','Formigas',C8],
    snail:['🐌','','x','Caracóis',C8],
    ladybug:['🐞','','z','Joaninhas',C8],
    frog:['🐸','','g','Sapinhos',C8],
    dolphin:['🐬','','w','Golfinhos',C8],
    bird:['🐦|🕊','','w','Pássaros',C8],
    duck:['🐥','','x','Patinhos',C8],
    cat:['🐱|😺','','g','Gatinhos',C8],
    dog:['🐶','','g','Cachorrinhos',C8],
    panda:['🐼','','g','Pandas',C8],
    unicorn:['🦄','','u','Unicórnios',C8],
    dragon:['🐉','','w','Dragões',C8],
    octopus:['🐙','','r','Polvos',C8],
    turtle:['🐢','','x','Tartarugas',C8],
    owl:['🦉','','t','Corujas',C8],
    eagle:['🦅','','w','Águias',C8],
    shark:['🦈','','w','Tubarões',C8],
    penguin:['🐧','','x','Pinguins',C8],
    planet:['🪐','','o','Planetas',C9],
    rocket:['🚀','','r','Foguetes',C9],
    satellite:['🛰','','w','Satélites',C9],
    earth:['🌍|🌎|🌏','','o','Terra',C9],
    galaxy:['🌌','','z','Galáxias',C9],
    asteroid:['●|◦','#94a3b8|#64748b','d','Asteroides',C9],
    blackhole:['●|◉','#111827|#6366f1|#a78bfa','i','Buraco negro',C9],
    stardust:['✦|·|✧','#e0e7ff|#a5b4fc|#c7d2fe','v','Poeira estelar',C9],
    moonphase:['🌑|🌒|🌓|🌔|🌕','','o','Fases da Lua',C9],
    pizza:['🍕','','g','Pizzas',C10],
    burger:['🍔|🍟','','g','Lanche',C10],
    donut:['🍩','','f','Rosquinhas',C10],
    candy:['🍬|🍭','','e','Doces',C10],
    icecream:['🍦|🍨','','r','Sorvetes',C10],
    coffee:['☕','','r','Café',C10],
    popcorn:['🍿','','e','Pipoca',C10],
    cookie:['🍪','','f','Biscoitos',C10],
    fruits:['🍎|🍊|🍋|🍓|🍇|🍉','','f','Frutas',C10],
    chocolate:['🍫','','f','Chocolate',C10],
    beer:['🍺|🍻','','u','Cervejas',C10],
    taco:['🌮','','g','Tacos',C10],
    sushi:['🍣','','g','Sushi',C10],
    steam:['♨','#94a3b8','r','Vapor quente',C10,{s:1.4,o:.6,ng:1}],
    soccer:['⚽','','g','Bolas de futebol',C11],
    basket:['🏀','','g','Basquete',C11],
    tennis:['🎾','','g','Tênis',C11],
    volley:['🏐','','g','Vôlei',C11],
    target:['🎯','','t','Alvos',C11],
    chess:['♟|♞|♜|♛|♚','#e5e7eb|#94a3b8','z','Xadrez',C11],
    puzzle:['🧩','','e','Quebra-cabeças',C11],
    gamepad:['🎮','','z','Controles',C11],
    bowling:['🎳','','x','Boliche',C11],
    kite:['🪁','','w','Pipas',C11],
    flag:['🏁|🚩','','w','Bandeiras',C11],
    race:['🏎','','x','Corrida',C11],
    laugh:['😂|🤣|😆','','r','Risadas',C12],
    smile:['😊|😄|😁','','r','Sorrisos',C12],
    cool:['😎','','g','Descolado',C12],
    thumbs:['👍','','r','Curtidas',C12],
    clap:['👏','','e','Aplausos',C12],
    hundred:['💯','','u','Cem por cento',C12],
    check:['✅|✔','','r','Checks',C12],
    idea:['💡','','t','Ideias',C12],
    cry:['😭|😢','','f','Choro',C12],
    mindblown:['🤯','','b','Mente explodindo',C12],
    partyface:['🥳','','u','Comemoração',C12],
    think:['🤔|❓|❔','','z','Dúvidas',C12],
    wow:['😮|😲|❗','','b','Surpresa',C12],
    pray:['🙏','','r','Gratidão',C12],
    muscle:['💪','','e','Força',C12],
    okhand:['👌','','r','Ok',C12],
    wave:['👋','','t','Acenando',C12],
    eyes:['👀','','z','Olhando',C12],
    hi5:['🙌','','e','Mãos para cima',C12]
  };
  var RATE=[.12,.3,.62],ZS=[.8,1,1.45],SP=[1.7,1,.62];
  var BM={e:'e',t:'e',u:'u',v:'v',p:'p',g:'g'}; /* modos que continuam ao clicar; os outros viram explosão */
  var CAP=innerWidth<700?110:210,alive=0,L=null,hosts=[],lastScan=0,Q=window.__wxq||(window.__wxq={on:1,mul:1,glow:1,auto:1}),slow=0,lt=0,raf=0,live=[],pass=0,gq=0;
  function cap(){return Math.max(20,CAP*Q.mul*(Q.auto!==0&&slow>.35?.5:1))|0}
  function fr(t){if(lt)slow=slow*.92+(t-lt>28?.08:0);lt=t;raf=alive>0?requestAnimationFrame(fr):(lt=0,0)}
  function reduced(){return !!(window.matchMedia&&!Q.force&&matchMedia('(prefers-reduced-motion: reduce)').matches)}

  function T(x,y,r,s,f){return 'translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) rotate('+r.toFixed(0)+'deg) scale('+s.toFixed(2)+')'+(f?' scaleX('+f+')':'')}
  function col(c){if(!c)return '';if(c==='multi')return PAL[R()*PAL.length|0];var a=c.split('|');return a[R()*a.length|0]}
  function fd(k,mo,a,b){return Math.max(0,mo*Math.min(1,k/a,(1-k)/b))}
  function layer(){
    if(L&&L.isConnected)return L;
    L=document.createElement('div');L.id='wx-pl';L.setAttribute('aria-hidden','true');
    L.style.cssText='position:fixed;left:0;top:0;width:100%;height:100%;overflow:hidden;pointer-events:none;z-index:2147483000;contain:strict';
    document.body.appendChild(L);return L;
  }

  /* ---------- visibilidade real: recorte dos containers com rolagem + sobreposição ---------- */
  function clipsOf(el){
    var c=el.__wxk,now=Date.now();
    if(c&&now-c.t<1200)return c.l;
    var l=[],a=el.parentElement,cs;
    while(a&&a!==document.documentElement){
      cs=getComputedStyle(a);
      if(cs.overflowX!=='visible'||cs.overflowY!=='visible'||/paint|strict|content/.test(cs.contain))l.push(a);
      if(cs.position==='fixed')break;
      a=a.parentElement;
    }
    el.__wxk={t:now,l:l};return l;
  }
  function clipOf(el){
    var cl=clipsOf(el),a=0,b=0,c=innerWidth,d=innerHeight,i,r;
    for(i=0;i<cl.length;i++){r=cl[i].getBoundingClientRect();if(r.left>a)a=r.left;if(r.top>b)b=r.top;if(r.right<c)c=r.right;if(r.bottom<d)d=r.bottom}
    return [a,b,c,d];
  }
  function visOf(el,c){
    var out=[];
    if(c[2]-c[0]<2||c[3]-c[1]<2)return out;
    var rs=el.getClientRects(),i,r,l,t,rr,bb;
    for(i=0;i<rs.length;i++){
      r=rs[i];if(r.width<2||r.height<2)continue;
      l=Math.max(r.left,c[0]);t=Math.max(r.top,c[1]);rr=Math.min(r.right,c[2]);bb=Math.min(r.bottom,c[3]);
      if(rr-l>1&&bb-t>1&&(rr-l)*(bb-t)>=.4*r.width*r.height)out.push({left:l,top:t,width:rr-l,height:bb-t,right:rr,bottom:bb});
    }
    return out;
  }
  function onTop(el,rc){
    var xs=[.5,.2,.8],i,t;
    for(i=0;i<xs.length;i++){
      t=document.elementFromPoint(rc.left+rc.width*xs[i],rc.top+rc.height/2);
      if(t&&(t===el||el.contains(t)||t.contains(el)))return true;
    }
    return false;
  }
  function check(h,full){
    var g=h.__wxg;
    if(g&&g.n===pass&&(g.f||!full))return g;
    var c=clipOf(h),vs=visOf(h,c),ok=vs.length>0,b=h.getBoundingClientRect(),i;
    if(ok&&full){ok=false;for(i=0;i<vs.length&&!ok;i++)ok=onTop(h,vs[i])}
    return h.__wxg={n:pass,f:full?1:0,ok:ok,l:b.left,t:b.top,c:c};
  }

  /* ---------- partículas vivas: seguem o texto na rolagem e somem quando ele sai da tela ---------- */
  function removeP(p){
    if(p.x)return;p.x=1;
    try{p.an.cancel()}catch(e){}
    if(p.w.parentNode)p.w.parentNode.removeChild(p.w);
    alive--;var i=live.indexOf(p);if(i>-1)live.splice(i,1);
  }
  function fadeP(p){
    if(p.x||p.fd)return;p.fd=1;
    p.w.style.transition='opacity .14s linear';p.w.style.opacity='0';
    setTimeout(function(){removeP(p)},170);
  }
  function guard(full){
    if(!live.length)return;
    pass++;
    var arr=live.slice(),gs=[],i,p,g,r,rs=[],c,cx,cy,hid;
    for(i=0;i<arr.length;i++){
      p=arr[i];
      if(p.x||!p.h){gs[i]=null;continue}
      gs[i]=p.h.isConnected?check(p.h,full):0;
    }
    for(i=0;i<arr.length;i++){
      p=arr[i];g=gs[i];
      if(g===null)continue;
      if(g===0||!g.ok){fadeP(p);continue}
      var dx=g.l-p.hl,dy=g.t-p.ht;
      if(dx!==p.dx||dy!==p.dy){p.dx=dx;p.dy=dy;p.w.style.transform='translate('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px)'}
    }
    if(!full)return;
    for(i=0;i<arr.length;i++){
      p=arr[i];g=gs[i];
      rs[i]=(g&&g!==0&&g.ok&&!p.x&&!p.fd)?p.e.getBoundingClientRect():null;
    }
    for(i=0;i<arr.length;i++){
      r=rs[i];if(!r)continue;
      p=arr[i];c=gs[i].c;cx=r.left+r.width/2;cy=r.top+r.height/2;
      hid=cx<c[0]||cx>c[2]||cy<c[1]||cy>c[3];
      if(hid!==!!p.hd){p.hd=hid;p.w.style.visibility=hid?'hidden':'visible'}
    }
  }
  function onScroll(){
    if(gq||!live.length)return;
    gq=1;guard(false);
    requestAnimationFrame(function(){gq=0});
  }

  /* ---------- trajetórias ---------- */
  function build(m,x,y,rc,z,o){
    var mo=o.o||1,rot=(R()-.5)*160,D=(24+R()*38)*z,f,t,ea='linear',i,k;
    if(m==='b'){
      var a=R()*TAU,dx=Math.cos(a)*D,dy=Math.sin(a)*D;
      f=[{opacity:0,transform:T(x,y,0,.3)},{opacity:mo,offset:.18,transform:T(x+dx*.4,y+dy*.4,rot*.4,1)},{opacity:0,transform:T(x+dx,y+dy,rot,.8)}];
      t=900+R()*700;ea='cubic-bezier(.2,.7,.3,1)';
    }else if(m==='r'||m==='f'){
      var up=m==='r'?-1:1,Lh=(34+R()*54)*z,sw=(o.sw||1)*(8+R()*10)*z,s=R()<.5?-1:1;
      f=[{opacity:0,transform:T(x,y,0,.5)},{opacity:mo,offset:.15,transform:T(x+s*sw*.5,y+up*Lh*.2,rot*.15,1)},{opacity:mo,offset:.55,transform:T(x-s*sw,y+up*Lh*.6,rot*.5,1)},{opacity:0,transform:T(x+s*sw*.6,y+up*Lh,rot,.9)}];
      t=1500+R()*1100;
    }else if(m==='w'){
      var dir=R()<.5?1:-1,W=Math.max(rc.width,60)+70+R()*50,x0=dir>0?rc.left-24:rc.left+Math.max(rc.width,60)+24;f=[];
      for(i=0;i<=4;i++)f.push({opacity:i===0||i===4?0:mo,offset:i===1?.12:i===3?.88:i/4,transform:T(x0+dir*W*i/4,y+Math.sin(i*1.9+R())*12,0,1,dir)});
      t=1700+R()*1500;
    }else if(m==='t'){
      var tx=(R()-.5)*14,ty=(R()-.5)*14;
      f=[{opacity:0,transform:T(x,y,0,0)},{opacity:mo,offset:.5,transform:T(x+tx,y+ty,rot*.5,1.15)},{opacity:0,transform:T(x+tx*1.2,y+ty*1.2,rot,0)}];
      t=800+R()*800;ea='ease-in-out';
    }else if(m==='e'){
      var ex=(R()-.5)*(60+R()*50)*z,eu=-(18+R()*34)*z,fa=(46+R()*60)*z;
      f=[{opacity:0,transform:T(x,y,0,.4),easing:'cubic-bezier(.15,.8,.3,1)'},{opacity:mo,offset:.28,transform:T(x+ex*.7,y+eu,rot*.5,1),easing:'cubic-bezier(.5,0,.9,.6)'},{opacity:mo,offset:.75,transform:T(x+ex*.95,y+eu+fa*.6,rot*.8,1)},{opacity:0,transform:T(x+ex,y+eu+fa,rot,.9)}];
      t=1500+R()*700;
    }else if(m==='z'){
      f=[];var px=x,py=y;
      for(i=0;i<5;i++){f.push({opacity:i===0||i===4?0:mo,transform:T(px,py,(R()-.5)*40,1)});px+=(R()-.5)*(rc.width*.5+60);py+=(R()-.5)*50-6}
      t=2300+R()*1500;ea='ease-in-out';
    }else if(m==='v'){ /* espiral que abre */
      var a0=R()*TAU,dn=R()<.5?1:-1,Rm=(30+R()*40)*z,N=14;f=[];
      for(i=0;i<=N;i++){k=i/N;var an=a0+dn*k*TAU*1.4,rr=Rm*k;f.push({offset:k,opacity:fd(k,mo,.15,.35),transform:T(x+Math.cos(an)*rr,y+Math.sin(an)*rr,dn*k*300,1-.35*k)})}
      t=1500+R()*900;
    }else if(m==='u'){ /* fonte: sobe em arco e cai */
      var vx=(R()-.5)*80*z,H=(44+R()*52)*z,Dn=(8+R()*26)*z,N2=14;f=[];
      for(i=0;i<=N2;i++){k=i/N2;f.push({offset:k,opacity:fd(k,mo,.08,.3),transform:T(x+vx*k,y-4*H*k*(1-k)+Dn*k,rot*k,1-.2*k)})}
      t=1300+R()*700;
    }else if(m==='d'){ /* diagonal (meteoro, tempestade) */
      var dr=R()<.5?1:-1,ddx=dr*(26+R()*34)*z,ddy=(54+R()*56)*z;
      f=[{opacity:0,transform:T(x-ddx*.5,y-ddy*.75,rot*.2,.8)},{opacity:mo,offset:.18,transform:T(x-ddx*.3,y-ddy*.45,rot*.4,1)},{opacity:mo,offset:.7,transform:T(x+ddx*.25,y+ddy*.1,rot*.7,1)},{opacity:0,transform:T(x+ddx*.5,y+ddy*.3,rot,.8)}];
      t=1000+R()*700;ea='ease-in';
    }else if(m==='p'){ /* anel que se expande */
      var s1=.3+R()*.2,s2=2+R()*1.2;
      f=[{opacity:0,transform:T(x,y,0,s1)},{opacity:mo,offset:.18,transform:T(x,y,0,s1*1.6)},{opacity:0,transform:T(x,y,0,s2)}];
      t=1200+R()*700;ea='ease-out';
    }else if(m==='g'){ /* cai e quica */
      var h0=(46+R()*34)*z,sxx=(R()-.5)*40*z,ys=[-h0,0,-h0*.38,0,-h0*.14,0],ks=[0,.28,.5,.68,.82,.93];f=[];
      for(i=0;i<ks.length;i++)f.push({offset:ks[i],opacity:i===0?0:mo,transform:T(x+sxx*ks[i],y+ys[i],rot*ks[i]*.5,1),easing:ys[i]===0?'ease-out':'ease-in'});
      f.push({offset:1,opacity:0,transform:T(x+sxx,y,rot*.5,.9)});
      t=1800+R()*500;
    }else if(m==='i'){ /* vem de longe e é absorvida pelo texto */
      var ai=R()*TAU,Ri=(36+R()*44)*z,cs=Math.cos(ai),sn=Math.sin(ai);
      f=[{opacity:0,transform:T(x+cs*Ri,y+sn*Ri,rot,1.2)},{opacity:mo,offset:.3,transform:T(x+cs*Ri*.7,y+sn*Ri*.7,rot*.7,1.1)},{opacity:0,transform:T(x,y,0,.2)}];
      t=900+R()*600;ea='ease-in';
    }else if(m==='x'){ /* anda pela base da frase */
      var d2=R()<.5?1:-1,Wd=Math.max(rc.width,90),xa=d2>0?rc.left:rc.left+rc.width,by=rc.top+rc.height*.85,N3=10;f=[];
      for(i=0;i<=N3;i++){k=i/N3;f.push({offset:k,opacity:fd(k,mo,.1,.15),transform:T(xa+d2*Wd*k,by-Math.abs(Math.sin(k*Math.PI*5))*4,0,1,d2)})}
      t=2200+Wd*12+R()*900;
    }else{ /* o: órbita */
      var cx=rc.left+rc.width/2,cy=rc.top+rc.height/2,rx=rc.width/2+10+R()*10,ry=rc.height/2+8+R()*8,b0=R()*TAU,dn2=R()<.5?1:-1;f=[];
      for(i=0;i<=14;i++){var bn=b0+dn2*i/14*TAU*1.1;f.push({opacity:i===0||i===14?0:mo,transform:T(cx+Math.cos(bn)*rx,cy+Math.sin(bn)*ry,0,1)})}
      t=2200+R()*1200;
    }
    return {f:f,t:t,ea:ea};
  }
  function spawn(rc,cfg,burst,host){
    if(alive>=cap()||!Q.on)return;
    var key=cfg.keys[R()*cfg.keys.length|0],d=P[key];if(!d)return;
    var o=d[5]||{},m=d[2],g=d[0].split('|'),c=cfg.kc?col(cfg.kc):col(d[1]),z=ZS[cfg.z-1];
    if(burst)m=BM[m]||'b';
    var sz=(12+R()*10)*(o.s||1)*z,x,y;
    if(m==='t'||m==='z'){x=rc.left-8+R()*(rc.width+16);y=rc.top-6+R()*(rc.height+12)}
    else{x=rc.left+R()*rc.width;y=rc.top+rc.height*(.15+R()*.7)}
    var w=document.createElement('span'),e=document.createElement('span');
    w.style.cssText='position:absolute;left:0;top:0;width:0;height:0';
    e.textContent=g[R()*g.length|0];
    e.style.cssText='position:absolute;left:0;top:0;line-height:1;white-space:nowrap;pointer-events:none;opacity:0;font-size:'+sz.toFixed(1)+'px'+(c?';color:'+c:'')+(c&&!o.ng&&Q.glow&&slow<.2?';text-shadow:0 0 6px currentColor':'');
    w.appendChild(e);
    var b=build(m,x,y,rc,z,o);
    layer().appendChild(w);alive++;if(!raf){lt=0;raf=requestAnimationFrame(fr)}
    var an=e.animate(b.f,{duration:b.t*SP[cfg.s-1]*(o.t||1),easing:b.ea,fill:'forwards'});
    var p={w:w,e:e,an:an,h:host||null,hl:0,ht:0,dx:0,dy:0,x:0,fd:0,hd:false};
    if(host){var hb=host.getBoundingClientRect();p.hl=hb.left;p.ht=hb.top}
    live.push(p);
    an.onfinish=function(){removeP(p)};an.oncancel=function(){removeP(p)};
  }
  function cfgOf(el){
    var cn=el.className,k=el.__wxc;
    if(k&&k.c===cn)return k;
    k={c:cn,d:2,s:2,z:2,h:0,k:0,kc:0,keys:[]};
    String(cn).split(/\s+/).forEach(function(n){
      var m=/^wxp([dsz])-([123])$/.exec(n);
      if(m){k[m[1]]=+m[2];return}
      m=/^wxpk-(\d+)$/.exec(n);
      if(m){k.kc=KC[+m[1]]||0;return}
      if(n==='wxph')k.h=1;
      else if(n==='wxpc')k.k=1;
      else if(n.indexOf('wxp-')===0&&P[n.slice(4)])k.keys.push(n.slice(4));
    });
    el.__wxc=k;return k;
  }
  function tick(){
    if(document.hidden||!document.body||!Q.on||reduced())return;
    var now=Date.now();
    if(now-lastScan>600){hosts=[].slice.call(document.querySelectorAll('[class*="wxp-"]'));lastScan=now}
    var n=hosts.length;if(!n)return;
    var budget=7,vh=innerHeight,off=R()*n|0,seen=0;
    for(var j=0;j<n&&budget>0&&seen<48&&alive<cap();j++){
      var el=hosts[(off+j)%n];if(!el.isConnected)continue;
      var cfg=cfgOf(el);if(!cfg.keys.length||cfg.k)continue;
      var bb=el.getBoundingClientRect();
      if(bb.bottom<-20||bb.top>vh+20||bb.right<-20||bb.left>innerWidth+20)continue;
      seen++;
      if(cfg.h&&!el.matches(':hover'))continue;
      var vis=visOf(el,clipOf(el)),tw=0,q;
      if(!vis.length)continue;
      for(q=0;q<vis.length;q++)tw+=vis[q].width;
      if(R()>RATE[cfg.d-1]*Math.max(.5,Math.min(2.5,tw/100)))continue;
      var pick=vis[0],acc=R()*tw;
      for(q=0;q<vis.length;q++){acc-=vis[q].width;if(acc<=0){pick=vis[q];break}}
      if(!onTop(el,pick))continue;
      spawn(pick,cfg,0,el);budget--;
    }
  }
  document.addEventListener('pointerdown',function(e){
    var el=e.target&&e.target.closest&&e.target.closest('.wxpc[class*="wxp-"]');
    if(!el||reduced())return;
    var cfg=cfgOf(el);if(!cfg.keys.length)return;
    for(var i=0;i<8+cfg.d*4;i++)spawn({left:e.clientX,top:e.clientY,width:0,height:0},cfg,true,el);
  },true);
  addEventListener('scroll',onScroll,{capture:true,passive:true});
  addEventListener('resize',function(){guard(true)});
  document.addEventListener('visibilitychange',function(){guard(true)});
  setInterval(tick,110);
  setInterval(function(){guard(true)},140);
  window.WXP={defs:P,spawn:spawn,rescan:function(){lastScan=0},count:function(){return live.length},colors:KC};
}

/* =====================================================================
   Painel "Efeitos": Animações e Partículas organizadas (somente no app)
   ===================================================================== */
(function(){
  'use strict';
  wxRuntime();
  var P=(window.WXP||{}).defs;
  if(!P||!window.TL)return;

  var $=function(id){return document.getElementById(id)};
  var E=function(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/"/g,'&quot;')};
  var nz=function(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')};
  var toast=function(m){try{showToast(m)}catch(e){}};
  var NEED='Selecione um trecho de texto primeiro';

  /* ---- predicados de família ---- */
  var pP=function(n){return n.indexOf('wxp-')===0};
  var FXA={'fx-pulse':1,'fx-bounce':1,'fx-shake':1,'fx-float':1,'fx-blink':1,'fx-shimmer':1};
  var pE=function(n){return n.indexOf('wxe-')===0||n.indexOf('wxm-')===0||n.indexOf('an-')===0||n.indexOf('wxn-')===0||FXA[n]===1};
  var MOD=/^wxp(?:[dsz]-\d|k-\d+|h|c)?$/;
  var has=function(el,pr){for(var i=0;i<el.classList.length;i++)if(pr(el.classList[i]))return true;return false};

  /* ---- ajustes das partículas (persistem no workspace) ---- */
  var FALL={d:2,s:2,z:2,t:'always',k:0};
  function cfg(){try{return AppState.wxpCfg||(AppState.wxpCfg={d:2,s:2,z:2,t:'always',k:0})}catch(e){return FALL}}

  /* ---- seleção ---- */
  function getSel(){
    try{restoreRange()}catch(e){}
    var s=getSelection();
    return(s&&s.rangeCount&&!s.isCollapsed)?s:null;
  }
  function edOf(n){n=n&&n.nodeType===3?n.parentNode:n;return n&&n.closest?n.closest('.notion-editable'):null}
  function hostOf(r,pr,ed){
    var n=r.commonAncestorContainer;n=n.nodeType===1?n:n.parentElement;
    while(n&&n!==ed){if(n.nodeName==='SPAN'&&has(n,pr))return n;n=n.parentElement}
    return null;
  }
  function covered(h,r){
    var a=document.createRange(),b=document.createRange();
    a.setStart(h,0);a.setEnd(r.startContainer,r.startOffset);
    b.setStart(r.endContainer,r.endOffset);b.setEnd(h,h.childNodes.length);
    return a.toString()===''&&b.toString()==='';
  }
  function unwrap(el){var p=el.parentNode;if(!p)return;while(el.firstChild)p.insertBefore(el.firstChild,el);p.removeChild(el)}
  function strip(x,pr,keep){
    var rm=[],i,n;
    for(i=0;i<x.classList.length;i++){n=x.classList[i];if(pr(n)||(!keep&&pr===pP&&MOD.test(n)))rm.push(n)}
    rm.forEach(function(c){x.classList.remove(c)});
    if(!keep&&!x.classList.length&&!x.getAttribute('style')){unwrap(x);return true}
    return false;
  }
  function splitHost(host,r,tokens){
    var rb=document.createRange(),ra=document.createRange();
    rb.setStart(host,0);rb.setEnd(r.startContainer,r.startOffset);
    ra.setStart(r.endContainer,r.endOffset);ra.setEnd(host,host.childNodes.length);
    var fb=rb.cloneContents(),fm=r.cloneContents(),fa=ra.cloneContents();
    var cn=host.className,par=host.parentNode,ref=host.nextSibling;
    var mk=function(f,cl){var s=document.createElement('span');s.className=cl;s.appendChild(f);return s};
    var mid=mk(fm,tokens.join(' ')),parts=[];
    par.removeChild(host);
    if(fb.textContent)parts.push(mk(fb,cn));
    parts.push(mid);
    if(fa.textContent)parts.push(mk(fa,cn));
    parts.forEach(function(p){par.insertBefore(p,ref)});
    return mid;
  }
  function pick(sp){var s=getSelection(),r=document.createRange();r.selectNodeContents(sp);s.removeAllRanges();s.addRange(r)}
  function sync(){try{syncFocusedBlockFromDOM()}catch(e){}}

  /* aplica um efeito: TROCA se já existir da mesma família (nada de empilhar) */
  function apply(fam,tokens){
    var s=getSel();if(!s){toast(NEED);return}
    var r=s.getRangeAt(0),ed=edOf(r.commonAncestorContainer);
    if(!ed){toast('Selecione o texto dentro de um único bloco');return}
    var pr=fam==='p'?pP:pE,host=hostOf(r,pr,ed),sp;
    if(host){
      if(covered(host,r)){sp=host;strip(sp,pr,true);tokens.forEach(function(t){sp.classList.add(t)})}
      else sp=splitHost(host,r,tokens);
    }else{
      sp=document.createElement('span');sp.className=tokens.join(' ');
      try{r.surroundContents(sp)}catch(e){sp.appendChild(r.extractContents());r.insertNode(sp)}
      [].slice.call(sp.querySelectorAll('span')).forEach(function(x){if(has(x,pr))strip(x,pr)});
    }
    pick(sp);sync();mark();
  }
  function clearFx(kind){
    var s=getSel();if(!s){toast(NEED);return}
    var r=s.getRangeAt(0),ed=edOf(r.commonAncestorContainer);
    if(!ed){toast('Selecione o texto dentro de um único bloco');return}
    var prs=kind==='p'?[pP]:[pE],n=0;
    [].slice.call(ed.querySelectorAll('span')).forEach(function(x){
      if(!r.intersectsNode(x))return;
      prs.forEach(function(pr){if(has(x,pr)){strip(x,pr);n++}});
    });
    sync();mark();
    toast(n?(kind==='p'?'Partículas removidas':'Efeitos removidos'):'Nada para remover na seleção');
  }

  /* ---- ajustes ---- */
  function setCfg(k,v){
    var c=cfg();c[k]=v;
    var s=getSel(),n=0;
    if(s){
      var r=s.getRangeAt(0),ed=edOf(r.commonAncestorContainer);
      if(ed)[].slice.call(ed.querySelectorAll('span')).forEach(function(x){
        if(!has(x,pP)||!r.intersectsNode(x))return;
        n++;
        if(k==='t'){x.classList.remove('wxph','wxpc');if(v==='hover')x.classList.add('wxph');if(v==='click')x.classList.add('wxpc')}
        else if(k==='k'){[].slice.call(x.classList).forEach(function(n){if(/^wxpk-\d+$/.test(n))x.classList.remove(n)});if(v)x.classList.add('wxpk-'+v)}
        else{x.classList.remove('wxp'+k+'-1','wxp'+k+'-2','wxp'+k+'-3');if(v!==2)x.classList.add('wxp'+k+'-'+v)}
      });
      if(n)sync();
    }
    try{if(window.scheduleSave)scheduleSave()}catch(e){}
    mark();
    toast(n?'Ajuste aplicado':'Ajuste guardado para as próximas partículas');
  }

  /* ---- marca o que está ativo na seleção ---- */
  var tm=0;
  function mark(){
    var pop=$('rb2-pop');if(!pop||!pop.getClientRects().length)return;
    var s=getSelection(),act=Object.create(null),host=null;
    if(s&&s.rangeCount){
      var n=s.anchorNode;n=n&&n.nodeType===3?n.parentNode:n;
      var ed=edOf(n);
      while(n&&ed&&n!==ed){
        if(n.classList){for(var i=0;i<n.classList.length;i++)act[n.classList[i]]=1;if(!host&&has(n,pP))host=n}
        n=n.parentNode;
      }
    }
    var c=cfg();
    if(host){
      var m;
      c.d=(m=/wxpd-(\d)/.exec(host.className))?+m[1]:2;
      c.s=(m=/wxps-(\d)/.exec(host.className))?+m[1]:2;
      c.z=(m=/wxpz-(\d)/.exec(host.className))?+m[1]:2;
      c.t=host.classList.contains('wxph')?'hover':host.classList.contains('wxpc')?'click':'always';
      c.k=(m=/wxpk-(\d+)/.exec(host.className))?+m[1]:0;
    }
    [].forEach.call(pop.querySelectorAll('.wx-t[data-tok]'),function(b){
      b.classList.toggle('on',b.dataset.tok.split(' ').every(function(t){return act[t]}));
    });
    [].forEach.call(pop.querySelectorAll('.wx-sb[data-sk]'),function(b){
      b.classList.toggle('on',String(c[b.dataset.sk])===b.dataset.sv);
    });
  }
  document.addEventListener('selectionchange',function(){clearTimeout(tm);tm=setTimeout(mark,90)});

  /* ---- HTML dos painéis ---- */
  function tile(fam,tok,name,prev,extra){
    return '<button type="button" class="tl-chip rb2-c wx-t" data-fam="'+fam+'" data-tok="'+E(tok)+'" data-n="'+E(name)+'" title="'+E(name)+'" onclick="wxFx.go(\''+fam+'\',\''+tok+'\')">'
      +'<span class="wx-pv"'+(extra||'')+'>'+prev+'</span><span class="wx-tn">'+E(name)+'</span></button>';
  }
  function tileP(k){
    var d=P[k],c=(d[1]||'').split('|')[0];if(c==='multi')c='#f472b6';
    return tile('p','wxp-'+k,d[3],d[0].split('|')[0],c?' style="color:'+c+'"':'');
  }
  function tileE(it){
    return tile('e',it[0],it[1],it[2]===0?'Aa':'<span class="'+it[0]+'">Aa</span>');
  }
  function seg(lbl,k,opts){
    var c=cfg();
    return '<div class="wx-f"><span class="wx-bl">'+lbl+'</span><span class="wx-seg">'+opts.map(function(o){
      var v=typeof o[0]==='number'?o[0]:"'"+o[0]+"'";
      return '<button type="button" class="wx-sb'+(String(c[k])===String(o[0])?' on':'')+'" data-sk="'+k+'" data-sv="'+o[0]+'" title="'+E(o[2]||o[1])+'" onclick="wxFx.set(\''+k+'\','+v+')">'+o[1]+'</button>';
    }).join('')+'</span></div>';
  }
  function pills(list,clearKind,clearLabel){
    return '<div class="wx-bar wx-jump">'+list.map(function(x){
      return '<button type="button" class="wx-pill" onclick="wxFx.jump(\''+x[0]+'\')">'+E(x[1])+'</button>';
    }).join('')+'<button type="button" class="wx-pill wx-danger" onclick="wxFx.clear(\''+clearKind+'\')">✕ '+clearLabel+'</button></div>';
  }

  /* partículas */
  var PCATS=[],PBY={};
  Object.keys(P).forEach(function(k){var c=P[k][4];if(!PBY[c]){PBY[c]=[];PCATS.push(c)}PBY[c].push(k)});
  function partHTML(){
    var h='<div class="tl-h">Ajustes</div>'
      +'<div class="wx-bar">'
      +seg('Intensidade','d',[[1,'Leve'],[2,'Média'],[3,'Intensa']])
      +seg('Velocidade','s',[[1,'Lenta'],[2,'Normal'],[3,'Rápida']])
      +seg('Tamanho','z',[[1,'P','Pequeno'],[2,'M','Médio'],[3,'G','Grande']])
      +seg('Soltar','t',[['always','Sempre','Soltar o tempo todo'],['hover','Mouse','Só ao passar o mouse'],['click','Clique','Explodir ao clicar']])
      +seg('Cor','k',[[0,'Auto','Cor original de cada partícula'],[1,'<i class="wx-dot" style="background:#f87171"></i>','Vermelho'],[2,'<i class="wx-dot" style="background:#fb923c"></i>','Laranja'],[3,'<i class="wx-dot" style="background:#fbbf24"></i>','Amarelo'],[4,'<i class="wx-dot" style="background:#4ade80"></i>','Verde'],[5,'<i class="wx-dot" style="background:#22d3ee"></i>','Ciano'],[6,'<i class="wx-dot" style="background:#60a5fa"></i>','Azul'],[7,'<i class="wx-dot" style="background:#a78bfa"></i>','Roxo'],[8,'<i class="wx-dot" style="background:#f472b6"></i>','Rosa'],[9,'<i class="wx-dot" style="background:#ffffff"></i>','Branco'],[10,'<i class="wx-dot" style="background:conic-gradient(#f87171,#fbbf24,#4ade80,#60a5fa,#c084fc,#f87171)"></i>','Colorido']])
      +'</div>'
      +pills(PCATS.map(function(c,i){return['wx-sp'+i,c]}),'p','Remover partículas');
    PCATS.forEach(function(c,i){
      h+='<div class="tl-h" id="wx-sp'+i+'">'+E(c)+'</div><div class="wx-grid">'+PBY[c].map(tileP).join('')+'</div>';
    });
    setTimeout(mark,80);
    return h;
  }

  /* efeitos de texto — [classes, nome, 0 = sem prévia animada] */
  var MOV=[['fx-pulse','Pulsar'],['fx-bounce','Quicar'],['fx-shake','Tremer'],['fx-float','Flutuar'],['fx-blink','Piscar',0],['fx-shimmer','Luz correndo']];
  var AN=[['an-float','Levitar'],['an-shake','Sacudir'],['an-bounce','Pular'],['an-swing','Balançar'],['an-heart','Batida'],['an-jelly','Gelatina'],['an-blink','Pisca-pisca',0],['an-breathe','Respirar'],['an-flicker','Neon falhando'],['an-hue','Cores girando'],['an-flow','Gradiente vivo'],['an-glowp','Brilho pulsante'],['an-sweep','Reflexo']];
  var WXM=window.WXM_LIST=[['wxm-flip','Virar'],['wxm-pend','Pêndulo'],['wxm-zig','Ziguezague'],['wxm-hop','Saltitar'],['wxm-wob','Bambolear'],['wxm-slide','Deslizar'],['wxm-rise','Foguete'],['wxm-spin2','Rodar'],['wxm-pop','Estourar'],['wxm-stretch','Esticar'],['wxm-orbit','Órbita'],['wxm-flash','Strobo'],['wxm-hue','Arco-íris vivo'],['wxm-sw3d','Giro vertical'],['wxm-glide','Planar'],['wxm-track','Respirar letras'],['wxm-bob','Balanço do mar'],['wxm-tilt','Inclinar']];
  var FXS=[
    ['Movimento',MOV],
    ['Mais movimento',AN.concat([['wxe-wave','Onda'],['wxe-spin','Giro 3D'],['wxe-rubber','Elástico'],['wxe-tada','Tada'],['wxe-zoom','Zoom'],['wxe-drift','Deriva'],['wxe-liquid','Líquido'],['wxe-fade','Desvanecer']])],
    ['Luz e neon',[['wxe-neon wxn-cyan','Neon ciano'],['wxe-neon wxn-pink','Neon rosa'],['wxe-neon wxn-green','Neon verde'],['wxe-neon wxn-orange','Neon laranja'],['wxe-neon wxn-violet','Neon violeta'],['wxe-neon wxn-yellow','Neon amarelo'],['wxe-fire','Fogo'],['wxe-ice','Gelo'],['wxe-aura','Aura'],['wxe-twinkle','Cintilar'],['wxe-electric','Elétrico'],['wxe-shimmer','Brilho metálico']]],
    ['Digital',[['wxe-glitch','Glitch'],['wxe-vhs','VHS'],['wxe-holo','Holograma']]],
    ['Revelar',[['wxe-type','Digitando'],['wxe-hl','Marca-texto'],['wxe-ul','Sublinhado'],['wxe-outline','Contorno vivo']]],
    ['Movimento extra',WXM],
    ['Sem animação',[['wxe-retro','Retrô 80s'],['wxe-neonline','Contorno neon'],['wxe-press','Gravado'],['wxe-halo','Halo']]]
  ];
  try{(window.WXE14||[]).forEach(function(g){FXS.push(g)})}catch(e){}
  function animHTML(){
    var h='<div class="tl-h">Atalhos</div>'
      +pills(FXS.map(function(g,i){return['wx-se'+i,g[0]]}),'e','Remover efeito');
    FXS.forEach(function(g,i){
      h+='<div class="tl-h" id="wx-se'+i+'">'+E(g[0])+'</div><div class="wx-grid">'+g[1].map(tileE).join('')+'</div>';
    });
    setTimeout(mark,80);
    return h;
  }

  /* ---- liga os painéis ao menu (mesmas categorias: "Animações" e "Partículas") ---- */
  function hook(k,fn,keepGroups){
    var c=TL.find(function(x){return x.k===k});
    if(!c)return;
    c.x=[fn];
    if(!keepGroups)c.g=null;
  }
  hook('Partículas',partHTML,false);
  hook('Animações',animHTML,false);  /* o grupo "Movimento" original agora vive dentro do painel, com nomes */

  /* ---- itens antigos de partícula (empilhavam efeitos) saem do registro: o painel novo os substitui ---- */
  try{if(window.TLI)for(var ti=TLI.length-1;ti>=0;ti--)if(TLI[ti].k==='Partículas')TLI.splice(ti,1)}catch(e){}

  /* ---- busca global do menu encontra efeitos e partículas ---- */
  var ALL=[];
  Object.keys(P).forEach(function(k){ALL.push([nz(P[k][3]+' particula '+P[k][4]),tileP(k)])});
  FXS.forEach(function(g){g[1].forEach(function(it){ALL.push([nz(it[1]+' efeito animacao'),tileE(it)])})});
  (window.TLS=window.TLS||[]).push(function(q){
    q=nz(q);if(!q)return '';
    return ALL.filter(function(a){return a[0].indexOf(q)>-1}).map(function(a){return a[1]}).join('');
  });

  /* ---- API pública usada pelos botões ---- */
  window.wxFx={
    go:function(fam,tok){
      if(fam==='p'){
        var c=cfg(),t=[ 'wxp',tok ];
        if(c.d!==2)t.push('wxpd-'+c.d);
        if(c.s!==2)t.push('wxps-'+c.s);
        if(c.z!==2)t.push('wxpz-'+c.z);
        if(c.t==='hover')t.push('wxph');
        if(c.t==='click')t.push('wxpc');
        if(c.k)t.push('wxpk-'+c.k);
        apply('p',t);
      }else apply('e',tok.split(' '));
    },
    set:setCfg,
    clear:clearFx,
    jump:function(id){var h=$(id);if(h&&h.scrollIntoView)h.scrollIntoView({block:'start',behavior:'smooth'})},
    mark:mark
  };

  /* ---- o HTML baixado leva o gerador de partículas junto ---- */
  var _nh=window.nsHtml;
  if(typeof _nh==='function'){
    window.nsHtml=function(){
      var h=_nh.apply(this,arguments);
      var bi=h.indexOf('<body');
      if(bi<0||h.indexOf('wxp-',bi)<0)return h;
      var js='<scr'+'ipt id="wx-pr">('+wxRuntime.toString()+')();</scr'+'ipt>';
      var i=h.lastIndexOf('</body>');
      return i<0?h+js:h.slice(0,i)+js+h.slice(i);
    };
  }
})();


;// --- NEXT PATCH ---

(function(){
'use strict';
var $=function(i){return document.getElementById(i)};
/* ---------- 1) ferramentas: mantém a seleção ao clicar nos menus ---------- */
var LRg=null,POPS='#tl-dock,#rb2-pop,#selection-toolbar,#fp-pop,#cl-pop,#rb-pop,#toolbar-color-menu,#fb-pop,#dd-pop';
document.addEventListener('selectionchange',function(){var s=getSelection();if(s&&s.rangeCount&&!s.isCollapsed){var n=s.anchorNode;n=n&&(n.nodeType===1?n:n.parentElement);if(n&&n.closest&&n.closest('.notion-editable'))LRg=s.getRangeAt(0).cloneRange()}});
document.addEventListener('mousedown',function(e){var t=e.target;if(t.closest&&t.closest(POPS)&&t.closest('button,[onclick],.tl-chip')&&!t.closest('input,select,textarea'))e.preventDefault()},true);
document.addEventListener('click',function(e){var t=e.target;if(!t.closest||!t.closest(POPS)||!LRg)return;var s=getSelection();if(!s||!s.rangeCount||s.isCollapsed){try{s.removeAllRanges();s.addRange(LRg)}catch(x){}}},true);
/* ---------- 2) configurações (liga/desliga) ---------- */
var D={pOn:1,glow:1,cap:1,auto:1,aOn:1,spd:1,fix:0,wc:0,lite:1,force:1},wcEl=null,wct=0;
function S(){try{var s=AppState.wxSet||(AppState.wxSet={});for(var k in D)if(s[k]===undefined)s[k]=D[k];return s}catch(e){return D}}
function wc(){var s=S();if(!s.wc){if(wcEl){wcEl.remove();wcEl=null}return}
 if(!wcEl){wcEl=document.createElement('div');wcEl.style.cssText='position:fixed;left:12px;bottom:12px;z-index:60;padding:4px 10px;border-radius:999px;font-size:11px;background:var(--bg-popup,#111);color:var(--text-muted,#999);border:1px solid var(--border-strong,#333);pointer-events:none';document.body.appendChild(wcEl)}
 var t=[].map.call(document.querySelectorAll('.notion-editable'),function(e){return e.textContent}).join(' ').trim();wcEl.textContent=(t?t.split(/\s+/).length:0)+' palavras · '+t.length+' caracteres'}
function applyS(){var s=S(),q=window.__wxq||(window.__wxq={});q.on=+s.pOn;q.glow=+s.glow;q.mul=+s.cap;q.auto=+s.auto;
 document.body.classList.toggle('wx-noanim',!s.aOn);document.documentElement.style.setProperty('--wxm-k',s.spd);window.__wxFix=!!s.fix;q.force=+s.force;document.body.classList.toggle('wx-lite',!!s.lite);document.body.classList.toggle('wx-force-anim',!!s.force);wc()}
document.addEventListener('input',function(){clearTimeout(wct);wct=setTimeout(wc,300)},true);
window.wxSet=function(k,v){S()[k]=v;applyS();try{scheduleSave()}catch(e){}};
function row(k,l,d,o){var v=S()[k];return '<div class="ic-row" style="justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid var(--border-subtle,#2223)"><div><div class="font-medium">'+l+'</div><div class="n-text-muted text-[10.5px]">'+d+'</div></div>'+(o?'<select class="hm-b" onchange="wxSet(\''+k+'\',+this.value)">'+o.map(function(x){return '<option value="'+x[0]+'"'+(+v===x[0]?' selected':'')+'>'+x[1]+'</option>'}).join('')+'</select>':'<input type="checkbox" '+(v?'checked':'')+' onchange="wxSet(\''+k+'\',this.checked?1:0)" style="width:18px;height:18px">')+'</div>'}
window.openWxSettings=function(){openCustomModal('<div class="p-4 text-xs space-y-1"><div class="flex items-center justify-between pb-2"><h3 class="font-semibold text-sm">Configurações do editor</h3><button onclick="closeAllModals()" class="hm-b">×</button></div>'
 +row('pOn','Partículas','Liga/desliga todas as partículas do texto')
 +row('glow','Brilho nas partículas','Desative para deixar ainda mais leve')
 +row('cap','Quantidade máxima','Limite de partículas na tela',[[.5,'Baixa'],[1,'Normal'],[1.5,'Alta']])
 +row('auto','Qualidade automática','Reduz partículas sozinho se o aparelho engasgar')
 +row('aOn','Animações de texto','Liga/desliga todos os movimentos do texto')
 +row('spd','Velocidade do movimento','Para as animações “Movimento extra”',[[2,'Lenta'],[1,'Normal'],[.5,'Rápida']])
 +row('fix','Menus fixos','Menus não saem do lugar sozinhos')
 +row('lite','Modo desempenho','Remove desfoques pesados dos menus (mais fluidez)')
 +row('force','Ignorar “reduzir movimento”','Mantém animações e partículas mesmo com o sistema em modo economia')
 +row('wc','Contador de palavras','Mostra palavras e caracteres no canto')
 +'</div>','30rem')};
/* ---------- 3) designer de efeitos: partículas + movimento em tempo real ---------- */
var DZ={p:'spark',d:2,s:2,z:2,m:'',k:0},_fx=window.openFxStudio;
function sel(id,l,list,cur){return '<label class="ic-row"><span class="ic-lbl" style="width:68px">'+l+'</span><select id="'+id+'" class="hm-b" style="min-width:0;flex:1">'+list.map(function(o){return '<option value="'+o[0]+'"'+(String(o[0])===String(cur)?' selected':'')+'>'+o[1]+'</option>'}).join('')+'</select></label>'}
function dzSet(){var pv=$('fx-prev');if(!pv)return;pv.className='';pv.style.display='inline-block';
 if(DZ.p){pv.classList.add('wxp','wxp-'+DZ.p);if(DZ.d!==2)pv.classList.add('wxpd-'+DZ.d);if(DZ.s!==2)pv.classList.add('wxps-'+DZ.s);if(DZ.z!==2)pv.classList.add('wxpz-'+DZ.z);if(DZ.k)pv.classList.add('wxpk-'+DZ.k)}
 if(DZ.m)DZ.m.split(' ').forEach(function(c){pv.classList.add(c)});
 if(window.WXP&&WXP.rescan)WXP.rescan()}
window.dzSet=function(k,v){DZ[k]=(k==='p'||k==='m')?v:+v;dzSet()};
window.dzAll=function(){restoreRange();var s=getSelection();if(!s||s.isCollapsed)return showToast('Selecione um trecho de texto primeiro');
 try{fxApply()}catch(e){}
 try{var c=AppState.wxpCfg||(AppState.wxpCfg={});c.d=DZ.d;c.s=DZ.s;c.z=DZ.z;c.k=DZ.k;c.t='always';if(DZ.p)wxFx.go('p','wxp-'+DZ.p);if(DZ.m)wxFx.go('e',DZ.m)}catch(e){}};
function dz(){var pv=$('fx-prev');if(!pv||!window.WXP||$('dz-x'))return;var P=WXP.defs,W=window.WXM_LIST||[],
 pl=[['','Nenhuma']].concat(Object.keys(P).map(function(k){return [k,P[k][0].split('|')[0]+' '+P[k][3]]})),
 ml=[['','Sem movimento'],['an-float','Levitar'],['an-shake','Sacudir'],['an-bounce','Pular'],['an-swing','Balançar'],['an-heart','Batida'],['an-jelly','Gelatina'],['an-breathe','Respirar'],['wxe-wave','Onda'],['wxe-spin','Giro 3D'],['wxe-rubber','Elástico'],['wxe-tada','Tada']].concat(W.map(function(w){return [w[0],w[1]]})),
 n3=function(a){return [[1,a[0]],[2,a[1]],[3,a[2]]]};
 pv.parentNode.insertAdjacentHTML('afterend','<div id="dz-x" class="space-y-1.5"><div class="hm-h">Partículas e movimento (ao vivo)</div><div class="grid grid-cols-2 gap-x-4 gap-y-1.5">'
  +sel('dz-p','Partícula',pl,DZ.p).replace('<select ','<select onchange="dzSet(\'p\',this.value)" ')
  +sel('dz-m','Movimento',ml,DZ.m).replace('<select ','<select onchange="dzSet(\'m\',this.value)" ')
  +sel('dz-d','Intensidade',n3(['Leve','Média','Intensa']),DZ.d).replace('<select ','<select onchange="dzSet(\'d\',this.value)" ')
  +sel('dz-s','Velocidade',n3(['Lenta','Normal','Rápida']),DZ.s).replace('<select ','<select onchange="dzSet(\'s\',this.value)" ')
  +sel('dz-z','Tamanho',n3(['Pequeno','Médio','Grande']),DZ.z).replace('<select ','<select onchange="dzSet(\'z\',this.value)" ')
  +sel('dz-k','Cor',[[0,'Automática'],[1,'Vermelho'],[2,'Laranja'],[3,'Amarelo'],[4,'Verde'],[5,'Ciano'],[6,'Azul'],[7,'Roxo'],[8,'Rosa'],[9,'Branco'],[10,'Colorido']],DZ.k).replace('<select ','<select onchange="dzSet(\'k\',this.value)" ')
  +'</div><div class="flex gap-1.5 pt-1"><button onclick="dzAll()" class="hm-b hm-p">Aplicar tudo à seleção</button><button onclick="openWxSettings()" class="hm-b">⚙ Configurações</button></div></div>');
 dzSet()}
window.openFxStudio=function(){_fx.apply(this,arguments);try{dz()}catch(e){}};
/* ---------- 4) atalhos de acesso às configurações ---------- */
var st=$('selection-toolbar'),mb=st&&st.querySelector('[title="Mais ferramentas"]');
if(mb&&!$('wx-cfg-btn'))mb.insertAdjacentHTML('afterend','<button id="wx-cfg-btn" onmousedown="event.preventDefault();openWxSettings()" title="Configurações do editor" class="px-2 py-0.5 rounded n-hover"><i data-lucide="settings-2" class="w-3 h-3"></i></button>');
document.addEventListener('keydown',function(e){if((e.ctrlKey||e.metaKey)&&e.shiftKey&&(e.key==='K'||e.key==='k')){e.preventDefault();openWxSettings()}});
try{lucide.createIcons()}catch(e){}
applyS();setTimeout(applyS,700);setTimeout(applyS,2500);setTimeout(applyS,6000);
function topBtn(){var ob=$('tl-open-btn');if(!ob||$('wx-cfg-top'))return;var b=ob.cloneNode(false);b.id='wx-cfg-top';b.title='Configurações do editor (Ctrl+Shift+K)';b.removeAttribute('data-tl');b.setAttribute('onclick','openWxSettings()');b.innerHTML='<i data-lucide="settings-2" class="w-4 h-4"></i>';ob.after(b);try{lucide.createIcons()}catch(e){}}
topBtn();setInterval(topBtn,1500);
function flush(){try{StorageEngine.saveState(AppState)}catch(e){}}
addEventListener('pagehide',flush);document.addEventListener('visibilitychange',function(){if(document.hidden)flush()});
setTimeout(function(){try{showToast('✓ WorxStudios v14 · partículas corrigidas, +170 partículas, novos estilos, temas e ferramentas')}catch(e){}},900);
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
var D=document,PJ=null;
function mp(e){return e&&e.closest&&e.closest('.mp')}
function el(m){return m.querySelector('.mp-el')}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function fmt(t){if(!isFinite(t))return '0:00';t=Math.floor(t);var h=t/3600|0,m=(t%3600)/60|0,s=t%60;return(h?h+':'+(m<10?'0':''):'')+m+':'+(s<10?'0':'')+s}
function ui(m){var e=el(m);if(!e)return;var d=e.duration,b=e.buffered;
 m.classList.toggle('playing',!e.paused&&!e.ended);m.classList.toggle('muted',e.muted||e.volume===0);
 m.style.setProperty('--p',d?e.currentTime/d:0);m.style.setProperty('--b',d&&b.length?b.end(b.length-1)/d:0);m.style.setProperty('--v',e.muted?0:e.volume);
 var c=m.querySelector('[data-r=cur]'),t=m.querySelector('[data-r=dur]');if(c)c.textContent=fmt(e.currentTime);if(t&&d)t.textContent=fmt(d)}
['timeupdate','loadedmetadata','durationchange','play','pause','ended','volumechange','progress','seeking','ratechange'].forEach(function(n){D.addEventListener(n,function(e){var t=e.target;if(t.classList&&t.classList.contains('mp-el')){var m=mp(t);if(m)ui(m)}},true)});
D.addEventListener('play',function(e){var t=e.target;if(!t.classList||!t.classList.contains('mp-el'))return;D.querySelectorAll('.mp-el').forEach(function(o){if(o!==t&&!o.paused)o.pause()})},true);
function toggle(e){if(e.paused||e.ended){var p=e.play();if(p&&p.catch)p.catch(function(){})}else e.pause()}
function fs(m){if(D.fullscreenElement)D.exitFullscreen();else{var f=m.requestFullscreen||m.webkitRequestFullscreen;if(f)f.call(m)}}
function seek(m,x){var b=m.querySelector('[data-a=seek]'),e=el(m),r=b.getBoundingClientRect();if(e.duration){e.currentTime=Math.max(0,Math.min(1,(x-r.left)/r.width))*e.duration;ui(m)}}
function vol(m,x){var b=m.querySelector('.mp-vb'),e=el(m),r=b.getBoundingClientRect();e.muted=false;e.volume=Math.max(0,Math.min(1,(x-r.left)/(r.width||48)))}
var drag=null;
D.addEventListener('pointerdown',function(ev){var b=ev.target.closest&&ev.target.closest('.mp-bar'),m=mp(b);if(!m)return;drag={m:m,v:b.dataset.a==='vol'};try{b.setPointerCapture(ev.pointerId)}catch(x){}ev.preventDefault();(drag.v?vol:seek)(m,ev.clientX)});
D.addEventListener('pointermove',function(ev){if(drag)(drag.v?vol:seek)(drag.m,ev.clientX);var m=ev.target.closest&&ev.target.closest('.mp-v');if(!m)return;m.classList.remove('idle');clearTimeout(m._t);m._t=setTimeout(function(){var e=el(m);if(e&&!e.paused)m.classList.add('idle')},2200)});
D.addEventListener('pointerup',function(){drag=null});D.addEventListener('pointercancel',function(){drag=null});
D.addEventListener('click',function(ev){var t=ev.target,b=t.closest&&t.closest('[data-a]'),m=mp(t);
 if(m){var e=el(m);
  if(b&&mp(b)===m){var a=b.dataset.a;
   if(a==='play')toggle(e);else if(a==='mute')e.muted=!e.muted;
   else if(a==='spd'){var L=[1,1.25,1.5,2,.75],i=(L.indexOf(e.playbackRate)+1)%L.length;e.playbackRate=L[i];b.textContent=L[i]+'×'}
   else if(a==='pip'){if(D.pictureInPictureElement===e)D.exitPictureInPicture();else if(e.requestPictureInPicture)e.requestPictureInPicture().catch(function(){})}
   else if(a==='fs')fs(m)}
  else if(t===e&&m.dataset.mp==='v')toggle(e);
  return}
 var p=t.closest&&t.closest('.pv');if(p&&b&&b.closest('.pv')===p)pvAct(p,b.dataset.a)});
D.addEventListener('dblclick',function(ev){var m=mp(ev.target);if(m&&m.dataset.mp==='v'&&ev.target===el(m))fs(m)});
D.addEventListener('keydown',function(ev){var t=ev.target,m=mp(t),p=t.closest&&t.closest('.pv'),k=ev.key,h=true;
 if(m&&(t===m||t===el(m))){var e=el(m);
  if(k===' '||k==='k'||k==='K')toggle(e);else if(k==='ArrowRight')e.currentTime=Math.min(e.duration||1e9,e.currentTime+5);else if(k==='ArrowLeft')e.currentTime=Math.max(0,e.currentTime-5);
  else if(k==='ArrowUp')e.volume=Math.min(1,e.volume+.1);else if(k==='ArrowDown')e.volume=Math.max(0,e.volume-.1);else if(k==='m'||k==='M')e.muted=!e.muted;
  else if((k==='f'||k==='F')&&m.dataset.mp==='v')fs(m);else h=false}
 else if(p&&t===p){if(k==='ArrowRight'||k==='PageDown')pvAct(p,'pnext');else if(k==='ArrowLeft'||k==='PageUp')pvAct(p,'pprev');else if(k==='+')pvAct(p,'pzi');else if(k==='-')pvAct(p,'pzo');else h=false}
 else h=false;
 if(h){ev.preventDefault();ev.stopPropagation()}},true);
/* ---- PDF ---- */
function pj(){return PJ||(PJ=new Promise(function(ok,no){if(window.pdfjsLib)return ok(window.pdfjsLib);var s=D.createElement('script'),B='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';s.src=B+'pdf.min.js';s.onload=function(){try{pdfjsLib.GlobalWorkerOptions.workerSrc=B+'pdf.worker.min.js';ok(pdfjsLib)}catch(e){PJ=null;no(e)}};s.onerror=function(){PJ=null;no()};D.head.appendChild(s)}))}
function pvFall(p){p.querySelector('.pv-body').innerHTML='<iframe src="'+p.dataset.src+'#toolbar=0&navpanes=0&view=FitH" title="PDF"></iframe>';var b=p.querySelector('.pv-bar');if(b)b.style.display='none'}
function pvInit(p){Promise.all([pj(),Promise.resolve().then(function(){return fetch(p.dataset.src)}).then(function(r){return r.arrayBuffer()})]).then(function(a){return a[0].getDocument({data:a[1]}).promise}).then(function(d){p._d=d;p._n=1;p._z=1;pvDraw(p)}).catch(function(){pvFall(p)})}
function pvDraw(p){var d=p._d;if(!d)return;var n=p._n,body=p.querySelector('.pv-body');
 d.getPage(n).then(function(pg){var v0=pg.getViewport({scale:1}),sc=Math.max(160,body.clientWidth-16)/v0.width*p._z,v=pg.getViewport({scale:sc}),r=Math.min(2,window.devicePixelRatio||1),c=body.querySelector('canvas');
  if(!c){body.innerHTML='';c=D.createElement('canvas');body.appendChild(c)}
  c.width=v.width*r;c.height=v.height*r;c.style.width=v.width+'px';c.style.height=v.height+'px';
  if(p._r)try{p._r.cancel()}catch(e){}
  p._r=pg.render({canvasContext:c.getContext('2d'),viewport:v,transform:r!==1?[r,0,0,r,0,0]:null});p._r.promise.catch(function(){});
  var i=p.querySelector('.pv-in'),t=p.querySelector('.pv-pg i'),z=p.querySelector('.pv-z');if(i)i.value=n;if(t)t.textContent='/ '+d.numPages;if(z)z.textContent=Math.round(p._z*100)+'%';body.scrollTop=0})}
function pvAct(p,a){if(!p._d)return;var n=p._n;if(a==='pprev')n=Math.max(1,n-1);else if(a==='pnext')n=Math.min(p._d.numPages,n+1);else if(a==='pzi')p._z=Math.min(3,p._z+.25);else if(a==='pzo')p._z=Math.max(.5,p._z-.25);else if(a==='pfit')p._z=1;else return;p._n=n;pvDraw(p)}
D.addEventListener('change',function(ev){var i=ev.target,p=i.classList&&i.classList.contains('pv-in')&&i.closest('.pv');if(p&&p._d){p._n=Math.max(1,Math.min(p._d.numPages,parseInt(i.value,10)||1));pvDraw(p)}});
/* ---- texto / CSV ---- */
function tvInit(t){Promise.resolve().then(function(){return fetch(t.dataset.src)}).then(function(r){return r.text()}).then(function(x){var n=(t.dataset.n||'').toLowerCase(),cut=x.length>2e5,h;x=x.slice(0,2e5);
 if(/\.(csv|tsv)$/.test(n)){var l0=x.split('\n')[0],sp=/\.tsv$/.test(n)?'\t':(l0.split(';').length>l0.split(',').length?';':','),rs=x.split(/\r?\n/).filter(Boolean).slice(0,200).map(function(l){return l.split(sp)});
  h='<table class="tv-t">'+rs.map(function(r,i){var g=i?'td':'th';return '<tr>'+r.map(function(c){return '<'+g+'>'+esc(c.replace(/^"|"$/g,''))+'</'+g+'>'}).join('')+'</tr>'}).join('')+'</table>'}
 else h='<pre>'+esc(x)+'</pre>';t.innerHTML=h+(cut?'<div class="pv-load">Mostrando só o início do arquivo</div>':'')}).catch(function(){t.innerHTML='<div class="pv-load">Não foi possível abrir este arquivo aqui. Use o botão de baixar.</div>'})}
window.mpInit=function(){D.querySelectorAll('.pv').forEach(function(p){if(!p._i){p._i=1;pvInit(p)}});D.querySelectorAll('.tv').forEach(function(t){if(!t._i){t._i=1;tvInit(t)}});D.querySelectorAll('.mp').forEach(function(m){if(!m._i){m._i=1;ui(m)}})};
var _rb=window.renderBlocks;if(typeof _rb==='function')window.renderBlocks=function(){var r=_rb.apply(this,arguments);try{window.mpInit()}catch(e){}return r};
setTimeout(window.mpInit,300);setInterval(window.mpInit,900);
})();

;// --- NEXT PATCH ---

(function () {
  'use strict';
  var FALLBACK_KEY = 'worxstudios_v10_recovery_state';
  var statusDot = function () { return document.getElementById('db-status-dot'); };
  var statusText = function () { return document.getElementById('db-status-text'); };
  var setStatus = function (label, ok) {
    var d = statusDot(), t = statusText();
    if (d) d.className = 'w-1.5 h-1.5 rounded-full shrink-0 ' + (ok ? 'bg-emerald-500' : 'bg-amber-400');
    if (t) t.textContent = label;
  };

  function installStorageRecovery() {
    if (typeof StorageEngine === 'undefined' || StorageEngine.__v10Recovery) return;
    var originalLoad = StorageEngine.loadState.bind(StorageEngine);

    StorageEngine.loadState = async function () {
      try {
        var primary = await originalLoad();
        if (primary && primary.pages && Object.keys(primary.pages).length) return primary;
      } catch (err) { /* tenta o backup local */ }
      try {
        var raw = window.localStorage.getItem(FALLBACK_KEY);
        if (raw) {
          var backup = JSON.parse(raw);
          if (backup && backup.pages && typeof backup.pages === 'object') {
            setStatus('Backup local recuperado', true);
            return backup;
          }
        }
      } catch (err) { setStatus('Armazenamento indisponível', false); }
      return null;
    };

    StorageEngine.saveState = async function (state) {
      var serialized = null, localOk = false;
      try { serialized = JSON.stringify(state); } catch (err) {}
      try {
        if (serialized) {
          window.localStorage.setItem(FALLBACK_KEY, serialized);
          localOk = true;
        }
      } catch (err) { /* limite de espaço: IndexedDB ainda pode salvar */ }

      if (this.db) {
        try {
          await new Promise(function (resolve, reject) {
            var tx = StorageEngine.db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put({ id: 'root_state', data: state, updatedAt: Date.now() });
            tx.oncomplete = resolve;
            tx.onerror = function () { reject(tx.error || new Error('Falha no IndexedDB')); };
            tx.onabort = function () { reject(tx.error || new Error('Gravação cancelada')); };
          });
          setStatus(localOk ? 'IndexedDB • backup local' : 'IndexedDB • salvo', true);
          return true;
        } catch (err) { /* usa o backup local abaixo */ }
      }

      if (localOk) {
        setStatus('Backup local • modo compatível', true);
        return true;
      }
      setStatus('Falha ao salvar · exporte um backup', false);
      return false;
    };
    StorageEngine.__v10Recovery = true;
  }

  installStorageRecovery();

  function flushState() {
    try {
      if (typeof AppState !== 'undefined' && typeof StorageEngine !== 'undefined') StorageEngine.saveState(AppState);
    } catch (err) { /* não bloqueia o fechamento */ }
  }
  window.addEventListener('pagehide', flushState);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flushState();
  });
  window.addEventListener('error', function (event) {
    if (event && event.message && /QuotaExceededError|IndexedDB|database/i.test(event.message)) {
      setStatus('Verifique o armazenamento', false);
    }
  });
  window.WorxStudioVersion = '10.0';
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
var clone=function(v){return JSON.parse(JSON.stringify(v))};
var safeName=function(s){return String(s||'worxstudios').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'worxstudios'};
var countAssets=function(state){var n=0,bytes=0,seen=new Set();function walk(x){if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(walk);return}Object.keys(x).forEach(function(k){var v=x[k];if(typeof v==='string'&&/^data:(image|audio|video|application)\//i.test(v)){n++;bytes+=v.length;return}if(v&&typeof v==='object')walk(v)})}walk(state);return{items:n,approxBytes:bytes}};
var pack=function(){var state=clone(AppState),assets=countAssets(state);return{format:'WORXSTUDIOS_PROJECT',formatVersion:2,app:'WorxStudios',appVersion:'11.0',exportedAt:new Date().toISOString(),description:'Projeto completo com workspaces, páginas, blocos, formatação, mídias, desenhos, plugins, preferências, efeitos e configurações de partículas.',manifest:{workspaces:(state.workspaces||[]).length,folders:(state.folders||[]).length,pages:Object.keys(state.pages||{}).length,assets:assets.items,embeddedAssetCharacters:assets.approxBytes,includesParticleSettings:!!(state.wxpCfg||state.wxSet)},appState:state}};
window.exportWorkspaceJSON=function(){var menu=$('workspace-menu');if(menu)menu.classList.add('hidden');var p=pack();downloadFile('WorxStudios-Projeto-Completo-'+new Date().toISOString().slice(0,10)+'.worx',JSON.stringify(p), 'application/vnd.worxstudios.project+json');showToast('Projeto completo exportado · '+p.manifest.pages+' páginas · '+p.manifest.assets+' mídias incorporadas')};
window.importWorkspaceJSON=function(e){var f=e.target.files&&e.target.files[0];if(!f)return;if(f.size>250*1024*1024){showToast('Arquivo muito grande (limite: 250 MB)');e.target.value='';return}var r=new FileReader();r.onerror=function(){showToast('Não foi possível ler o arquivo');e.target.value=''};r.onload=function(){try{var raw=JSON.parse(r.result);if(raw&&raw.format==='WORXSTUDIOS_PAGE'&&raw.page){var page=clone(raw.page);if(!confirm('Importar a página “'+(page.title||'Sem título')+'” para o workspace atual?')){e.target.value='';return}page.id=uid();page.workspaceId=AppState.activeWorkspaceId;page.folderId=null;page.parentId=null;page.createdAt=Date.now();page.updatedAt=Date.now();AppState.pages[page.id]=page;AppState.activePageId=page.id;AppState.viewMode='page';if(raw.appearance){if(raw.appearance.wxpCfg)AppState.wxpCfg=raw.appearance.wxpCfg;if(raw.appearance.wxSet)AppState.wxSet=raw.appearance.wxSet}renderAll();scheduleSave();showToast('Página importada com blocos e mídias');e.target.value='';return}var incoming=raw&&raw.format==='WORXSTUDIOS_PROJECT'?raw.appState:raw;if(!incoming||!incoming.pages||typeof incoming.pages!=='object'||Array.isArray(incoming.pages))throw new Error('Estrutura de páginas inválida');if(raw.format==='WORXSTUDIOS_PROJECT'&&Number(raw.formatVersion)>2)throw new Error('Este projeto foi criado em uma versão mais nova do WorxStudios');var n=Object.keys(incoming.pages).length;if(!confirm('Restaurar este projeto?\n\n'+n+' páginas serão carregadas. O conteúdo atual será substituído. Recomenda-se exportar um backup antes.')){e.target.value='';return}var next=Object.assign({},AppState,clone(incoming));next.pages=clone(incoming.pages);next.workspaces=Array.isArray(incoming.workspaces)?incoming.workspaces:AppState.workspaces;next.folders=Array.isArray(incoming.folders)?incoming.folders:[];next.customPlugins=Array.isArray(incoming.customPlugins)?incoming.customPlugins:[];if(!next.workspaces.length)next.workspaces=[{id:'ws_default',name:'WorxStudios',icon:'N'}];if(!next.workspaces.some(function(w){return w.id===next.activeWorkspaceId}))next.activeWorkspaceId=next.workspaces[0].id;if(!next.pages[next.activePageId])next.activePageId=Object.keys(next.pages)[0]||null;if(!next.activePageId)throw new Error('O projeto não contém páginas');AppState=next;renderAll();try{applyTheme()}catch(x){}try{StorageEngine.saveState(AppState)}catch(x){}scheduleSave();showToast('Projeto restaurado · '+n+' páginas · configurações e partículas recuperadas')}catch(err){console.error(err);showToast('Falha na importação: '+(err.message||'arquivo inválido'))}finally{e.target.value=''}};r.readAsText(f)};
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function blockMarkdown(b){var t=stripHtml(b.text||b.title||''),out='';switch(b.type){case'h1':return'# '+t;case'h2':return'## '+t;case'h3':return'### '+t;case'quote':return'> '+t;case'callout':return'> **Nota:** '+t;case'bullet':return'- '+t;case'numbered':return'1. '+t;case'todo':return'- ['+(b.checked?'x':' ')+'] '+t;case'divider':return'---';case'code':return'```'+(b.language||'')+'\n'+(b.text||'')+'\n```';case'simpletable':var h=b.headers||[],rows=b.rows||[];return'| '+h.map(function(x){return stripHtml(x)}).join(' | ')+' |\n| '+h.map(function(){return'---'}).join(' | ')+' |\n'+rows.map(function(r){return'| '+r.map(function(x){return stripHtml(x)}).join(' | ')+' |'}).join('\n');case'spreadsheet':var rr=[];for(var y=1;y<=(b.rowsCount||0);y++){var row=[];for(var x=0;x<(b.colsCount||0);x++){var col=String.fromCharCode(65+x);row.push(String((b.cells||{})[col+y]||''))}rr.push('| '+row.join(' | ')+' |')}return'**'+(b.sheetTitle||'Planilha')+'**\n\n'+rr.join('\n');case'canvas':return b.dataUrl?'![Desenho do quadro]('+b.dataUrl+')':'[Quadro Canvas vazio]';case'media':return'**Mídia e anexos**\n'+(b.items||[]).map(function(i){return(i.kind==='image'?'!['+(i.name||'imagem')+']('+(i.src||'')+')':'['+(i.name||'arquivo')+']('+(i.src||'')+')')}).join('\n');case'codeStudio':case'code-studio':return'**'+(b.title||'Estúdio de código')+'**\n'+(b.files||[]).map(function(f){return'### '+f.name+'\n```'+(f.language||'')+'\n'+(f.content||'')+'\n```'}).join('\n\n');case'ndb':case'ndb_tasks':case'ndb_crm':case'database':return'**'+(b.dbTitle||b.title||'Banco de dados')+'**\n\n```json\n'+JSON.stringify({columns:b.columns,rows:b.rows,views:b.views,activeView:b.activeView},null,2)+'\n```';default:out=t||('['+(b.type||'bloco')+']');break}return out}
window.exportCurrentPage=function(format){var menu=$('page-more-menu');if(menu)menu.classList.add('hidden');var page=getCurrentPage();if(!page)return showToast('Nenhuma página aberta');var name=safeName(page.title);if(format==='html'){if(typeof nsDownloadHtml==='function')return nsDownloadHtml();}if(format==='json'){var payload={format:'WORXSTUDIOS_PAGE',formatVersion:1,exportedAt:new Date().toISOString(),page:clone(page),appearance:{theme:AppState.theme,accentColor:AppState.accentColor,wxpCfg:clone(AppState.wxpCfg||{}),wxSet:clone(AppState.wxSet||{})}};return downloadFile(name+'.worxpage',JSON.stringify(payload),'application/json')}if(format==='markdown'){var md='# '+(page.title||'Sem título')+'\n\n'+(page.blocks||[]).map(blockMarkdown).join('\n\n');return downloadFile(name+'.md',md,'text/markdown;charset=utf-8')}if(format==='txt'){var txt=(page.title||'Sem título')+'\n\n'+(page.blocks||[]).map(function(b){return stripHtml(b.text||b.title||'')||'['+(b.type||'bloco')+']'}).join('\n\n');return downloadFile(name+'.txt',txt,'text/plain;charset=utf-8')}if(format==='pdf'){var html=typeof nsHtml==='function'?nsHtml():('<!doctype html><meta charset="utf-8"><title>'+esc(page.title)+'</title>'+($('page-content-wrapper')||document.body).innerHTML);var w=window.open('','_blank');if(!w)return showToast('Permita pop-ups para gerar o PDF');w.document.open();w.document.write(html.replace('</head>','<style>@page{size:auto;margin:16mm}body{print-color-adjust:exact;-webkit-print-color-adjust:exact}</style></head>'));w.document.close();setTimeout(function(){try{w.focus();w.print()}catch(err){}},900);return}return showToast('Formato de exportação não reconhecido')};
window.openAdvancedExport=function(){var pg=getCurrentPage(),pages=Object.keys(AppState.pages||{}).length,assets=countAssets(AppState);openCustomModal('<div class="p-4 space-y-3 text-xs"><div class="flex items-center justify-between border-b n-border pb-2"><div><h3 class="font-bold text-base">Central de Exportação</h3><p class="n-text-muted mt-0.5">Preserve conteúdo, mídia, formatação e efeitos.</p></div><button onclick="closeAllModals()" class="n-text-muted">✕</button></div><div class="grid grid-cols-2 gap-2"><div class="p-3 rounded-xl border n-border n-bg-card"><b class="text-lg">'+pages+'</b><div class="n-text-muted">Páginas no projeto</div></div><div class="p-3 rounded-xl border n-border n-bg-card"><b class="text-lg">'+assets.items+'</b><div class="n-text-muted">Mídias incorporadas</div></div></div><div class="space-y-1.5"><button onclick="exportWorkspaceJSON();closeAllModals()" class="w-full p-3 rounded-xl n-accent-bg text-neutral-950 text-left font-bold">⬇ Projeto completo (.worx)<small class="block font-normal opacity-75">Todas as páginas, workspaces, edições, plugins, mídias e configurações de partículas.</small></button><button onclick="exportCurrentPage(\'html\');closeAllModals()" class="w-full p-3 rounded-xl border n-border n-bg-card text-left font-semibold">HTML fiel da página<small class="block font-normal n-text-muted">Layout, estilos, animações, efeitos e partículas no arquivo exportado.</small></button><button onclick="exportCurrentPage(\'pdf\');closeAllModals()" class="w-full p-3 rounded-xl border n-border n-bg-card text-left font-semibold">Imprimir / Salvar como PDF<small class="block font-normal n-text-muted">Abre a janela de impressão do navegador.</small></button><div class="grid grid-cols-2 gap-1.5"><button onclick="exportCurrentPage(\'markdown\');closeAllModals()" class="p-2.5 rounded-lg border n-border n-bg-card">Markdown (.md)</button><button onclick="exportCurrentPage(\'json\');closeAllModals()" class="p-2.5 rounded-lg border n-border n-bg-card">Página editável (.worxpage)</button><button onclick="exportCurrentPage(\'txt\');closeAllModals()" class="p-2.5 rounded-lg border n-border n-bg-card">Texto (.txt)</button><button onclick="exportWorkspaceJSON();closeAllModals()" class="p-2.5 rounded-lg border n-border n-bg-card">Backup completo</button></div></div><p class="text-[10px] n-text-muted">O arquivo .worx é o formato recomendado para backup e restauração integral. O HTML/PDF é voltado para visualização e compartilhamento.</p></div>');};
window.downloadFile=function(name,content,mime){var blob=content instanceof Blob?content:new Blob([content],{type:mime||'application/octet-stream'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url)},30000)};
// Replace the old short list with one obvious entry to the advanced export center.
var style=document.createElement('style');style.textContent='#wx-export-v11{}';document.head.appendChild(style);
var oldMenu=$('page-more-menu');if(oldMenu&&!oldMenu.querySelector('[data-wx-export-center]')){var btn=document.createElement('button');btn.setAttribute('data-wx-export-center','1');btn.className='w-full flex items-center gap-2 px-2 py-1.5 rounded-md n-hover text-left';btn.innerHTML='<span>⇧</span> Exportação avançada…';btn.onclick=function(){oldMenu.classList.add('hidden');openAdvancedExport()};oldMenu.appendChild(btn)}
var wsMenu=$('workspace-menu');if(wsMenu&&!wsMenu.querySelector('[data-wx-export-center]')){var b=document.createElement('button');b.setAttribute('data-wx-export-center','1');b.className='w-full flex items-center gap-2 px-2 py-1.5 rounded-lg n-hover text-left';b.innerHTML='<span>✦</span><span>Exportação avançada</span>';b.onclick=function(){wsMenu.classList.add('hidden');openAdvancedExport()};var divider=document.createElement('div');divider.className='border-t n-border my-1';wsMenu.appendChild(divider);wsMenu.appendChild(b)}
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
if(window.__wxExportCenterV13)return;
window.__wxExportCenterV13=true;
var $=function(id){return document.getElementById(id)};
var mode='view',allowInteractions=true;
function notify(msg){try{if(typeof window.showToast==='function')window.showToast(msg);else console.info('[WorxStudios]',msg)}catch(e){console.info(msg)}}
function current(){try{return typeof window.getCurrentPage==='function'?window.getCurrentPage():null}catch(e){return null}}
function slug(s){return String(s||'worxstudios').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,70)||'worxstudios'}
function saveBlob(name,content,type){var blob=new Blob([content],{type:type||'text/html;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url)},30000)}
function makeHtml(){
 if(typeof window.nsHtml!=='function')throw new Error('O exportador HTML original não está disponível.');
 var html=window.nsHtml();
 if(typeof html!=='string'||html.indexOf('</body>')<0)throw new Error('O HTML gerado pelo exportador original está incompleto.');
 var extra='';
 if(mode==='edit'){
  extra+='<style id="wx-edit-mode-style">.notion-editable[contenteditable="true"]{outline:1px dashed transparent;outline-offset:3px}.notion-editable[contenteditable="true"]:focus{outline-color:#60a5fa;background:rgba(96,165,250,.06)}#wx-editbar{position:sticky;top:8px;z-index:999999;margin:10px auto;padding:10px 14px;width:max-content;max-width:95%;border:1px solid #64748b;border-radius:12px;background:#111827;color:#fff;font:13px system-ui;box-shadow:0 8px 30px #0005}#wx-editbar button{margin-left:8px;padding:7px 11px;border-radius:7px;background:#2563eb;color:#fff;border:0;cursor:pointer}</style>';
  extra+='<div id="wx-editbar">Modo de edição de conteúdo <button id="wx-save-copy" type="button">Salvar cópia HTML</button></div>';
  extra+='<script>(function(){function init(){document.querySelectorAll(".notion-editable").forEach(function(n){n.setAttribute("contenteditable","true")});var b=document.getElementById("wx-save-copy");if(b)b.addEventListener("click",function(){var c=document.documentElement.cloneNode(true);var bar=c.querySelector("#wx-editbar");if(bar)bar.remove();c.querySelectorAll("[contenteditable]").forEach(function(n){n.removeAttribute("contenteditable")});var out="<!doctype html>\\n"+c.outerHTML;var blob=new Blob([out],{type:"text/html;charset=utf-8"}),u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download=(document.title||"pagina")+"-editada.html";a.click();setTimeout(function(){URL.revokeObjectURL(u)},20000)})}if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init()})();</scr'+'ipt>';
 }
 if(!allowInteractions){
  extra+='<style id="wx-readonly-controls">button,[role="button"],input,textarea,select{pointer-events:none!important;filter:grayscale(.15)}a{pointer-events:auto!important}</style>';
 }
 var at=html.toLowerCase().lastIndexOf('</body>');
 return html.slice(0,at)+extra+html.slice(at);
}
window.wxExportCenterV13={getOptions:function(){return{mode:mode,interactions:allowInteractions}},buildHtml:makeHtml};
window.nsDownloadHtml=function(){
 var p=current();if(!p){notify('Abra uma página para exportar.');return}
 try{var html=makeHtml();saveBlob(slug(p.title)+(mode==='edit'?'-editavel':'-visualizacao')+'.html',html);notify('HTML exportado com os estilos, efeitos e recursos preservados pelo exportador original.')}catch(e){console.error('[WorxStudios export]',e);notify('Falha ao exportar HTML: '+(e&&e.message?e.message:'erro inesperado'))}
};
window.openAdvancedExport=function(){
 var p=current(),pages=Object.keys((window.AppState&&AppState.pages)||{}).length,blocks=(p&&p.blocks||[]).length,assets=0;
 try{if(typeof window.countAssets==='function')assets=countAssets(AppState).items||0}catch(e){}
 var html='<div class="p-4 space-y-3 text-xs" style="max-height:78vh;overflow:auto">'+
 '<div class="flex items-start justify-between border-b n-border pb-3"><div><h3 class="font-bold text-base">Central de Exportação</h3><p class="n-text-muted mt-1">Exportação segura baseada no renderizador original do WorxStudios.</p></div><button onclick="closeAllModals()" class="n-text-muted text-lg" aria-label="Fechar">✕</button></div>'+
 '<div class="grid grid-cols-3 gap-2"><div class="p-2 rounded-lg border n-border n-bg-card"><b class="text-lg">'+pages+'</b><div class="n-text-muted">Páginas</div></div><div class="p-2 rounded-lg border n-border n-bg-card"><b class="text-lg">'+assets+'</b><div class="n-text-muted">Mídias</div></div><div class="p-2 rounded-lg border n-border n-bg-card"><b class="text-lg">'+blocks+'</b><div class="n-text-muted">Blocos atuais</div></div></div>'+
 '<section class="space-y-2"><div class="font-bold">1. Permissão do destinatário</div><label class="flex gap-2 items-start p-3 rounded-xl border n-border n-bg-card"><input type="radio" name="wx13-mode" value="view" checked onchange="wx13Mode(this.value)"><span><b>Somente visualizar</b><small class="block n-text-muted mt-1">Mantém o conteúdo protegido contra edição direta. As interações originais exportáveis continuam ativas.</small></span></label><label class="flex gap-2 items-start p-3 rounded-xl border n-border n-bg-card"><input type="radio" name="wx13-mode" value="edit" onchange="wx13Mode(this.value)"><span><b>Editar conteúdo no HTML</b><small class="block n-text-muted mt-1">Permite editar textos e salvar uma nova cópia HTML. Não transforma o arquivo em uma instalação completa do editor WorxStudios.</small></span></label></section>'+
 '<section class="space-y-2"><div class="font-bold">2. Interações</div><label class="flex gap-2 items-start p-2 rounded-lg border n-border n-bg-card"><input type="checkbox" checked onchange="wx13Interactions(this.checked)"><span><b>Permitir interações</b><small class="block n-text-muted">Desmarque para desativar botões e controles no HTML compartilhado. Links continuam acessíveis.</small></span></label></section>'+
 '<section class="space-y-2"><div class="font-bold">3. Exportar página atual</div><div class="grid grid-cols-2 gap-2"><button onclick="wx13Export(\'html\')" class="p-3 rounded-xl n-accent-bg text-neutral-950 text-left font-bold">HTML completo<small class="block font-normal opacity-75">Estilos, efeitos e partículas presentes na página</small></button><button onclick="wx13Export(\'pdf\')" class="p-3 rounded-xl border n-border n-bg-card text-left font-semibold">PDF / impressão<small class="block n-text-muted font-normal">Salvar como PDF pelo navegador</small></button><button onclick="wx13Export(\'json\')" class="p-3 rounded-xl border n-border n-bg-card text-left font-semibold">Página Worx<small class="block n-text-muted font-normal">.worxpage · reimportável</small></button><button onclick="wx13Export(\'markdown\')" class="p-3 rounded-xl border n-border n-bg-card text-left font-semibold">Markdown<small class="block n-text-muted font-normal">.md</small></button><button onclick="wx13Export(\'txt\')" class="p-3 rounded-xl border n-border n-bg-card text-left font-semibold">Texto simples<small class="block n-text-muted font-normal">.txt</small></button><button onclick="wx13Export(\'workspace\')" class="p-3 rounded-xl border n-border n-bg-card text-left font-semibold">Projeto completo<small class="block n-text-muted font-normal">.worx · backup de todo o app</small></button></div></section>'+
 '<section class="p-3 rounded-xl border n-border n-bg-card space-y-1"><b>Preservação e compatibilidade</b><p class="n-text-muted">O HTML usa o exportador original, que incorpora as folhas de estilo e preserva o DOM renderizado; o runtime original de partículas é mantido quando a página contém efeitos WXP. Para restauração completa, prefira .worx. O PDF é estático.</p></section></div>';
 if(typeof window.openCustomModal==='function')window.openCustomModal(html);else notify('A janela de exportação não está disponível nesta tela.');
};
window.wx13Mode=function(v){mode=v==='edit'?'edit':'view'};
window.wx13Interactions=function(v){allowInteractions=!!v};
window.wx13Export=function(f){
 try{
  if(f==='html'){window.nsDownloadHtml();window.closeAllModals&&closeAllModals();return}
  if(f==='workspace'){if(typeof window.exportWorkspaceJSON!=='function')throw new Error('Backup .worx indisponível');window.exportWorkspaceJSON();window.closeAllModals&&closeAllModals();return}
  if(typeof window.exportCurrentPage!=='function')throw new Error('Exportador da página indisponível');
  window.exportCurrentPage(f);
  if(f!=='pdf'&&window.closeAllModals)window.closeAllModals();
 }catch(e){console.error('[WorxStudios export]',e);notify('Não foi possível exportar: '+(e.message||'erro'))}
};
})();

;// --- NEXT PATCH ---

/* ===== v15: voz para texto, texto+, PWA, nova central ===== */
(()=>{'use strict';
const $=id=>document.getElementById(id),Q=s=>document.querySelector(s),toast=m=>{try{notify(m)}catch(e){}};
const tx=h=>{if(typeof h!=='string')return'';const d=document.createElement('div');d.innerHTML=h;return d.textContent||''};
const E=s=>typeof escapeHtml==='function'?escapeHtml(s):String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let lastEd=null,lastRange=null,rec=null,want=false;
const gl=()=>{try{return localStorage.getItem('wxVLang')||'pt-BR'}catch(e){return'pt-BR'}};
const EDS='.notion-editable[contenteditable="true"]';
document.addEventListener('selectionchange',()=>{const s=getSelection();if(!s.rangeCount)return;const n=s.anchorNode,el=n&&(n.nodeType===1?n:n.parentElement),ed=el&&el.closest&&el.closest(EDS);if(ed){lastEd=ed;lastRange=s.getRangeAt(0).cloneRange();stats()}});
document.addEventListener('input',()=>stats());
function focusEd(){if(!lastEd||!lastEd.isConnected){const id=typeof lastFocusedBlockId!=='undefined'?lastFocusedBlockId:null;lastEd=id?Q('.notion-editable[data-block-id="'+id+'"]'):null}
 if(!lastEd)return false;lastEd.focus({preventScroll:true});const s=getSelection();
 if(lastRange&&lastEd.contains(lastRange.startContainer)){s.removeAllRanges();s.addRange(lastRange)}else{const r=document.createRange();r.selectNodeContents(lastEd);r.collapse(false);s.removeAllRanges();s.addRange(r)}return true}
function ensureBlock(){if(focusEd())return true;try{const p=getCurrentPage();if(!p||AppState.viewMode==='home')return false;const b=createDefaultBlock('paragraph');p.blocks.push(b);renderBlocks();lastEd=Q('.notion-editable[data-block-id="'+b.id+'"]');lastRange=null;return focusEd()}catch(e){return false}}
/* ---------- VOZ ---------- */
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
function fmt(t,pre){let o=t;if(/^pt/i.test(gl()))o=(' '+o).replace(/\s+(ponto de interrogação|interrogação)(?=\s|$)/gi,'?').replace(/\s+(ponto de exclamação|exclamação)(?=\s|$)/gi,'!').replace(/\s+ponto e vírgula(?=\s|$)/gi,';').replace(/\s+ponto final(?=\s|$)/gi,'.').replace(/\s+vírgula(?=\s|$)/gi,',').replace(/\s+dois pontos(?=\s|$)/gi,':').replace(/\s+(nova linha|novo parágrafo)(?=\s|$)/gi,'\n');
 o=o.trim();if(!o)return'';if(!pre.trim()||/[.!?]\s*$/.test(pre)||/\n$/.test(pre))o=o.replace(/^(\p{L})/u,c=>c.toUpperCase());
 o=o.replace(/([.!?\n]\s*)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase());return(pre&&!/\s$/.test(pre)&&!/^[,.;:!?\n]/.test(o)?' ':'')+o}
function put(t){if(!t.trim())return;
 if(AppState.viewMode==='home'){const i=$('home-quick-note');if(i){const o=fmt(t,i.value);i.value+=o.replace(/\n/g,' ')}return}
 if(!ensureBlock())return toast('Abra uma página e clique em um bloco para ditar');
 const s=getSelection(),r=s.getRangeAt(0),rr=document.createRange();rr.selectNodeContents(lastEd);rr.setEnd(r.startContainer,r.startOffset);
 fmt(t,rr.toString()).split('\n').forEach((p,i)=>{if(i)document.execCommand('insertLineBreak');if(p)document.execCommand('insertText',false,p)})}
function setV(live,msg){const p=$('wxv');p.classList.toggle('live',live);$('wxv-st').textContent=msg;$('wxv-tg').textContent=live?'Pausar':'Retomar';const f=$('wxfab-v');f.classList.toggle('rec',live);f.classList.toggle('on',p.classList.contains('open'))}
let busy=false,micS=null,micKeep=false;
async function wxMic(){try{if(micS&&micS.active)return true;const md=navigator.mediaDevices;if(!md||!md.getUserMedia)return true;
 let p=null;try{p=await navigator.permissions.query({name:'microphone'})}catch(e){}
 if(p&&p.state==='denied')return false;
 micS=await md.getUserMedia({audio:true});
 try{localStorage.setItem('wxMicOK','1')}catch(e){}
 try{p=await navigator.permissions.query({name:'microphone'});micKeep=p.state!=='granted'}catch(e){micKeep=true}
 return true}catch(e){return false}}
window.wxMicReady=wxMic;
async function startRec(){if(!SR){setV(false,'Sem suporte neste navegador');return toast('Use Chrome, Edge ou Safari para ditar por voz')}
 if(busy)return;busy=true;const ok=await wxMic();busy=false;if(!ok){want=false;setV(false,'Microfone bloqueado');return toast('Permita o microfone no cadeado ao lado do endereço do navegador')}
 rec=new SR();rec.lang=gl();rec.continuous=true;rec.interimResults=true;
 rec.onstart=()=>setV(true,'Ouvindo…');
 rec.onresult=e=>{let im='';for(let i=e.resultIndex;i<e.results.length;i++){const r=e.results[i];if(r.isFinal)put(r[0].transcript);else im+=r[0].transcript}$('wxv-live').textContent=im||'Fale normalmente — vou digitando por você.'};
 rec.onerror=e=>{if(e.error==='not-allowed'||e.error==='service-not-allowed'){want=false;setV(false,'Microfone bloqueado');toast('Permita o acesso ao microfone no navegador')}else if(e.error==='network'){want=false;setV(false,'Sem conexão');toast('O reconhecimento de voz do navegador precisa de internet')}};
 rec.onend=()=>{if(want){try{rec.start()}catch(e){}}else setV(false,'Pausado')};
 want=true;try{rec.start()}catch(e){}}
function stopRec(){want=false;try{rec&&rec.stop()}catch(e){}setV(false,'Pausado')}
function openV(){$('wxv').classList.add('open');startRec()}
function closeV(){$('wxv').classList.remove('open');stopRec();if(micS&&!micKeep){micS.getTracks().forEach(x=>x.stop());micS=null}$('wxfab-v').classList.remove('on');if(AppState.viewMode==='home')$('home-quick-note')&&$('home-quick-note').focus();else focusEd()}
window.wxVoice=()=>$('wxv').classList.contains('open')?closeV():openV();
/* ---------- TEXTO+ ---------- */
const sel=()=>getSelection(),selHTML=()=>{const d=document.createElement('div');d.appendChild(sel().getRangeAt(0).cloneContents());return d.innerHTML};
function ensureSel(){if(!focusEd()){toast('Clique em um bloco de texto');return false}const s=sel();if(s.isCollapsed){const r=document.createRange();r.selectNodeContents(lastEd);s.removeAllRanges();s.addRange(r)}return true}
const wrap=css=>{if(ensureSel())document.execCommand('insertHTML',false,'<span style="'+css+'">'+selHTML()+'</span>')};
const cmd=(c,v)=>{if(!focusEd())return toast('Clique em um bloco de texto');document.execCommand('styleWithCSS',false,true);document.execCommand(c,false,v)};
const caseT=f=>{if(ensureSel())document.execCommand('insertText',false,f(sel().toString()))};
function setType(t){const id=lastEd&&lastEd.dataset.blockId,p=getCurrentPage(),b=p&&p.blocks.find(x=>x.id===id);if(!b)return toast('Clique em um bloco de texto');const txt=b.text||'',f=createDefaultBlock(t);Object.keys(b).forEach(k=>delete b[k]);Object.assign(b,f,{id,text:txt});p.updatedAt=Date.now();renderBlocks();scheduleSave();lastEd=Q('.notion-editable[data-block-id="'+id+'"]');lastRange=null;focusEd()}
function dropcap(){if(!focusEd())return;const w=document.createTreeWalker(lastEd,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const i=n.textContent.search(/\S/);if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+1);sel().removeAllRanges();sel().addRange(r);document.execCommand('insertHTML',false,'<span style="float:left;font:700 3.6em/.82 var(--font-display);padding:.08em .1em 0 0;color:var(--accent-color)">'+E(n.textContent[i])+'</span>');return}}}
function speak(){if(speechSynthesis.speaking){speechSynthesis.cancel();return}const t=(lastRange&&lastRange.toString().trim())||(lastEd&&lastEd.textContent)||'';if(!t)return toast('Nada para ler');const u=new SpeechSynthesisUtterance(t);u.lang=gl();speechSynthesis.speak(u)}
function stats(){const P=$('wxt');if(!P||!P.classList.contains('open'))return;const s=lastRange?lastRange.toString().trim():'';let t=s,l='seleção';if(!s){try{t=(getCurrentPage().blocks||[]).map(b=>tx(b.text)).join(' ')}catch(e){}l='página'}const w=(t.match(/\S+/g)||[]).length;$('wxt-stats').textContent=w+' palavras · '+t.length+' caracteres · ~'+Math.max(1,Math.round(w/200))+' min de leitura ('+l+')'}
const TS=[['Elegante','font-family:var(--font-display);font-weight:700;letter-spacing:-.01em'],['Manuscrito','font-family:var(--font-script);font-size:1.35em'],['Moderna','font-family:var(--font-jakarta);font-weight:700;letter-spacing:-.03em'],['Técnica','font-family:var(--font-mono);letter-spacing:.02em'],['Versalete','font-variant:all-small-caps;letter-spacing:.06em'],['Espaçada','letter-spacing:.22em;text-transform:uppercase;font-size:.85em'],['Gradiente','background:linear-gradient(90deg,#60a5fa,#a78bfa,#f472b6);-webkit-background-clip:text;background-clip:text;color:transparent;font-weight:700'],['Contorno','-webkit-text-stroke:1px currentColor;color:transparent;font-weight:700'],['Sombra','text-shadow:3px 3px 0 rgba(128,128,128,.4);font-weight:700'],['Neon','text-shadow:0 0 .4em var(--accent-color),0 0 1em var(--accent-color)'],['Marca-texto','background:linear-gradient(transparent 58%,rgba(250,204,21,.4) 0);padding:0 .12em']];
const COL=['#F87171','#FB923C','#FACC15','#4ADE80','#38BDF8','#818CF8','#E879F9'];
function buildTools(){const P=document.createElement('div');P.id='wxt';P.setAttribute('role','dialog');P.setAttribute('aria-label','Ferramentas de texto');P.innerHTML='<div id="wxt-stats"></div>';
 const B=(l,f,css,t)=>{const b=document.createElement('button');b.type='button';b.className='wxt-b';b.innerHTML=css?'<span style="'+css+'">'+l+'</span>':l;if(t)b.title=t;b.onclick=f;return b};
 const S=(l,f,c,bg)=>{const b=document.createElement('button');b.type='button';b.className='wxt-sw';b.style.background=c;b.title=l;b.onclick=f;return b};
 const add=(t,els)=>{const s=document.createElement('div');s.className='wxt-sec';s.innerHTML='<h4>'+t+'</h4>';const g=document.createElement('div');g.className='wxt-grid';els.forEach(e=>g.appendChild(e));s.appendChild(g);P.appendChild(s)};
 add('Estrutura',[['Parágrafo','paragraph'],['Título 1','h1'],['Título 2','h2'],['Título 3','h3'],['Citação','quote'],['Destaque','callout'],['Tarefa','todo']].map(([l,t])=>B(l,()=>setType(t))));
 add('Letra titular (aplica à seleção ou ao bloco)',TS.map(([l,c])=>B(l,()=>wrap(c),c+';font-size:14px')).concat([B('Letra capitular',dropcap)]));
 add('Tamanho',[['Pequeno','.82em'],['Normal','1em'],['Grande','1.35em'],['Enorme','1.9em'],['Gigante','2.8em']].map(([l,v])=>B(l,()=>wrap('font-size:'+v))));
 add('Caixa',[B('MAIÚSCULAS',()=>caseT(t=>t.toUpperCase())),B('minúsculas',()=>caseT(t=>t.toLowerCase())),B('Iniciais',()=>caseT(t=>t.toLowerCase().replace(/(^|\s)(\p{L})/gu,(m,a,b)=>a+b.toUpperCase())))]);
 add('Estilo',[['<b>N</b>','bold','Negrito'],['<i>I</i>','italic','Itálico'],['<u>S</u>','underline','Sublinhado'],['<s>T</s>','strikeThrough','Tachado'],['x²','superscript','Sobrescrito'],['x₂','subscript','Subscrito']].map(([l,c,t])=>B(l,()=>cmd(c),'',t)).concat([B('Código',()=>wrap('font-family:var(--font-mono);background:var(--bg-code);padding:.1em .35em;border-radius:5px;font-size:.9em')),B('Limpar',()=>cmd('removeFormat'))]));
 add('Alinhamento',[['Esquerda','justifyLeft'],['Centro','justifyCenter'],['Direita','justifyRight'],['Justificar','justifyFull']].map(([l,c])=>B(l,()=>cmd(c))));
 add('Cor do texto',COL.map(c=>S(c,()=>cmd('foreColor',c),c)));
 add('Marca-texto',COL.map(c=>S(c,()=>cmd('hiliteColor',c+'59'),c+'99')));
 add('Ações',[B('Ler em voz alta',speak),B('Copiar',()=>{const t=(lastRange&&lastRange.toString())||(lastEd&&lastEd.textContent)||'';navigator.clipboard&&navigator.clipboard.writeText(t).then(()=>toast('Copiado'))}),B('Desfazer',()=>{focusEd();document.execCommand('undo')}),B('Refazer',()=>{focusEd();document.execCommand('redo')})]);
 document.body.appendChild(P);
 P.querySelectorAll('.wxt-sec:first-of-type .wxt-b').forEach((b,i)=>{});}
function mount(){
 document.body.insertAdjacentHTML('beforeend','<div id="wxfab"><button id="wxfab-t" title="Ferramentas de texto" aria-label="Ferramentas de texto">Aa</button><button id="wxfab-v" title="Voz para texto (Ctrl H)" aria-label="Voz para texto"><i data-lucide="mic" class="w-4 h-4"></i></button></div><div id="wxv" role="dialog" aria-label="Voz para texto"><div class="wxv-top"><div class="wxv-bars"><i></i><i></i><i></i><i></i><i></i></div><b id="wxv-st">Ouvindo…</b><select id="wxv-lang" aria-label="Idioma"><option value="pt-BR">Português (BR)</option><option value="pt-PT">Português (PT)</option><option value="en-US">English</option><option value="es-ES">Español</option><option value="fr-FR">Français</option><option value="de-DE">Deutsch</option><option value="it-IT">Italiano</option></select><button class="wxv-x" id="wxv-x" aria-label="Fechar">✕</button></div><div class="wxv-live" id="wxv-live">Fale normalmente — vou digitando por você.</div><div class="wxv-row"><button class="wxt-b" id="wxv-tg">Pausar</button><button class="wxt-b" id="wxv-un">Desfazer frase</button><span class="wxv-hint">Ctrl H fecha · diga “vírgula”, “ponto final”, “nova linha”</span></div></div>');
 buildTools();$('wxv-lang').value=gl();
 $('wxv-lang').onchange=e=>{try{localStorage.setItem('wxVLang',e.target.value)}catch(_){}if(want){stopRec();setTimeout(startRec,250)}};
 $('wxv-x').onclick=closeV;$('wxv-tg').onclick=()=>want?stopRec():startRec();$('wxv-un').onclick=()=>{if(AppState.viewMode!=='home'){focusEd();document.execCommand('undo')}};
 $('wxfab-v').onclick=window.wxVoice;$('wxfab-t').onclick=()=>{const P=$('wxt'),o=P.classList.toggle('open');$('wxfab-t').classList.toggle('on',o);stats()};
 ['wxv','wxt','wxfab'].forEach(i=>$(i).addEventListener('mousedown',e=>{if(!e.target.closest('select,input'))e.preventDefault()}));
 if(window.lucide)lucide.createIcons();}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='h'){e.preventDefault();e.stopImmediatePropagation();if(e.shiftKey){try{toggleFindReplaceBar()}catch(_){}}else if(!e.repeat)window.wxVoice()}},true);
/* ---------- HOME ---------- */
const ago=t=>{const m=(Date.now()-(t||Date.now()))/6e4;return m<1?'agora':m<60?'há '+Math.floor(m)+' min':m<1440?'há '+Math.floor(m/60)+' h':'há '+Math.floor(m/1440)+' d'};
window.wxHomeType=t=>{$('home-quick-type').value=t;document.querySelectorAll('.wxh-chip').forEach(c=>c.classList.toggle('on',c.dataset.t===t));$('home-quick-note').focus()};
window.renderHomeDashboard=function(){const dash=$('home-dashboard-view'),ed=$('document-editor-view'),hb=$('nav-home-btn'),home=AppState.viewMode==='home';
 dash.classList.toggle('hidden',!home);ed.classList.toggle('hidden',home);if(hb)hb.classList.toggle('n-active',home);if(!home)return;
 const h=new Date().getHours();$('home-greeting-title').textContent=h<5?'Boa madrugada.':h<12?'Bom dia.':h<18?'Boa tarde.':'Boa noite.';
 $('home-date-badge').textContent=new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long'});
 const ws=AppState.activeWorkspaceId,pages=Object.values(AppState.pages).filter(p=>p.workspaceId===ws&&!p.inTrash),folders=(AppState.folders||[]).filter(f=>f.workspaceId===ws),todos=[];let words=0;
 pages.forEach(p=>(p.blocks||[]).forEach(b=>{if(b.type==='todo'&&!b.checked)todos.push({p,b});words+=(tx(b.text).match(/\S+/g)||[]).length}));
 const rec=[...pages].sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)),last=rec[0],emp=t=>'<div class="wxh-emp">'+t+'</div>';
 $('wxh-continue').innerHTML=last?'<button class="wxh-cont" onclick="selectPage(\''+last.id+'\')"><div class="wxh-ct"><b>'+E(last.title||'Sem título')+'</b><span>Continuar · '+ago(last.updatedAt)+'</span></div><div class="wxh-cs">'+E((last.blocks||[]).map(b=>tx(b.text)).find(s=>s.trim())||'Página em branco')+'</div></button>':'<button class="wxh-cont" onclick="createNewPage(null)"><div class="wxh-ct"><b>Comece pela primeira página</b><span>Nova página</span></div><div class="wxh-cs">Escreva, dite por voz ou use um modelo pronto.</div></button>';
 $('home-recent-pages').innerHTML=rec.slice(0,6).map(p=>'<button class="wxh-row" onclick="selectPage(\''+p.id+'\')">'+ico(p.icon||'📄',15,p.iconStyle&&p.iconStyle.color)+'<span class="truncate">'+E(p.title||'Sem título')+'</span><small>'+ago(p.updatedAt)+'</small></button>').join('')||emp('Nenhuma página ainda.');
 $('wxh-todo-n').textContent=todos.length||'';
 $('home-pending-todos').innerHTML=todos.slice(0,6).map(({p,b})=>'<label class="wxh-row"><input type="checkbox" class="accent-emerald-500" onchange="completeTodoFromHome(\''+p.id+'\',\''+b.id+'\')"><span class="truncate">'+(E(tx(b.text))||'Tarefa')+'</span><small class="truncate" style="max-width:90px">'+E(p.title||'')+'</small></label>').join('')||emp('Tudo concluído.');
 $('home-folders-grid').innerHTML=folders.map(f=>'<button onclick="openFolderQuickView(\''+f.id+'\')" class="hm-b">'+ico(f.icon||'lucide:folder',13,f.color||'#60A5FA')+E(f.name)+'<span class="n-text-muted">'+pages.filter(p=>p.folderId===f.id).length+'</span></button>').join('')||emp('Sem pastas.');
 $('home-stats-summary').innerHTML='<b>'+pages.length+'</b> páginas · <b>'+folders.length+'</b> pastas · <b>'+words.toLocaleString('pt-BR')+'</b> palavras';
 wxHomeType($('home-quick-type').value||'paragraph');if(window.lucide)lucide.createIcons()};
/* ---------- PWA / CONFIGURAÇÕES ---------- */
let dip=null;const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone;
addEventListener('beforeinstallprompt',e=>{e.preventDefault();dip=e});addEventListener('appinstalled',()=>{dip=null;toast('App instalado ✓')});
window.wxInstall=async()=>{if(standalone())return toast('O app já está instalado');if(dip){dip.prompt();await dip.userChoice;dip=null;return}
 toast(location.protocol==='file:'?'Para instalar, abra o app por HTTPS ou localhost':/iphone|ipad|ipod/i.test(navigator.userAgent)?'Toque em Compartilhar → Adicionar à Tela de Início':'Use o menu do navegador → Instalar app')};
const prevS=window.openSettings;window.openSettings=function(){const r=prevS&&prevS.apply(this,arguments),m=$('modal-box');if(!m)return r;const h=m.querySelector('.st-h');
 const row=(i,t,s,b)=>'<div class="st-row"><i data-lucide="'+i+'" class="w-4 h-4"></i><div class="st-tx"><b>'+t+'</b><span>'+s+'</span></div>'+(b||'')+'</div>';
 if(h&&!m.querySelector('#wx-app-sec'))h.insertAdjacentHTML('beforebegin','<div id="wx-app-sec"><div class="st-h">Aplicativo</div>'+row('download','Instalar','Baixe como app (PWA): abre em janela própria, salva tudo no aparelho e funciona offline',standalone()?'<span class="text-[11px] n-text-muted">Instalado ✓</span>':'<button class="hm-b hm-p" onclick="wxInstall()">Instalar</button>')+row('mic','Voz para texto','Atalho Ctrl + H abre e fecha o ditado','<button class="hm-b" onclick="closeAllModals();wxVoice()">Abrir</button>')+row('search','Localizar e substituir','Atalho Ctrl + Shift + H')+row('wifi-off','Modo offline',navigator.serviceWorker&&navigator.serviceWorker.controller?'Pronto: o app abre e salva sem internet':'Ative instalando ou recarregando o app hospedado em HTTPS')+'</div>');
 [...m.querySelectorAll('*')].filter(e=>!e.children.length&&e.textContent.trim()==='Localizar e substituir'&&!e.closest('#wx-app-sec')).forEach(e=>e.textContent='Voz para texto (ditado)');
 if(window.lucide)lucide.createIcons();return r};
if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));navigator.serviceWorker.addEventListener('message',e=>{if(e.data==='wx-ready')toast('Pronto para uso offline ✓')})}
if(navigator.storage&&navigator.storage.persist)navigator.storage.persist().catch(()=>{});
addEventListener('offline',()=>toast('Sem conexão — tudo continua funcionando'));addEventListener('online',()=>toast('Conexão restaurada'));
if(/[?&]new=1/.test(location.search))addEventListener('load',()=>setTimeout(()=>{try{createNewPage(null)}catch(e){}},700));
})();

;// --- NEXT PATCH ---

(function(){
'use strict';
const $=id=>document.getElementById(id),E=s=>escapeHtml(s),toast=m=>{try{showToast(m)}catch(e){}};
const orb=$('assistant-orb'),hub=$('assistant-hub-panel');
/* --- botões flutuantes acompanham o orb e somem quando o assistente abre --- */
function placeFab(){const f=$('wxfab');if(!f||!orb)return;const r=orb.getBoundingClientRect();f.style.left='auto';f.style.right=Math.max(8,innerWidth-r.right)+'px';
 if(r.top>112){f.style.top='auto';f.style.bottom=(innerHeight-r.top+10)+'px'}else{f.style.bottom='auto';f.style.top=(r.bottom+10)+'px'}}
if(orb)new MutationObserver(placeFab).observe(orb,{attributes:true,attributeFilter:['style']});
if(hub)new MutationObserver(()=>{document.body.classList.toggle('hub-open',!hub.classList.contains('hidden'));placeFab()}).observe(hub,{attributes:true,attributeFilter:['class']});
addEventListener('resize',()=>{if(orb){const r=orb.getBoundingClientRect();if(r.left<0||r.top<0||r.right>innerWidth||r.bottom>innerHeight){orb.style.right='16px';orb.style.bottom='38px'}}placeFab()});
addEventListener('load',placeFab);[200,700,1500].forEach(d=>setTimeout(placeFab,d));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&hub&&!hub.classList.contains('hidden'))toggleAssistantHub(false)});
/* --- modais voltam ao tamanho normal (só a Busca Rápida é estreita) --- */
const _ocm=window.openCustomModal;
window.openCustomModal=function(h){const b=$('modal-box');if(b)b.classList.remove('qf-on');return _ocm(h)};
/* --- Busca Rápida v2: páginas + ações + plugins, com teclado --- */
let tab='all',sel=0,items=[],Q='';
const ACTS=[['Nova página','file-plus',()=>createNewPage(null),'Ctrl N'],['Nova pasta','folder-plus',()=>openCreateFolderModal()],['Modelos prontos','layout-template',()=>openTemplatesModal()],
['Ferramentas de texto e análise','wrench',()=>openToolsHub(),'Ctrl /'],['Buscar ferramenta','search',()=>openToolSearch(),'Ctrl Shift P'],['Abrir assistente','bot',()=>toggleAssistantHub(true)],
['Criar plugin','puzzle',()=>openPluginCreatorModal()],['Ditar por voz','mic',()=>wxVoice()],['Lembretes','bell-ring',()=>wx2Reminders()],['Cronômetro e timer','timer',()=>wx2Timer()],
['Duplicar página atual','copy-plus',()=>wx2Dup()],['Copiar página como Markdown','clipboard-copy',()=>wx2CopyMd()],['Caixa de entrada','inbox',()=>openInboxModal()],['Lixeira','trash-2',()=>openTrashModal()],
['Alternar barra lateral','panel-left',()=>toggleSidebar()],['Modo TDAH','brain',()=>toggleADHDMode()],['Ir para o início','home',()=>openHomeDashboard()]];
const hl=t=>{t=String(t||'');if(!Q)return E(t);const i=t.toLowerCase().indexOf(Q);return i<0?E(t):E(t.slice(0,i))+'<mark>'+E(t.slice(i,i+Q.length))+'</mark>'+E(t.slice(i+Q.length))};
const row=(it,i)=>`<button class="qf-row${i===sel?' sel':''}" onclick="wx2QfGo(${i})"><span class="qf-ic">${it.ih}</span><span style="min-width:0;flex:1"><b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${hl(it.t)}</b>${it.s?`<span class="qf-sn">…${hl(it.s)}…</span>`:''}</span>${it.k?`<small>${E(it.k)}</small>`:''}</button>`;
function draw(){const o=$('qf-results');if(!o)return;let h='',last='';items.forEach((it,i)=>{if(it.g!==last){h+=`<div class="qf-h">${it.g}</div>`;last=it.g}h+=row(it,i)});
 o.innerHTML=h||`<div class="wxh-emp">Nada encontrado${Q?' para “'+E(Q)+'”':''}.</div>`;lucide.createIcons()}
window.filterQuickFind=function(q){Q=(q||'').toLowerCase().trim();sel=0;items=[];const all=tab==='all',cut=n=>all&&!Q?n:999;
 if(all||tab==='pages'){const ps=Object.values(AppState.pages).filter(p=>!p.inTrash&&p.workspaceId===AppState.activeWorkspaceId).map(p=>{const tt=(p.title||'').toLowerCase();let sc=0,sn='';
  if(!Q)sc=1;else if(tt.includes(Q))sc=tt.startsWith(Q)?3:2;else for(const b of p.blocks||[]){const x=stripHtml(b.text||b.title||''),i=x.toLowerCase().indexOf(Q);if(i>=0){sc=1;sn=x.slice(Math.max(0,i-30),i+80);break}}
  return{p,sc,sn}}).filter(o=>o.sc).sort((a,b)=>Q?b.sc-a.sc:(b.p.updatedAt||0)-(a.p.updatedAt||0));
  ps.slice(0,cut(5)).forEach(o=>items.push({g:Q?'Páginas':'Recentes',ih:renderIconHTML(o.p.icon||'📄','w-3.5 h-3.5','text-xs'),t:o.p.title||'Sem título',s:o.sn,run:()=>selectPage(o.p.id)}))}
 if(all||tab==='acts')ACTS.filter(a=>!Q||a[0].toLowerCase().includes(Q)).slice(0,cut(6)).forEach(a=>items.push({g:'Ações',ih:`<i data-lucide="${a[1]}" class="w-4 h-4"></i>`,t:a[0],k:a[3],run:a[2]}));
 if(all||tab==='plg')(AppState.customPlugins||[]).filter(p=>!Q||(p.name+' '+(p.desc||'')).toLowerCase().includes(Q)).slice(0,cut(3)).forEach(p=>items.push({g:'Plugins',ih:p.icon||'🧩',t:p.name,s:p.desc||'',run:()=>launchPluginWindow(p.id)}));
 draw()};
window.openQuickFind=function(){tab='all';
 openCustomModal(`<div class="p-3"><div class="qf-cap"><i data-lucide="search" class="w-4 h-4 n-text-muted"></i><input id="qf-input" autocomplete="off" spellcheck="false" placeholder="Buscar páginas, ações e plugins…" oninput="filterQuickFind(this.value)" onkeydown="wx2QfKey(event)"><button class="wxh-ic" onclick="closeAllModals()" aria-label="Fechar"><i data-lucide="x" class="w-4 h-4"></i></button></div><div class="qf-chips">${[['all','Tudo'],['pages','Páginas'],['acts','Ações'],['plg','Plugins']].map(([k,n])=>`<button class="qf-chip${k==='all'?' on':''}" data-k="${k}" onclick="wx2QfTab('${k}')">${n}</button>`).join('')}</div><div id="qf-results"></div></div>`);
 $('modal-box').classList.add('qf-on');filterQuickFind('');setTimeout(()=>{const i=$('qf-input');i&&i.focus()},30)};
window.wx2QfTab=k=>{tab=k;document.querySelectorAll('.qf-chip[data-k]').forEach(b=>b.classList.toggle('on',b.dataset.k===k));const i=$('qf-input');filterQuickFind(i.value);i.focus()};
window.wx2QfGo=i=>{const it=items[i];if(!it)return;closeAllModals();setTimeout(()=>{try{it.run()}catch(e){toast('Não foi possível abrir')}},30)};
window.wx2QfKey=e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!items.length)return;sel=(sel+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;draw();const s=document.querySelector('.qf-row.sel');s&&s.scrollIntoView({block:'nearest'})}
 else if(e.key==='Enter'){e.preventDefault();wx2QfGo(sel)}else if(e.key==='Escape')closeAllModals()};
/* --- som de aviso --- */
function beep(){try{const c=new (window.AudioContext||window.webkitAudioContext)();[0,.25,.5].forEach(d=>{const o=c.createOscillator(),g=c.createGain();o.frequency.value=880;g.gain.value=.15;o.connect(g);g.connect(c.destination);o.start(c.currentTime+d);o.stop(c.currentTime+d+.15)})}catch(e){}}
const head=(t)=>`<div class="flex items-center justify-between mb-3"><div class="wx2-t">${t}</div><button class="wxh-ic" onclick="closeAllModals()" aria-label="Fechar"><i data-lucide="x" class="w-4 h-4"></i></button></div>`;
/* --- Lembretes (com notificação do navegador) --- */
const W=()=>(AppState.wx2=AppState.wx2||{rem:[]}),fmtD=ts=>new Date(ts).toLocaleString('pt-BR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}),loc=d=>new Date(d.getTime()-d.getTimezoneOffset()*6e4).toISOString().slice(0,16);
function remRender(){const o=$('wx2r-l');if(!o)return;const R=[...(W().rem||[])].sort((a,b)=>a.at-b.at);
 o.innerHTML=R.length?R.map(r=>`<div class="wxh-row" style="cursor:default"><button class="wxh-ic" style="width:30px;height:30px" onclick="wx2RemDone('${r.id}')" aria-label="Concluir">${r.done?'✅':'⬜'}</button><span style="flex:1;min-width:0;${r.done?'text-decoration:line-through;opacity:.5':''}">${E(r.t)}</span><small style="${!r.done&&r.at<Date.now()?'color:#f87171':''}">${fmtD(r.at)}</small><button class="wxh-ic" style="width:30px;height:30px" onclick="wx2RemDel('${r.id}')" aria-label="Excluir"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button></div>`).join(''):'<div class="wxh-emp">Nenhum lembrete. Escreva acima e escolha quando avisar.</div>';lucide.createIcons()}
window.wx2Reminders=function(){openCustomModal(`<div class="p-4">${head('Lembretes')}<div class="qf-cap"><input id="wx2r-t" style="flex:1 1 150px" placeholder="Lembrar de…" onkeydown="if(event.key==='Enter')wx2RemAdd()"><input id="wx2r-d" type="datetime-local" value="${loc(new Date(Date.now()+36e5))}" style="flex:0 1 190px;font-size:13px;color:var(--text-secondary)"><button class="wxh-go" onclick="wx2RemAdd()">Criar</button></div><div id="wx2r-l" class="mt-3"></div></div>`);remRender()};
window.wx2RemAdd=()=>{const t=$('wx2r-t').value.trim(),d=$('wx2r-d').value;if(!t)return toast('Escreva o lembrete');W().rem=W().rem||[];W().rem.push({id:uid(),t,at:d?new Date(d).getTime():Date.now()+36e5,done:false,fired:false});scheduleSave();$('wx2r-t').value='';remRender();
 if('Notification'in window&&Notification.permission==='default')Notification.requestPermission().catch(()=>{});toast('Lembrete criado')};
window.wx2RemDone=id=>{const r=(W().rem||[]).find(x=>x.id===id);if(r){r.done=!r.done;scheduleSave();remRender()}};
window.wx2RemDel=id=>{W().rem=(W().rem||[]).filter(x=>x.id!==id);scheduleSave();remRender()};
function remCheck(){try{const n=Date.now();(W().rem||[]).forEach(r=>{if(!r.done&&!r.fired&&r.at<=n){r.fired=true;scheduleSave();toast('🔔 '+r.t);beep();if('Notification'in window&&Notification.permission==='granted')try{new Notification('Lembrete',{body:r.t})}catch(e){}}})}catch(e){}}
setInterval(remCheck,15000);setTimeout(remCheck,2500);
/* --- Cronômetro e timer (continua rodando com a janela fechada) --- */
const tm={mode:'timer',total:15e5,base:0,start:0,iv:null},el=()=>tm.base+(tm.start?Date.now()-tm.start:0);
const fmtT=ms=>{const s=Math.floor(Math.max(0,ms)/1000),h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60,p=n=>String(n).padStart(2,'0');return(h?h+':':'')+p(m)+':'+p(x)};
function tmStop(done){if(tm.start){tm.base+=Date.now()-tm.start;tm.start=0}clearInterval(tm.iv);if(done)tm.base=0}
function tick(){const v=tm.mode==='timer'?tm.total-el():el(),o=$('wx2-tv');if(o)o.textContent=fmtT(v);
 if(tm.mode==='timer'&&tm.start&&v<=0){tmStop(true);beep();toast('⏰ Timer concluído!');if('Notification'in window&&Notification.permission==='granted')try{new Notification('Timer concluído')}catch(e){}if($('wx2-tv'))wx2Timer()}}
window.wx2Timer=function(){const run=!!tm.start,v=tm.mode==='timer'?tm.total-el():el();
 openCustomModal(`<div class="p-4">${head('Cronômetro e timer')}<div class="qf-chips" style="margin:0 0 6px"><button class="qf-chip${tm.mode==='timer'?' on':''}" onclick="wx2TmMode('timer')">Timer</button><button class="qf-chip${tm.mode==='sw'?' on':''}" onclick="wx2TmMode('sw')">Cronômetro</button></div><div id="wx2-tv" class="wx2-big">${fmtT(v)}</div>${tm.mode==='timer'?`<div class="qf-chips" style="justify-content:center;flex-wrap:wrap">${[5,10,15,25,45,60].map(m=>`<button class="qf-chip${tm.total===m*6e4?' on':''}" onclick="wx2TmSet(${m})">${m} min</button>`).join('')}</div>`:''}<div class="flex gap-2 justify-center mt-4"><button class="hm-b hm-p" onclick="wx2TmGo()">${run?'Pausar':'Iniciar'}</button><button class="hm-b" onclick="wx2TmReset()">Zerar</button></div></div>`)};
window.wx2TmMode=m=>{tmStop();tm.mode=m;tm.base=0;wx2Timer()};
window.wx2TmSet=m=>{tmStop();tm.total=m*6e4;tm.base=0;wx2Timer()};
window.wx2TmGo=()=>{if(tm.start)tmStop();else{tm.start=Date.now();clearInterval(tm.iv);tm.iv=setInterval(tick,250);if('Notification'in window&&Notification.permission==='default')Notification.requestPermission().catch(()=>{})}wx2Timer()};
window.wx2TmReset=()=>{tmStop();tm.base=0;wx2Timer()};
/* --- Duplicar página e copiar como Markdown --- */
window.wx2Dup=function(){const s=getCurrentPage();if(!s||AppState.viewMode==='home')return toast('Abra uma página para duplicar');
 const p=createNewPage(s.parentId||null,true);p.title=(s.title||'Sem título')+' (cópia)';p.icon=s.icon;p.cover=s.cover?JSON.parse(JSON.stringify(s.cover)):s.cover;
 p.blocks=JSON.parse(JSON.stringify(s.blocks||[])).map(b=>(b.id=uid(),b));AppState.activePageId=p.id;AppState.viewMode='page';renderAll();scheduleSave();toast('Página duplicada')};
window.wx2CopyMd=function(){const p=getCurrentPage();if(!p||AppState.viewMode==='home')return toast('Abra uma página para copiar');let n=0;
 const L=(p.blocks||[]).map(b=>{const t=stripHtml(b.text||b.title||'').trim();switch(b.type){case'h1':return'# '+t;case'h2':return'## '+t;case'h3':return'### '+t;case'bullet':case'ul':return'- '+t;case'numbered':case'ol':return(++n)+'. '+t;case'todo':return'- ['+(b.checked?'x':' ')+'] '+t;case'quote':return'> '+t;case'callout':return'> 💡 '+t;case'code':return'```\n'+(b.code||t)+'\n```';default:return t}});
 const md='# '+(p.title||'Sem título')+'\n\n'+L.join('\n\n'),ok=()=>toast('Markdown copiado');
 (navigator.clipboard?navigator.clipboard.writeText(md):Promise.reject()).then(ok).catch(()=>{const a=document.createElement('textarea');a.value=md;document.body.appendChild(a);a.select();try{document.execCommand('copy');ok()}catch(e){}a.remove()})};
/* --- Assistente: mais ferramentas na aba Ações Rápidas --- */
const _rh=window.renderAssistantHubBody;
window.renderAssistantHubBody=function(){_rh.apply(this,arguments);try{const b=$('assistant-hub-body');if(b&&typeof activeAssistantTab!=='undefined'&&activeAssistantTab==='ai'){
 b.insertAdjacentHTML('beforeend','<div class="wxh-h" style="margin:12px 2px 2px"><span>Mais ferramentas</span></div><div class="wx2-grid">'+[['Busca rápida','search','openQuickFind()'],['Lembretes','bell-ring','wx2Reminders()'],['Cronômetro e timer','timer','wx2Timer()'],['Duplicar página','copy-plus','wx2Dup()'],['Copiar Markdown','clipboard-copy','wx2CopyMd()'],['Ditar por voz','mic','wxVoice()']].map(a=>`<button class="wxh-act" onclick="toggleAssistantHub(false);${a[2]}"><i data-lucide="${a[1]}" class="w-4 h-4"></i>${a[0]}</button>`).join('')+'</div>');lucide.createIcons()}}catch(e){}};
})();

;// --- WORXSTUDIOS CLOUD & COLLAB BRIDGE ---
(function () {
  var currentAccountKey = "offline_guest";
  var liveDeltaTimer = null;
  var readOnlyActive = false;
  var lastLocalEditByBlock = {};
  var lastLocalTitleEditAt = 0;

  function getDefaultFolders() {
    return [
      { id: "fld_eng", workspaceId: "ws_default", name: "Engenharia & Design", icon: "symbol:sym_prism", color: "#60A5FA", expanded: true },
      { id: "fld_fin", workspaceId: "ws_default", name: "Planilhas & Gestão", icon: "lucide:bar-chart-2", color: "#10B981", expanded: true },
      { id: "fld_adhd", workspaceId: "ws_default", name: "Rotina & Foco TDAH", icon: "nature:nat_fox", color: "#F59E0B", expanded: true }
    ];
  }

  function resetStateContainers() {
    readOnlyActive = false;
    if (typeof selectedBlockIds !== "undefined" && selectedBlockIds.clear) {
      selectedBlockIds.clear();
    }
    AppState.theme = "dark";
    AppState.accentColor = "#60A5FA";
    AppState.borderRadius = 10;
    AppState.focusMode = false;
    AppState.adhdMode = false;
    AppState.pages = {};
    AppState.folders = getDefaultFolders();
    AppState.workspaces = [
      { id: "ws_default", name: "WorxStudios", icon: "N" },
      { id: "ws_personal", name: "Segundo Cérebro & TDAH", icon: "🧠" }
    ];
    AppState.activeWorkspaceId = "ws_default";
    AppState.activePageId = "page_welcome";
    AppState.customPlugins = typeof DEFAULT_ASSISTANT_PLUGINS !== "undefined" ? [...DEFAULT_ASSISTANT_PLUGINS] : [];
    AppState.savedCovers = [];
    AppState.voicePresets = [];
    AppState.wx2 = { rem: [] };
  }

  // Track local typing timestamps per block & title to never interrupt active input mid-keystroke
  document.addEventListener("input", function (e) {
    var target = e.target;
    if (!target) return;
    if (target.id === "page-title") {
      lastLocalTitleEditAt = Date.now();
      return;
    }
    var editable = target.closest ? target.closest("[data-block-id]") : null;
    var bid = editable && editable.getAttribute ? editable.getAttribute("data-block-id") : null;
    if (!bid && target.closest) {
      var wrap = target.closest("[data-wrapper-id]");
      bid = wrap && wrap.getAttribute ? wrap.getAttribute("data-wrapper-id") : null;
    }
    if (bid) {
      lastLocalEditByBlock[bid] = Date.now();
    }
  }, true);

  function getCaretOffset(el) {
    try {
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      var range = sel.getRangeAt(0);
      if (!el.contains(range.startContainer)) return null;
      var pre = range.cloneRange();
      pre.selectNodeContents(el);
      pre.setEnd(range.startContainer, range.startOffset);
      return pre.toString().length;
    } catch (e) {
      return null;
    }
  }

  function setCaretOffset(el, offset) {
    if (offset === null || offset === undefined) return;
    try {
      var sel = window.getSelection();
      if (!sel) return;
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      var cur = 0;
      var node = walker.nextNode();
      while (node) {
        var len = node.nodeValue ? node.nodeValue.length : 0;
        if (cur + len >= offset) {
          var range = document.createRange();
          range.setStart(node, Math.max(0, offset - cur));
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
          return;
        }
        cur += len;
        node = walker.nextNode();
      }
      var endRange = document.createRange();
      endRange.selectNodeContents(el);
      endRange.collapse(false);
      sel.removeAllRanges();
      sel.addRange(endRange);
    } catch (e) {}
  }

  function patchBlocksContainerDOM(page, focusedBlockId, savedCaretOffset) {
    var container = document.getElementById("blocks-container");
    if (!container) return;
    var locked = !!page.locked || readOnlyActive;
    var existingById = {};
    Array.prototype.forEach.call(container.children, function (el) {
      var wid = el.getAttribute && el.getAttribute("data-wrapper-id");
      if (wid) existingById[wid] = el;
    });

    var numberedCounter = 0;
    var desiredNodes = [];
    var blocksToInit = [];
    var now = Date.now();

    (page.blocks || []).forEach(function (block, index) {
      if (block.type === "numbered") numberedCounter++;
      else numberedCounter = 0;

      var html = buildSingleBlockWrapperHtml(block, index, numberedCounter, locked).trim();
      var existingEl = existingById[block.id];

      // Preserve active block untouched if user typed within last 400ms
      if (existingEl && focusedBlockId === block.id && (now - (lastLocalEditByBlock[block.id] || 0) < 400)) {
        desiredNodes.push(existingEl);
        return;
      }

      // Preserve active input inside complex blocks (tables, databases, code, media)
      if (existingEl && document.activeElement && existingEl.contains(document.activeElement) && !document.activeElement.classList.contains("notion-editable")) {
        desiredNodes.push(existingEl);
        return;
      }

      if (existingEl && existingEl.dataset && existingEl.dataset.wxSig === html) {
        desiredNodes.push(existingEl);
        return;
      }

      var tmp = document.createElement("div");
      tmp.innerHTML = html;
      var newNode = tmp.firstElementChild;
      if (newNode) {
        newNode.dataset.wxSig = html;
        desiredNodes.push(newNode);
        if (block.type === "math" || block.type === "canvas") {
          blocksToInit.push(block);
        }
      }
    });

    // Reconcile container child order cleanly without destroying unchanged media/canvas nodes
    var idx = 0;
    while (idx < desiredNodes.length) {
      var targetNode = desiredNodes[idx];
      var currentAtIdx = container.children[idx];
      if (currentAtIdx !== targetNode) {
        container.insertBefore(targetNode, currentAtIdx || null);
      }
      idx++;
    }
    while (container.children.length > desiredNodes.length) {
      container.removeChild(container.lastElementChild);
    }

    blocksToInit.forEach(function (b) {
      if (b.type === "math" && typeof renderMathPreview === "function") renderMathPreview(b.id, b.latex || "");
      if (b.type === "canvas" && typeof initCanvasBlock === "function") initCanvasBlock(b);
    });

    if (typeof lucide !== "undefined" && lucide.createIcons) {
      lucide.createIcons();
    }

    if (focusedBlockId) {
      var restored = container.querySelector('.notion-editable[data-block-id="' + focusedBlockId + '"]');
      if (restored) {
        if (document.activeElement !== restored) restored.focus();
        if (savedCaretOffset !== null && (now - (lastLocalEditByBlock[focusedBlockId] || 0) >= 400)) {
          setCaretOffset(restored, savedCaretOffset);
        }
      }
    }
  }

  function getScopedIdbKey() {
    return "root_state_" + currentAccountKey;
  }
  function getScopedFallbackKey() {
    return "worxstudios_v10_acct_" + currentAccountKey;
  }

  // Override StorageEngine methods to isolate local storage per account
  if (typeof StorageEngine !== "undefined") {
    StorageEngine.loadState = async function () {
      if (this.db) {
        try {
          var primary = await new Promise(function (resolve) {
            var tx = StorageEngine.db.transaction(STORE_NAME, "readonly");
            var req = tx.objectStore(STORE_NAME).get(getScopedIdbKey());
            req.onsuccess = function () { resolve(req.result ? req.result.data : null); };
            req.onerror = function () { resolve(null); };
          });
          if (primary && primary.pages && Object.keys(primary.pages).length) return primary;
        } catch (e) {}
      }
      try {
        var raw = window.localStorage.getItem(getScopedFallbackKey());
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && parsed.pages) return parsed;
        }
      } catch (e) {}
      return null;
    };

    StorageEngine.saveState = async function (state) {
      var serialized = null;
      try { serialized = JSON.stringify(state); } catch (e) {}
      try {
        if (serialized) window.localStorage.setItem(getScopedFallbackKey(), serialized);
      } catch (e) {}
      if (this.db) {
        try {
          await new Promise(function (resolve, reject) {
            var tx = StorageEngine.db.transaction(STORE_NAME, "readwrite");
            tx.objectStore(STORE_NAME).put({ id: getScopedIdbKey(), data: state, updatedAt: Date.now() });
            tx.oncomplete = resolve;
            tx.onerror = function () { reject(tx.error); };
          });
        } catch (e) {}
      }
      var dot = document.getElementById("db-status-dot");
      var txt = document.getElementById("db-status-text");
      if (dot) dot.className = "w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-500";
      if (txt) txt.textContent = navigator.onLine ? "Sincronizado" : "Salvo Offline";
      try {
        if (!window.__applyingRemoteDelta && typeof window.__worxOnStateSaved === "function") {
          window.__worxOnStateSaved(JSON.parse(JSON.stringify(state)));
        }
      } catch (e) {}
      return true;
    };
  }

  // Wrap scheduleSave to provide ultra-responsive ~55ms live collaboration deltas
  if (typeof window.scheduleSave === "function") {
    var origScheduleSave = window.scheduleSave;
    window.scheduleSave = function () {
      origScheduleSave.apply(this, arguments);
      if (window.__applyingRemoteDelta) return;
      clearTimeout(liveDeltaTimer);
      liveDeltaTimer = setTimeout(function () {
        try {
          if (typeof window.__worxOnLiveDelta === "function" && typeof getCurrentPage === "function") {
            var p = getCurrentPage();
            if (p) window.__worxOnLiveDelta(JSON.parse(JSON.stringify(p)));
          }
        } catch (e) {}
      }, 55);
    };
  }

  // Enforce viewer read-only lock cleanly after renderBlocks
  if (typeof window.renderBlocks === "function") {
    var origRenderBlocks = window.renderBlocks;
    window.renderBlocks = function () {
      var res = origRenderBlocks.apply(this, arguments);
      if (readOnlyActive) {
        applyReadOnlyDOM(true);
      }
      return res;
    };
  }

  function applyReadOnlyDOM(locked) {
    readOnlyActive = !!locked;
    var titleEl = document.getElementById("page-title");
    if (titleEl) titleEl.setAttribute("contenteditable", locked ? "false" : "true");
    document.querySelectorAll("#blocks-container .notion-editable").forEach(function (el) {
      el.setAttribute("contenteditable", locked ? "false" : "true");
    });
    document.querySelectorAll(
      "#blocks-container input, #blocks-container select, #blocks-container textarea, " +
      "#blocks-container .md2-bar .md2-b, #blocks-container .md2-ac button, " +
      "#blocks-container .nd-wrap button"
    ).forEach(function (el) {
      if ("disabled" in el) el.disabled = !!locked;
      if (locked) el.classList.add("pointer-events-none", "opacity-70");
      else el.classList.remove("pointer-events-none", "opacity-70");
    });
    var coverActions = document.querySelector("#page-cover-container > div:last-child");
    if (coverActions) coverActions.style.display = locked ? "none" : "";
    var iconAdjustBtns = document.querySelectorAll("#page-icon-wrapper button, #page-icon-btn");
    iconAdjustBtns.forEach(function (btn) {
      btn.disabled = !!locked;
      if (locked) btn.classList.add("pointer-events-none");
      else btn.classList.remove("pointer-events-none");
    });
    var actions = document.getElementById("page-header-actions");
    if (actions) actions.style.display = locked ? "none" : "";
    var badge = document.getElementById("lock-badge");
    if (badge) {
      badge.classList.toggle("hidden", !locked);
      if (locked) badge.classList.add("flex");
      else badge.classList.remove("flex");
    }
  }

  // Hook openSettings & openInboxModal for React Account/Friends/Notifications tabs
  var origOpenSettings = window.openSettings;
  window.openSettings = function () {
    if (typeof window.__worxOpenCloudSettings === "function" || window.__worxOpenCloudSettings) {
      if (typeof origOpenSettings === "function") origOpenSettings.apply(this, arguments);
      setTimeout(function () { window.__worxInjectSettingsSection && window.__worxInjectSettingsSection(); }, 20);
      return;
    }
    if (typeof origOpenSettings === "function") return origOpenSettings.apply(this, arguments);
  };

  var origOpenInbox = window.openInboxModal;
  window.openInboxModal = function () {
    if (typeof window.__worxOpenNotifications === "function") {
      window.__worxOpenNotifications();
      return;
    }
    if (typeof origOpenInbox === "function") return origOpenInbox.apply(this, arguments);
  };

  window.WorxCloudBridge = {
    boot: async function (accountId, serverWorkspaceData) {
      currentAccountKey = accountId || "offline_guest";
      if (!window.__worxHasBootedOnce) {
        window.__worxHasBootedOnce = true;
        if (typeof window.__worxBootReady === "function") {
          await window.__worxBootReady();
        }
      }
      resetStateContainers();
      if (serverWorkspaceData && serverWorkspaceData.pages && Object.keys(serverWorkspaceData.pages).length > 0) {
        this.hydrateWorkspace(serverWorkspaceData);
      } else {
        var localSaved = await StorageEngine.loadState();
        if (localSaved && localSaved.pages && Object.keys(localSaved.pages).length > 0) {
          this.hydrateWorkspace(localSaved);
        } else {
          buildInitialData();
          AppState.activePageId = "page_welcome";
          AppState.viewMode = "home";
          applyTheme();
          renderAll();
          await StorageEngine.saveState(AppState);
        }
      }
    },
    resetToLoggedOut: function () {
      currentAccountKey = "offline_guest";
      window.__applyingRemoteDelta = true;
      try {
        if (typeof window.closeAllModals === "function") window.closeAllModals();
        resetStateContainers();
        buildInitialData();
        AppState.activePageId = "page_welcome";
        AppState.viewMode = "home";
        applyTheme();
        renderAll();
      } finally {
        setTimeout(function () { window.__applyingRemoteDelta = false; }, 120);
      }
    },
    hydrateWorkspace: function (workspaceData) {
      window.__applyingRemoteDelta = true;
      try {
        AppState = {
          ...AppState,
          ...workspaceData,
          folders: workspaceData.folders || getDefaultFolders(),
          workspaces: workspaceData.workspaces || AppState.workspaces,
          customPlugins: workspaceData.customPlugins || AppState.customPlugins
        };
        if (window.innerWidth < 768) {
          AppState.sidebarOpen = false;
        }
        applyTheme();
        applyADHDStateUI();
        applyRibbonVisibility();
        renderRibbon();
        renderAll();
        if (window.innerWidth < 768 && typeof window.toggleSidebar === "function") {
          window.toggleSidebar(false);
        }
      } finally {
        setTimeout(function () { window.__applyingRemoteDelta = false; }, 120);
      }
    },
    getWorkspaceSnapshot: function () {
      try { return JSON.parse(JSON.stringify(AppState)); } catch (e) { return null; }
    },
    getCurrentPage: function () {
      try { return typeof getCurrentPage === "function" ? JSON.parse(JSON.stringify(getCurrentPage())) : null; } catch (e) { return null; }
    },
    getPageById: function (pageId) {
      try {
        var p = AppState.pages && AppState.pages[pageId];
        return p ? JSON.parse(JSON.stringify(p)) : null;
      } catch (e) {
        return null;
      }
    },
    getWorkspacePagesSummary: function () {
      try {
        var folderMap = {};
        (AppState.folders || []).forEach(function (f) { folderMap[f.id] = f.name; });
        return Object.values(AppState.pages || {})
          .filter(function (p) { return p && !p.inTrash; })
          .sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); })
          .map(function (p) {
            return {
              id: p.id,
              title: p.title || "Sem título",
              icon: p.icon || "📄",
              folderName: p.folderId ? folderMap[p.folderId] || "" : "",
              blocksCount: Array.isArray(p.blocks) ? p.blocks.length : 0,
              updatedAt: p.updatedAt || 0
            };
          });
      } catch (e) {
        return [];
      }
    },
    openSharedPage: function (pageData, isReadOnly) {
      if (!pageData || !pageData.id) return;
      window.__applyingRemoteDelta = true;
      try {
        AppState.pages[pageData.id] = JSON.parse(JSON.stringify(pageData));
        AppState.activePageId = pageData.id;
        AppState.viewMode = "page";
        renderAll();
        applyReadOnlyDOM(isReadOnly);
      } finally {
        setTimeout(function () { window.__applyingRemoteDelta = false; }, 120);
      }
    },
    applyRemotePageData: function (pageData, isReadOnly) {
      if (!pageData || !pageData.id) return;
      var activeEl = document.activeElement;
      var focusedBlockId = activeEl && activeEl.getAttribute ? activeEl.getAttribute("data-block-id") : null;
      var savedCaretOffset = focusedBlockId && activeEl ? getCaretOffset(activeEl) : null;
      window.__applyingRemoteDelta = true;
      try {
        AppState.pages[pageData.id] = JSON.parse(JSON.stringify(pageData));
        if (AppState.activePageId === pageData.id && AppState.viewMode === "page") {
          var titleEl = document.getElementById("page-title");
          if (titleEl && document.activeElement !== titleEl && (Date.now() - lastLocalTitleEditAt > 400)) {
            if (titleEl.textContent !== (pageData.title || "")) {
              titleEl.textContent = pageData.title || "";
            }
          }
          renderPageAppearance();
          renderSidebarTrees();
          renderTopbar();
          patchBlocksContainerDOM(AppState.pages[pageData.id], focusedBlockId, savedCaretOffset);
          if (typeof updateWasmStatsUI === "function") updateWasmStatsUI();
        } else {
          renderSidebarTrees();
        }
        applyReadOnlyDOM(isReadOnly);
      } finally {
        setTimeout(function () { window.__applyingRemoteDelta = false; }, 60);
      }
    },
    setReadOnly: applyReadOnlyDOM,
    setTheme: function (themeId) {
      if (typeof window.setTheme === "function") window.setTheme(themeId);
    },
    showToast: function (msg) {
      if (typeof window.showToast === "function") window.showToast(msg);
    },
    selectPage: function (pageId) {
      if (typeof window.selectPage === "function") window.selectPage(pageId);
    },
    openHome: function () {
      if (typeof window.openHomeDashboard === "function") window.openHomeDashboard();
    },
    getAccountKey: function () {
      return currentAccountKey;
    }
  };
})();
