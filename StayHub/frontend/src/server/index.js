// "Server in the browser": SQLite (sql.js / WebAssembly) + the original API route code.
// The database is kept in localStorage so data survives page reloads.
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { createDatabase } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';

const DB_KEY = 'navystay_db_v1';

let ready = null;
let sqlDb = null;

function toBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function fromBase64(str) {
  return Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
}

function loadSaved() {
  try {
    const saved = localStorage.getItem(DB_KEY);
    return saved ? fromBase64(saved) : null;
  } catch {
    return null;
  }
}

function persist() {
  try {
    const data = sqlDb.export(); // note: export() resets PRAGMA foreign_keys
    sqlDb.exec('PRAGMA foreign_keys = ON;');
    localStorage.setItem(DB_KEY, toBase64(data));
  } catch (err) {
    console.warn('Không lưu được dữ liệu vào localStorage:', err);
  }
}

async function boot() {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const saved = loadSaved();
  try {
    sqlDb = saved ? new SQL.Database(saved) : new SQL.Database();
  } catch {
    sqlDb = new SQL.Database();
  }
  const db = createDatabase(sqlDb);
  seedDatabase(db);
  persist();
  return createApp(db);
}

export async function handleRequest(request) {
  if (!ready) ready = boot();
  const app = await ready;
  const result = await app.handle(request);
  if (request.method && request.method.toUpperCase() !== 'GET') persist();
  return result;
}

/** Wipes all local data and reloads with the sample data. Also exposed as window.navystayResetData(). */
export function resetLocalData() {
  try {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem('navystay_token');
  } catch { /* ignore */ }
  window.location.reload();
}
if (typeof window !== 'undefined') window.navystayResetData = resetLocalData;
