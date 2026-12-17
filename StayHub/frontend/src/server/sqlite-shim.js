// Tiny adapter that gives sql.js (SQLite compiled to WebAssembly) the same
// prepare().get/all/run + exec() API as Node's `node:sqlite` DatabaseSync,
// so the original SQL and route code can be reused unchanged.

function normalizeParams(params) {
  return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
}

export class DatabaseShim {
  constructor(sqlDb) {
    this.sql = sqlDb;
  }

  exec(sql) {
    this.sql.exec(sql);
  }

  prepare(sql) {
    const raw = this.sql;
    return {
      all(...params) {
        const stmt = raw.prepare(sql);
        try {
          stmt.bind(normalizeParams(params));
          const rows = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          return rows;
        } finally {
          stmt.free();
        }
      },
      get(...params) {
        const stmt = raw.prepare(sql);
        try {
          stmt.bind(normalizeParams(params));
          return stmt.step() ? stmt.getAsObject() : undefined;
        } finally {
          stmt.free();
        }
      },
      run(...params) {
        const stmt = raw.prepare(sql);
        try {
          stmt.run(normalizeParams(params));
        } finally {
          stmt.free();
        }
        const [{ values }] = raw.exec('SELECT changes(), last_insert_rowid()');
        return { changes: values[0][0], lastInsertRowid: values[0][1] };
      },
    };
  }
}
