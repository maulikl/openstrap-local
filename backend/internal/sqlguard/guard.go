// Package sqlguard enforces the read-only contract of the SQL Workbench.
//
// The check is deliberately conservative: SQL is tokenised so keywords inside
// strings or quoted identifiers cannot trip it, comments are removed, multiple
// statements are rejected, and only SELECT / WITH / EXPLAIN / DESCRIBE / SHOW
// may lead. Any statement-changing keyword is refused even if nested.
package sqlguard

import (
	"errors"
	"fmt"
	"strings"
)

// ErrRejected is wrapped by every validation failure.
var ErrRejected = errors.New("sql rejected")

func reject(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrRejected, fmt.Sprintf(format, args...))
}

var blocklist = map[string]bool{
	"attach": true, "detach": true, "copy": true, "install": true, "load": true,
	"pragma": true, "set": true, "reset": true, "insert": true, "update": true,
	"delete": true, "drop": true, "create": true, "alter": true, "truncate": true,
	"replace": true, "merge": true, "export": true, "import": true,
	"checkpoint": true, "vacuum": true, "grant": true, "revoke": true, "call": true,
	"begin": true, "commit": true, "rollback": true, "savepoint": true, "release": true,
	"put": true, "get": true,
}

// blockedFunctions lists DuckDB file / network / metadata table functions.
var blockedFunctions = map[string]bool{
	"read_text": true, "read_blob": true, "read_csv": true, "read_csv_auto": true,
	"read_json": true, "read_json_auto": true, "read_ndjson": true, "read_ndjson_auto": true,
	"read_parquet": true, "parquet_scan": true, "parquet_metadata": true, "parquet_schema": true,
	"glob": true, "http_get": true, "sqlite_scan": true, "sqlite_attach": true,
	"postgres_scan": true, "mysql_scan": true, "iceberg_scan": true,
	"duckdb_secrets": true, "duckdb_settings": true, "duckdb_extensions": true,
	"duckdb_databases": true, "duckdb_logs": true, "current_setting": true, "getenv": true,
}

// blockedSchemes and blockedPaths cover DuckDB filesystem/network readers even
// when invoked through a synonym not enumerated above.
var blockedSchemes = []string{
	"http://", "https://", "s3://", "gcs://", "file://",
}

var blockedPaths = []string{"/proc/", "/etc/"}

func isBlockedFunction(name string) bool {
	return blocklist[name] || isBlockedTableFunction(name)
}

func isBlockedTableFunction(name string) bool {
	if blockedFunctions[name] {
		return true
	}
	// PRAGMA table functions (pragma_table_info, pragma_storage_info, ...).
	return strings.HasPrefix(name, "pragma_")
}

func containsBlockedLocation(s string) bool {
	lower := strings.ToLower(s)
	for _, scheme := range blockedSchemes {
		if strings.Contains(lower, scheme) {
			return true
		}
	}
	for _, p := range blockedPaths {
		if strings.Contains(lower, p) {
			return true
		}
	}
	return false
}

var leadAllow = map[string]bool{
	"select": true, "with": true, "explain": true, "describe": true, "show": true,
}

// Token is one lexical unit. Kind is "word", "quoted", "string", "number" or
// "punct".
type Token struct {
	Kind string
	Text string
}

// Tokenize splits SQL into tokens, removing comments. It returns an error for
// unterminated strings/comments.
func Tokenize(sql string) ([]Token, error) {
	var out []Token
	i := 0
	n := len(sql)
	for i < n {
		c := sql[i]
		switch {
		case c == ' ' || c == '\t' || c == '\r' || c == '\n':
			i++
		case c == '-' && i+1 < n && sql[i+1] == '-':
			i += 2
			for i < n && sql[i] != '\n' {
				i++
			}
		case c == '/' && i+1 < n && sql[i+1] == '*':
			i += 2
			closed := false
			for i+1 < n {
				if sql[i] == '*' && sql[i+1] == '/' {
					i += 2
					closed = true
					break
				}
				i++
			}
			if !closed {
				return nil, reject("unterminated block comment")
			}
		case c == '\'':
			start := i
			i++
			closed := false
			for i < n {
				if sql[i] == '\'' {
					if i+1 < n && sql[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					closed = true
					break
				}
				i++
			}
			if !closed {
				return nil, reject("unterminated string literal")
			}
			out = append(out, Token{Kind: "string", Text: sql[start:i]})
		case c == '"' || c == '`':
			quote := c
			start := i
			i++
			closed := false
			for i < n {
				if sql[i] == quote {
					closed = true
					i++
					break
				}
				i++
			}
			if !closed {
				return nil, reject("unterminated quoted identifier")
			}
			out = append(out, Token{Kind: "quoted", Text: sql[start:i]})
		case c == ';':
			out = append(out, Token{Kind: "punct", Text: ";"})
			i++
		case isWordStart(c):
			start := i
			for i < n && isWordPart(sql[i]) {
				i++
			}
			out = append(out, Token{Kind: "word", Text: sql[start:i]})
		case c >= '0' && c <= '9':
			start := i
			for i < n && (sql[i] >= '0' && sql[i] <= '9' || sql[i] == '.' || sql[i] == 'e' || sql[i] == 'E' || sql[i] == '+' || sql[i] == '-') {
				// Stop at a sign unless it directly follows an exponent.
				if (sql[i] == '+' || sql[i] == '-') && i > start {
					prev := sql[i-1]
					if prev != 'e' && prev != 'E' {
						break
					}
				}
				i++
			}
			out = append(out, Token{Kind: "number", Text: sql[start:i]})
		case c == '$':
			return nil, reject("dollar quoting is not allowed")
		default:
			out = append(out, Token{Kind: "punct", Text: string(c)})
			i++
		}
	}
	return out, nil
}

func isWordStart(c byte) bool {
	return c == '_' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
}

func isWordPart(c byte) bool {
	return isWordStart(c) || c >= '0' && c <= '9'
}

// Clean validates sql and returns it with comments removed and the single
// optional trailing semicolon stripped. The original spelling (including
// casts like :: and dotted names) is preserved.
func Clean(sql string) (string, error) {
	tokens, err := Tokenize(sql)
	if err != nil {
		return "", err
	}
	if len(tokens) == 0 {
		return "", reject("empty query")
	}
	// Reject multiple statements. A single trailing semicolon is fine.
	semi := -1
	for i, t := range tokens {
		if t.Kind == "punct" && t.Text == ";" {
			if semi != -1 {
				return "", reject("multiple statements are not allowed")
			}
			semi = i
		}
	}
	if semi != -1 && semi != len(tokens)-1 {
		return "", reject("multiple statements are not allowed")
	}
	lead := tokens[0]
	if lead.Kind != "word" || !leadAllow[strings.ToLower(lead.Text)] {
		return "", reject("only SELECT, WITH, EXPLAIN, DESCRIBE and SHOW are allowed")
	}
	for _, t := range tokens {
		switch t.Kind {
		case "word":
			lower := strings.ToLower(t.Text)
			if isBlockedFunction(lower) {
				return "", reject("keyword %q is not allowed", t.Text)
			}
		case "quoted":
			// A quoted identifier can still name a table function, e.g.
			// SELECT * FROM "read_csv"('x'). Block functions by their
			// unquoted name while leaving ordinary quoted column names alone.
			name := strings.ToLower(strings.Trim(t.Text, "\"`"))
			if isBlockedTableFunction(name) {
				return "", reject("keyword %q is not allowed", t.Text)
			}
		case "string":
			if containsBlockedLocation(t.Text) {
				return "", reject("file, network and system paths are not allowed")
			}
		}
	}
	clean, err := stripComments(sql)
	if err != nil {
		return "", err
	}
	clean = strings.TrimSpace(clean)
	if semi != -1 && strings.HasSuffix(clean, ";") {
		clean = strings.TrimSpace(clean[:len(clean)-1])
	}
	if clean == "" {
		return "", reject("empty query")
	}
	return clean, nil
}

// stripComments copies sql while removing -- and /* */ comments outside
// strings and quoted identifiers.
func stripComments(sql string) (string, error) {
	var b strings.Builder
	i, n := 0, len(sql)
	for i < n {
		c := sql[i]
		switch {
		case c == '-' && i+1 < n && sql[i+1] == '-':
			i += 2
			for i < n && sql[i] != '\n' {
				i++
			}
			b.WriteByte(' ')
		case c == '/' && i+1 < n && sql[i+1] == '*':
			i += 2
			closed := false
			for i+1 < n {
				if sql[i] == '*' && sql[i+1] == '/' {
					i += 2
					closed = true
					break
				}
				i++
			}
			if !closed {
				return "", reject("unterminated block comment")
			}
			b.WriteByte(' ')
		case c == '\'' || c == '"' || c == '`':
			quote := c
			start := i
			i++
			for i < n {
				if sql[i] == quote {
					if quote == '\'' && i+1 < n && sql[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			b.WriteString(sql[start:i])
		default:
			b.WriteByte(c)
			i++
		}
	}
	return b.String(), nil
}

// CleanExport additionally restricts exports to a single SELECT / WITH /
// EXPLAIN SELECT, because COPY cannot wrap SHOW/DESCRIBE.
func CleanExport(sql string) (string, error) {
	clean, err := Clean(sql)
	if err != nil {
		return "", err
	}
	tokens, err := Tokenize(clean)
	if err != nil {
		return "", err
	}
	if len(tokens) == 0 {
		return "", reject("empty query")
	}
	lead := strings.ToLower(tokens[0].Text)
	if lead != "select" && lead != "with" {
		return "", reject("export requires a SELECT or WITH query")
	}
	return clean, nil
}
