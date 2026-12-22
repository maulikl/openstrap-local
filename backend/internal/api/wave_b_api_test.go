package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/analytics"
	"openstrap-local/internal/api"
	"openstrap-local/internal/ingest"
	"openstrap-local/internal/store"
)

func newWaveBServer(t *testing.T, upload bool) (*httptest.Server, *store.Store) {
	t.Helper()
	t.Setenv("AUTH_TOKEN", "")
	t.Setenv("CORS_ORIGINS", "")
	t.Setenv("AI_PROVIDER", "")
	t.Setenv("AI_BASE_URL", "")
	t.Setenv("AI_MODEL", "")
	t.Setenv("AI_API_KEY", "")
	dataDir := t.TempDir()
	staticDir := filepath.Join(t.TempDir(), "web")
	if err := os.MkdirAll(staticDir, 0o755); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(dataDir, "meta.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	eng, err := analytics.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = eng.Close() })
	ing := ingest.New(dataDir, st, eng)
	watcher := ingest.NewWatcher(ing, time.Hour)
	srv := api.New(st, eng, ing, watcher, dataDir, staticDir, "test-version")
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	if upload {
		exportPath := filepath.Join(t.TempDir(), "synthetic.db")
		createAPISyntheticExport(t, exportPath)
		raw, err := os.ReadFile(exportPath)
		if err != nil {
			t.Fatal(err)
		}
		resp, run := uploadExport(t, ts.URL, "synthetic.db", raw, "")
		if resp.Status != http.StatusOK {
			t.Fatalf("upload status=%d body=%s", resp.Status, resp.Body)
		}
		if run["status"] != "done" {
			t.Fatalf("upload run = %#v", run)
		}
	}
	return ts, st
}

func TestWaveBAPIEndpoints(t *testing.T) {
	ts, st := newWaveBServer(t, true)

	// --- Trends: extended metrics, bucket, compare, regimes/slopes/comparison/baseline ---
	trends := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?metrics=readiness,ln_rmssd,prsa_dc&from=2026-01-21&to=2026-02-09&bucket=week&compare=prev"), "wave b trends").JSON
	if trends["bucket"] != "week" || trends["from"] != "2026-01-21" || trends["to"] != "2026-02-09" {
		t.Fatalf("trends meta = %#v", trends)
	}
	days := arr(t, trends["days"])
	if len(days) == 0 || len(days) >= 20 {
		t.Fatalf("bucketed days len = %d, want weekly buckets", len(days))
	}
	if _, ok := obj(t, days[0])["metrics"]; !ok {
		t.Fatalf("bucketed day missing metrics: %#v", days[0])
	}
	summ := obj(t, trends["summary"])
	for _, m := range []string{"readiness", "ln_rmssd", "prsa_dc"} {
		if _, ok := summ[m]; !ok {
			t.Fatalf("summary missing %s: %#v", m, summ)
		}
	}
	if obj(t, summ["readiness"])["count"].(float64) == 0 {
		t.Fatalf("readiness summary empty: %#v", summ)
	}
	if n := len(arr(t, trends["regimeSummaries"])); n != 1 {
		t.Fatalf("regimeSummaries len = %d, want 1", n)
	}
	if len(arr(t, trends["slopes"])) != 5 {
		t.Fatalf("slopes = %#v", trends["slopes"])
	}
	comp := obj(t, trends["comparison"])
	if comp["available"] != true || obj(t, comp["deltas"])["readiness"] == nil {
		t.Fatalf("comparison = %#v", comp)
	}
	if obj(t, trends["baseline28d"])["readiness"] == nil || obj(t, summ["readiness"])["baseline28d"] == nil {
		t.Fatalf("calendar baseline28d missing: %#v", trends["baseline28d"])
	}
	monthly := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?metrics=readiness&from=2026-01-01&to=2026-02-09&bucket=month"), "month trends").JSON
	if monthly["bucket"] != "month" || len(arr(t, monthly["days"])) != 2 {
		t.Fatalf("monthly bucket = %#v", monthly)
	}

	// --- Scatter ---
	scatter := mustOK(t, getReq(t, ts.URL, "/api/v1/trends/scatter?x=strain&y=rmssd&lag=1&from=2026-01-01&to=2026-02-09"), "scatter").JSON
	if scatter["x"] != "strain" || scatter["y"] != "rmssd" || int(num(t, scatter["lag"])) != 1 {
		t.Fatalf("scatter meta = %#v", scatter)
	}
	pts := arr(t, scatter["points"])
	if len(pts) == 0 || int(num(t, scatter["n"])) != len(pts) {
		t.Fatalf("scatter points = %d n=%v", len(pts), scatter["n"])
	}
	p0 := obj(t, pts[0])
	for _, k := range []string{"date", "yDate", "x", "y"} {
		if _, ok := p0[k]; !ok {
			t.Fatalf("scatter point missing %s: %#v", k, p0)
		}
	}
	if scatter["nEff"] == nil || scatter["spearmanR"] == nil || scatter["pearsonR"] == nil ||
		scatter["pValue"] == nil || scatter["slope"] == nil || scatter["intercept"] == nil ||
		text(t, scatter["plainMeaning"]) == "" {
		t.Fatalf("scatter stats incomplete: %#v", scatter)
	}
	if !strings.Contains(text(t, scatter["regimeWarning"]), "Mixed provenance") {
		t.Fatalf("mixed-regime warning missing: %#v", scatter["regimeWarning"])
	}
	bandScatter := mustOK(t, getReq(t, ts.URL, "/api/v1/trends/scatter?x=strain&y=rmssd&lag=0&from=2026-01-01&to=2026-02-09&regime=band"), "scatter regime").JSON
	if text(t, bandScatter["regimeWarning"]) != "" {
		t.Fatalf("single-regime warning should be empty: %v", bandScatter["regimeWarning"])
	}
	if bad := getReq(t, ts.URL, "/api/v1/trends/scatter?x=strain&y=rmssd&lag=15"); bad.Status != http.StatusBadRequest {
		t.Fatalf("lag out of range status = %d", bad.Status)
	}
	if bad := getReq(t, ts.URL, "/api/v1/trends/scatter?x=strain"); bad.Status != http.StatusBadRequest {
		t.Fatalf("missing y status = %d", bad.Status)
	}

	// --- Cohorts ---
	cohorts := mustOK(t, getReq(t, ts.URL, "/api/v1/cohorts?from=2026-01-01&to=2026-02-09&granularity=week"), "cohorts week").JSON
	if cohorts["granularity"] != "week" {
		t.Fatalf("cohorts granularity = %v", cohorts["granularity"])
	}
	cRows := arr(t, cohorts["cohorts"])
	if len(cRows) < 4 {
		t.Fatalf("weekly cohorts len = %d", len(cRows))
	}
	c0 := obj(t, cRows[0])
	for _, k := range []string{"week", "startDate", "endDate", "days", "coveragePct"} {
		if _, ok := c0[k]; !ok {
			t.Fatalf("cohort row missing %s: %#v", k, c0)
		}
	}
	if len(arr(t, cohorts["regimes"])) != 2 {
		t.Fatalf("cohort regimes = %#v", cohorts["regimes"])
	}
	pc := obj(t, cohorts["periodComparison"])
	if _, ok := pc["last30dVsPrior30d"]; !ok {
		t.Fatalf("periodComparison missing last30d: %#v", pc)
	}
	adh := obj(t, cohorts["adherence"])
	if int(num(t, adh["days"])) != 40 || int(num(t, adh["expectedDays"])) != 40 ||
		adh["coveragePct"] == nil || adh["sleepAdherencePct"] == nil || int(num(t, adh["trainingDays"])) != 5 {
		t.Fatalf("adherence = %#v", adh)
	}
	monthCohorts := mustOK(t, getReq(t, ts.URL, "/api/v1/cohorts?granularity=month"), "cohorts month").JSON
	if monthCohorts["granularity"] != "month" || len(arr(t, monthCohorts["cohorts"])) != 2 {
		t.Fatalf("monthly cohorts = %#v", monthCohorts)
	}
	if bad := getReq(t, ts.URL, "/api/v1/cohorts?granularity=day"); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad granularity status = %d", bad.Status)
	}

	// --- Overview additions ---
	overview := mustOK(t, getReq(t, ts.URL, "/api/v1/overview"), "overview wave b").JSON
	if _, ok := overview["latestUploadDiff"]; !ok {
		t.Fatalf("overview missing latestUploadDiff: %#v", overview)
	}
	brief := obj(t, overview["longitudinalBrief"])
	for _, k := range []string{"headline", "whatItMeans", "whatToTry", "autonomicState", "autonomicPattern", "regimeStatus", "summary90d", "calibrating"} {
		if _, ok := brief[k]; !ok {
			t.Fatalf("longitudinalBrief missing %s: %#v", k, brief)
		}
	}
	if text(t, brief["headline"]) == "" || text(t, brief["summary90d"]) == "" {
		t.Fatalf("longitudinalBrief empty: %#v", brief)
	}

	// --- Sessions additions ---
	sessions := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions"), "sessions wave b").JSON
	wv := arr(t, sessions["weeklyVolume"])
	if len(wv) == 0 {
		t.Fatalf("weeklyVolume empty: %#v", sessions)
	}
	vol := obj(t, wv[0])
	for _, k := range []string{"week", "startDate", "endDate", "sessions", "totalMin", "totalStrain", "totalCalories"} {
		if _, ok := vol[k]; !ok {
			t.Fatalf("weeklyVolume missing %s: %#v", k, vol)
		}
	}
	var overlap map[string]any
	for _, raw := range arr(t, sessions["sessions"]) {
		sm := obj(t, raw)
		if sm["id"] == "sess-overlap" {
			overlap = sm
		}
	}
	if overlap == nil {
		t.Fatal("sess-overlap not found")
	}
	if obj(t, overlap["zoneMin"])["z1"] == nil || overlap["steps"] == nil ||
		overlap["hrrBpm"] == nil || overlap["vo2maxEstimate"] == nil ||
		overlap["rpe"] == nil || overlap["deviceFamily"] != "gen5" {
		t.Fatalf("session row missing full fields: %#v", overlap)
	}
	rangeSessions := mustOK(t, getReq(t, ts.URL, "/api/v1/sessions?from=2026-02-01&to=2026-02-28"), "sessions range wave b").JSON
	if int(num(t, rangeSessions["totalCount"])) != 4 {
		t.Fatalf("range sessions = %#v", rangeSessions)
	}

	// --- Zero-BYOK dossier endpoint ---
	dossierResp := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/dossier?preset=quarterly_review&window=90&question=How%20is%20recovery%3F"), "ai dossier").JSON
	if _, ok := dossierResp["dossier"]; !ok {
		t.Fatalf("dossier endpoint missing dossier: %#v", dossierResp)
	}
	pm := text(t, dossierResp["promptMarkdown"])
	if !strings.Contains(pm, "DETERMINISTIC DOSSIER") || !strings.Contains(pm, "90-Day / Longitudinal Review") || !strings.Contains(pm, "How is recovery?") {
		t.Fatalf("promptMarkdown incomplete:\n%s", pm)
	}
	stats := obj(t, dossierResp["summaryStats"])
	if stats["windowDays"] == nil || stats["preset"] != "quarterly_review" {
		t.Fatalf("summaryStats = %#v", stats)
	}
	d := obj(t, dossierResp["dossier"])
	if len(arr(t, d["recentDays"])) > 14 || len(arr(t, d["weeklyCohorts"])) == 0 ||
		len(arr(t, d["monthlyCohorts"])) == 0 || len(arr(t, d["allSeams"])) != 1 ||
		len(arr(t, d["regimes"])) != 2 || len(arr(t, d["slopes"])) != 5 ||
		len(arr(t, d["sessionSummaryByMonth"])) == 0 || len(arr(t, d["annotations"])) != 0 {
		t.Fatalf("dossier longitudinal content = %#v", d)
	}
	for _, preset := range []string{"executive", "training_load", "sleep_recovery", "anomaly_audit", "quarterly_review", "sleep_circadian", "seasonality_drift", "experiment_review", "custom"} {
		r := getReq(t, ts.URL, "/api/v1/ai/dossier?preset="+preset)
		if r.Status != http.StatusOK {
			t.Fatalf("dossier preset %s status=%d body=%s", preset, r.Status, r.Body)
		}
	}
	if bad := getReq(t, ts.URL, "/api/v1/ai/dossier?preset=nope"); bad.Status != http.StatusBadRequest {
		t.Fatalf("unknown dossier preset status = %d", bad.Status)
	}

	// --- Offline analyze endpoint with no provider configured ---
	offline := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze",
		`{"preset":"quarterly_review","windowDays":90,"mode":"offline","question":"What changed?"}`), "offline analyze").JSON
	if offline["provider"] != "offline" || offline["model"] != "deterministic-v2" ||
		offline["question"] != "What changed?" || offline["title"] != "90-Day / Longitudinal Review" ||
		text(t, offline["snapshotId"]) == "" {
		t.Fatalf("offline report = %#v", offline)
	}
	md := text(t, offline["markdown"])
	for _, heading := range []string{"The Bottom Line", "What It Means For You", "Multi-Month Trajectory & Regimes", "Practical Next Steps", "Honest Data & Sensor Notes"} {
		if !strings.Contains(md, heading) {
			t.Errorf("offline report missing %q", heading)
		}
	}
	reports := mustOK(t, getReq(t, ts.URL, "/api/v1/ai/reports"), "reports after offline").JSON
	rlist := arr(t, reports["reports"])
	if len(rlist) != 1 || obj(t, rlist[0])["provider"] != "offline" || obj(t, rlist[0])["question"] != "What changed?" {
		t.Fatalf("stored offline reports = %#v", reports)
	}
	// mode=byok with no provider remains a 400 error.
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze", `{"preset":"executive","mode":"byok"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("byok without provider status = %d body=%s", bad.Status, bad.Body)
	}
	// mode omitted + allowOffline falls back to offline when unconfigured.
	autoOffline := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze",
		`{"preset":"executive","allowOffline":true}`), "auto offline").JSON
	if autoOffline["provider"] != "offline" {
		t.Fatalf("allowOffline fallback = %#v", autoOffline)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/ai/analyze",
		`{"preset":"custom","mode":"offline"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("custom offline without question status = %d", bad.Status)
	}

	// --- Annotations CRUD + impact ---
	emptyAnn := mustOK(t, getReq(t, ts.URL, "/api/v1/annotations"), "annotations empty").JSON
	if len(arr(t, emptyAnn["annotations"])) != 0 {
		t.Fatalf("annotations not empty: %#v", emptyAnn)
	}
	created := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/annotations",
		`{"date":"2026-01-21","endDate":"2026-02-04","category":"experiment","title":"Sleep block","notes":"More sleep","tags":["sleep","test"]}`), "create annotation").JSON
	annID := text(t, created["id"])
	if !strings.HasPrefix(annID, "ann_") || created["title"] != "Sleep block" || created["category"] != "experiment" ||
		created["endDate"] != "2026-02-04" || len(arr(t, created["tags"])) != 2 {
		t.Fatalf("created annotation = %#v", created)
	}
	annList := mustOK(t, getReq(t, ts.URL, "/api/v1/annotations?category=experiment&from=2026-01-01&to=2026-12-31"), "annotations list").JSON
	if len(arr(t, annList["annotations"])) != 1 {
		t.Fatalf("annotations filtered = %#v", annList)
	}
	noneAnn := mustOK(t, getReq(t, ts.URL, "/api/v1/annotations?category=travel"), "annotations none").JSON
	if len(arr(t, noneAnn["annotations"])) != 0 {
		t.Fatalf("annotations travel filter = %#v", noneAnn)
	}
	updated := mustOK(t, jsonReq(t, http.MethodPut, ts.URL, "/api/v1/annotations/"+annID,
		`{"title":"Sleep block 2","notes":"Updated"}`), "update annotation").JSON
	if updated["id"] != annID || updated["title"] != "Sleep block 2" || updated["notes"] != "Updated" {
		t.Fatalf("updated annotation = %#v", updated)
	}
	impact := mustOK(t, getReq(t, ts.URL, "/api/v1/annotations/"+annID+"/impact"), "annotation impact").JSON
	if impact["annotationId"] != annID || text(t, impact["verdict"]) == "" || text(t, impact["summary"]) == "" {
		t.Fatalf("impact = %#v", impact)
	}
	if metrics := obj(t, impact["metrics"]); metrics["readiness"] == nil || metrics["rhr"] == nil {
		t.Fatalf("impact metrics = %#v", metrics)
	}
	deleted := mustOK(t, doRequest(t, http.MethodDelete, ts.URL+"/api/v1/annotations/"+annID, nil, nil), "delete annotation").JSON
	if deleted["ok"] != true {
		t.Fatalf("delete annotation = %#v", deleted)
	}
	if nf := getReq(t, ts.URL, "/api/v1/annotations/"+annID+"/impact"); nf.Status != http.StatusNotFound {
		t.Fatalf("missing annotation impact status = %d", nf.Status)
	}
	if nf := jsonReq(t, http.MethodPut, ts.URL, "/api/v1/annotations/missing", `{"title":"x"}`); nf.Status != http.StatusNotFound {
		t.Fatalf("update missing annotation status = %d", nf.Status)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/annotations", `{"date":"bad","title":"x"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("bad annotation date status = %d", bad.Status)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/annotations", `{"date":"2026-01-01"}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("missing annotation title status = %d", bad.Status)
	}

	// --- Saved SQL queries ---
	saved0 := mustOK(t, getReq(t, ts.URL, "/api/v1/sql/saved"), "saved sql empty").JSON
	if len(arr(t, saved0["queries"])) != 0 {
		t.Fatalf("saved queries not empty: %#v", saved0)
	}
	sq := mustOK(t, jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/saved",
		`{"title":"RHR trend","description":"daily rhr","sql":"SELECT 1"}`), "create saved sql").JSON
	sqID := text(t, sq["id"])
	if !strings.HasPrefix(sqID, "sq_") || sq["title"] != "RHR trend" || sq["sql"] != "SELECT 1" {
		t.Fatalf("saved query = %#v", sq)
	}
	saved1 := mustOK(t, getReq(t, ts.URL, "/api/v1/sql/saved"), "saved sql list").JSON
	if len(arr(t, saved1["queries"])) != 1 {
		t.Fatalf("saved queries list = %#v", saved1)
	}
	if del := mustOK(t, doRequest(t, http.MethodDelete, ts.URL+"/api/v1/sql/saved/"+sqID, nil, nil), "delete saved sql").JSON; del["ok"] != true {
		t.Fatalf("delete saved query = %#v", del)
	}
	if nf := doRequest(t, http.MethodDelete, ts.URL+"/api/v1/sql/saved/missing", nil, nil); nf.Status != http.StatusNotFound {
		t.Fatalf("delete missing saved query status = %d", nf.Status)
	}
	if bad := jsonReq(t, http.MethodPost, ts.URL, "/api/v1/sql/saved", `{"title":"x","sql":""}`); bad.Status != http.StatusBadRequest {
		t.Fatalf("empty saved sql status = %d", bad.Status)
	}

	// --- Domain rows ---
	ctx := context.Background()
	if err := st.UpsertDomainRow(ctx, "journal", "2026-01-01", "snap1", `{"mood":4}`); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertDomainRow(ctx, "food", "2026-01-01", "snap1", `{"kcal":2100}`); err != nil {
		t.Fatal(err)
	}
	domain := mustOK(t, getReq(t, ts.URL, "/api/v1/domain?table=journal&limit=10"), "domain").JSON
	if int(num(t, obj(t, domain["counts"])["journal"])) != 1 || int(num(t, obj(t, domain["counts"])["food"])) != 1 {
		t.Fatalf("domain counts = %#v", domain["counts"])
	}
	rows := arr(t, domain["rows"])
	if len(rows) != 1 || obj(t, rows[0])["tableName"] != "journal" || obj(t, rows[0])["rowKey"] != "2026-01-01" {
		t.Fatalf("domain rows = %#v", rows)
	}
	payload := obj(t, rows[0])["payload"].(map[string]any)
	if num(t, payload["mood"]) != 4 {
		t.Fatalf("domain payload = %#v", payload)
	}
	allDomain := mustOK(t, getReq(t, ts.URL, "/api/v1/domain"), "domain all").JSON
	if len(arr(t, allDomain["rows"])) != 2 {
		t.Fatalf("domain all rows = %#v", allDomain["rows"])
	}
}

func TestWaveBDeviceFamilySeamDetection(t *testing.T) {
	ts, st := newWaveBServer(t, false)
	ctx := context.Background()
	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC).Unix()
	if err := st.UpsertDayResult(ctx, "2026-01-01", 141, `{}`, `{}`, base, true, false, false, false, ptrF(55), ptrF(60), ptrF(70), "band", "gen4"); err != nil {
		t.Fatal(err)
	}
	if err := st.UpsertDayResult(ctx, "2026-01-02", 141, `{}`, `{}`, base+86400, true, false, false, false, ptrF(56), ptrF(61), ptrF(71), "band", "gen5"); err != nil {
		t.Fatal(err)
	}
	trends := mustOK(t, getReq(t, ts.URL, "/api/v1/trends?metrics=readiness"), "device seam trends").JSON
	seams := arr(t, trends["seams"])
	if len(seams) != 1 {
		t.Fatalf("seams = %#v, want 1", seams)
	}
	seam := obj(t, seams[0])
	if seam["date"] != "2026-01-02" || seam["reason"] != "device_family_change" ||
		seam["fromDeviceFamily"] != "gen4" || seam["toDeviceFamily"] != "gen5" {
		t.Fatalf("device seam = %#v", seam)
	}
	// JSON slices must never be null.
	raw, _ := json.Marshal(trends)
	if strings.Contains(string(raw), `"regimeSummaries":null`) || strings.Contains(string(raw), `"slopes":null`) {
		t.Fatalf("trends null slices: %s", raw)
	}
}
