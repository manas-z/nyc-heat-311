import { DatabaseSync } from "node:sqlite";
import { dateIndex, validateIntent } from "../docs/lib/domain.mjs";

const summarySQL = "WITH filtered AS MATERIALIZED (SELECT b,t,n FROM counts WHERE d BETWEEN ? AND ?), "
  + "scopes AS (SELECT b,t,n FROM filtered UNION ALL SELECT -1 AS b,t,n FROM filtered), "
  + "totals AS (SELECT b,SUM(n) AS requests, MAX(NULLIF(t,-1)) AS maximum, "
  + "SUM(CASE WHEN t BETWEEN 0 AND 1440 THEN n ELSE 0 END) AS d1, "
  + "SUM(CASE WHEN t BETWEEN 0 AND 4320 THEN n ELSE 0 END) AS d3, "
  + "SUM(CASE WHEN t BETWEEN 0 AND 10080 THEN n ELSE 0 END) AS d7, "
  + "SUM(CASE WHEN t BETWEEN 0 AND 20160 THEN n ELSE 0 END) AS d14, "
  + "SUM(CASE WHEN t BETWEEN 0 AND 43200 THEN n ELSE 0 END) AS d30 FROM scopes GROUP BY b), "
  + "closed_hist AS (SELECT b,t,SUM(n) AS n FROM scopes WHERE t BETWEEN 0 AND 43200 GROUP BY b,t), "
  + "ordered AS (SELECT b,t,SUM(n) OVER (PARTITION BY b ORDER BY t) AS cumulative, SUM(n) OVER (PARTITION BY b) AS total FROM closed_hist), "
  + "medians AS (SELECT b,(MIN(t) FILTER (WHERE cumulative >= (total+1)/2)+MIN(t) FILTER (WHERE cumulative >= (total+2)/2))/2.0 AS median "
  + "FROM ordered GROUP BY b) "
  + "SELECT t.*,m.median FROM totals t LEFT JOIN medians m ON m.b=t.b ORDER BY t.b";

export function openDatabase(rows) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE counts(d INTEGER NOT NULL,b INTEGER NOT NULL,t INTEGER NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(d,b,t)) WITHOUT ROWID; BEGIN");
  const insert = db.prepare("INSERT INTO counts VALUES(?,?,?,?)");
  try {
    for (const row of rows) insert.run(...row);
    db.exec("COMMIT");
  } catch (error) {
    db.close();
    throw error;
  }
  const statement = db.prepare(summarySQL);
  return {
    analyze(filters) {
      const intent = validateIntent(filters);
      if (!intent) throw Error("Invalid analysis filters.");
      return statement.all(dateIndex(intent.start), dateIndex(intent.end)).map(row => ({
        boroughIndex: row.b, requests: row.requests, closed: [row.d1, row.d3, row.d7, row.d14, row.d30], medianMinutes: row.median, maxMinutes: row.maximum,
      }));
    },
    close() { db.close(); },
  };
}
