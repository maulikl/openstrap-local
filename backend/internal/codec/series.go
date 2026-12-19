package codec

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
)

// SeriesValueKey maps a curve name to the key its samples use for the value.
// zone_timeline is the odd one out: it carries "z", not "v".
var SeriesValueKey = map[string]string{
	"hr_curve":      "v",
	"strain_curve":  "v",
	"hrv_timeline":  "v",
	"hrv_day":       "v",
	"resp_day":      "v",
	"skin_temp_day": "v",
	"zone_timeline": "z",
}

// RootSeriesValueKey are curves living at the bundle root rather than under
// "series".
var RootSeriesValueKey = map[string]string{
	"activity_curve": "v",
}

// DecodeJSON parses JSON preserving integers as json.Number rather than
// turning every number into a float64. Use this for day_result.payload_json.
func DecodeJSON(data []byte) (any, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var out any
	if err := dec.Decode(&out); err != nil {
		return nil, err
	}
	return out, nil
}

// DecodeCurve normalizes one series_codec curve to the legacy
// []{"t":N, valueKey:X} shape. A legacy list and any unrecognisable value pass
// through untouched (never silently emptied).
func DecodeCurve(raw any, valueKey string) any {
	m, ok := raw.(map[string]any)
	if !ok {
		return raw
	}
	t0, ok := intValue(m["t0"])
	if !ok {
		return raw
	}
	vs, ok := m["v"].([]any)
	if !ok {
		return raw
	}
	if dt, ok := intValue(m["dt"]); ok {
		out := make([]map[string]any, len(vs))
		for i := range vs {
			out[i] = map[string]any{"t": t0 + int64(i)*dt, valueKey: vs[i]}
		}
		return out
	}
	to, ok := m["to"].([]any)
	if !ok || len(to) != len(vs) {
		return raw
	}
	offsets := make([]int64, len(to))
	for i, o := range to {
		v, ok := intValue(o)
		if !ok {
			return raw // all offsets or none
		}
		offsets[i] = v
	}
	out := make([]map[string]any, len(vs))
	for i := range vs {
		out[i] = map[string]any{"t": t0 + offsets[i], valueKey: vs[i]}
	}
	return out
}

// DecodePayload normalizes every known curve in a decoded day bundle. It is
// pure: the input map is copied, never mutated.
func DecodePayload(payload map[string]any) map[string]any {
	if payload == nil {
		return nil
	}
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		out[k] = v
	}
	if series, ok := out["series"].(map[string]any); ok {
		decoded := make(map[string]any, len(series))
		for k, v := range series {
			decoded[k] = v
		}
		for key, cur := range decoded {
			m, isMap := cur.(map[string]any)
			if !isMap {
				continue
			}
			if _, ok := intValue(m["t0"]); !ok {
				continue
			}
			if _, ok := m["v"].([]any); !ok {
				continue
			}
			_, hasDT := intValue(m["dt"])
			_, hasTO := m["to"].([]any)
			if !hasDT && !hasTO {
				continue
			}
			vk, known := SeriesValueKey[key]
			if !known {
				// Future OpenStrap Edge curves use the convention {"v": ...}.
				vk = "v"
			}
			decoded[key] = DecodeCurve(cur, vk)
		}
		out["series"] = decoded
	}
	for key, vk := range RootSeriesValueKey {
		cur, present := out[key]
		if !present {
			continue
		}
		if _, isMap := cur.(map[string]any); !isMap {
			continue
		}
		out[key] = DecodeCurve(cur, vk)
	}
	return out
}

// DecodePayloadJSON parses and normalizes a stored payload_json string.
func DecodePayloadJSON(payloadJSON string) map[string]any {
	if payloadJSON == "" {
		return nil
	}
	v, err := DecodeJSON([]byte(payloadJSON))
	if err != nil {
		return nil
	}
	m, ok := v.(map[string]any)
	if !ok {
		return nil
	}
	return DecodePayload(m)
}

func intValue(v any) (int64, bool) {
	switch x := v.(type) {
	case json.Number:
		i, err := x.Int64()
		if err == nil {
			return i, true
		}
		f, err := x.Float64()
		if err == nil && f == math.Trunc(f) {
			return int64(f), true
		}
	case int:
		return int64(x), true
	case int64:
		return x, true
	case float64:
		if x == math.Trunc(x) {
			return int64(x), true
		}
	}
	return 0, false
}

// SeriesToArrays converts a normalized legacy curve ([]map with "t" and
// valueKey) into the API's {t:[],v:[]} shape. Timestamps are emitted in Unix
// milliseconds (the source curve stores epoch seconds). Non-numeric or missing
// values become JSON null.
func SeriesToArrays(raw any, valueKey string) (ts []int64, vals []any, ok bool) {
	list, ok := raw.([]map[string]any)
	if !ok {
		// Accept a generic []any too.
		if anyList, isAny := raw.([]any); isAny {
			list = make([]map[string]any, 0, len(anyList))
			for _, e := range anyList {
				if m, isMap := e.(map[string]any); isMap {
					list = append(list, m)
				}
			}
		} else {
			return nil, nil, false
		}
	}
	ts = make([]int64, 0, len(list))
	vals = make([]any, 0, len(list))
	for _, p := range list {
		t, ok := intValue(p["t"])
		if !ok {
			continue // never fabricate t=0 for a point with no timestamp
		}
		ts = append(ts, t*1000) // epoch seconds -> epoch milliseconds
		v := p[valueKey]
		switch v.(type) {
		case json.Number, float64, int, int64, nil:
			vals = append(vals, v)
		default:
			if b, isBool := v.(bool); isBool {
				vals = append(vals, b)
			} else {
				vals = append(vals, fmt.Sprint(v))
			}
		}
	}
	return ts, vals, true
}
