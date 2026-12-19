package sqlguard

import (
	"errors"
	"strings"
	"testing"
)

func TestAllowsReadOnly(t *testing.T) {
	ok := []string{
		"SELECT 1",
		"select * from onehz limit 10;",
		"WITH x AS (SELECT 1) SELECT * FROM x",
		"WITH d AS (SELECT date, readiness FROM daily_metrics) SELECT * FROM d ORDER BY date DESC",
		"EXPLAIN ANALYZE SELECT * FROM rr",
		"EXPLAIN SELECT * FROM one_min",
		"DESCRIBE onehz",
		"SHOW TABLES",
		"SELECT * FROM daily_metrics WHERE readiness > 60",
		"SELECT * FROM day_results LIMIT 5",
		"SELECT * FROM sessions ORDER BY start_ts DESC",
		"SELECT * FROM band_battery WHERE battery_pct IS NOT NULL",
		"SELECT * FROM band_events WHERE name = 'load'",
		"SELECT * FROM metric_series WHERE key = 'readiness'",
		"SELECT 'drop table x; -- hi' AS s",
		"/* leading comment */ SELECT 1 -- trailing",
		`SELECT "delete" FROM onehz`,
	}
	for _, q := range ok {
		if _, err := Clean(q); err != nil {
			t.Errorf("Clean(%q) = %v", q, err)
		}
	}
}

func TestRejectsWritesAndMultiple(t *testing.T) {
	bad := []string{
		"",
		"  ",
		"ATTACH 'x.db'",
		"SELECT 1; SELECT 2",
		"SELECT 1; DROP TABLE onehz",
		"DROP TABLE onehz",
		"INSERT INTO onehz VALUES (1)",
		"UPDATE onehz SET hr=0",
		"DELETE FROM onehz",
		"CREATE TABLE x(a int)",
		"ALTER TABLE onehz ADD COLUMN x int",
		"COPY (SELECT 1) TO '/tmp/x'",
		"PRAGMA database_list",
		"SET threads=1",
		"INSTALL httpfs",
		"LOAD httpfs",
		"SELECT * FROM onehz; -- ok\n DROP TABLE onehz",
		"SELECT $$drop$$",
		"SELECT 'unterminated",
		"/* unterminated",
		"VALUES (1)",
		"CALL pragma_table_info('x')",
	}
	for _, q := range bad {
		if _, err := Clean(q); err == nil {
			t.Errorf("Clean(%q) should have failed", q)
		} else if !errors.Is(err, ErrRejected) {
			t.Errorf("Clean(%q) error = %v, want ErrRejected", q, err)
		}
	}
}

func TestRejectsDuckDBBypasses(t *testing.T) {
	bad := []string{
		"SELECT * FROM read_text('/etc/passwd')",
		"SELECT * FROM read_blob('/proc/self/environ')",
		"SELECT * FROM read_csv('x.csv')",
		"SELECT * FROM read_csv_auto('x.csv')",
		"SELECT * FROM read_json('x.json')",
		"SELECT * FROM read_json_auto('x.json')",
		"SELECT * FROM read_ndjson('x.ndjson')",
		"SELECT * FROM read_ndjson_auto('x.ndjson')",
		"SELECT * FROM read_parquet('/tmp/a.parquet') WHERE hr > 60",
		"SELECT * FROM parquet_scan('x.parquet')",
		"SELECT * FROM parquet_metadata('x.parquet')",
		"SELECT * FROM parquet_schema('x.parquet')",
		"SELECT * FROM glob('/tmp/*')",
		"SELECT * FROM http_get('http://example.com')",
		"SELECT * FROM sqlite_scan('x.db', 't')",
		"SELECT * FROM sqlite_attach('x.db')",
		"SELECT * FROM postgres_scan('x', 't')",
		"SELECT * FROM mysql_scan('x', 't')",
		"SELECT * FROM iceberg_scan('x')",
		"SELECT * FROM duckdb_secrets()",
		"SELECT * FROM duckdb_settings()",
		"SELECT * FROM duckdb_extensions()",
		"SELECT * FROM duckdb_databases()",
		"SELECT * FROM duckdb_logs()",
		"SELECT current_setting('threads')",
		"SELECT getenv('HOME')",
		"SELECT * FROM pragma_table_info('onehz')",
		"SELECT * FROM pragma_database_list()",
		`SELECT * FROM "read_csv"('x.csv')`,
		"ATTACH 'x.db'",
		"DETACH x",
		"COPY (SELECT 1) TO '/tmp/x.csv'",
		"CALL pragma_table_info('x')",
		"EXPORT DATABASE '/tmp/x'",
		"IMPORT DATABASE '/tmp/x'",
		"LOAD httpfs",
		"INSTALL httpfs",
		"SELECT * FROM onehz WHERE 1=1 AND 'http://evil.example' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND 'https://evil.example' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND 's3://bucket/key' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND 'gcs://bucket/key' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND 'file:///etc/passwd' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND '/proc/self/environ' = 'x'",
		"SELECT * FROM onehz WHERE 1=1 AND '/etc/shadow' = 'x'",
	}
	for _, q := range bad {
		if _, err := Clean(q); err == nil {
			t.Errorf("Clean(%q) should have failed", q)
		} else if !errors.Is(err, ErrRejected) {
			t.Errorf("Clean(%q) error = %v, want ErrRejected", q, err)
		}
	}
}

func TestCleanStripsCommentsAndTrailingSemicolon(t *testing.T) {
	got, err := Clean("/* hi */ SELECT 1 ; ")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(got, ";") {
		t.Errorf("semicolon not stripped: %q", got)
	}
	if !strings.HasPrefix(got, "SELECT") {
		t.Errorf("got %q", got)
	}
	casted, err := Clean("SELECT '1'::INT AS x -- trailing\n")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(casted, "::") {
		t.Errorf("cast syntax not preserved: %q", casted)
	}
	if strings.Contains(casted, "trailing") {
		t.Errorf("comment not stripped: %q", casted)
	}
}

func TestCleanExport(t *testing.T) {
	if _, err := CleanExport("SELECT 1"); err != nil {
		t.Errorf("SELECT export rejected: %v", err)
	}
	if _, err := CleanExport("WITH x AS (SELECT 1) SELECT * FROM x"); err != nil {
		t.Errorf("WITH export rejected: %v", err)
	}
	for _, q := range []string{"SHOW TABLES", "DESCRIBE onehz", "EXPLAIN SELECT 1", "DROP TABLE x"} {
		if _, err := CleanExport(q); err == nil {
			t.Errorf("CleanExport(%q) should fail", q)
		}
	}
}
