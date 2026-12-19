package codec

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"testing"
)

func tableOf(t *testing.T, rows []map[string]any, order []string) *Table {
	t.Helper()
	if len(rows) == 0 {
		return &Table{RowCount: 0, Columns: map[string]*Column{}, Order: order}
	}
	cols := map[string][]any{}
	for _, name := range order {
		vals := make([]any, len(rows))
		for i, row := range rows {
			vals[i] = row[name]
		}
		cols[name] = vals
	}
	tbl := &Table{RowCount: len(rows), Columns: map[string]*Column{}, Order: order}
	for _, name := range order {
		col, err := ColumnFromValues(cols[name])
		if err != nil {
			t.Fatalf("ColumnFromValues(%s): %v", name, err)
		}
		tbl.Columns[name] = col
	}
	return tbl
}

func bitsEq(a, b float64) bool { return math.Float64bits(a) == math.Float64bits(b) }

func TestOSA1RoundTripEveryKind(t *testing.T) {
	const big = int64(1) << 62
	near53 := int64(1)<<53 + 1
	rows := []map[string]any{
		{
			"rec_ts": int64(1900000000), "ints": big, "f64": 0.1,
			"f32": -0.15020000934600830, "txt": "é😀", "mixed": int64(7),
			"allnull": nil, "edges": nil,
		},
		{
			"rec_ts": int64(1900000001), "ints": -big, "f64": math.Copysign(0, -1),
			"f32": 0.5, "txt": nil, "mixed": 2.5, "allnull": nil, "edges": int64(3),
		},
		{
			"rec_ts": int64(1900000002), "ints": near53, "f64": 1e-310,
			"f32": -0.25, "txt": "é😀", "mixed": "x", "allnull": nil, "edges": int64(4),
		},
		{
			"rec_ts": int64(1900000003), "ints": -near53, "f64": 3.4028234663852886e38,
			"f32": math.Copysign(0, -1), "txt": "abc", "mixed": []byte{1, 2, 3},
			"allnull": nil, "edges": nil,
		},
	}
	order := []string{"rec_ts", "ints", "f64", "f32", "txt", "mixed", "allnull", "edges"}
	onehz := tableOf(t, rows, order)
	rr := tableOf(t, []map[string]any{
		{"rec_ts": int64(1900000000), "beat_index": int64(0), "rr_ms": int64(812)},
	}, []string{"rec_ts", "beat_index", "rr_ms"})
	b := &Bucket{OneHz: onehz, RR: rr}

	if got := onehz.Columns["ints"].Kind; got != ArchiveKindInteger {
		t.Errorf("ints kind = %d", got)
	}
	if got := onehz.Columns["f64"].Kind; got != ArchiveKindF64 {
		t.Errorf("f64 kind = %d", got)
	}
	if got := onehz.Columns["f32"].Kind; got != ArchiveKindF32 {
		t.Errorf("f32 kind = %d", got)
	}
	if got := onehz.Columns["txt"].Kind; got != ArchiveKindText {
		t.Errorf("txt kind = %d", got)
	}
	if got := onehz.Columns["mixed"].Kind; got != ArchiveKindVariant {
		t.Errorf("mixed kind = %d", got)
	}
	if got := onehz.Columns["allnull"].Kind; got != ArchiveKindNone {
		t.Errorf("allnull kind = %d", got)
	}

	blob, err := EncodeOSA1(b)
	if err != nil {
		t.Fatal(err)
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		t.Fatal(err)
	}
	expectSameTable(t, onehz, back.OneHz)
	expectSameTable(t, rr, back.RR)
	if back.OneHz.ValueAt("edges", 0) != nil || back.OneHz.ValueAt("edges", 3) != nil {
		t.Fatal("expected nil edges")
	}
	if back.OneHz.ValueAt("no_such_column", 1) != nil {
		t.Fatal("absent column should be nil")
	}
}

func expectSameTable(t *testing.T, a, b *Table) {
	t.Helper()
	if a.RowCount != b.RowCount {
		t.Fatalf("row counts %d vs %d", a.RowCount, b.RowCount)
	}
	if len(a.Order) != len(b.Order) {
		t.Fatalf("column counts %d vs %d", len(a.Order), len(b.Order))
	}
	for i := 0; i < a.RowCount; i++ {
		for _, name := range a.Order {
			x, y := a.ValueAt(name, i), b.ValueAt(name, i)
			if x == nil || y == nil {
				if x != nil || y != nil {
					t.Fatalf("row %d col %s: %v vs %v", i, name, x, y)
				}
				continue
			}
			switch xv := x.(type) {
			case float64:
				yv, ok := y.(float64)
				if !ok || !bitsEq(xv, yv) {
					t.Fatalf("row %d col %s bits differ: %v vs %v", i, name, x, y)
				}
			case []byte:
				yv, ok := y.([]byte)
				if !ok || !bytes.Equal(xv, yv) {
					t.Fatalf("row %d col %s bytes differ", i, name)
				}
			default:
				if x != y {
					t.Fatalf("row %d col %s: %#v vs %#v", i, name, x, y)
				}
			}
		}
	}
}

func inflated(t *testing.T, blob []byte) []byte {
	t.Helper()
	zr, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		t.Fatal(err)
	}
	defer zr.Close()
	raw, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

// wireKind finds the kind byte following a column name in the inflated blob.
func wireKind(t *testing.T, raw []byte, name string) byte {
	t.Helper()
	needle := []byte(name)
	for i := 0; i+len(needle) < len(raw); i++ {
		if bytes.Equal(raw[i:i+len(needle)], needle) {
			return raw[i+len(needle)]
		}
	}
	t.Fatalf("column %q not found", name)
	return 0
}

func TestOSA1DecimalSelection(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 500; i++ {
		ax := float64((i*37%2001)-1000) / 10000
		temp := 33 + float64(i%50)/100
		near := float64(i) / 10
		if i == 250 {
			near = math.Nextafter(0.3, 1)
		}
		negzero := float64(i)/4 + 0.1
		if i == 3 {
			negzero = math.Copysign(0, -1)
		}
		var sparse any
		if i%2 == 1 {
			sparse = float64(i) / 1000
		}
		rows = append(rows, map[string]any{
			"rec_ts": int64(1900000000 + i), "ax": ax, "temp": temp,
			"near": near, "negzero": negzero, "sparse": sparse,
		})
	}
	tbl := tableOf(t, rows, []string{"rec_ts", "ax", "temp", "near", "negzero", "sparse"})
	blob, err := EncodeOSA1(&Bucket{OneHz: tbl, RR: &Table{Columns: map[string]*Column{}, Order: []string{}}})
	if err != nil {
		t.Fatal(err)
	}
	raw := inflated(t, blob)
	if got := wireKind(t, raw, "ax"); got != ArchiveKindDecimal {
		t.Errorf("ax wire kind = %d, want decimal", got)
	}
	if got := wireKind(t, raw, "temp"); got != ArchiveKindDecimal {
		t.Errorf("temp wire kind = %d, want decimal", got)
	}
	if got := wireKind(t, raw, "sparse"); got != ArchiveKindDecimal {
		t.Errorf("sparse wire kind = %d, want decimal", got)
	}
	if got := wireKind(t, raw, "near"); got != ArchiveKindF64 {
		t.Errorf("near wire kind = %d, want f64", got)
	}
	if got := wireKind(t, raw, "negzero"); got != ArchiveKindF64 {
		t.Errorf("negzero wire kind = %d, want f64", got)
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		t.Fatal(err)
	}
	expectSameTable(t, tbl, back.OneHz)
	if Fingerprint(back) != Fingerprint(&Bucket{OneHz: tbl, RR: back.RR}) {
		t.Fatal("fingerprint mismatch after round trip")
	}
}

func TestOSA1EdgeDoubles(t *testing.T) {
	edges := []float64{
		math.Copysign(0, -1), math.NaN(), math.Inf(1), math.Inf(-1),
		5e-324, 1e-310, 9007199254740991.0, 9007199254740994.0,
		0.1 + 0.2, math.Float64frombits(math.Float64bits(0.1234) + 1),
		math.Float64frombits(math.Float64bits(0.1234) - 1), 0.1234,
	}
	var rows []map[string]any
	for i, e := range edges {
		rows = append(rows, map[string]any{"rec_ts": int64(1900000000 + i), "edge": e, "grid": float64(i) / 100})
	}
	tbl := tableOf(t, rows, []string{"rec_ts", "edge", "grid"})
	blob, err := EncodeOSA1(&Bucket{OneHz: tbl, RR: &Table{Columns: map[string]*Column{}, Order: []string{}}})
	if err != nil {
		t.Fatal(err)
	}
	raw := inflated(t, blob)
	if got := wireKind(t, raw, "edge"); got != ArchiveKindF64 {
		t.Errorf("edge wire kind = %d, want f64", got)
	}
	if got := wireKind(t, raw, "grid"); got != ArchiveKindDecimal {
		t.Errorf("grid wire kind = %d, want decimal", got)
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		t.Fatal(err)
	}
	expectSameTable(t, tbl, back.OneHz)
}

func TestOSA1RejectsBadBlobs(t *testing.T) {
	tbl := tableOf(t, []map[string]any{
		{"rec_ts": int64(1), "hr": int64(60)},
	}, []string{"rec_ts", "hr"})
	blob, err := EncodeOSA1(&Bucket{OneHz: tbl, RR: &Table{Columns: map[string]*Column{}, Order: []string{}}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := DecodeOSA1(blob, 2); err == nil {
		t.Error("codec != 1 should fail")
	}
	if _, err := DecodeOSA1(blob[:10], OSA1CodecID); err == nil {
		t.Error("truncated blob should fail")
	}
	if _, err := DecodeOSA1(nil, OSA1CodecID); err == nil {
		t.Error("empty blob should fail")
	}

	raw := inflated(t, blob)
	raw[4] = 0x7f // format version
	if _, err := DecodeOSA1(compress(t, raw), OSA1CodecID); err == nil {
		t.Error("bad version should fail")
	}

	raw = inflated(t, blob)
	at := bytes.Index(raw, []byte("hr")) + 2
	raw[at] = 99
	if _, err := DecodeOSA1(compress(t, raw), OSA1CodecID); err == nil {
		t.Error("unknown kind should fail")
	}

	raw = inflated(t, blob)
	raw = append(raw, 0)
	if _, err := DecodeOSA1(compress(t, raw), OSA1CodecID); err == nil {
		t.Error("trailing bytes should fail")
	}

	// Corrupt the zlib stream.
	corrupt := append([]byte(nil), blob...)
	corrupt[len(corrupt)/2] ^= 0xff
	if _, err := DecodeOSA1(corrupt, OSA1CodecID); err == nil {
		t.Error("corrupt zlib should fail")
	}
}

func compress(t *testing.T, raw []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zlib.NewWriter(&buf)
	if _, err := zw.Write(raw); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestOSA1Fingerprint(t *testing.T) {
	mk := func(hr int64) *Table {
		var rows []map[string]any
		for i := 0; i < 10; i++ {
			rows = append(rows, map[string]any{
				"rec_ts": int64(1900000000 + i), "hr": hr, "ax": 0.5, "src": "band",
			})
		}
		return tableOf(t, rows, []string{"rec_ts", "hr", "ax", "src"})
	}
	empty := &Table{Columns: map[string]*Column{}, Order: []string{}}
	base := &Bucket{OneHz: mk(60), RR: empty}
	fp := Fingerprint(base)
	if Fingerprint(&Bucket{OneHz: mk(60), RR: empty}) != fp {
		t.Fatal("fingerprints should match")
	}
	for _, changed := range []any{int64(61), float64(60), "60", nil} {
		tbl := mk(60)
		col, _ := ColumnFromValues([]any{changed})
		tbl.Columns["hr"] = padColumn(col, tbl.RowCount)
		if Fingerprint(&Bucket{OneHz: tbl, RR: empty}) == fp {
			t.Fatalf("fingerprint should change for hr=%v", changed)
		}
	}
	blob, err := EncodeOSA1(base)
	if err != nil {
		t.Fatal(err)
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		t.Fatal(err)
	}
	if Fingerprint(back) != fp {
		t.Fatal("fingerprint should survive round trip")
	}
}

func padColumn(single *Column, n int) *Column {
	out := &Column{RowCount: n, Nulls: make([]byte, (n+7)>>3)}
	// row 4 is the changed value; all other rows 60 (matching mk).
	out.Nulls = nil
	switch single.Kind {
	case ArchiveKindInteger:
		out.Kind = ArchiveKindInteger
		out.Ints = make([]int64, n)
		for i := range out.Ints {
			out.Ints[i] = 60
		}
		out.Ints[4] = single.Ints[0]
	case ArchiveKindF64, ArchiveKindF32:
		out.Kind = ArchiveKindF64
		out.Doubles = make([]float64, n)
		for i := range out.Doubles {
			out.Doubles[i] = 60
		}
		out.Doubles[4] = single.Doubles[0]
	case ArchiveKindText:
		out.Kind = ArchiveKindText
		out.Dict = single.Dict
		out.Codes = make([]int32, n)
		out.Codes[4] = single.Codes[0]
	case ArchiveKindNone:
		out.Kind = ArchiveKindNone
		out.Nulls = make([]byte, (n+7)>>3)
		for i := 0; i < n; i++ {
			out.Nulls[i>>3] |= 1 << (uint(i) & 7)
		}
	}
	return out
}

func TestOSA1EncodeMergeVerify(t *testing.T) {
	var rows []map[string]any
	for i := 0; i < 200; i++ {
		rows = append(rows, map[string]any{"rec_ts": int64(1900000000 + i), "hr": int64(60 + i%9)})
	}
	tbl := tableOf(t, rows, []string{"rec_ts", "hr"})
	b := &Bucket{OneHz: tbl, RR: &Table{Columns: map[string]*Column{}, Order: []string{}}}
	w, err := EncodeMergeVerify(b)
	if err != nil {
		t.Fatal(err)
	}
	if w.OneHzRows != 200 {
		t.Errorf("onehz rows = %d", w.OneHzRows)
	}
	if w.FromTs == nil || *w.FromTs != 1900000000 || w.ToTs == nil || *w.ToTs != 1900000199 {
		t.Errorf("range = %v..%v", w.FromTs, w.ToTs)
	}
}

func TestOSA1RejectsOverlongVarint(t *testing.T) {
	// 11 continuation bytes: a uvarint must never exceed 10 bytes.
	raw := []byte("OSA1")
	raw = append(raw, OSA1FormatVersion, 2) // format version, table count
	raw = append(raw, bytes.Repeat([]byte{0x80}, 11)...)
	if _, err := DecodeOSA1(compress(t, raw), OSA1CodecID); err == nil {
		t.Fatal("overlong varint should be rejected")
	} else if !errors.Is(err, ErrOSA1) {
		t.Fatalf("error = %v, want ErrOSA1", err)
	}
	// A tenth byte > 1 overflows a uint64 varint.
	raw = []byte("OSA1")
	raw = append(raw, OSA1FormatVersion, 2)
	raw = append(raw, bytes.Repeat([]byte{0x80}, 9)...)
	raw = append(raw, 0x02)
	if _, err := DecodeOSA1(compress(t, raw), OSA1CodecID); err == nil {
		t.Fatal("overflowing varint should be rejected")
	}
	// Directly exercise the reader on both malformed shapes.
	for _, buf := range [][]byte{
		bytes.Repeat([]byte{0x80}, 11),
		append(bytes.Repeat([]byte{0x80}, 9), 0x02),
	} {
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("reader accepted malformed varint %x", buf)
				}
			}()
			r := &osa1Reader{b: buf}
			_ = r.uvarint()
		}()
	}
}

func TestOSA1VariantBlobAndNullBitmapLSB(t *testing.T) {
	rows := []map[string]any{
		{"rec_ts": int64(1), "v": int64(10)},
		{"rec_ts": int64(2), "v": "text"},
		{"rec_ts": int64(3), "v": 1.5},
		{"rec_ts": int64(4), "v": []byte{0xde, 0xad}},
		{"rec_ts": int64(5), "v": int64(50)},
		{"rec_ts": int64(6), "v": nil},
		{"rec_ts": int64(7), "v": nil},
		{"rec_ts": int64(8), "v": nil},
		{"rec_ts": int64(9), "v": nil},
	}
	tbl := tableOf(t, rows, []string{"rec_ts", "v"})
	blob, err := EncodeOSA1(&Bucket{OneHz: tbl, RR: &Table{Columns: map[string]*Column{}, Order: []string{}}})
	if err != nil {
		t.Fatal(err)
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		t.Fatal(err)
	}
	if back.OneHz.Columns["v"].Kind != ArchiveKindVariant {
		t.Fatalf("kind = %d", back.OneHz.Columns["v"].Kind)
	}
	// LSB-first bitmap: rows 5..8 NULL.
	if back.OneHz.ValueAt("v", 4) != int64(50) {
		t.Errorf("row 4 = %v", back.OneHz.ValueAt("v", 4))
	}
	for i := 5; i < 9; i++ {
		if back.OneHz.ValueAt("v", i) != nil {
			t.Errorf("row %d should be NULL", i)
		}
	}
	if got, ok := back.OneHz.ValueAt("v", 3).([]byte); !ok || !bytes.Equal(got, []byte{0xde, 0xad}) {
		t.Errorf("blob = %v", back.OneHz.ValueAt("v", 3))
	}
	_ = binary.LittleEndian
}
