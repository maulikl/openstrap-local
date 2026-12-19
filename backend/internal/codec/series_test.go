package codec

import (
	"encoding/json"
	"reflect"
	"testing"
)

func decodeMap(t *testing.T, s string) map[string]any {
	t.Helper()
	v, err := DecodeJSON([]byte(s))
	if err != nil {
		t.Fatal(err)
	}
	return v.(map[string]any)
}

func TestSeriesGrid(t *testing.T) {
	payload := decodeMap(t, `{"series":{"hr_curve":{"t0":1000,"dt":60,"v":[70,71,null,73]}}}`)
	out := DecodePayload(payload)
	curve := out["series"].(map[string]any)["hr_curve"].([]map[string]any)
	if len(curve) != 4 {
		t.Fatalf("len = %d", len(curve))
	}
	wantT := []int64{1000, 1060, 1120, 1180}
	for i, p := range curve {
		if p["t"] != wantT[i] {
			t.Errorf("t[%d] = %v", i, p["t"])
		}
	}
	if curve[2]["v"] != nil {
		t.Errorf("null not preserved: %v", curve[2]["v"])
	}
	ts, vals, ok := SeriesToArrays(curve, "v")
	if !ok || len(ts) != 4 || ts[1] != 1060000 {
		t.Fatalf("arrays = %v %v", ts, vals)
	}
}

func TestSeriesOffset(t *testing.T) {
	payload := decodeMap(t, `{"series":{"hrv_timeline":{"t0":1000,"to":[0,61,130],"v":[66.9,61.4,71.9]}}}`)
	out := DecodePayload(payload)
	curve := out["series"].(map[string]any)["hrv_timeline"].([]map[string]any)
	if curve[2]["t"] != int64(1130) {
		t.Errorf("t = %v", curve[2]["t"])
	}
	if curve[1]["v"] != json.Number("61.4") {
		t.Errorf("v = %#v", curve[1]["v"])
	}
}

func TestSeriesZoneUsesZKey(t *testing.T) {
	payload := decodeMap(t, `{"series":{"zone_timeline":{"t0":10,"dt":60,"v":[1,2,3]}}}`)
	out := DecodePayload(payload)
	curve := out["series"].(map[string]any)["zone_timeline"].([]map[string]any)
	if curve[0]["z"] != json.Number("1") {
		t.Errorf("zone value = %#v", curve[0])
	}
	if _, ok := curve[0]["v"]; ok {
		t.Error("zone_timeline should use z, not v")
	}
	_, vals, ok := SeriesToArrays(curve, "z")
	if !ok || vals[2] != json.Number("3") {
		t.Errorf("arrays vals = %#v", vals)
	}
}

func TestSeriesLegacyPassthrough(t *testing.T) {
	payload := decodeMap(t, `{"series":{"hr_curve":[{"t":1,"v":2},{"t":3,"v":null}]}}`)
	out := DecodePayload(payload)
	list := out["series"].(map[string]any)["hr_curve"]
	// Legacy lists are handed through untouched.
	if !reflect.DeepEqual(list, []any{
		map[string]any{"t": json.Number("1"), "v": json.Number("2")},
		map[string]any{"t": json.Number("3"), "v": nil},
	}) {
		t.Fatalf("legacy changed: %#v", list)
	}
}

func TestSeriesUnrecognizedPassthrough(t *testing.T) {
	payload := decodeMap(t, `{"series":{"hr_curve":{"t0":1,"v":[1,2],"to":[0,"x"]}}}`)
	out := DecodePayload(payload)
	got := out["series"].(map[string]any)["hr_curve"]
	if _, ok := got.(map[string]any); !ok {
		t.Fatalf("malformed offset should pass through: %#v", got)
	}

	payload = decodeMap(t, `{"series":{"hr_curve":{"t0":1,"dt":2}}}`)
	out = DecodePayload(payload)
	got = out["series"].(map[string]any)["hr_curve"]
	if _, ok := got.(map[string]any); !ok {
		t.Fatalf("missing v should pass through: %#v", got)
	}
}

func TestSeriesRootActivityCurve(t *testing.T) {
	payload := decodeMap(t, `{"activity_curve":{"t0":5,"dt":60,"v":[1,2,3]},"series":{}}`)
	out := DecodePayload(payload)
	curve, ok := out["activity_curve"].([]map[string]any)
	if !ok || len(curve) != 3 || curve[2]["t"] != int64(125) {
		t.Fatalf("activity curve = %#v", out["activity_curve"])
	}
}

func TestSeriesPayloadJSON(t *testing.T) {
	p := DecodePayloadJSON(`{"date":"2026-01-01","series":{"resp_day":{"t0":0,"dt":30,"v":[12,13]}}}`)
	if p == nil {
		t.Fatal("nil payload")
	}
	curve := p["series"].(map[string]any)["resp_day"].([]map[string]any)
	if len(curve) != 2 || curve[1]["t"] != int64(30) {
		t.Fatalf("curve = %#v", curve)
	}
	if DecodePayloadJSON("") != nil || DecodePayloadJSON("{") != nil || DecodePayloadJSON("[1]") != nil {
		t.Fatal("bad payloads should return nil")
	}
}

func TestSeriesUnknownCurveUsesGenericVKey(t *testing.T) {
	// Future OpenStrap Edge curves default to the "v" value key.
	payload := decodeMap(t, `{"series":{
		"mystery_curve":{"t0":100,"dt":15,"v":[1,2,null]},
		"future_offset_curve":{"t0":50,"to":[0,7],"v":[3,4]}
	}}`)
	out := DecodePayload(payload)
	series := out["series"].(map[string]any)
	grid := series["mystery_curve"].([]map[string]any)
	if len(grid) != 3 {
		t.Fatalf("mystery grid len = %d", len(grid))
	}
	if grid[0]["t"] != int64(100) || grid[1]["t"] != int64(115) || grid[2]["t"] != int64(130) {
		t.Fatalf("mystery timestamps = %#v", grid)
	}
	if grid[0]["v"] != json.Number("1") || grid[2]["v"] != nil {
		t.Fatalf("mystery values = %#v", grid)
	}
	if _, usesZ := grid[0]["z"]; usesZ {
		t.Fatalf("unknown curve should not use z key: %#v", grid[0])
	}
	offsets := series["future_offset_curve"].([]map[string]any)
	if len(offsets) != 2 || offsets[1]["t"] != int64(57) || offsets[1]["v"] != json.Number("4") {
		t.Fatalf("future offset curve = %#v", offsets)
	}
}

func TestSeriesToArraysSkipsMissingT(t *testing.T) {
	raw := []map[string]any{
		{"v": 1},
		{"t": 10, "v": 2},
		{"v": nil},
		{"t": 20, "v": 3},
	}
	ts, vals, ok := SeriesToArrays(raw, "v")
	if !ok {
		t.Fatal("SeriesToArrays returned ok=false")
	}
	if len(ts) != 2 || ts[0] != 10000 || ts[1] != 20000 {
		t.Fatalf("timestamps = %v, want [10000 20000]", ts)
	}
	if len(vals) != 2 || vals[0] != 2 || vals[1] != 3 {
		t.Fatalf("values = %v, want [2 3]", vals)
	}

	// Generic []any input: non-map elements and points missing t are skipped.
	generic := []any{
		"not-a-map",
		map[string]any{"v": 9},
		map[string]any{"t": 5, "v": "ok"},
		map[string]any{"t": "bad", "v": 10},
		map[string]any{"t": json.Number("7"), "v": true},
	}
	ts, vals, ok = SeriesToArrays(generic, "v")
	if !ok || len(ts) != 2 || ts[0] != 5000 || ts[1] != 7000 {
		t.Fatalf("generic timestamps = %v ok=%v", ts, ok)
	}
	if len(vals) != 2 || vals[0] != "ok" || vals[1] != true {
		t.Fatalf("generic values = %v", vals)
	}
	if _, _, ok := SeriesToArrays("nope", "v"); ok {
		t.Fatal("unsupported raw shape should return ok=false")
	}
}

func TestSeriesDoesNotMutateInput(t *testing.T) {
	payload := decodeMap(t, `{"series":{"hr_curve":{"t0":0,"dt":1,"v":[1,2]}}}`)
	before := decodeMap(t, `{"series":{"hr_curve":{"t0":0,"dt":1,"v":[1,2]}}}`)
	_ = DecodePayload(payload)
	if !reflect.DeepEqual(payload, before) {
		t.Fatal("DecodePayload mutated its input")
	}
}
