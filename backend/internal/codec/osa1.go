// Package codec implements the pure-Go decoders for OpenStrap Edge's two
// on-disk wire formats:
//
//   - OSA1: the zlib-compressed columnar substrate_archive blob
//     (decoded_onehz + decoded_rr for one device/day bucket)
//   - series_codec: the compact intra-day curve shapes stored inside
//     day_result.payload_json
//
// Both formats are implemented from the upstream Dart sources in
// OpenStrap/edge (lib/data/substrate_archive_codec.dart and
// lib/data/series_codec.dart) so a snapshot written by the phone reads back
// bit-identically here. Nothing is guessed at: unknown kinds, version bytes,
// overlong varints and trailing bytes are all rejected.
package codec

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"sort"
)

// ArchiveKind is the storage kind byte written into an OSA1 blob. These are
// wire values — never renumber them.
const (
	ArchiveKindNone    = 0 // every value NULL — no payload
	ArchiveKindInteger = 1 // zigzag delta varints
	ArchiveKindF64     = 2 // 8 byte planes
	ArchiveKindF32     = 3 // 4 byte planes, only when float32 is bit-exact
	ArchiveKindText    = 4 // dictionary + varint indices
	ArchiveKindVariant = 5 // tagged per-value
	// ArchiveKindDecimal is f64 values that are all exactly n / 10^k: a u8 k,
	// then n as zigzag delta varints. Wire-only — it decodes to an F64 column.
	ArchiveKindDecimal = 6
)

// OSA1 format constants.
const (
	OSA1CodecID       = 1
	OSA1FormatVersion = 1
	OSA1MaxRows       = 1 << 24
	OSA1MaxCols       = 4096
	// OSA1MaxCells bounds the total cells in one archived table.
	OSA1MaxCells = 64_000_000
	// OSA1MaxDecompressed bounds the inflated OSA1 payload (256 MiB).
	OSA1MaxDecompressed = 256 << 20
	// OSA1MaxTextDictBytes bounds the sum of dictionary string bytes.
	OSA1MaxTextDictBytes = 64 << 20
)

var osa1Magic = [4]byte{'O', 'S', 'A', '1'}

// ErrOSA1 identifies a malformed or unsupported OSA1 blob.
var ErrOSA1 = errors.New("osa1: invalid archive")

func osa1Errf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrOSA1, fmt.Sprintf(format, args...))
}

// Column is one decoded OSA1 column. Exactly one of Ints, Doubles, Dict/Codes
// or Values is populated according to Kind (None has none of them).
type Column struct {
	Kind     int
	RowCount int
	// Nulls is a packed bitmap where bit i set means row i is NULL. Nil when
	// the column has no NULLs at all.
	Nulls   []byte
	Ints    []int64
	Doubles []float64
	Dict    []string
	Codes   []int32
	Values  []any
}

// IsNull reports whether row is NULL (or absent, for a None column).
func (c *Column) IsNull(row int) bool {
	if c == nil || c.Kind == ArchiveKindNone {
		return true
	}
	if c.Nulls == nil {
		return false
	}
	return (c.Nulls[row>>3]>>(uint(row)&7))&1 == 1
}

// ValueAt returns the decoded value at row, preserving NULL as nil.
func (c *Column) ValueAt(row int) any {
	if c == nil || row < 0 || row >= c.RowCount || c.IsNull(row) {
		return nil
	}
	switch c.Kind {
	case ArchiveKindInteger:
		return c.Ints[row]
	case ArchiveKindF64, ArchiveKindF32:
		return c.Doubles[row]
	case ArchiveKindText:
		code := c.Codes[row]
		if code < 0 || int(code) >= len(c.Dict) {
			return nil
		}
		return c.Dict[code]
	case ArchiveKindVariant:
		return c.Values[row]
	default:
		return nil
	}
}

// Table is one archived table (onehz or rr), column by column in archive row
// order. Order records the column directory order.
type Table struct {
	RowCount int
	Columns  map[string]*Column
	Order    []string
}

// ValueAt returns a cell, or nil when the column is absent from the blob.
func (t *Table) ValueAt(column string, row int) any {
	if t == nil {
		return nil
	}
	return t.Columns[column].ValueAt(row)
}

// RowAt returns a row as a map, optionally projected to only.
func (t *Table) RowAt(row int, only []string) map[string]any {
	out := make(map[string]any)
	if t == nil {
		return out
	}
	names := only
	if names == nil {
		names = t.Order
	}
	for _, name := range names {
		out[name] = t.ValueAt(name, row)
	}
	return out
}

// Bucket is the two tables of one (device_id, utc_day) bucket.
type Bucket struct {
	OneHz *Table
	RR    *Table
}

// ArchiveWrite is the result of a verified encode. Used by tests and by
// callers that want to re-emit an archive.
type ArchiveWrite struct {
	Blob        []byte
	RawBytes    int
	Fingerprint uint64
	OneHzRows   int
	RRRows      int
	FromTs      *int64
	ToTs        *int64
}

// DecodeOSA1 inflates and decodes an OSA1 substrate_archive blob. codecID is
// the substrate_archive.codec column; anything other than 1 is rejected.
func DecodeOSA1(blob []byte, codecID int) (b *Bucket, err error) {
	defer func() {
		if r := recover(); r != nil {
			b = nil
			if e, ok := r.(error); ok {
				err = e
			} else {
				err = osa1Errf("%v", r)
			}
		}
	}()
	if codecID != OSA1CodecID {
		return nil, osa1Errf("unsupported codec %d", codecID)
	}
	zr, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil, osa1Errf("zlib: %v", err)
	}
	defer zr.Close()
	raw, err := io.ReadAll(io.LimitReader(zr, OSA1MaxDecompressed+1))
	if err != nil {
		return nil, osa1Errf("zlib: %v", err)
	}
	if len(raw) > OSA1MaxDecompressed {
		return nil, osa1Errf("decompressed payload exceeds %d bytes", OSA1MaxDecompressed)
	}
	return decodeOSA1Raw(raw)
}

func decodeOSA1Raw(raw []byte) (*Bucket, error) {
	r := &osa1Reader{b: raw}
	var magic [4]byte
	for i := range magic {
		magic[i] = r.byte()
	}
	if magic != osa1Magic {
		return nil, osa1Errf("bad magic %q", magic[:])
	}
	if v := r.byte(); v != OSA1FormatVersion {
		return nil, osa1Errf("unknown format version %d", v)
	}
	if n := r.uvarint(); n != 2 {
		return nil, osa1Errf("bad table count %d", n)
	}
	tables := make([]*Table, 2)
	for ti := 0; ti < 2; ti++ {
		rows := r.uvarint()
		cols := r.uvarint()
		if rows > OSA1MaxRows || cols > OSA1MaxCols || rows*cols > OSA1MaxCells {
			return nil, osa1Errf("implausible table size rows=%d cols=%d", rows, cols)
		}
		type dirEnt struct {
			name     string
			kind     int
			hasNulls bool
			length   uint64
		}
		dir := make([]dirEnt, 0, cols)
		for c := uint64(0); c < cols; c++ {
			nameBytes := r.bytes(r.uvarint())
			name := string(nameBytes)
			kind := int(r.byte())
			hasNulls := r.byte() == 1
			length := r.uvarint()
			dir = append(dir, dirEnt{name, kind, hasNulls, length})
		}
		t := &Table{
			RowCount: int(rows),
			Columns:  make(map[string]*Column, len(dir)),
			Order:    make([]string, 0, len(dir)),
		}
		for _, e := range dir {
			payload := r.bytes(e.length)
			col, err := decodeOSA1Column(payload, e.kind, e.hasNulls, int(rows))
			if err != nil {
				return nil, err
			}
			t.Columns[e.name] = col
			t.Order = append(t.Order, e.name)
		}
		tables[ti] = t
	}
	if !r.done() {
		return nil, osa1Errf("trailing bytes")
	}
	return &Bucket{OneHz: tables[0], RR: tables[1]}, nil
}

func decodeOSA1Column(payload []byte, kind int, hasNulls bool, n int) (*Column, error) {
	r := &osa1Reader{b: payload}
	if kind == ArchiveKindNone {
		if !r.done() {
			return nil, osa1Errf("NULL column has a payload")
		}
		return &Column{Kind: ArchiveKindNone, RowCount: n}, nil
	}
	var nulls []byte
	if hasNulls {
		nulls = append([]byte(nil), r.bytes(uint64((n+7)>>3))...)
	}
	isNull := func(i int) bool {
		return nulls != nil && (nulls[i>>3]>>(uint(i)&7))&1 == 1
	}
	col := &Column{Kind: kind, RowCount: n, Nulls: nulls}
	switch kind {
	case ArchiveKindInteger:
		col.Ints = make([]int64, n)
		var prev int64
		for i := 0; i < n; i++ {
			if isNull(i) {
				continue
			}
			prev += r.svarint()
			col.Ints[i] = prev
		}
	case ArchiveKindF64, ArchiveKindF32:
		width := 8
		if kind == ArchiveKindF32 {
			width = 4
		}
		present := make([]int, 0, n)
		for i := 0; i < n; i++ {
			if !isNull(i) {
				present = append(present, i)
			}
		}
		m := len(present)
		planes := r.bytes(uint64(m * width))
		col.Doubles = make([]float64, n)
		for j, row := range present {
			var bits uint64
			for k := 0; k < width; k++ {
				bits |= uint64(planes[k*m+j]) << (8 * uint(k))
			}
			if width == 8 {
				col.Doubles[row] = math.Float64frombits(bits)
			} else {
				col.Doubles[row] = float64(math.Float32frombits(uint32(bits)))
			}
		}
	case ArchiveKindText:
		dictLen := r.uvarint()
		if dictLen > uint64(n) {
			return nil, osa1Errf("bad dictionary length")
		}
		col.Dict = make([]string, 0, dictLen)
		var dictBytes uint64
		for d := uint64(0); d < dictLen; d++ {
			n := r.uvarint()
			if n > OSA1MaxTextDictBytes || dictBytes > OSA1MaxTextDictBytes-n {
				return nil, osa1Errf("text dictionary exceeds %d bytes", OSA1MaxTextDictBytes)
			}
			dictBytes += n
			col.Dict = append(col.Dict, string(r.bytes(n)))
		}
		col.Codes = make([]int32, n)
		for i := 0; i < n; i++ {
			if isNull(i) {
				continue
			}
			code := r.uvarint()
			if code >= dictLen {
				return nil, osa1Errf("bad text code %d", code)
			}
			col.Codes[i] = int32(code)
		}
	case ArchiveKindVariant:
		col.Values = make([]any, n)
		for i := 0; i < n; i++ {
			if isNull(i) {
				continue
			}
			switch tag := r.byte(); tag {
			case 1:
				col.Values[i] = r.svarint()
			case 2:
				col.Values[i] = math.Float64frombits(binary.LittleEndian.Uint64(r.bytes(8)))
			case 3:
				col.Values[i] = string(r.bytes(r.uvarint()))
			case 4:
				col.Values[i] = append([]byte(nil), r.bytes(r.uvarint())...)
			default:
				return nil, osa1Errf("bad variant tag %d", tag)
			}
		}
	case ArchiveKindDecimal:
		k := int(r.byte())
		if k < 1 || k >= len(pow10) {
			return nil, osa1Errf("bad decimal scale %d", k)
		}
		col.Kind = ArchiveKindF64 // decimal is a wire encoding only
		col.Doubles = make([]float64, n)
		var prev int64
		for i := 0; i < n; i++ {
			if isNull(i) {
				continue
			}
			prev += r.svarint()
			if !(math.Abs(float64(prev)) < two53) {
				return nil, osa1Errf("decimal numerator out of range")
			}
			col.Doubles[i] = float64(prev) / pow10[k]
		}
	default:
		return nil, osa1Errf("unknown column kind %d", kind)
	}
	if !r.done() {
		return nil, osa1Errf("column payload length mismatch")
	}
	return col, nil
}

// EncodeOSA1 serializes and zlib-compresses a bucket. It exists so tests (and
// users exporting a bucket) can exercise the exact upstream wire format.
func EncodeOSA1(b *Bucket) ([]byte, error) {
	raw, err := encodeOSA1Raw(b)
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	zw, err := zlib.NewWriterLevel(&buf, 6)
	if err != nil {
		return nil, err
	}
	if _, err := zw.Write(raw); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// EncodeMergeVerify encodes b, decodes it again and checks fingerprint and row
// counts. A codec bug therefore costs storage, never data.
func EncodeMergeVerify(b *Bucket) (*ArchiveWrite, error) {
	blob, err := EncodeOSA1(b)
	if err != nil {
		return nil, err
	}
	back, err := DecodeOSA1(blob, OSA1CodecID)
	if err != nil {
		return nil, osa1Errf("read-back verification failed: %v", err)
	}
	fp := Fingerprint(b)
	if back.OneHz.RowCount != b.OneHz.RowCount ||
		back.RR.RowCount != b.RR.RowCount ||
		Fingerprint(back) != fp {
		return nil, osa1Errf("archive blob failed read-back verification")
	}
	var lo, hi *int64
	for _, t := range []*Table{b.OneHz, b.RR} {
		for row := 0; row < t.RowCount; row++ {
			ts, ok := toInt64(t.ValueAt("rec_ts", row))
			if !ok {
				continue
			}
			if lo == nil || ts < *lo {
				v := ts
				lo = &v
			}
			if hi == nil || ts > *hi {
				v := ts
				hi = &v
			}
		}
	}
	return &ArchiveWrite{
		Blob:        blob,
		RawBytes:    len(rawBytes(blob)),
		Fingerprint: fp,
		OneHzRows:   b.OneHz.RowCount,
		RRRows:      b.RR.RowCount,
		FromTs:      lo,
		ToTs:        hi,
	}, nil
}

func rawBytes(blob []byte) []byte {
	zr, err := zlib.NewReader(bytes.NewReader(blob))
	if err != nil {
		return nil
	}
	defer zr.Close()
	raw, _ := io.ReadAll(zr)
	return raw
}

func encodeOSA1Raw(b *Bucket) ([]byte, error) {
	if b == nil || b.OneHz == nil || b.RR == nil {
		return nil, osa1Errf("nil bucket")
	}
	w := &osa1Writer{}
	w.bytes(osa1Magic[:])
	w.byte(OSA1FormatVersion)
	w.uvarint(2)
	for _, t := range []*Table{b.OneHz, b.RR} {
		if t.RowCount > OSA1MaxRows || len(t.Order) > OSA1MaxCols {
			return nil, osa1Errf("table too large")
		}
		payloads := make([][]byte, 0, len(t.Order))
		w.uvarint(uint64(t.RowCount))
		w.uvarint(uint64(len(t.Order)))
		for _, name := range t.Order {
			c := t.Columns[name]
			if c == nil {
				return nil, osa1Errf("missing column %q in order", name)
			}
			if c.RowCount != t.RowCount {
				return nil, osa1Errf("column %q row count mismatch", name)
			}
			hasNulls := c.Kind != ArchiveKindNone && c.Nulls != nil
			wireKind := c.Kind
			var payload []byte
			if c.Kind == ArchiveKindF64 {
				if k := decimalScale(c); k > 0 {
					wireKind = ArchiveKindDecimal
					payload = encodeDecimalColumn(c, hasNulls, k)
				}
			}
			if payload == nil {
				var err error
				payload, err = encodeColumnPayload(c, hasNulls)
				if err != nil {
					return nil, err
				}
				wireKind = c.Kind
			}
			payloads = append(payloads, payload)
			w.uvarint(uint64(len(name)))
			w.bytes([]byte(name))
			w.byte(byte(wireKind))
			if hasNulls {
				w.byte(1)
			} else {
				w.byte(0)
			}
			w.uvarint(uint64(len(payload)))
		}
		for _, p := range payloads {
			w.bytes(p)
		}
	}
	return w.b, nil
}

func encodeColumnPayload(c *Column, hasNulls bool) ([]byte, error) {
	w := &osa1Writer{}
	if c.Kind == ArchiveKindNone {
		return w.b, nil
	}
	if hasNulls {
		w.bytes(c.Nulls)
	}
	n := c.RowCount
	switch c.Kind {
	case ArchiveKindInteger:
		var prev int64
		for i := 0; i < n; i++ {
			if c.IsNull(i) {
				continue
			}
			v := c.Ints[i]
			w.svarint(v - prev)
			prev = v
		}
	case ArchiveKindF64, ArchiveKindF32:
		width := 8
		if c.Kind == ArchiveKindF32 {
			width = 4
		}
		present := make([]int, 0, n)
		for i := 0; i < n; i++ {
			if !c.IsNull(i) {
				present = append(present, i)
			}
		}
		m := len(present)
		planes := make([]byte, m*width)
		for j, row := range present {
			v := c.Doubles[row]
			if width == 8 {
				binary.LittleEndian.PutUint64(planes[j*8:], math.Float64bits(v))
			} else {
				binary.LittleEndian.PutUint32(planes[j*4:], math.Float32bits(float32(v)))
			}
		}
		out := make([]byte, m*width)
		for k := 0; k < width; k++ {
			for j := 0; j < m; j++ {
				out[k*m+j] = planes[j*width+k]
			}
		}
		w.bytes(out)
	case ArchiveKindText:
		w.uvarint(uint64(len(c.Dict)))
		for _, s := range c.Dict {
			u := []byte(s)
			w.uvarint(uint64(len(u)))
			w.bytes(u)
		}
		for i := 0; i < n; i++ {
			if !c.IsNull(i) {
				w.uvarint(uint64(c.Codes[i]))
			}
		}
	case ArchiveKindVariant:
		for i := 0; i < n; i++ {
			if c.IsNull(i) {
				continue
			}
			switch v := c.Values[i].(type) {
			case int:
				w.byte(1)
				w.svarint(int64(v))
			case int64:
				w.byte(1)
				w.svarint(v)
			case float64:
				w.byte(2)
				var buf [8]byte
				binary.LittleEndian.PutUint64(buf[:], math.Float64bits(v))
				w.bytes(buf[:])
			case string:
				w.byte(3)
				u := []byte(v)
				w.uvarint(uint64(len(u)))
				w.bytes(u)
			case []byte:
				w.byte(4)
				w.uvarint(uint64(len(v)))
				w.bytes(v)
			default:
				return nil, osa1Errf("unarchivable value type %T", v)
			}
		}
	}
	return w.b, nil
}

func encodeDecimalColumn(c *Column, hasNulls bool, k int) []byte {
	w := &osa1Writer{}
	if hasNulls {
		w.bytes(c.Nulls)
	}
	w.byte(byte(k))
	var prev int64
	for i := 0; i < c.RowCount; i++ {
		if c.IsNull(i) {
			continue
		}
		n, ok := decimalNumerator(c.Doubles[i], k)
		if !ok {
			return nil
		}
		w.svarint(n - prev)
		prev = n
	}
	return w.b
}

var pow10 = [...]float64{1, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9}

const two53 = 9007199254740992.0

func decimalScale(c *Column) int {
	for k := 1; k < len(pow10); k++ {
		all := true
		for i := 0; i < c.RowCount; i++ {
			if c.IsNull(i) {
				continue
			}
			if _, ok := decimalNumerator(c.Doubles[i], k); !ok {
				all = false
				break
			}
		}
		if all {
			return k
		}
	}
	return 0
}

func decimalNumerator(v float64, k int) (int64, bool) {
	scaled := v * pow10[k]
	if !(math.Abs(scaled) < two53) {
		return 0, false
	}
	n := int64(math.Round(scaled))
	if math.Float64bits(float64(n)/pow10[k]) != math.Float64bits(v) {
		return 0, false
	}
	return n, true
}

// ColumnFromValues chooses the narrowest exact kind for vals, mirroring the
// upstream Dart ArchiveColumn.fromValues. Every value must be nil, int/int64,
// float64, string or []byte.
func ColumnFromValues(vals []any) (*Column, error) {
	n := len(vals)
	nullCount := 0
	allInt, allDouble, allString := true, true, true
	for _, v := range vals {
		switch v.(type) {
		case nil:
			nullCount++
		case int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64:
			allDouble = false
			allString = false
		case float64, float32:
			allInt = false
			allString = false
		case string:
			allInt = false
			allDouble = false
		default:
			allInt, allDouble, allString = false, false, false
		}
	}
	if nullCount == n {
		return &Column{Kind: ArchiveKindNone, RowCount: n}, nil
	}
	var nulls []byte
	if nullCount > 0 {
		nulls = make([]byte, (n+7)>>3)
		for i, v := range vals {
			if v == nil {
				nulls[i>>3] |= 1 << (uint(i) & 7)
			}
		}
	}
	col := &Column{RowCount: n, Nulls: nulls}
	if allInt {
		col.Kind = ArchiveKindInteger
		col.Ints = make([]int64, n)
		for i, v := range vals {
			if v == nil {
				continue
			}
			iv, ok := toInt64(v)
			if !ok {
				return nil, osa1Errf("not an integer: %v", v)
			}
			col.Ints[i] = iv
		}
		return col, nil
	}
	if allDouble {
		f32 := true
		col.Doubles = make([]float64, n)
		for i, v := range vals {
			if v == nil {
				continue
			}
			var f float64
			switch x := v.(type) {
			case float64:
				f = x
			case float32:
				f = float64(x)
			}
			col.Doubles[i] = f
			if f32 && !f32Exact(f) {
				f32 = false
			}
		}
		if f32 {
			col.Kind = ArchiveKindF32
		} else {
			col.Kind = ArchiveKindF64
		}
		return col, nil
	}
	if allString {
		col.Kind = ArchiveKindText
		index := make(map[string]int32)
		col.Codes = make([]int32, n)
		for i, v := range vals {
			if v == nil {
				continue
			}
			s := v.(string)
			code, ok := index[s]
			if !ok {
				code = int32(len(col.Dict))
				index[s] = code
				col.Dict = append(col.Dict, s)
			}
			col.Codes[i] = code
		}
		return col, nil
	}
	col.Kind = ArchiveKindVariant
	col.Values = make([]any, n)
	for i, v := range vals {
		switch x := v.(type) {
		case nil:
		case int:
			col.Values[i] = int64(x)
		case int64:
			col.Values[i] = x
		case float64:
			col.Values[i] = x
		case float32:
			col.Values[i] = float64(x)
		case string:
			col.Values[i] = x
		case []byte:
			col.Values[i] = x
		default:
			return nil, osa1Errf("unarchivable value type %T", v)
		}
	}
	return col, nil
}

func f32Exact(v float64) bool {
	return math.Float64bits(float64(float32(v))) == math.Float64bits(v)
}

// Fingerprint is the upstream FNV-1a-64 over a canonical serialization that is
// independent of the storage kind chosen.
func Fingerprint(b *Bucket) uint64 {
	h := &fnv64{hash: 0xcbf29ce484222325}
	if b == nil {
		return h.hash
	}
	for _, t := range []*Table{b.OneHz, b.RR} {
		if t == nil {
			h.uvarint(0)
			h.uvarint(0)
			continue
		}
		h.uvarint(uint64(t.RowCount))
		names := make([]string, len(t.Order))
		copy(names, t.Order)
		sort.Strings(names)
		h.uvarint(uint64(len(names)))
		for _, name := range names {
			h.text(name)
			c := t.Columns[name]
			for row := 0; row < t.RowCount; row++ {
				h.value(c.ValueAt(row))
			}
		}
	}
	return h.hash
}

type fnv64 struct{ hash uint64 }

func (h *fnv64) byte(b byte) {
	h.hash ^= uint64(b)
	h.hash *= 0x100000001b3
}

func (h *fnv64) bytes(b []byte) {
	for _, x := range b {
		h.byte(x)
	}
}

func (h *fnv64) uvarint(v uint64) {
	for v&^0x7f != 0 {
		h.byte(byte(v&0x7f) | 0x80)
		v >>= 7
	}
	h.byte(byte(v))
}

func (h *fnv64) text(s string) {
	u := []byte(s)
	h.uvarint(uint64(len(u)))
	h.bytes(u)
}

func (h *fnv64) value(v any) {
	switch x := v.(type) {
	case nil:
		h.byte(0)
	case int64:
		h.byte(1)
		var buf [8]byte
		binary.LittleEndian.PutUint64(buf[:], uint64(x))
		h.bytes(buf[:])
	case int:
		h.byte(1)
		var buf [8]byte
		binary.LittleEndian.PutUint64(buf[:], uint64(int64(x)))
		h.bytes(buf[:])
	case uint64:
		h.byte(1)
		var buf [8]byte
		binary.LittleEndian.PutUint64(buf[:], x)
		h.bytes(buf[:])
	case float64:
		h.byte(2)
		var buf [8]byte
		binary.LittleEndian.PutUint64(buf[:], math.Float64bits(x))
		h.bytes(buf[:])
	case float32:
		h.byte(2)
		var buf [8]byte
		binary.LittleEndian.PutUint64(buf[:], math.Float64bits(float64(x)))
		h.bytes(buf[:])
	case string:
		h.byte(3)
		h.text(x)
	case []byte:
		h.byte(4)
		h.uvarint(uint64(len(x)))
		h.bytes(x)
	default:
		h.byte(0)
	}
}

// --- primitive readers/writers ---

type osa1Reader struct {
	b []byte
	i int
}

func (r *osa1Reader) done() bool { return r.i == len(r.b) }

func (r *osa1Reader) byte() byte {
	if r.i >= len(r.b) {
		panic(osa1Errf("truncated"))
	}
	v := r.b[r.i]
	r.i++
	return v
}

func (r *osa1Reader) bytes(n uint64) []byte {
	if n > uint64(len(r.b)) || r.i+int(n) > len(r.b) {
		panic(osa1Errf("truncated"))
	}
	out := r.b[r.i : r.i+int(n)]
	r.i += int(n)
	return out
}

func (r *osa1Reader) uvarint() uint64 {
	var result uint64
	for i := 0; i < 10; i++ {
		b := r.byte()
		if i == 9 && b > 1 {
			panic(osa1Errf("varint overflow"))
		}
		result |= uint64(b&0x7f) << (7 * uint(i))
		if b&0x80 == 0 {
			return result
		}
	}
	panic(osa1Errf("varint too long"))
}

func (r *osa1Reader) svarint() int64 {
	z := r.uvarint()
	return int64(z>>1) ^ -int64(z&1)
}

type osa1Writer struct{ b []byte }

func (w *osa1Writer) byte(v byte) { w.b = append(w.b, v) }

func (w *osa1Writer) bytes(b []byte) { w.b = append(w.b, b...) }

func (w *osa1Writer) uvarint(v uint64) {
	for v&^0x7f != 0 {
		w.b = append(w.b, byte(v&0x7f)|0x80)
		v >>= 7
	}
	w.b = append(w.b, byte(v))
}

func (w *osa1Writer) svarint(v int64) {
	w.uvarint(uint64(v<<1) ^ uint64(v>>63))
}

func toInt64(v any) (int64, bool) {
	switch x := v.(type) {
	case int64:
		return x, true
	case int:
		return int64(x), true
	case int8:
		return int64(x), true
	case int16:
		return int64(x), true
	case int32:
		return int64(x), true
	case uint64:
		if x > math.MaxInt64 {
			return 0, false
		}
		return int64(x), true
	case uint:
		if uint64(x) > math.MaxInt64 {
			return 0, false
		}
		return int64(x), true
	case uint8:
		return int64(x), true
	case uint16:
		return int64(x), true
	case uint32:
		return int64(x), true
	case float64:
		if x == math.Trunc(x) && x >= math.MinInt64 && x <= math.MaxInt64 {
			return int64(x), true
		}
	case json.Number:
		i, err := x.Int64()
		if err == nil {
			return i, true
		}
		f, err := x.Float64()
		if err == nil && f == math.Trunc(f) {
			return int64(f), true
		}
	}
	return 0, false
}
