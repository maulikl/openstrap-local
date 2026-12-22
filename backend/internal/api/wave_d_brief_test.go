package api

import (
	"math"
	"strings"
	"testing"
	"time"

	"openstrap-local/internal/insights"
	"openstrap-local/internal/model"
)

func waveDBriefDays(jetlag, risingHRV bool) []model.DayPoint {
	days := make([]model.DayPoint, 0, 80)
	start := "2026-01-01"
	for i := 0; i < 80; i++ {
		date := shiftDay(start, i)
		rmssd := 60 + 2*math.Sin(float64(i)*0.4)
		if risingHRV {
			rmssd = 40 + 0.5*float64(i)
		}
		m := map[string]*float64{
			"rmssd": briefPtr(rmssd), "rhr": briefPtr(55), "readiness": briefPtr(72),
			"tst_min": briefPtr(450), "strain": briefPtr(8),
		}
		if jetlag {
			m["sleep_onset_sec"] = briefPtr(82800)
			tm, _ := time.Parse("2006-01-02", date)
			if tm.Weekday() == time.Saturday || tm.Weekday() == time.Sunday {
				m["sleep_offset_sec"] = briefPtr(32400)
			} else {
				m["sleep_offset_sec"] = briefPtr(25200)
			}
		}
		source, device, algo := "whoop_export", "whoop4", int64(140)
		if i >= 69 {
			source, device, algo = "band", "gen5", 147
		}
		days = append(days, model.DayPoint{
			Date: date, Source: source, DeviceFamily: device, AlgoVersion: algo,
			Imported: source == "whoop_export", Metrics: m,
		})
	}
	return days
}

func briefPtr(v float64) *float64 { return &v }

func TestBuildLongitudinalBriefLeadsWithActiveInsightWhileNewestCalibrating(t *testing.T) {
	cases := []struct {
		name      string
		jetlag    bool
		risingHRV bool
		wantSub   string
	}{
		{name: "sleep schedule shift", jetlag: true, wantSub: "sleep schedule"},
		{name: "90-day HRV trajectory", risingHRV: true, wantSub: "HRV trend"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			days := waveDBriefDays(tc.jetlag, tc.risingHRV)
			det := insights.Compute(insights.Input{Days: days, WindowDays: 90})
			brief := buildLongitudinalBrief(det)
			if !brief.Calibrating || brief.RegimeStatus != "calibrating" || brief.RegimeCalibration != "calibrating" {
				t.Fatalf("calibration metadata not kept: calibrating=%v status=%q calibration=%q",
					brief.Calibrating, brief.RegimeStatus, brief.RegimeCalibration)
			}
			if brief.AutonomicPattern != "calibrating" || brief.AutonomicState != "calibrating" {
				t.Fatalf("autonomic calibration state changed: pattern=%q state=%q", brief.AutonomicPattern, brief.AutonomicState)
			}
			if brief.Headline == "Recovery baseline is still calibrating" || brief.Headline == "" {
				t.Fatalf("headline still calibration placeholder: %q", brief.Headline)
			}
			if !strings.Contains(brief.Headline, tc.wantSub) {
				t.Fatalf("headline = %q, want it to lead with %q", brief.Headline, tc.wantSub)
			}
			if brief.WhatItMeans == "" || brief.WhatToTry == "" {
				t.Fatalf("brief copy incomplete: %+v", brief)
			}
		})
	}
}
