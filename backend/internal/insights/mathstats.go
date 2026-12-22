package insights

import (
	"math"
	"math/rand"
	"sort"
	"time"

	"openstrap-local/internal/model"
)

// --- calendar helpers ---

func parseDate(date string) (time.Time, bool) {
	t, err := time.Parse("2006-01-02", date)
	if err != nil {
		return time.Time{}, false
	}
	return t, true
}

func dateAdd(date string, delta int) string {
	t, ok := parseDate(date)
	if !ok {
		return date
	}
	return t.AddDate(0, 0, delta).Format("2006-01-02")
}

func daysBetween(a, b string) int {
	ta, oka := parseDate(a)
	tb, okb := parseDate(b)
	if !oka || !okb {
		return 0
	}
	return int(tb.Sub(ta).Hours() / 24)
}

func buildCalendar(days []model.DayPoint) map[string]model.DayPoint {
	m := make(map[string]model.DayPoint, len(days))
	for _, d := range days {
		m[d.Date] = d
	}
	return m
}

func usableDay(d model.DayPoint) bool {
	return !d.Skipped && !d.Partial
}

// metricValue returns the usable value for a metric on a day. Skipped and
// partial days are excluded from math. ln_rmssd is derived from rmssd when the
// caller passed raw DayPoints without store enrichment.
func metricValue(d model.DayPoint, key string) *float64 {
	if !usableDay(d) || d.Metrics == nil {
		return nil
	}
	if key == "ln_rmssd" {
		if v := d.Metrics["ln_rmssd"]; v != nil {
			return v
		}
		if v := d.Metrics["rmssd"]; v != nil && *v > 0 {
			ln := math.Log(*v)
			return &ln
		}
		return nil
	}
	return d.Metrics[key]
}

// --- provenance regimes ---

type regimeKey struct {
	Source       string
	DeviceFamily string
	AlgoVersion  int64
}

func regimeOf(d model.DayPoint) regimeKey {
	return regimeKey{Source: d.Source, DeviceFamily: d.DeviceFamily, AlgoVersion: d.AlgoVersion}
}

func sameRegime(a, b model.DayPoint) bool {
	return a.Source == b.Source && a.DeviceFamily == b.DeviceFamily && a.AlgoVersion == b.AlgoVersion
}

func regimeLabel(r regimeKey) string {
	s := r.Source
	if s == "" {
		s = "unknown"
	}
	if r.DeviceFamily != "" {
		s += "/" + r.DeviceFamily
	}
	if r.AlgoVersion != 0 {
		s += "/v" + itoa(int(r.AlgoVersion))
	}
	return s
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		b[i] = '-'
	}
	return string(b[i:])
}

// calendarValues collects usable values for metric within [from, to] inclusive,
// restricted to days matching the regime of ref when ref != nil.
func calendarValues(cal map[string]model.DayPoint, from, to, metric string, ref *model.DayPoint) []float64 {
	start, ok1 := parseDate(from)
	end, ok2 := parseDate(to)
	if !ok1 || !ok2 || end.Before(start) {
		return nil
	}
	var out []float64
	for t := start; !t.After(end); t = t.AddDate(0, 0, 1) {
		d, ok := cal[t.Format("2006-01-02")]
		if !ok {
			continue
		}
		if ref != nil && !sameRegime(*ref, d) {
			continue
		}
		if v := metricValue(d, metric); v != nil {
			out = append(out, *v)
		}
	}
	return out
}

// --- basic stats ---

func mean(vals []float64) (float64, bool) {
	if len(vals) == 0 {
		return 0, false
	}
	var s float64
	for _, v := range vals {
		s += v
	}
	return s / float64(len(vals)), true
}

func meanPtr(vals []float64) *float64 {
	if len(vals) == 0 {
		return nil
	}
	var s float64
	for _, v := range vals {
		s += v
	}
	m := s / float64(len(vals))
	return &m
}

func sd(vals []float64) (float64, bool) {
	if len(vals) < 2 {
		return 0, false
	}
	m, _ := mean(vals)
	var s float64
	for _, v := range vals {
		d := v - m
		s += d * d
	}
	return math.Sqrt(s / float64(len(vals)-1)), true
}

func sdPtr(vals []float64) *float64 {
	s, ok := sd(vals)
	if !ok {
		return nil
	}
	return &s
}

func median(vals []float64) (float64, bool) {
	if len(vals) == 0 {
		return 0, false
	}
	cp := append([]float64(nil), vals...)
	sort.Float64s(cp)
	return medianSorted(cp), true
}

func medianPtr(vals []float64) *float64 {
	m, ok := median(vals)
	if !ok {
		return nil
	}
	return &m
}

func medianSorted(sorted []float64) float64 {
	n := len(sorted)
	if n == 0 {
		return 0
	}
	if n%2 == 1 {
		return sorted[n/2]
	}
	return (sorted[n/2-1] + sorted[n/2]) / 2
}

func quantileSorted(sorted []float64, p float64) float64 {
	n := len(sorted)
	if n == 0 {
		return 0
	}
	if n == 1 {
		return sorted[0]
	}
	pos := p * float64(n-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		return sorted[lo]
	}
	return sorted[lo] + (pos-float64(lo))*(sorted[hi]-sorted[lo])
}

func quantile(vals []float64, p float64) (float64, bool) {
	if len(vals) == 0 {
		return 0, false
	}
	cp := append([]float64(nil), vals...)
	sort.Float64s(cp)
	return quantileSorted(cp, p), true
}

func quantilePtr(vals []float64, p float64) *float64 {
	q, ok := quantile(vals, p)
	if !ok {
		return nil
	}
	return &q
}

// robustStats returns median and scaled MAD (1.4826 * MAD).
func robustStats(vals []float64) (med, sigma float64, ok bool) {
	if len(vals) == 0 {
		return 0, 0, false
	}
	m, _ := median(vals)
	dev := make([]float64, len(vals))
	for i, v := range vals {
		dev[i] = math.Abs(v - m)
	}
	md, _ := median(dev)
	return m, 1.4826 * md, true
}

func pearson(xs, ys []float64) (float64, bool) {
	if len(xs) != len(ys) || len(xs) < 2 {
		return 0, false
	}
	n := float64(len(xs))
	var sx, sy float64
	for i := range xs {
		sx += xs[i]
		sy += ys[i]
	}
	mx, my := sx/n, sy/n
	var num, dx2, dy2 float64
	for i := range xs {
		dx := xs[i] - mx
		dy := ys[i] - my
		num += dx * dy
		dx2 += dx * dx
		dy2 += dy * dy
	}
	if dx2 == 0 || dy2 == 0 {
		return 0, false
	}
	r := num / math.Sqrt(dx2*dy2)
	if r > 1 {
		r = 1
	}
	if r < -1 {
		r = -1
	}
	return r, true
}

func averageRanks(vals []float64) []float64 {
	n := len(vals)
	idx := make([]int, n)
	for i := range idx {
		idx[i] = i
	}
	sort.SliceStable(idx, func(i, j int) bool { return vals[idx[i]] < vals[idx[j]] })
	ranks := make([]float64, n)
	for i := 0; i < n; {
		j := i
		for j+1 < n && vals[idx[j+1]] == vals[idx[i]] {
			j++
		}
		avg := float64(i+j)/2.0 + 1
		for k := i; k <= j; k++ {
			ranks[idx[k]] = avg
		}
		i = j + 1
	}
	return ranks
}

func spearman(xs, ys []float64) (float64, bool) {
	if len(xs) != len(ys) || len(xs) < 2 {
		return 0, false
	}
	return pearson(averageRanks(xs), averageRanks(ys))
}

func lag1Autocorr(vals []float64) float64 {
	n := len(vals)
	if n < 3 {
		return 0
	}
	m, _ := mean(vals)
	var num, den float64
	for i := 0; i < n; i++ {
		d := vals[i] - m
		den += d * d
		if i > 0 {
			num += (vals[i-1] - m) * d
		}
	}
	if den == 0 {
		return 0
	}
	r := num / den
	if r > 0.99 {
		r = 0.99
	}
	if r < -0.99 {
		r = -0.99
	}
	return r
}

// effectiveSampleSize applies an AR(1) correction for serial correlation in
// paired series.
func effectiveSampleSize(xs, ys []float64) float64 {
	n := len(xs)
	if n < 3 {
		return float64(n)
	}
	rx := lag1Autocorr(xs)
	ry := lag1Autocorr(ys)
	den := 1 + rx*ry
	if den <= 0.05 {
		return float64(n)
	}
	eff := float64(n) * (1 - rx*ry) / den
	if eff < 2 {
		eff = 2
	}
	if eff > float64(n) {
		eff = float64(n)
	}
	return eff
}

// twoSidedPFromR computes a two-sided p-value for a correlation with effective
// sample size nEff using the t statistic and a normal-tail approximation.
func twoSidedPFromR(r, nEff float64) float64 {
	if nEff <= 2 {
		return 1
	}
	if r >= 1 {
		return 0
	}
	if r <= -1 {
		return 0
	}
	df := nEff - 2
	t := math.Abs(r) * math.Sqrt(df/(1-r*r))
	// Normal tail approximation; exact enough for significance gating and
	// stable for all effective sample sizes.
	p := math.Erfc(t / math.Sqrt2)
	if p < 0 {
		p = 0
	}
	if p > 1 {
		p = 1
	}
	return p
}

// bhAdjust returns Benjamini-Hochberg FDR q-values aligned to p-values.
func bhAdjust(pvals []float64) []float64 {
	m := len(pvals)
	if m == 0 {
		return nil
	}
	idx := make([]int, m)
	for i := range idx {
		idx[i] = i
	}
	sort.SliceStable(idx, func(i, j int) bool { return pvals[idx[i]] < pvals[idx[j]] })
	q := make([]float64, m)
	prev := 1.0
	for rank := m; rank >= 1; rank-- {
		i := idx[rank-1]
		val := pvals[i] * float64(m) / float64(rank)
		if val > prev {
			val = prev
		}
		if val > 1 {
			val = 1
		}
		if val < 0 {
			val = 0
		}
		q[i] = val
		prev = val
	}
	return q
}

// --- circular statistics (clock seconds) ---

func circularMeanSeconds(vals []float64) (float64, bool) {
	if len(vals) == 0 {
		return 0, false
	}
	var s, c float64
	for _, v := range vals {
		a := 2 * math.Pi * v / 86400.0
		s += math.Sin(a)
		c += math.Cos(a)
	}
	if math.Abs(s) < 1e-12 && math.Abs(c) < 1e-12 {
		return 0, false
	}
	ang := math.Atan2(s, c)
	if ang < 0 {
		ang += 2 * math.Pi
	}
	return ang * 86400.0 / (2 * math.Pi), true
}

func circularSDSeconds(vals []float64) (float64, bool) {
	if len(vals) < 2 {
		return 0, false
	}
	var s, c float64
	for _, v := range vals {
		a := 2 * math.Pi * v / 86400.0
		s += math.Sin(a)
		c += math.Cos(a)
	}
	n := float64(len(vals))
	r := math.Hypot(s, c) / n
	if r >= 1 {
		return 0, true
	}
	if r <= 0 {
		// Uniformly spread around the clock: SD is effectively 12h.
		return 43200, true
	}
	sdRad := math.Sqrt(-2 * math.Log(r))
	sdSec := sdRad * 86400.0 / (2 * math.Pi)
	return sdSec, true
}

func circularDiffSeconds(a, b float64) float64 {
	d := math.Mod(a-b+43200, 86400)
	if d < 0 {
		d += 86400
	}
	return d - 43200
}

// --- trend estimators ---

type xyPoint struct {
	t float64 // days from first point
	y float64
}

func theilSenSlope(points []xyPoint) (float64, bool) {
	n := len(points)
	if n < 2 {
		return 0, false
	}
	// Cap pairwise work on very long series while preserving temporal span.
	if n > 220 {
		step := float64(n-1) / 219.0
		sub := make([]xyPoint, 0, 220)
		for f := 0.0; f <= float64(n-1)+1e-9; f += step {
			i := int(math.Round(f))
			if i >= n {
				i = n - 1
			}
			if len(sub) == 0 || sub[len(sub)-1].t != points[i].t {
				sub = append(sub, points[i])
			}
		}
		points = sub
		n = len(points)
	}
	slopes := make([]float64, 0, n*(n-1)/2)
	for i := 0; i < n; i++ {
		for j := i + 1; j < n; j++ {
			dt := points[j].t - points[i].t
			if dt == 0 {
				continue
			}
			slopes = append(slopes, (points[j].y-points[i].y)/dt)
		}
	}
	if len(slopes) == 0 {
		return 0, false
	}
	sort.Float64s(slopes)
	return medianSorted(slopes), true
}

// movingBlockBootstrapSlope estimates a 95% CI for the Theil-Sen slope using a
// moving-block bootstrap over calendar-day index blocks.
func movingBlockBootstrapSlope(points []xyPoint, blockLen int, resamples int) (float64, float64, bool) {
	n := len(points)
	if n < 4 {
		return 0, 0, false
	}
	if blockLen < 1 {
		blockLen = 1
	}
	if blockLen > n/3 && n >= 6 {
		blockLen = n / 3
	}
	if resamples <= 0 {
		resamples = 100
	}
	rng := rand.New(rand.NewSource(42))
	slopes := make([]float64, 0, resamples)
	for r := 0; r < resamples; r++ {
		sample := make([]xyPoint, 0, n)
		for len(sample) < n {
			start := rng.Intn(n)
			for k := 0; k < blockLen && len(sample) < n; k++ {
				idx := (start + k) % n
				sample = append(sample, points[idx])
			}
		}
		sort.SliceStable(sample, func(i, j int) bool { return sample[i].t < sample[j].t })
		if s, ok := theilSenSlope(sample); ok {
			slopes = append(slopes, s)
		}
	}
	if len(slopes) < 5 {
		return 0, 0, false
	}
	sort.Float64s(slopes)
	return quantileSorted(slopes, 0.025), quantileSorted(slopes, 0.975), true
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
