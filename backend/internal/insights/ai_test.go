package insights

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"openstrap-local/internal/model"
	"openstrap-local/internal/store"
)

type recordedLLMRequest struct {
	Method string
	Path   string
	Header http.Header
	Body   map[string]any
}

type mockLLM struct {
	server  *httptest.Server
	mu      sync.Mutex
	content string
	tokens  int
	reqs    []recordedLLMRequest
}

func newMockLLM(t *testing.T, content string) *mockLLM {
	t.Helper()
	m := &mockLLM{content: content, tokens: 77}
	m.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &body)
		}
		m.mu.Lock()
		m.reqs = append(m.reqs, recordedLLMRequest{
			Method: r.Method, Path: r.URL.Path, Header: r.Header.Clone(), Body: body,
		})
		content, tokens := m.content, m.tokens
		m.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/messages") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"content": []map[string]any{{"type": "text", "text": content}},
				"usage":   map[string]int{"input_tokens": 3, "output_tokens": tokens - 3},
			})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]any{"content": content}}},
			"usage":   map[string]int{"total_tokens": tokens},
		})
	}))
	t.Cleanup(m.server.Close)
	return m
}

func (m *mockLLM) URL() string { return m.server.URL }

func (m *mockLLM) requests() []recordedLLMRequest {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]recordedLLMRequest, len(m.reqs))
	copy(out, m.reqs)
	return out
}

func (m *mockLLM) last(t *testing.T) recordedLLMRequest {
	t.Helper()
	reqs := m.requests()
	if len(reqs) == 0 {
		t.Fatal("mock LLM received no requests")
	}
	return reqs[len(reqs)-1]
}

func newAITestService(t *testing.T) (*AIService, *store.Store) {
	t.Helper()
	t.Setenv("AI_PROVIDER", "")
	t.Setenv("AI_BASE_URL", "")
	t.Setenv("AI_MODEL", "")
	t.Setenv("AI_API_KEY", "")
	st, err := store.Open(filepath.Join(t.TempDir(), "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return NewAIService(st), st
}

func messageContent(t *testing.T, body map[string]any, index int) string {
	t.Helper()
	msgs, ok := body["messages"].([]any)
	if !ok || len(msgs) <= index {
		t.Fatalf("messages missing/too short: %#v", body["messages"])
	}
	m, ok := msgs[index].(map[string]any)
	if !ok {
		t.Fatalf("message %d not an object: %#v", index, msgs[index])
	}
	content, _ := m["content"].(string)
	return content
}

func extractDossier(t *testing.T, userPrompt string) Dossier {
	t.Helper()
	start := strings.Index(userPrompt, "```json\n")
	if start < 0 {
		t.Fatalf("dossier JSON fence missing in prompt: %q", userPrompt)
	}
	rest := userPrompt[start+len("```json\n"):]
	end := strings.Index(rest, "\n```")
	if end < 0 {
		t.Fatal("dossier JSON fence not closed")
	}
	var d Dossier
	if err := json.Unmarshal([]byte(rest[:end]), &d); err != nil {
		t.Fatalf("dossier JSON decode: %v\n%s", err, rest[:end])
	}
	return d
}

func TestAIProvidersMockServers(t *testing.T) {
	ctx := context.Background()

	t.Run("openai", func(t *testing.T) {
		mock := newMockLLM(t, "OK")
		svc, _ := newAITestService(t)
		if err := svc.SaveConfig(ctx, ConfigInput{
			Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "gpt-test", APIKey: "sk-test",
		}); err != nil {
			t.Fatal(err)
		}
		cfg, err := svc.PublicConfig(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !cfg.Configured || !cfg.HasAPIKey || cfg.Provider != "openai" || cfg.Model != "gpt-test" ||
			cfg.BaseURL != mock.URL()+"/v1" {
			t.Fatalf("public config = %+v", cfg)
		}
		ok, latency, modelName, err := svc.Test(ctx)
		if err != nil || !ok || latency < 0 || modelName != "gpt-test" {
			t.Fatalf("Test = ok:%v latency:%d model:%q err:%v", ok, latency, modelName, err)
		}
		req := mock.last(t)
		if req.Method != http.MethodPost || req.Path != "/v1/chat/completions" {
			t.Fatalf("request = %s %s", req.Method, req.Path)
		}
		if got := req.Header.Get("Authorization"); got != "Bearer sk-test" {
			t.Fatalf("Authorization = %q", got)
		}
		if req.Body["model"] != "gpt-test" {
			t.Fatalf("request model = %v", req.Body["model"])
		}
		if len(req.Body["messages"].([]any)) != 2 {
			t.Fatalf("messages = %v", req.Body["messages"])
		}
	})

	t.Run("anthropic_normalizes_v1", func(t *testing.T) {
		mock := newMockLLM(t, "OK")
		svc, _ := newAITestService(t)
		// Base URL deliberately omits /v1.
		if err := svc.SaveConfig(ctx, ConfigInput{
			Provider: "anthropic", BaseURL: mock.URL(), Model: "claude-test", APIKey: "ak-test",
		}); err != nil {
			t.Fatal(err)
		}
		cfg, err := svc.PublicConfig(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if cfg.BaseURL != mock.URL()+"/v1" || !cfg.Configured || !cfg.HasAPIKey {
			t.Fatalf("normalized anthropic config = %+v", cfg)
		}
		ok, _, modelName, err := svc.Test(ctx)
		if err != nil || !ok || modelName != "claude-test" {
			t.Fatalf("Test = ok:%v model:%q err:%v", ok, modelName, err)
		}
		req := mock.last(t)
		if req.Path != "/v1/messages" {
			t.Fatalf("anthropic request path = %q, want /v1/messages", req.Path)
		}
		if got := req.Header.Get("x-api-key"); got != "ak-test" {
			t.Fatalf("x-api-key = %q", got)
		}
		if got := req.Header.Get("anthropic-version"); got != "2023-06-01" {
			t.Fatalf("anthropic-version = %q", got)
		}
		if req.Header.Get("Authorization") != "" {
			t.Fatalf("anthropic should not send Authorization: %q", req.Header.Get("Authorization"))
		}
		if _, ok := req.Body["system"].(string); !ok {
			t.Fatalf("anthropic system missing: %#v", req.Body)
		}
		if len(req.Body["messages"].([]any)) != 1 {
			t.Fatalf("anthropic messages = %v", req.Body["messages"])
		}
	})

	t.Run("anthropic_resolve_normalizes_stored_base", func(t *testing.T) {
		mock := newMockLLM(t, "OK")
		svc, st := newAITestService(t)
		// Store a raw base URL without /v1 to verify Resolve normalizes it too.
		if err := st.SaveAIConfig(ctx, store.AIConfigRecord{
			Provider: "anthropic", BaseURL: mock.URL(), Model: "claude-raw", APIKey: "ak-raw",
		}); err != nil {
			t.Fatal(err)
		}
		set, err := svc.Resolve(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if set.BaseURL != mock.URL()+"/v1" { // normalized from storage without /v1
			t.Fatalf("resolved BaseURL = %q, want %q", set.BaseURL, mock.URL()+"/v1")
		}
	})

	t.Run("ollama_keyless", func(t *testing.T) {
		mock := newMockLLM(t, "OK")
		svc, _ := newAITestService(t)
		if err := svc.SaveConfig(ctx, ConfigInput{
			Provider: "ollama", BaseURL: mock.URL() + "/v1", Model: "llama3",
		}); err != nil {
			t.Fatal(err)
		}
		cfg, err := svc.PublicConfig(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !cfg.Configured || cfg.HasAPIKey {
			t.Fatalf("ollama config = %+v, want keyless configured", cfg)
		}
		ok, _, modelName, err := svc.Test(ctx)
		if err != nil || !ok || modelName != "llama3" {
			t.Fatalf("Test = ok:%v model:%q err:%v", ok, modelName, err)
		}
		req := mock.last(t)
		if req.Path != "/v1/chat/completions" {
			t.Fatalf("ollama path = %q", req.Path)
		}
		if got := req.Header.Get("Authorization"); got != "" {
			t.Fatalf("ollama sent Authorization header: %q", got)
		}
	})

	t.Run("openai_compat_keyless_local", func(t *testing.T) {
		mock := newMockLLM(t, "OK")
		svc, _ := newAITestService(t)
		if err := svc.SaveConfig(ctx, ConfigInput{
			Provider: "openai_compat", BaseURL: mock.URL() + "/v1", Model: "local-model",
		}); err != nil {
			t.Fatal(err)
		}
		cfg, err := svc.PublicConfig(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if !cfg.Configured || cfg.HasAPIKey || cfg.Provider != "openai_compat" || cfg.Model != "local-model" {
			t.Fatalf("openai_compat config = %+v", cfg)
		}
		ok, _, modelName, err := svc.Test(ctx)
		if err != nil || !ok || modelName != "local-model" {
			t.Fatalf("Test = ok:%v model:%q err:%v", ok, modelName, err)
		}
		req := mock.last(t)
		if req.Path != "/v1/chat/completions" || req.Header.Get("Authorization") != "" {
			t.Fatalf("openai_compat request path=%q auth=%q", req.Path, req.Header.Get("Authorization"))
		}
	})

	t.Run("config_validation", func(t *testing.T) {
		svc, _ := newAITestService(t)
		if err := svc.SaveConfig(ctx, ConfigInput{Provider: "bogus", Model: "m"}); err == nil {
			t.Error("unsupported provider should be rejected")
		}
		if err := svc.SaveConfig(ctx, ConfigInput{Provider: "openai", Model: ""}); err == nil {
			t.Error("empty model should be rejected")
		}
		if err := svc.SaveConfig(ctx, ConfigInput{Provider: "openai_compat", Model: "m"}); err == nil {
			t.Error("openai_compat without baseUrl should be rejected")
		}
		if ok, _, _, err := svc.Test(ctx); ok || err == nil {
			t.Errorf("unconfigured Test = ok:%v err:%v", ok, err)
		}
	})
}

func TestTestConfigDraftOverridePreservesStoredKey(t *testing.T) {
	ctx := context.Background()
	mock := newMockLLM(t, "OK")
	svc, _ := newAITestService(t)
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "stored-model", APIKey: "stored-secret",
	}); err != nil {
		t.Fatal(err)
	}

	// Draft changes the model, omits APIKey: stored key must be used.
	ok, _, modelName, err := svc.TestConfig(ctx, ConfigInput{Model: "draft-model"})
	if err != nil || !ok || modelName != "draft-model" {
		t.Fatalf("TestConfig draft = ok:%v model:%q err:%v", ok, modelName, err)
	}
	req := mock.last(t)
	if req.Body["model"] != "draft-model" {
		t.Fatalf("draft model not sent: %v", req.Body["model"])
	}
	if got := req.Header.Get("Authorization"); got != "Bearer stored-secret" {
		t.Fatalf("stored key not preserved in draft: %q", got)
	}

	// Draft ClearAPIKey clears only the draft's effective key -> not configured.
	before := len(mock.requests())
	ok, _, _, err = svc.TestConfig(ctx, ConfigInput{ClearAPIKey: true})
	if ok || err == nil || !strings.Contains(err.Error(), "not configured") {
		t.Fatalf("TestConfig(clearApiKey) = ok:%v err:%v", ok, err)
	}
	if len(mock.requests()) != before {
		t.Fatal("unconfigured draft still contacted the provider")
	}
	// Stored key was not modified by the draft clear.
	set, err := svc.Resolve(ctx)
	if err != nil || set.APIKey != "stored-secret" {
		t.Fatalf("stored key changed by draft: %+v, %v", set, err)
	}

	// Draft provider override with invalid provider returns an error.
	if ok, _, _, err := svc.TestConfig(ctx, ConfigInput{Provider: "nope"}); ok || err == nil {
		t.Fatalf("invalid draft provider = ok:%v err:%v", ok, err)
	}
	// A fresh draft API key replaces the stored one for the test call.
	if ok, _, _, err := svc.TestConfig(ctx, ConfigInput{APIKey: "draft-key"}); err != nil || !ok {
		t.Fatalf("TestConfig(draft key) = ok:%v err:%v", ok, err)
	}
	if got := mock.last(t).Header.Get("Authorization"); got != "Bearer draft-key" {
		t.Fatalf("draft key not used: %q", got)
	}
}

func testDossierDays() ([]model.DayPoint, []string) {
	const n = 40
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	dates := make([]string, n)
	days := make([]model.DayPoint, n)
	for i := 0; i < n; i++ {
		dates[i] = base.AddDate(0, 0, i).Format("2006-01-02")
		m := map[string]*float64{
			"readiness": pf(70 + float64(i%5)), "rmssd": pf(60 + float64(i%4)),
			"rhr": pf(55), "strain": pf(8 + float64(i%3)),
			"tst_min": pf(450), "efficiency": pf(90), "resp_rate": pf(14.2),
		}
		dp := model.DayPoint{Date: dates[i], Metrics: m, DeviceFamily: "gen5"}
		if i < 35 {
			dp.Source = "whoop_export"
			dp.Imported = true
			dp.AlgoVersion = 140
		} else {
			dp.Source = "band"
			dp.Imported = false
			dp.AlgoVersion = 141
		}
		days[i] = dp
	}
	return days, dates
}

func TestBuildDossierWindowClamping(t *testing.T) {
	days, dates := testDossierDays()
	res7 := Compute(Input{Days: days, WindowDays: 7, Now: time.Date(2026, 2, 10, 0, 0, 0, 0, time.UTC)})
	if res7.WindowDays != 7 {
		t.Fatalf("Compute WindowDays = %d", res7.WindowDays)
	}
	d7 := BuildDossier(res7, days)
	if d7.WindowDays != 7 || len(d7.RecentDays) != 7 {
		t.Fatalf("window 7 dossier = windowDays %d recent %d", d7.WindowDays, len(d7.RecentDays))
	}
	if d7.RecentDays[0].Date != dates[33] || d7.RecentDays[6].Date != dates[39] {
		t.Fatalf("window 7 recent range = %s..%s", d7.RecentDays[0].Date, d7.RecentDays[6].Date)
	}
	if len(d7.Seams) != 1 || d7.Seams[0].Date != dates[35] || d7.Seams[0].FromSource != "whoop_export" ||
		d7.Seams[0].ToSource != "band" || d7.Seams[0].FromAlgo != 140 || d7.Seams[0].ToAlgo != 141 {
		t.Fatalf("window 7 seams = %+v", d7.Seams)
	}
	if d7.DataQuality != res7.DataQualityNote {
		t.Fatalf("DataQuality mismatch: %q vs %q", d7.DataQuality, res7.DataQualityNote)
	}

	// BuildDossier carries the last 14 recent days regardless of windowDays.
	resLarge := Compute(Input{Days: days, WindowDays: 3650, Now: time.Date(2026, 2, 10, 0, 0, 0, 0, time.UTC)})
	dLarge := BuildDossier(resLarge, days)
	if len(dLarge.RecentDays) != 14 {
		t.Fatalf("large dossier recentDays = %d, want 14", len(dLarge.RecentDays))
	}
	if dLarge.RecentDays[0].Date != dates[26] || dLarge.RecentDays[13].Date != dates[39] {
		t.Fatalf("large recent range = %s..%s", dLarge.RecentDays[0].Date, dLarge.RecentDays[13].Date)
	}
	if len(dLarge.Seams) != 1 || dLarge.Seams[0].Date != dates[35] {
		t.Fatalf("large seams = %+v", dLarge.Seams)
	}
	if clampWindowDays(1) != 7 || clampWindowDays(7) != 7 || clampWindowDays(100) != 100 ||
		clampWindowDays(3650) != 3650 || clampWindowDays(99999) != 3650 {
		t.Fatal("clampWindowDays bounds incorrect")
	}
}

func TestGenerateReportAndWindowClamping(t *testing.T) {
	ctx := context.Background()
	mock := newMockLLM(t, "Summary paragraph.\n\nSecond paragraph with details.")
	svc, st := newAITestService(t)
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai_compat", BaseURL: mock.URL() + "/v1", Model: "local-report", APIKey: "report-key",
	}); err != nil {
		t.Fatal(err)
	}
	days, dates := testDossierDays()
	baseRes := Compute(Input{Days: days, WindowDays: 90, Now: time.Date(2026, 2, 10, 0, 0, 0, 0, time.UTC)})

	report, err := svc.GenerateReport(ctx, "executive", 7, "", baseRes, days)
	if err != nil {
		t.Fatal(err)
	}
	if report.WindowDays != 7 || report.Preset != "executive" || report.Provider != "openai_compat" ||
		report.Model != "local-report" || report.Title != "Executive wellness briefing" {
		t.Fatalf("report = %+v", report)
	}
	if !strings.HasPrefix(report.ID, "air_") || report.Tokens != 77 || report.LatencyMs < 0 ||
		report.Markdown != "Summary paragraph.\n\nSecond paragraph with details." ||
		report.Summary != "Summary paragraph." {
		t.Fatalf("report details = %+v", report)
	}
	if _, err := time.Parse(time.RFC3339, report.GeneratedAt); err != nil {
		t.Fatalf("GeneratedAt %q: %v", report.GeneratedAt, err)
	}
	stored, err := st.ListAIReports(ctx)
	if err != nil || len(stored) != 1 || stored[0].ID != report.ID {
		t.Fatalf("stored reports = %+v, %v", stored, err)
	}

	req7 := mock.last(t)
	if req7.Header.Get("Authorization") != "Bearer report-key" {
		t.Fatalf("report request auth = %q", req7.Header.Get("Authorization"))
	}
	if !strings.Contains(messageContent(t, req7.Body, 0), "HARD RULES") {
		t.Fatal("system prompt not sent")
	}
	user7 := messageContent(t, req7.Body, 1)
	d7 := extractDossier(t, user7)
	if d7.WindowDays != 7 || len(d7.RecentDays) != 7 || d7.RecentDays[0].Date != dates[33] ||
		d7.RecentDays[6].Date != dates[39] {
		t.Fatalf("window 7 dossier sent: windowDays=%d recent=%d", d7.WindowDays, len(d7.RecentDays))
	}
	if len(d7.Seams) != 1 || d7.Seams[0].Date != dates[35] {
		t.Fatalf("dossier seams = %+v", d7.Seams)
	}

	// windowDays=9999 clamps to 3650 in both the report and the dossier.
	reportBig, err := svc.GenerateReport(ctx, "custom", 9999, "What changed this month?", baseRes, days)
	if err != nil {
		t.Fatal(err)
	}
	if reportBig.WindowDays != 3650 || reportBig.Preset != "custom" || reportBig.Title != "Custom analysis" {
		t.Fatalf("clamped report = %+v", reportBig)
	}
	reqBig := mock.last(t)
	userBig := messageContent(t, reqBig.Body, 1)
	if !strings.Contains(userBig, "User question:\nWhat changed this month?") {
		t.Fatalf("custom question missing from prompt: %q", userBig)
	}
	dBig := extractDossier(t, userBig)
	if dBig.WindowDays != 3650 || len(dBig.RecentDays) != 14 {
		t.Fatalf("clamped dossier windowDays=%d recent=%d", dBig.WindowDays, len(dBig.RecentDays))
	}
	if dBig.RecentDays[0].Date != dates[26] || dBig.RecentDays[13].Date != dates[39] {
		t.Fatalf("clamped dossier recent range = %s..%s", dBig.RecentDays[0].Date, dBig.RecentDays[13].Date)
	}
	stored, err = st.ListAIReports(ctx)
	if err != nil || len(stored) != 2 {
		t.Fatalf("stored reports after second = %d, %v", len(stored), err)
	}

	requestsBefore := len(mock.requests())
	if _, err := svc.GenerateReport(ctx, "unknown", 7, "", baseRes, days); err == nil {
		t.Fatal("unknown preset should fail")
	}
	if _, err := svc.GenerateReport(ctx, "custom", 7, "   ", baseRes, days); err == nil {
		t.Fatal("custom without question should fail")
	}
	if len(mock.requests()) != requestsBefore {
		t.Fatal("invalid preset/question still contacted provider")
	}

	// Unconfigured service returns an error before contacting a provider.
	t.Setenv("AI_PROVIDER", "")
	t.Setenv("AI_BASE_URL", "")
	t.Setenv("AI_MODEL", "")
	t.Setenv("AI_API_KEY", "")
	svc2, _ := newAITestService(t)
	if _, err := svc2.GenerateReport(ctx, "executive", 7, "", baseRes, days); err == nil ||
		!strings.Contains(err.Error(), "not configured") {
		t.Fatalf("unconfigured GenerateReport err = %v", err)
	}
}

func TestClearConfigAndClearAPIKey(t *testing.T) {
	ctx := context.Background()
	mock := newMockLLM(t, "OK")
	svc, st := newAITestService(t)
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "m1", APIKey: "secret-1",
	}); err != nil {
		t.Fatal(err)
	}
	if rec, err := st.LoadAIConfig(ctx); err != nil || rec == nil || rec.APIKey != "secret-1" {
		t.Fatalf("stored config = %+v, %v", rec, err)
	}
	// Saving without APIKey preserves it.
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "m2",
	}); err != nil {
		t.Fatal(err)
	}
	cfg, err := svc.PublicConfig(ctx)
	if err != nil || !cfg.HasAPIKey || !cfg.Configured || cfg.Model != "m2" {
		t.Fatalf("config after keyless save = %+v, %v", cfg, err)
	}
	if rec, _ := st.LoadAIConfig(ctx); rec == nil || rec.APIKey != "secret-1" {
		t.Fatalf("stored key not preserved: %+v", rec)
	}
	// ClearAPIKey clears the stored key while keeping provider/model.
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "m3", ClearAPIKey: true,
	}); err != nil {
		t.Fatal(err)
	}
	cfg, err = svc.PublicConfig(ctx)
	if err != nil || cfg.HasAPIKey || cfg.Configured || cfg.Model != "m3" {
		t.Fatalf("config after clearApiKey = %+v, %v", cfg, err)
	}
	if ok, _, _, err := svc.Test(ctx); ok || err == nil {
		t.Fatalf("Test after clearApiKey = ok:%v err:%v", ok, err)
	}
	if len(mock.requests()) != 0 {
		t.Fatal("Test with cleared key contacted provider")
	}
	// Restore a key then remove the whole config.
	if err := svc.SaveConfig(ctx, ConfigInput{
		Provider: "openai", BaseURL: mock.URL() + "/v1", Model: "m4", APIKey: "secret-2",
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.ClearConfig(ctx); err != nil {
		t.Fatal(err)
	}
	if rec, err := st.LoadAIConfig(ctx); err != nil || rec != nil {
		t.Fatalf("stored config after ClearConfig = %+v, %v", rec, err)
	}
	cfg, err = svc.PublicConfig(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Configured || cfg.HasAPIKey || cfg.Provider != "openai_compat" || cfg.Model != "" {
		t.Fatalf("public config after ClearConfig = %+v", cfg)
	}
}
