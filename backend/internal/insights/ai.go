package insights

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"openstrap-local/internal/model"
	"openstrap-local/internal/store"
)

// AIService is the optional BYOK analysis layer. It never sees raw device
// identifiers and never invents data: the model only receives the deterministic
// dossier built here.
type AIService struct {
	store *store.Store
	http  *http.Client
}

// NewAIService creates the service.
func NewAIService(st *store.Store) *AIService {
	return &AIService{store: st, http: &http.Client{Timeout: 90 * time.Second}}
}

// AISettings is an effective provider configuration.
type AISettings struct {
	Provider string
	BaseURL  string
	Model    string
	APIKey   string
}

var validProviders = map[string]bool{
	"openai": true, "anthropic": true, "openrouter": true, "ollama": true, "openai_compat": true,
}

func defaultBaseURL(provider string) string {
	switch provider {
	case "openai":
		return "https://api.openai.com/v1"
	case "anthropic":
		return "https://api.anthropic.com/v1"
	case "openrouter":
		return "https://openrouter.ai/api/v1"
	case "ollama":
		return "http://localhost:11434/v1"
	}
	return ""
}

func normalizeBaseURL(provider, base string) string {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if provider == "anthropic" && base != "" && !strings.HasSuffix(base, "/v1") {
		base += "/v1"
	}
	return base
}

// Resolve merges the stored config over the environment. Empty stored fields
// fall back to the environment and then to provider defaults.
func (s *AIService) Resolve(ctx context.Context) (*AISettings, error) {
	stored, err := s.store.LoadAIConfig(ctx)
	if err != nil {
		return nil, err
	}
	set := &AISettings{
		Provider: os.Getenv("AI_PROVIDER"),
		BaseURL:  os.Getenv("AI_BASE_URL"),
		Model:    os.Getenv("AI_MODEL"),
		APIKey:   os.Getenv("AI_API_KEY"),
	}
	if stored != nil {
		if stored.Provider != "" {
			set.Provider = stored.Provider
		}
		if stored.BaseURL != "" {
			set.BaseURL = stored.BaseURL
		}
		if stored.Model != "" {
			set.Model = stored.Model
		}
		if stored.APIKey != "" {
			set.APIKey = stored.APIKey
		}
	}
	set.Provider = strings.ToLower(strings.TrimSpace(set.Provider))
	if set.Provider == "" {
		set.Provider = "openai_compat"
	}
	if !validProviders[set.Provider] {
		return nil, fmt.Errorf("unsupported provider %q", set.Provider)
	}
	if set.BaseURL == "" {
		set.BaseURL = defaultBaseURL(set.Provider)
	}
	set.BaseURL = normalizeBaseURL(set.Provider, set.BaseURL)
	return set, nil
}

// Configured reports whether the effective settings can make a call.
func (set *AISettings) Configured() bool {
	if set == nil || set.Model == "" || set.BaseURL == "" {
		return false
	}
	// Local OpenAI-compatible servers (LM Studio, vLLM, ...) and Ollama do
	// not require an API key once a base URL is configured.
	switch set.Provider {
	case "ollama", "openai_compat":
		return true
	}
	return set.APIKey != ""
}

// PublicConfig is the secret-free GET /ai/config payload.
func (s *AIService) PublicConfig(ctx context.Context) (model.AIConfig, error) {
	set, err := s.Resolve(ctx)
	if err != nil {
		return model.AIConfig{}, err
	}
	return model.AIConfig{
		Configured: set.Configured(),
		Provider:   set.Provider,
		BaseURL:    set.BaseURL,
		Model:      set.Model,
		HasAPIKey:  set.APIKey != "",
	}, nil
}

// ConfigInput is the PUT /ai/config body.
type ConfigInput struct {
	Provider    string `json:"provider"`
	BaseURL     string `json:"baseUrl"`
	Model       string `json:"model"`
	APIKey      string `json:"apiKey"`
	ClearAPIKey bool   `json:"clearApiKey,omitempty"`
}

// SaveConfig persists a user configuration.
func (s *AIService) SaveConfig(ctx context.Context, in ConfigInput) error {
	provider := strings.ToLower(strings.TrimSpace(in.Provider))
	if !validProviders[provider] {
		return fmt.Errorf("unsupported provider %q", provider)
	}
	if strings.TrimSpace(in.Model) == "" {
		return errors.New("model is required")
	}
	base := strings.TrimRight(strings.TrimSpace(in.BaseURL), "/")
	if base == "" {
		base = defaultBaseURL(provider)
	}
	if base == "" {
		return errors.New("baseUrl is required for openai_compat")
	}
	base = normalizeBaseURL(provider, base)
	return s.store.SaveAIConfig(ctx, store.AIConfigRecord{
		Provider: provider, BaseURL: base, Model: strings.TrimSpace(in.Model),
		APIKey: strings.TrimSpace(in.APIKey), ClearAPIKey: in.ClearAPIKey,
	})
}

// ClearConfig removes the stored AI configuration entirely.
func (s *AIService) ClearConfig(ctx context.Context) error {
	return s.store.ClearAIConfig(ctx)
}

// Test performs a minimal provider round trip using the saved config.
func (s *AIService) Test(ctx context.Context) (bool, int64, string, error) {
	return s.TestConfig(ctx, ConfigInput{})
}

// TestConfig performs a minimal provider round trip after overlaying an
// optional unsaved draft configuration onto the saved/environment settings.
// Empty draft fields fall back to the resolved config, so a stored API key is
// retained when the draft omits it.
func (s *AIService) TestConfig(ctx context.Context, in ConfigInput) (bool, int64, string, error) {
	set, err := s.Resolve(ctx)
	if err != nil {
		return false, 0, "", err
	}
	if p := strings.ToLower(strings.TrimSpace(in.Provider)); p != "" {
		if !validProviders[p] {
			return false, 0, set.Model, fmt.Errorf("unsupported provider %q", p)
		}
		if p != set.Provider && strings.TrimSpace(in.BaseURL) == "" {
			set.BaseURL = defaultBaseURL(p)
		}
		set.Provider = p
	}
	if b := strings.TrimSpace(in.BaseURL); b != "" {
		set.BaseURL = strings.TrimRight(b, "/")
	}
	if m := strings.TrimSpace(in.Model); m != "" {
		set.Model = m
	}
	if k := strings.TrimSpace(in.APIKey); k != "" {
		set.APIKey = k
	} else if in.ClearAPIKey {
		set.APIKey = ""
	}
	if set.BaseURL == "" {
		set.BaseURL = defaultBaseURL(set.Provider)
	}
	set.BaseURL = normalizeBaseURL(set.Provider, set.BaseURL)
	if !set.Configured() {
		return false, 0, set.Model, errors.New("AI provider is not configured")
	}
	start := time.Now()
	_, _, err = s.complete(ctx, set,
		"You are a connectivity check. Reply with exactly OK and nothing else.",
		"Reply OK.")
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return false, latency, set.Model, err
	}
	return true, latency, set.Model, nil
}

var presetTitles = map[string]string{
	"executive":         "Executive wellness briefing",
	"training_load":     "Training load review",
	"sleep_recovery":    "Sleep and recovery review",
	"anomaly_audit":     "Anomaly audit",
	"custom":            "Custom analysis",
	"quarterly_review":  "90-Day / Longitudinal Review",
	"sleep_circadian":   "Sleep Regularity & Body Clock",
	"seasonality_drift": "Long-Term Trends & Seasonality",
	"experiment_review": "Annotations & N-of-1 Experiments",
}

var presetPrompts = map[string]string{
	"executive": `Write an executive briefing for the person whose data this is.
Cover: current readiness/recovery, training-load balance, sleep debt, the single
most important anomaly, and one concrete, non-clinical action. Keep it under
450 words. Use short paragraphs or bullets.`,
	"training_load": `Analyse training load only. Discuss the acute:chronic workload
ratio, its zone, the strain trend, and which workout types are followed by the
largest next-day readiness or HRV drops. State whether load is undertraining,
optimal, building or overreaching. Under 550 words.`,
	"sleep_recovery": `Analyse sleep and recovery only. Cover total sleep time,
REM/deep percentages, efficiency, 7-day sleep debt, duration consistency, and
how sleep relates to next-day readiness and HRV. Under 550 words.`,
	"anomaly_audit": `Audit the flagged anomaly days. For each, explain which
signals deviated, by how many baseline standard deviations, and whether the day
was native band or imported whoop_export data. Do not speculate about causes you
cannot see in the dossier. Under 550 words.`,
	"custom": `Answer the user's question using only the dossier. If the dossier
does not contain the answer, say exactly what is missing. Under 550 words.`,
	"quarterly_review": `Write a 90-day longitudinal review for the person whose
data this is. Cover period-over-period shifts (30d and 90d), Theil-Sen slopes,
provenance regimes/seams, autonomic HRV pattern, sleep regularity and social
jetlag, training load and monotony, and what to focus on next. Under 650 words.`,
	"sleep_circadian": `Analyse sleep regularity and the body clock only. Cover
interval SRI, social jetlag, bedtime and wake-time circular SD, sleep duration
consistency, 7-day debt and 14/28-day net balance, and deep/REM 28-day medians
with the low-confidence stage caveat. Under 600 words.`,
	"seasonality_drift": `Analyse long-term trends and seasonality only. Discuss
Theil-Sen slopes with bootstrap CIs and SWC, monthly cohorts, period comparisons,
year-over-year change when available, and seasonal decomposition status. Be
explicit when there are not yet 12 months of data. Under 600 words.`,
	"experiment_review": `Review the user's annotations and N-of-1 experiments.
For each annotation explain the before/after comparison, whether changes exceed
personal noise, and flag any comparison that crosses a sensor/provenance seam.
Do not diagnose. Under 600 words.`,
}

const systemPrompt = `You are OpenStrap Local's analysis writer. You explain a
deterministic biometric dossier that was computed locally from the user's own
data.

HARD RULES:
1. Use ONLY numbers, dates and provenance present in the JSON dossier. Never
   invent, estimate, interpolate or extrapolate a value.
2. When you state a number, cite the exact date (YYYY-MM-DD) it belongs to.
3. Distinguish "band" (native OpenStrap band capture) from "whoop_export"
   (imported history) whenever you discuss provenance. Never blend them
   silently.
4. If a metric is null or absent, say it is missing. Do not substitute zero.
5. Do not diagnose, prescribe medication, or claim clinical certainty. Frame
   everything as a personal trend observation, not medical advice.
6. Do not mention device identifiers, file names or any personal identifier.
7. Prefer plain markdown. No tables wider than four columns. Stay within the
   word limit given in the task.
8. If the data is too sparse for a claim, say so instead of guessing.`

// SleepRegularitySummary is the sleep-regularity slice of the dossier.
type SleepRegularitySummary struct {
	IntervalSRI            *float64 `json:"intervalSri"`
	SRI                    *float64 `json:"sri"`
	SRIPairs               int      `json:"sriPairs"`
	SRIMethod              string   `json:"sriMethod"`
	IntervalSRI28d         *float64 `json:"intervalSri28d"`
	SocialJetlagMin        *float64 `json:"socialJetlagMin"`
	OnsetSdMin             *float64 `json:"onsetSdMin"`
	OffsetSdMin            *float64 `json:"offsetSdMin"`
	ConsistencyScore       *float64 `json:"consistencyScore"`
	ConsistencyDays        int      `json:"consistencyDays"`
	ConsistencyCoveragePct *float64 `json:"consistencyCoveragePct"`
	GrossDebt7dMin         *float64 `json:"grossDebt7dMin"`
	NetBalance14dMin       *float64 `json:"netBalance14dMin"`
	NetBalance28dMin       *float64 `json:"netBalance28dMin"`
	SleepNeedMin           *float64 `json:"sleepNeedMin"`
	SleepNeedSource        string   `json:"sleepNeedSource"`
	DeepPct28d             *float64 `json:"deepPct28d"`
	RemPct28d              *float64 `json:"remPct28d"`
	Headline               string   `json:"headline"`
	WhatItMeans            string   `json:"whatItMeans"`
	WhatToTry              string   `json:"whatToTry"`
}

// SessionMonthSummary rolls up sessions by calendar month.
type SessionMonthSummary struct {
	Month         string         `json:"month"`
	Sessions      int            `json:"sessions"`
	TotalMin      *float64       `json:"totalMin"`
	TotalStrain   *float64       `json:"totalStrain"`
	TotalCalories *float64       `json:"totalCalories"`
	ByType        map[string]int `json:"byType"`
}

// IsValidPreset reports whether preset is one of the supported analysis presets.
func IsValidPreset(preset string) bool {
	_, ok := presetTitles[strings.ToLower(strings.TrimSpace(preset))]
	return ok
}

// Dossier is the compact, strictly grounded input sent to the model.
type Dossier struct {
	GeneratedAt           string                 `json:"generatedAt"`
	WindowDays            int                    `json:"windowDays"`
	DataQuality           string                 `json:"dataQuality"`
	ACWR                  any                    `json:"acwr"`
	Anomalies             any                    `json:"anomalies"`
	Correlations          any                    `json:"correlations"`
	WorkoutImpact         any                    `json:"workoutImpacts"`
	Sleep                 any                    `json:"sleepArchitecture"`
	RawTelemetry          any                    `json:"rawTelemetry"`
	RecentDays            []DossierDay           `json:"recentDays"`
	Seams                 []DossierSeam          `json:"provenanceSeams"`
	WeeklyCohorts         []WeeklyCohort         `json:"weeklyCohorts"`
	MonthlyCohorts        []MonthlyCohort        `json:"monthlyCohorts"`
	AllSeams              []DossierSeam          `json:"allSeams"`
	Regimes               []RegimeSummary        `json:"regimes"`
	Autonomic             AutonomicSummary       `json:"autonomic"`
	SleepRegularity       SleepRegularitySummary `json:"sleepRegularity"`
	LoadAnalysis          LoadAnalysis           `json:"loadAnalysis"`
	AllostaticLoad        AllostaticLoad         `json:"allostaticLoad"`
	Slopes                []SlopeResult          `json:"slopes"`
	PeriodComparison      PeriodComparison       `json:"periodComparison"`
	SessionSummaryByMonth []SessionMonthSummary  `json:"sessionSummaryByMonth"`
	Annotations           []model.Annotation     `json:"annotations"`
}

// DossierDay is one compact daily row.
type DossierDay struct {
	Date         string   `json:"date"`
	Source       string   `json:"source"`
	DeviceFamily string   `json:"deviceFamily,omitempty"`
	AlgoVersion  int64    `json:"algoVersion,omitempty"`
	Imported     bool     `json:"imported"`
	Readiness    *float64 `json:"readiness"`
	RMSSD        *float64 `json:"rmssd"`
	RHR          *float64 `json:"rhr"`
	Strain       *float64 `json:"strain"`
	TSTMin       *float64 `json:"tstMin"`
	Efficiency   *float64 `json:"efficiency"`
	RespRate     *float64 `json:"respRate"`
}

// DossierSeam marks a provenance change.
type DossierSeam struct {
	Date             string `json:"date"`
	FromSource       string `json:"fromSource"`
	ToSource         string `json:"toSource"`
	FromAlgo         int64  `json:"fromAlgo"`
	ToAlgo           int64  `json:"toAlgo"`
	FromDeviceFamily string `json:"fromDeviceFamily,omitempty"`
	ToDeviceFamily   string `json:"toDeviceFamily,omitempty"`
}

// BuildDossier compacts the deterministic result and the most recent daily
// rows (last 14 days for immediate context) while carrying full-window
// longitudinal cohorts, regimes, seams and annotations.
func BuildDossier(res *DeterministicResult, days []model.DayPoint) Dossier {
	if res == nil {
		res = Compute(Input{Days: days, WindowDays: len(days)})
	}
	recent := 14
	if res.WindowDays > 0 && res.WindowDays < recent {
		recent = res.WindowDays
	}
	if recent > len(days) {
		recent = len(days)
	}
	start := len(days) - recent
	if start < 0 {
		start = 0
	}
	// Full-window view used for seams, regimes and cohorts.
	windowStart := 0
	if res.WindowDays > 0 && res.WindowDays < len(days) {
		windowStart = len(days) - res.WindowDays
	}
	view := days[windowStart:]
	d := Dossier{
		GeneratedAt: res.GeneratedAt, WindowDays: res.WindowDays,
		DataQuality: res.DataQualityNote, ACWR: res.ACWR, Anomalies: res.Anomalies,
		Correlations: res.Correlations, WorkoutImpact: res.WorkoutImpacts,
		Sleep: res.SleepArchitecture, RawTelemetry: res.RawTelemetryInsights,
		RecentDays: []DossierDay{}, Seams: []DossierSeam{}, AllSeams: []DossierSeam{},
		WeeklyCohorts: []WeeklyCohort{}, MonthlyCohorts: []MonthlyCohort{},
		Regimes: []RegimeSummary{}, Slopes: []SlopeResult{},
		SessionSummaryByMonth: []SessionMonthSummary{}, Annotations: []model.Annotation{},
		Autonomic: res.Autonomic, LoadAnalysis: res.LoadAnalysis,
		AllostaticLoad: res.AllostaticLoad, PeriodComparison: res.Longitudinal.PeriodComparison,
	}
	if res.sessions != nil {
		d.LoadAnalysis = computeLoadAnalysis(days, view, res.sessions, res.tzOffsetMin)
	}
	sa := res.SleepArchitecture
	d.SleepRegularity = SleepRegularitySummary{
		IntervalSRI: sa.IntervalSRI, SRI: sa.IntervalSRI, SRIPairs: sa.SRIPairs,
		SRIMethod: sa.SRIMethod, IntervalSRI28d: sa.IntervalSRI28d,
		SocialJetlagMin: sa.SocialJetlagMin, OnsetSdMin: sa.OnsetSdMin, OffsetSdMin: sa.OffsetSdMin,
		ConsistencyScore: sa.ConsistencyScore, ConsistencyDays: sa.ConsistencyDays,
		ConsistencyCoveragePct: sa.ConsistencyCoveragePct, GrossDebt7dMin: sa.GrossDebt7dMin,
		NetBalance14dMin: sa.NetBalance14dMin, NetBalance28dMin: sa.NetBalance28dMin,
		SleepNeedMin: sa.SleepNeedMin, SleepNeedSource: sa.SleepNeedSource,
		DeepPct28d: sa.DeepPct28d, RemPct28d: sa.RemPct28d,
		Headline: sa.Headline, WhatItMeans: sa.WhatItMeans, WhatToTry: sa.WhatToTry,
	}
	// Every provenance seam across the full requested window.
	var prev *model.DayPoint
	for i := windowStart; i < len(days); i++ {
		dp := days[i]
		if prev != nil && (prev.Source != dp.Source || prev.AlgoVersion != dp.AlgoVersion || prev.DeviceFamily != dp.DeviceFamily) {
			seam := DossierSeam{
				Date: dp.Date, FromSource: prev.Source, ToSource: dp.Source,
				FromAlgo: prev.AlgoVersion, ToAlgo: dp.AlgoVersion,
				FromDeviceFamily: prev.DeviceFamily, ToDeviceFamily: dp.DeviceFamily,
			}
			d.Seams = append(d.Seams, seam)
			d.AllSeams = append(d.AllSeams, seam)
		}
		p := dp
		prev = &p
	}
	d.WeeklyCohorts = computeWeeklyCohorts(days, view, res.sessions, res.tzOffsetMin)
	if len(d.WeeklyCohorts) > 104 {
		d.WeeklyCohorts = d.WeeklyCohorts[len(d.WeeklyCohorts)-104:]
	}
	d.MonthlyCohorts = computeMonthlyCohorts(days, view, res.sessions, res.tzOffsetMin)
	d.Regimes = computeRegimeSummaries(view)
	d.Slopes = computeSlopes(view)
	if d.Regimes == nil {
		d.Regimes = []RegimeSummary{}
	}
	if d.Slopes == nil {
		d.Slopes = []SlopeResult{}
	}
	d.SessionSummaryByMonth = sessionSummaryByMonth(res.sessions, res.tzOffsetMin)
	if res.annotations != nil {
		d.Annotations = append(d.Annotations, res.annotations...)
	}
	for i := start; i < len(days); i++ {
		dp := days[i]
		d.RecentDays = append(d.RecentDays, DossierDay{
			Date: dp.Date, Source: dp.Source, DeviceFamily: dp.DeviceFamily,
			AlgoVersion: dp.AlgoVersion, Imported: dp.Imported,
			Readiness: dp.Get("readiness"), RMSSD: dp.Get("rmssd"), RHR: dp.Get("rhr"),
			Strain: dp.Get("strain"), TSTMin: dp.Get("tst_min"),
			Efficiency: dp.Get("efficiency"), RespRate: dp.Get("resp_rate"),
		})
	}
	return d
}

func sessionSummaryByMonth(sessions []model.Session, tzOffsetMin int) []SessionMonthSummary {
	type acc struct {
		n           int
		min, strain float64
		cal         float64
		hasMin      bool
		hasStrain   bool
		hasCal      bool
		byType      map[string]int
	}
	groups := map[string]*acc{}
	var months []string
	for _, s := range sessions {
		date := utcDateFromUnix(s.StartTs, tzOffsetMin)
		if len(date) < 7 {
			continue
		}
		month := date[:7]
		a := groups[month]
		if a == nil {
			a = &acc{byType: map[string]int{}}
			groups[month] = a
			months = append(months, month)
		}
		a.n++
		a.byType[s.Type]++
		if s.DurationMin != nil {
			a.min += *s.DurationMin
			a.hasMin = true
		}
		if s.Strain != nil {
			a.strain += *s.Strain
			a.hasStrain = true
		}
		if s.Calories != nil {
			a.cal += *s.Calories
			a.hasCal = true
		}
	}
	sort.Strings(months)
	out := make([]SessionMonthSummary, 0, len(months))
	for _, m := range months {
		a := groups[m]
		row := SessionMonthSummary{Month: m, Sessions: a.n, ByType: a.byType}
		if a.hasMin {
			row.TotalMin = ptr(a.min)
		}
		if a.hasStrain {
			row.TotalStrain = ptr(a.strain)
		}
		if a.hasCal {
			row.TotalCalories = ptr(a.cal)
		}
		out = append(out, row)
	}
	return out
}

// GenerateReport runs the configured provider and persists the report.
func clampWindowDays(n int) int {
	if n < 7 {
		return 7
	}
	if n > 3650 {
		return 3650
	}
	return n
}

func (s *AIService) GenerateReport(ctx context.Context, preset string, windowDays int, question string, res *DeterministicResult, days []model.DayPoint) (*model.AIReport, error) {
	preset = strings.ToLower(strings.TrimSpace(preset))
	if _, ok := presetTitles[preset]; !ok {
		return nil, fmt.Errorf("unknown preset %q", preset)
	}
	if preset == "custom" && strings.TrimSpace(question) == "" {
		return nil, errors.New("custom preset requires a question")
	}
	windowDays = clampWindowDays(windowDays)
	if res != nil && res.WindowDays != windowDays {
		copied := *res
		copied.WindowDays = windowDays
		res = &copied
	}
	set, err := s.Resolve(ctx)
	if err != nil {
		return nil, err
	}
	if !set.Configured() {
		return nil, errors.New("AI provider is not configured")
	}
	dossier := BuildDossier(res, days)
	dossierJSON, err := json.MarshalIndent(dossier, "", "  ")
	if err != nil {
		return nil, err
	}
	user := presetPrompts[preset]
	if preset == "custom" {
		user += "\n\nUser question:\n" + strings.TrimSpace(question)
	}
	user += "\n\nDETERMINISTIC DOSSIER (the only allowed source of facts):\n```json\n" + string(dossierJSON) + "\n```"
	start := time.Now()
	text, tokens, err := s.complete(ctx, set, systemPrompt, user)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return nil, err
	}
	report := &model.AIReport{
		ID:          newAIID(),
		Preset:      preset,
		Provider:    set.Provider,
		Model:       set.Model,
		WindowDays:  windowDays,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Title:       presetTitles[preset],
		Markdown:    strings.TrimSpace(text),
		Summary:     firstParagraph(text),
		Tokens:      tokens,
		LatencyMs:   latency,
		Question:    strings.TrimSpace(question),
		SnapshotID:  s.store.LatestSnapshotID(ctx),
	}
	if err := s.store.SaveAIReport(ctx, *report); err != nil {
		return report, err
	}
	return report, nil
}

func firstParagraph(text string) string {
	t := strings.TrimSpace(text)
	if i := strings.Index(t, "\n\n"); i > 0 {
		t = t[:i]
	}
	if len(t) > 600 {
		t = t[:600] + "…"
	}
	return strings.TrimSpace(t)
}

func newAIID() string {
	return fmt.Sprintf("air_%d", time.Now().UnixNano())
}

// complete dispatches to the right provider wire format.
func (s *AIService) complete(ctx context.Context, set *AISettings, system, user string) (string, int, error) {
	switch set.Provider {
	case "anthropic":
		return s.completeAnthropic(ctx, set, system, user)
	default:
		return s.completeOpenAI(ctx, set, system, user)
	}
}

func (s *AIService) completeOpenAI(ctx context.Context, set *AISettings, system, user string) (string, int, error) {
	body := map[string]any{
		"model": set.Model,
		"messages": []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": user},
		},
		"temperature": 0.2,
		"max_tokens":  1800,
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, set.BaseURL+"/chat/completions", bytes.NewReader(b))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	if set.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+set.APIKey)
	}
	if set.Provider == "openrouter" {
		req.Header.Set("HTTP-Referer", "http://localhost")
		req.Header.Set("X-Title", "OpenStrap Local")
	}
	resp, err := s.http.Do(req)
	if err != nil {
		return "", 0, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", 0, fmt.Errorf("provider returned %d: %s", resp.StatusCode, truncate(string(raw), 600))
	}
	var parsed struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
		Usage struct {
			TotalTokens int `json:"total_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", 0, fmt.Errorf("decode provider response: %w", err)
	}
	if len(parsed.Choices) == 0 || strings.TrimSpace(parsed.Choices[0].Message.Content) == "" {
		return "", 0, errors.New("provider returned an empty response")
	}
	return parsed.Choices[0].Message.Content, parsed.Usage.TotalTokens, nil
}

func (s *AIService) completeAnthropic(ctx context.Context, set *AISettings, system, user string) (string, int, error) {
	body := map[string]any{
		"model":       set.Model,
		"system":      system,
		"max_tokens":  1800,
		"temperature": 0.2,
		"messages": []map[string]string{
			{"role": "user", "content": user},
		},
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, set.BaseURL+"/messages", bytes.NewReader(b))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", set.APIKey)
	req.Header.Set("anthropic-version", "2023-06-01")
	resp, err := s.http.Do(req)
	if err != nil {
		return "", 0, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", 0, fmt.Errorf("provider returned %d: %s", resp.StatusCode, truncate(string(raw), 600))
	}
	var parsed struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
		Usage struct {
			InputTokens  int `json:"input_tokens"`
			OutputTokens int `json:"output_tokens"`
		} `json:"usage"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return "", 0, fmt.Errorf("decode provider response: %w", err)
	}
	var text strings.Builder
	for _, c := range parsed.Content {
		if c.Type == "text" {
			text.WriteString(c.Text)
		}
	}
	if strings.TrimSpace(text.String()) == "" {
		return "", 0, errors.New("provider returned an empty response")
	}
	return text.String(), parsed.Usage.InputTokens + parsed.Usage.OutputTokens, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
