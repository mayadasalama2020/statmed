/*
 * StatMed statistics engine.
 * No dependencies. Works in the browser as window.StatMedStats and in
 * Node via module.exports (simple UMD).
 *
 * Conventions:
 * - Missing values are null / undefined / NaN / '' (empty string).
 * - Numeric strings (e.g. from CSV) are coerced with Number().
 * - All p-values are two-sided unless the test is inherently one
 *   distribution tail (chi-square, ANOVA F, Kruskal-Wallis H).
 * - Percent values are on the 0-100 scale.
 */
(function (global, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    global.StatMedStats = factory();
  }
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Basic helpers                                                       */
  /* ------------------------------------------------------------------ */

  function isMissing(v) {
    return v === null || v === undefined ||
      (typeof v === 'number' && isNaN(v)) ||
      (typeof v === 'string' && v.trim() === '');
  }

  // Coerce one value to a finite number, or NaN if missing/non-numeric.
  function toNumber(v) {
    if (isMissing(v)) return NaN;
    var n = typeof v === 'number' ? v : Number(v);
    return isFinite(n) ? n : NaN;
  }

  // Array of finite numbers, missing/non-numeric entries dropped.
  function clean(values) {
    var out = [];
    if (!values) return out;
    for (var i = 0; i < values.length; i++) {
      var n = toNumber(values[i]);
      if (!isNaN(n)) out.push(n);
    }
    return out;
  }

  // Complete pairs from two parallel arrays.
  function pairs(x, y) {
    var xs = [], ys = [];
    var len = Math.min(x ? x.length : 0, y ? y.length : 0);
    for (var i = 0; i < len; i++) {
      var a = toNumber(x[i]), b = toNumber(y[i]);
      if (!isNaN(a) && !isNaN(b)) { xs.push(a); ys.push(b); }
    }
    return { x: xs, y: ys, n: xs.length };
  }

  function sum(arr) {
    var s = 0;
    for (var i = 0; i < arr.length; i++) s += arr[i];
    return s;
  }

  function mean(values) {
    var v = clean(values);
    if (v.length === 0) return NaN;
    return sum(v) / v.length;
  }

  function varianceOf(v) { // v already clean; sample variance (n-1)
    if (v.length < 2) return NaN;
    var m = sum(v) / v.length, ss = 0;
    for (var i = 0; i < v.length; i++) ss += (v[i] - m) * (v[i] - m);
    return ss / (v.length - 1);
  }

  function sampleSD(values) {
    var v = clean(values);
    if (v.length < 2) return NaN;
    return Math.sqrt(varianceOf(v));
  }

  function sortedCopy(v) {
    return v.slice().sort(function (a, b) { return a - b; });
  }

  // Linear interpolation, "type 7" (R / NumPy default).
  function quantile(values, p) {
    var v = sortedCopy(clean(values));
    if (v.length === 0 || p === null || p === undefined || isNaN(p)) return NaN;
    if (p <= 0) return v[0];
    if (p >= 1) return v[v.length - 1];
    var h = (v.length - 1) * p;
    var lo = Math.floor(h), hi = Math.ceil(h);
    if (lo === hi) return v[lo];
    return v[lo] + (h - lo) * (v[hi] - v[lo]);
  }

  function median(values) {
    return quantile(values, 0.5);
  }

  // Average ranks (1-based) plus the sizes of tie groups > 1.
  function ranks(values) {
    var idx = values.map(function (v, i) { return i; })
      .sort(function (a, b) { return values[a] - values[b]; });
    var r = new Array(values.length);
    var ties = [];
    var i = 0;
    while (i < idx.length) {
      var j = i;
      while (j + 1 < idx.length && values[idx[j + 1]] === values[idx[i]]) j++;
      var avg = (i + j) / 2 + 1; // average of ranks i+1 .. j+1
      for (var k = i; k <= j; k++) r[idx[k]] = avg;
      if (j > i) ties.push(j - i + 1);
      i = j + 1;
    }
    return { ranks: r, ties: ties };
  }

  function tieCorrectionSum(ties) { // sum(t^3 - t)
    var s = 0;
    for (var i = 0; i < ties.length; i++) s += ties[i] * ties[i] * ties[i] - ties[i];
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Special functions: log-gamma, incomplete beta/gamma                 */
  /* (continued fractions / series after Numerical Recipes)              */
  /* ------------------------------------------------------------------ */

  var LANCZOS = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];

  function logGamma(x) {
    if (x < 0.5) { // reflection
      return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
    }
    x -= 1;
    var a = LANCZOS[0], t = x + 7.5;
    for (var i = 1; i < LANCZOS.length; i++) a += LANCZOS[i] / (x + i);
    return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }

  function betaCF(a, b, x) {
    var MAXIT = 300, EPS = 3e-14, FPMIN = 1e-300;
    var qab = a + b, qap = a + 1, qam = a - 1;
    var c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= MAXIT; m++) {
      var m2 = 2 * m;
      var aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }

  // Regularized incomplete beta I_x(a, b).
  function incompleteBeta(x, a, b) {
    if (isNaN(x) || isNaN(a) || isNaN(b)) return NaN;
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) +
      a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) {
      return bt * betaCF(a, b, x) / a;
    }
    return 1 - bt * betaCF(b, a, 1 - x) / b;
  }

  // Regularized lower incomplete gamma P(a, x) via series.
  function gammaPSeries(a, x) {
    var ITMAX = 1000, EPS = 3e-14;
    var ap = a, del = 1 / a, s = del;
    for (var n = 0; n < ITMAX; n++) {
      ap += 1;
      del *= x / ap;
      s += del;
      if (Math.abs(del) < Math.abs(s) * EPS) break;
    }
    return s * Math.exp(-x + a * Math.log(x) - logGamma(a));
  }

  // Regularized upper incomplete gamma Q(a, x) via continued fraction.
  function gammaQCF(a, x) {
    var ITMAX = 1000, EPS = 3e-14, FPMIN = 1e-300;
    var b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (var i = 1; i <= ITMAX; i++) {
      var an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  }

  function gammaP(a, x) {
    if (isNaN(a) || isNaN(x) || a <= 0 || x < 0) return NaN;
    if (x === 0) return 0;
    return x < a + 1 ? gammaPSeries(a, x) : 1 - gammaQCF(a, x);
  }

  function gammaQ(a, x) {
    if (isNaN(a) || isNaN(x) || a <= 0 || x < 0) return NaN;
    if (x === 0) return 1;
    return x < a + 1 ? 1 - gammaPSeries(a, x) : gammaQCF(a, x);
  }

  /* ------------------------------------------------------------------ */
  /* Distributions                                                       */
  /* ------------------------------------------------------------------ */

  function normalCDF(z) {
    if (isNaN(z)) return NaN;
    if (z === Infinity) return 1;
    if (z === -Infinity) return 0;
    // Phi(z) = 0.5 * (1 + erf(z / sqrt(2))), erf via incomplete gamma.
    var p = gammaP(0.5, (z * z) / 2);
    return z >= 0 ? 0.5 * (1 + p) : 0.5 * (1 - p);
  }

  function normalPDF(z) {
    return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
  }

  // Inverse normal CDF: Acklam's approximation + one Halley refinement.
  function normalQuantile(p) {
    if (isNaN(p) || p < 0 || p > 1) return NaN;
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    var a = [-3.969683028665376e+01, 2.209460984245205e+02,
      -2.759285984469534e+02, 1.383577518672690e+02,
      -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02,
      -1.556989798598866e+02, 6.680131188771972e+01,
      -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01,
      -2.400758277161838e+00, -2.549732539343734e+00,
      4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01,
      2.445134137142996e+00, 3.754408661907416e+00];
    var plow = 0.02425, phigh = 1 - plow, q, r, x;
    if (p < plow) {
      q = Math.sqrt(-2 * Math.log(p));
      x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    } else if (p <= phigh) {
      q = p - 0.5;
      r = q * q;
      x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
        (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    } else {
      q = Math.sqrt(-2 * Math.log(1 - p));
      x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
        ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    // Halley refinement step.
    var e = normalCDF(x) - p;
    var u = e / normalPDF(x);
    x = x - u / (1 + x * u / 2);
    return x;
  }

  function tCDF(t, df) {
    if (isNaN(t) || isNaN(df) || df <= 0) return NaN;
    var x = df / (df + t * t);
    var ib = incompleteBeta(x, df / 2, 0.5);
    return t >= 0 ? 1 - 0.5 * ib : 0.5 * ib;
  }

  // Two-sided p-value for a t statistic.
  function tPValue(t, df) {
    if (isNaN(t) || isNaN(df) || df <= 0) return NaN;
    if (!isFinite(t)) return 0;
    var x = df / (df + t * t);
    return incompleteBeta(x, df / 2, 0.5);
  }

  // Inverse t CDF by bracketing + bisection (robust for any df > 0).
  function tQuantile(p, df) {
    if (isNaN(p) || isNaN(df) || df <= 0 || p < 0 || p > 1) return NaN;
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    if (p === 0.5) return 0;
    if (p < 0.5) return -tQuantile(1 - p, df);
    var lo = 0, hi = 1;
    while (tCDF(hi, df) < p && hi < 1e10) { lo = hi; hi *= 2; }
    for (var i = 0; i < 200; i++) {
      var mid = 0.5 * (lo + hi);
      if (tCDF(mid, df) < p) lo = mid; else hi = mid;
      if (hi - lo < 1e-12 * Math.max(1, mid)) break;
    }
    return 0.5 * (lo + hi);
  }

  function chiSquarePValue(x, df) { // upper tail
    if (isNaN(x) || isNaN(df) || df <= 0) return NaN;
    if (x <= 0) return 1;
    return gammaQ(df / 2, x / 2);
  }

  function fPValue(f, df1, df2) { // upper tail
    if (isNaN(f) || df1 <= 0 || df2 <= 0) return NaN;
    if (f <= 0) return 1;
    if (!isFinite(f)) return 0;
    var x = df2 / (df2 + df1 * f);
    return incompleteBeta(x, df2 / 2, df1 / 2);
  }

  function normalPValue(z) { // two-sided
    if (isNaN(z)) return NaN;
    return 2 * (1 - normalCDF(Math.abs(z)));
  }

  function formatP(p) {
    if (p === null || p === undefined || isNaN(p)) return '—';
    if (p < 0.001) return '<0.001';
    if (p > 0.999) return '>0.999';
    // Around the 0.05 decision point, 3 decimals would turn 0.0499 into
    // "0.050" and hide which side of the threshold the result is on.
    if (p >= 0.045 && p <= 0.055) return p.toFixed(4);
    // At least three significant digits: 0.0234 -> "0.0234", 0.5 -> "0.500".
    var s = p.toPrecision(3);
    if (s.indexOf('e') !== -1) s = p.toFixed(Math.max(0, 2 - Math.floor(Math.log(p) / Math.LN10)));
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Descriptive statistics                                              */
  /* ------------------------------------------------------------------ */

  function describeNumeric(values) {
    var raw = values || [];
    var v = clean(raw);
    var n = v.length;
    var result = {
      n: n,
      missing: raw.length - n,
      mean: NaN, sd: NaN, median: NaN, q1: NaN, q3: NaN,
      min: NaN, max: NaN, ci95: [NaN, NaN], skewness: NaN
    };
    if (n === 0) return result;
    var m = sum(v) / n;
    var s = sortedCopy(v);
    result.mean = m;
    result.median = quantile(v, 0.5);
    result.q1 = quantile(v, 0.25);
    result.q3 = quantile(v, 0.75);
    result.min = s[0];
    result.max = s[n - 1];
    if (n >= 2) {
      var sd = Math.sqrt(varianceOf(v));
      result.sd = sd;
      var half = tQuantile(0.975, n - 1) * sd / Math.sqrt(n);
      result.ci95 = [m - half, m + half];
    }
    if (n >= 3) {
      // Adjusted Fisher-Pearson skewness (scipy bias=False, Excel SKEW).
      var m2 = 0, m3 = 0;
      for (var i = 0; i < n; i++) {
        var dev = v[i] - m;
        m2 += dev * dev;
        m3 += dev * dev * dev;
      }
      m2 /= n; m3 /= n;
      result.skewness = m2 === 0 ? 0 :
        (Math.sqrt(n * (n - 1)) / (n - 2)) * (m3 / Math.pow(m2, 1.5));
    }
    return result;
  }

  function frequencies(values) {
    var raw = values || [];
    var counts = new Map();
    var total = 0;
    for (var i = 0; i < raw.length; i++) {
      var v = raw[i];
      if (isMissing(v)) continue;
      // Keep the first-seen original value for display; key on its string
      // form so 1 and "1" from a CSV collapse into one category.
      var key = typeof v === 'string' ? v.trim() : String(v);
      if (counts.has(key)) counts.get(key).n++;
      else counts.set(key, { value: typeof v === 'string' ? v.trim() : v, n: 1 });
      total++;
    }
    var out = Array.from(counts.values()).map(function (e) {
      return { value: e.value, n: e.n, percent: total ? (e.n / total) * 100 : NaN };
    });
    out.sort(function (a, b) {
      if (b.n !== a.n) return b.n - a.n;
      return String(a.value).localeCompare(String(b.value));
    });
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Two-group tests                                                     */
  /* ------------------------------------------------------------------ */

  function welchT(a, b) {
    var va = clean(a), vb = clean(b);
    var n1 = va.length, n2 = vb.length;
    var mean1 = mean(va), mean2 = mean(vb);
    var sd1 = sampleSD(va), sd2 = sampleSD(vb);
    var meanDiff = mean1 - mean2;
    var v1 = (sd1 * sd1) / n1, v2 = (sd2 * sd2) / n2;
    var se = Math.sqrt(v1 + v2);
    var statistic = se > 0 ? meanDiff / se : NaN;
    var df = (v1 + v2) * (v1 + v2) /
      ((v1 * v1) / (n1 - 1) + (v2 * v2) / (n2 - 1));
    var half = tQuantile(0.975, df) * se;
    var pooledSD = Math.sqrt(
      ((n1 - 1) * sd1 * sd1 + (n2 - 1) * sd2 * sd2) / (n1 + n2 - 2));
    return {
      test: 'Welch t-test',
      statistic: statistic,
      df: df,
      p: tPValue(statistic, df),
      mean1: mean1, mean2: mean2,
      sd1: sd1, sd2: sd2,
      n1: n1, n2: n2,
      meanDiff: meanDiff,
      ci95: [meanDiff - half, meanDiff + half],
      cohenD: pooledSD > 0 ? meanDiff / pooledSD : NaN
    };
  }

  /* ------------------------------------------------------------------ */
  /* Exact distributions for the rank tests (small samples)              */
  /* ------------------------------------------------------------------ */

  // R's wilcox.test computes an exact p-value only when there are no ties
  // (among |differences| for the signed-rank test, among pooled values for
  // Mann-Whitney); with ties it warns and uses the normal approximation.
  // The thresholds below (n <= 20) mirror that behaviour for small samples.
  var EXACT_MAX_N = 20;

  function hasTies(values) {
    var v = sortedCopy(values);
    for (var i = 1; i < v.length; i++) if (v[i] === v[i - 1]) return true;
    return false;
  }

  // Number of sign patterns of ranks 1..n giving each possible W+ (csignrank).
  function signRankCounts(n) {
    var maxS = (n * (n + 1)) / 2;
    var c = new Array(maxS + 1).fill(0);
    c[0] = 1;
    for (var k = 1; k <= n; k++) {
      for (var s = maxS; s >= k; s--) c[s] += c[s - k];
    }
    return c;
  }

  // Two-sided exact p for the signed-rank statistic W+ (no ties in |d|).
  // p = 2 * min{P(W+ <= w), P(W+ >= w)}, capped at 1, as in R.
  function exactSignRankP(wPlus, n) {
    if (!(n >= 1) || n > EXACT_MAX_N) return NaN;
    var c = signRankCounts(n);
    var maxS = (n * (n + 1)) / 2;
    var lower = 0, upper = 0;
    for (var s = 0; s <= maxS; s++) {
      if (s <= wPlus + 1e-9) lower += c[s];
      if (s >= wPlus - 1e-9) upper += c[s];
    }
    var total = Math.pow(2, n);
    return Math.min(1, (2 * Math.min(lower, upper)) / total);
  }

  // Counts of the rank-sum distribution: dp[j][s] = number of ways to choose
  // j of the ranks 1..N with total s (R's cwilcox).
  function rankSumCounts(n1, N) {
    var maxS = 0;
    for (var i = 0; i < n1; i++) maxS += N - i;
    var dp = [];
    for (var j = 0; j <= n1; j++) dp.push(new Array(maxS + 1).fill(0));
    dp[0][0] = 1;
    for (var rank = 1; rank <= N; rank++) {
      var top = Math.min(rank, n1);
      for (var j2 = top; j2 >= 1; j2--) {
        for (var s = maxS; s >= rank; s--) dp[j2][s] += dp[j2 - 1][s - rank];
      }
    }
    return { dp: dp, maxS: maxS };
  }

  // Two-sided exact p for Mann-Whitney U (no ties in the pooled sample).
  // p = 2 * min{P(U <= u), P(U >= u)}, capped at 1, as in R.
  function exactMannWhitneyP(U, n1, n2) {
    var N = n1 + n2;
    if (!(n1 >= 1 && n2 >= 1) || n1 > EXACT_MAX_N || n2 > EXACT_MAX_N) return NaN;
    var rs = rankSumCounts(n1, N);
    var w = U + (n1 * (n1 + 1)) / 2; // rank sum of the first sample
    var total = 0, lower = 0, upper = 0;
    for (var s = 0; s <= rs.maxS; s++) {
      var c = rs.dp[n1][s];
      total += c;
      if (s <= w + 1e-9) lower += c;
      if (s >= w - 1e-9) upper += c;
    }
    return Math.min(1, (2 * Math.min(lower, upper)) / total);
  }

  function mannWhitney(a, b) {
    var va = clean(a), vb = clean(b);
    var n1 = va.length, n2 = vb.length, N = n1 + n2;
    var rk = ranks(va.concat(vb));
    var rankSum1 = 0;
    for (var i = 0; i < n1; i++) rankSum1 += rk.ranks[i];
    var U = rankSum1 - (n1 * (n1 + 1)) / 2;
    var meanU = (n1 * n2) / 2;
    var varU = (n1 * n2 / 12) *
      ((N + 1) - tieCorrectionSum(rk.ties) / (N * (N - 1)));
    var sdU = Math.sqrt(varU);
    var z = 0;
    if (sdU > 0) {
      // Continuity correction toward the mean.
      if (U > meanU) z = (U - meanU - 0.5) / sdU;
      else if (U < meanU) z = (U - meanU + 0.5) / sdU;
    }
    var asymptoticP = normalPValue(z);
    // Exact conditional test for small samples without ties (as R exact=TRUE);
    // otherwise the normal approximation with tie and continuity correction.
    var exact = n1 <= EXACT_MAX_N && n2 <= EXACT_MAX_N && !hasTies(va.concat(vb));
    var p = exact ? exactMannWhitneyP(U, n1, n2) : asymptoticP;
    return {
      test: 'Mann-Whitney U',
      statistic: U,
      z: z,
      p: p,
      pAsymptotic: asymptoticP,
      exact: exact,
      method: exact ? 'exact' : 'normal approximation (ties/continuity corrected)',
      n1: n1, n2: n2,
      median1: median(va), median2: median(vb),
      rankBiserial: n1 * n2 > 0 ? (2 * U) / (n1 * n2) - 1 : NaN
    };
  }

  /* ------------------------------------------------------------------ */
  /* Categorical tests                                                   */
  /* ------------------------------------------------------------------ */

  function chiSquare(table) {
    var rows = table.length;
    var cols = rows ? table[0].length : 0;
    var rowTotals = [], colTotals = new Array(cols).fill(0), n = 0;
    var i, j;
    for (i = 0; i < rows; i++) {
      var rt = 0;
      for (j = 0; j < cols; j++) {
        var v = toNumber(table[i][j]);
        if (isNaN(v)) v = 0;
        rt += v; colTotals[j] += v;
      }
      rowTotals.push(rt);
      n += rt;
    }
    var expected = [], statistic = 0, minExpected = Infinity;
    for (i = 0; i < rows; i++) {
      expected.push([]);
      for (j = 0; j < cols; j++) {
        var e = n > 0 ? (rowTotals[i] * colTotals[j]) / n : NaN;
        expected[i].push(e);
        if (e < minExpected) minExpected = e;
        var o = toNumber(table[i][j]);
        if (isNaN(o)) o = 0;
        if (e > 0) statistic += ((o - e) * (o - e)) / e;
      }
    }
    var df = (rows - 1) * (cols - 1);
    var k = Math.min(rows - 1, cols - 1);
    return {
      test: 'Chi-square',
      statistic: statistic,
      df: df,
      p: chiSquarePValue(statistic, df),
      expected: expected,
      minExpected: minExpected,
      cramersV: n > 0 && k > 0 ? Math.sqrt(statistic / (n * k)) : NaN,
      n: n
    };
  }

  function logChoose(n, k) {
    if (k < 0 || k > n) return -Infinity;
    return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  }

  function fisherExact2x2(table) {
    var a = table[0][0], b = table[0][1], c = table[1][0], d = table[1][1];
    var row1 = a + b, col1 = a + c, n = a + b + c + d;
    // Hypergeometric: P(X = x) for top-left cell x given fixed margins.
    function logProb(x) {
      return logChoose(col1, x) + logChoose(n - col1, row1 - x) - logChoose(n, row1);
    }
    var lo = Math.max(0, row1 - (n - col1));
    var hi = Math.min(row1, col1);
    var pObs = Math.exp(logProb(a));
    var p = 0;
    for (var x = lo; x <= hi; x++) {
      var px = Math.exp(logProb(x));
      // Two-sided (R fisher.test): sum of tables no more probable than observed.
      if (px <= pObs * (1 + 1e-7)) p += px;
    }
    return {
      test: 'Fisher exact',
      p: Math.min(1, p),
      oddsRatio: (a * d) / (b * c)
    };
  }

  /* ------------------------------------------------------------------ */
  /* Fisher-Freeman-Halton exact test for r x c tables                   */
  /* ------------------------------------------------------------------ */

  /* The exact conditional test for a table larger than 2 x 2. The p-value
     is the sum of the probabilities of every table with the observed
     margins whose probability is no larger than the observed table's
     (times 1 + 1e-7), which is exactly the two-sided definition R's
     fisher.test uses for r x c tables. Tables are enumerated while their
     number stays within `maxTables`; past that the p-value is a Monte
     Carlo estimate with a fixed seed, and the result says so. */

  var FFH_MAX_TABLES = 200000;
  var FFH_REPLICATIONS = 100000;
  var FFH_SEED = 20261231;

  var LOG_FACT = [0];
  function logFact(n) {
    if (n < 0) return NaN;
    for (var i = LOG_FACT.length; i <= n; i++) LOG_FACT[i] = LOG_FACT[i - 1] + Math.log(i);
    return LOG_FACT[n];
  }

  function tableMargins(table) {
    var R = table.length, C = R ? table[0].length : 0, i, j;
    var counts = [], rowTotals = [], colTotals = new Array(C).fill(0), n = 0;
    for (i = 0; i < R; i++) {
      counts.push([]);
      var rt = 0;
      for (j = 0; j < C; j++) {
        var v = toNumber(table[i][j]);
        if (isNaN(v) || v < 0) throw new RangeError('contingency table entries must be non-negative counts');
        var iv = Math.round(v);
        counts[i].push(iv);
        rt += iv; colTotals[j] += iv;
      }
      rowTotals.push(rt);
      n += rt;
    }
    return { counts: counts, rowTotals: rowTotals, colTotals: colTotals, n: n };
  }

  // Drop rows/columns that are entirely zero, keeping the labels.
  function dropEmptyMargins(m) {
    var rows = [], cols = [], i, j;
    for (i = 0; i < m.counts.length; i++) if (m.rowTotals[i] > 0) rows.push(i);
    for (j = 0; j < m.colTotals.length; j++) if (m.colTotals[j] > 0) cols.push(j);
    var counts = rows.map(function (r) { return cols.map(function (c) { return m.counts[r][c]; }); });
    return {
      counts: counts,
      rowTotals: rows.map(function (r) { return m.rowTotals[r]; }),
      colTotals: cols.map(function (c) { return m.colTotals[c]; }),
      n: rows.length && cols.length ? rows.reduce(function (s, r) { return s + m.rowTotals[r]; }, 0) : 0,
      rowsDropped: m.counts.length - rows.length,
      colsDropped: m.colTotals.length - cols.length,
      rowIndex: rows, colIndex: cols
    };
  }

  function ffhLogConst(rowTotals, colTotals, n) {
    var s = 0, i;
    for (i = 0; i < rowTotals.length; i++) s += logFact(rowTotals[i]);
    for (i = 0; i < colTotals.length; i++) s += logFact(colTotals[i]);
    return s - logFact(n);
  }

  function ffhLogProb(grid, logConst) {
    var s = logConst, i, j;
    for (i = 0; i < grid.length; i++) for (j = 0; j < grid[i].length; j++) s -= logFact(grid[i][j]);
    return s;
  }

  /* Enumerate every table with the given margins, calling onTable(grid) for
     each. Stops (complete = false) once more than maxTables tables have been
     produced, so the caller can fall back to Monte Carlo. */
  function enumerateRCTables(rowTotals, colTotals, maxTables, onTable) {
    var R = rowTotals.length, C = colTotals.length;
    var grid = [], i;
    for (i = 0; i < R; i++) grid.push(new Array(C).fill(0));
    var produced = 0, complete = true;
    function place(row, remaining) {
      if (!complete) return;
      if (row === R - 1) {
        for (var j = 0; j < C; j++) grid[row][j] = remaining[j];
        produced++;
        if (produced > maxTables) { complete = false; return; }
        onTable(grid);
        return;
      }
      (function distribute(j, left, used) {
        if (!complete) return;
        if (j === C - 1) {
          if (left <= remaining[j]) {
            grid[row][j] = left;
            var next = remaining.slice();
            for (var k = 0; k < C - 1; k++) next[k] -= used[k];
            next[C - 1] -= left;
            place(row + 1, next);
          }
          return;
        }
        var cap = Math.min(left, remaining[j]);
        for (var v = 0; v <= cap; v++) {
          grid[row][j] = v;
          used.push(v);
          distribute(j + 1, left - v, used);
          used.pop();
          if (!complete) return;
        }
      })(0, rowTotals[row], []);
    }
    place(0, colTotals.slice());
    return { produced: produced, complete: complete };
  }

  // Deterministic PRNG (mulberry32) so a Monte Carlo p-value is reproducible.
  function seededRandom(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fisherFreemanHalton(table, options) {
    options = options || {};
    var maxTables = options.maxTables || FFH_MAX_TABLES;
    var replications = options.replications || FFH_REPLICATIONS;
    var seed = options.seed === undefined ? FFH_SEED : options.seed;
    var m = dropEmptyMargins(tableMargins(table));
    var R = m.counts.length, C = R ? m.counts[0].length : 0;
    if (R < 2 || C < 2) {
      return { test: 'Fisher-Freeman-Halton exact', p: 1, method: 'degenerate',
        note: 'table has fewer than two non-empty rows or columns' };
    }
    var logConst = ffhLogConst(m.rowTotals, m.colTotals, m.n);
    var logObs = ffhLogProb(m.counts, logConst);
    var logTol = Math.log(1 + 1e-7);
    var p = 0;
    var run = enumerateRCTables(m.rowTotals, m.colTotals, maxTables, function (grid) {
      var lp = ffhLogProb(grid, logConst);
      if (lp <= logObs + logTol) p += Math.exp(lp);
    });
    if (run.complete) {
      return {
        test: 'Fisher-Freeman-Halton exact',
        p: Math.min(1, p),
        method: 'exact',
        tablesEnumerated: run.produced,
        n: m.n, rows: R, cols: C,
        rowsDropped: m.rowsDropped, colsDropped: m.colsDropped
      };
    }
    // Too many tables: Monte Carlo over the same conditional distribution
    // (deal a random permutation of the pooled column labels into the rows).
    var rng = seededRandom(seed);
    var labels = [], j, c;
    for (j = 0; j < C; j++) for (c = 0; c < m.colTotals[j]; c++) labels.push(j);
    var len = labels.length;
    var rowCounts = new Array(C);
    var hits = 0, b, i2, k, tmp, pos, ri, t, lp2;
    for (b = 0; b < replications; b++) {
      for (i2 = len - 1; i2 > 0; i2--) {
        k = Math.floor(rng() * (i2 + 1));
        tmp = labels[i2]; labels[i2] = labels[k]; labels[k] = tmp;
      }
      pos = 0;
      lp2 = logConst;
      for (ri = 0; ri < R; ri++) {
        for (c = 0; c < C; c++) rowCounts[c] = 0;
        for (t = 0; t < m.rowTotals[ri]; t++) rowCounts[labels[pos++]]++;
        for (c = 0; c < C; c++) lp2 -= logFact(rowCounts[c]);
      }
      if (lp2 <= logObs + logTol) hits++;
    }
    var pMC = (hits + 1) / (replications + 1);
    return {
      test: 'Fisher-Freeman-Halton exact',
      p: pMC,
      method: 'monte-carlo',
      replications: replications,
      seed: seed,
      hits: hits,
      standardError: Math.sqrt(pMC * (1 - pMC) / (replications + 1)),
      ci95: [Math.max(0, pMC - 1.96 * Math.sqrt(pMC * (1 - pMC) / (replications + 1))),
        Math.min(1, pMC + 1.96 * Math.sqrt(pMC * (1 - pMC) / (replications + 1)))],
      tablesEnumerated: run.produced,
      maxTables: maxTables,
      n: m.n, rows: R, cols: C,
      rowsDropped: m.rowsDropped, colsDropped: m.colsDropped,
      note: 'exact enumeration exceeded ' + maxTables + ' tables; p is a Monte Carlo estimate with ' +
        replications + ' replications and fixed seed ' + seed
    };
  }

  /* Pairwise post-hoc comparisons for an r x c table, one level against
     every other level, with Holm and Bonferroni adjusted p-values.
     Pairs compare the categories of the margin with more than two levels:
     the rows (groups) when there are three or more, otherwise the columns.
     Each pair is tested on its 2 x k sub-table with Pearson chi-square; when
     a pair has an expected count below 5 the exact conditional p-value
     (Fisher exact for 2 x 2, Fisher-Freeman-Halton for 2 x k) is reported
     and used as the pair's p-value unless `method` says otherwise. */
  function chiSquarePostHoc(table, rowLabels, colLabels, options) {
    options = options || {};
    var choice = options.method || 'auto';           // 'auto' | 'chisq' | 'fisher'
    var alpha = options.alpha === undefined ? 0.05 : options.alpha;
    var m0 = dropEmptyMargins(tableMargins(table));
    var R = m0.counts.length, C = R ? m0.counts[0].length : 0;
    var margin = options.margin && options.margin !== 'auto' ? options.margin
      : (R > 2 ? 'rows' : (C > 2 ? 'cols' : null));
    if (!margin) {
      return { margin: null, pairs: [], nComparisons: 0, alpha: alpha,
        note: 'post-hoc needs a factor with more than two levels' };
    }
    var rows = margin === 'rows';
    var k = rows ? R : C;
    var levels = [];
    for (var li = 0; li < k; li++) {
      var label = rows ? (rowLabels && rowLabels[li] !== undefined ? rowLabels[li] : String(li))
        : (colLabels && colLabels[li] !== undefined ? colLabels[li] : String(li));
      levels.push(String(label));
    }
    function subTable(i, j) {
      if (rows) return [m0.counts[i].slice(), m0.counts[j].slice()];
      return m0.counts.map(function (r) { return [r[i], r[j]]; });
    }
    var pairs = [];
    for (var i = 0; i < k; i++) for (var j = i + 1; j < k; j++) {
      var raw = subTable(i, j);
      var trimmed = dropEmptyMargins(tableMargins(raw));
      var dropped = (rows ? trimmed.colsDropped : trimmed.rowsDropped);
      if ((rows ? trimmed.counts[0].length : trimmed.counts.length) < 2 || trimmed.counts.length < 2) {
        pairs.push({ a: levels[i], b: levels[j], n: trimmed.n, skipped: true,
          note: 'no variation between these two levels', pRaw: NaN });
        continue;
      }
      var chi = chiSquare(trimmed.counts);
      var smallCells = chi.minExpected < 5;
      var exact = null;
      var kk = trimmed.counts[0].length;
      if (trimmed.counts.length === 2 && kk === 2) {
        var f = fisherExact2x2(trimmed.counts);
        exact = { p: f.p, method: 'exact', test: 'Fisher exact (2 x 2)', oddsRatio: f.oddsRatio };
      } else if (choice !== 'chisq') {
        var ffh = fisherFreemanHalton(trimmed.counts, options);
        exact = { p: ffh.p, method: ffh.method, test: ffh.test, replications: ffh.replications,
          seed: ffh.seed, standardError: ffh.standardError, note: ffh.note };
      }
      var testUsed = choice === 'chisq' ? 'chi-square'
        : choice === 'fisher' ? 'exact'
        : (smallCells && exact ? 'exact' : 'chi-square');
      var pRaw = testUsed === 'exact' && exact ? exact.p : chi.p;
      pairs.push({
        a: levels[i], b: levels[j],
        n: trimmed.n,
        statistic: chi.statistic,
        df: chi.df,
        pChiSquare: chi.p,
        minExpected: chi.minExpected,
        smallCells: smallCells,
        exact: exact,
        testUsed: testUsed,
        pRaw: pRaw,
        droppedLevels: dropped,
        suggestion: smallCells ? 'expected count below 5: exact test reported' : null
      });
    }
    var rawP = pairs.map(function (p) { return p.pRaw; });
    var holm = adjustPValues(rawP, 'holm');
    var bonf = adjustPValues(rawP, 'bonferroni');
    pairs.forEach(function (p, idx) {
      p.pHolm = holm[idx];
      p.pBonferroni = bonf[idx];
      p.significantHolm = isFinite(p.pHolm) && p.pHolm < alpha;
      p.significantBonferroni = isFinite(p.pBonferroni) && p.pBonferroni < alpha;
    });
    return {
      margin: margin,
      levels: levels,
      pairs: pairs,
      nComparisons: pairs.length,
      method: choice,
      alpha: alpha,
      adjustment: 'Holm and Bonferroni'
    };
  }

  function effect2x2(table) {
    var e1 = table[0][0], ne1 = table[0][1];
    var e2 = table[1][0], ne2 = table[1][1];
    var n1 = e1 + ne1, n2 = e2 + ne2;
    var risk1 = e1 / n1, risk2 = e2 / n2;
    var z = normalQuantile(0.975);
    var riskDiff = risk1 - risk2;
    var seDiff = Math.sqrt(
      (risk1 * (1 - risk1)) / n1 + (risk2 * (1 - risk2)) / n2);
    // Haldane-Anscombe 0.5 correction for RR/OR when any cell is zero.
    var adj = (e1 === 0 || ne1 === 0 || e2 === 0 || ne2 === 0) ? 0.5 : 0;
    var a1 = e1 + adj, b1 = ne1 + adj, a2 = e2 + adj, b2 = ne2 + adj;
    var m1 = a1 + b1, m2 = a2 + b2;
    var riskRatio = (a1 / m1) / (a2 / m2);
    var seLogRR = Math.sqrt(1 / a1 - 1 / m1 + 1 / a2 - 1 / m2);
    var oddsRatio = (a1 * b2) / (b1 * a2);
    var seLogOR = Math.sqrt(1 / a1 + 1 / b1 + 1 / a2 + 1 / b2);
    return {
      risk1: risk1,
      risk2: risk2,
      riskDiff: riskDiff,
      riskDiffCI95: [riskDiff - z * seDiff, riskDiff + z * seDiff],
      riskRatio: riskRatio,
      riskRatioCI95: [
        Math.exp(Math.log(riskRatio) - z * seLogRR),
        Math.exp(Math.log(riskRatio) + z * seLogRR)
      ],
      oddsRatio: oddsRatio,
      oddsRatioCI95: [
        Math.exp(Math.log(oddsRatio) - z * seLogOR),
        Math.exp(Math.log(oddsRatio) + z * seLogOR)
      ]
    };
  }

  /* ------------------------------------------------------------------ */
  /* Multi-group tests                                                   */
  /* ------------------------------------------------------------------ */

  function anova(groups) {
    var cleaned = groups.map(clean);
    var k = cleaned.length;
    var groupNs = cleaned.map(function (g) { return g.length; });
    var groupMeans = cleaned.map(function (g) { return mean(g); });
    var N = sum(groupNs);
    var grand = 0;
    cleaned.forEach(function (g) { grand += sum(g); });
    grand = N > 0 ? grand / N : NaN;
    var ssb = 0, ssw = 0;
    cleaned.forEach(function (g, gi) {
      ssb += g.length * Math.pow(groupMeans[gi] - grand, 2);
      g.forEach(function (v) { ssw += Math.pow(v - groupMeans[gi], 2); });
    });
    var df1 = k - 1, df2 = N - k;
    var F = (ssb / df1) / (ssw / df2);
    return {
      test: 'One-way ANOVA',
      statistic: F,
      df1: df1,
      df2: df2,
      p: fPValue(F, df1, df2),
      etaSquared: ssb + ssw > 0 ? ssb / (ssb + ssw) : NaN,
      groupMeans: groupMeans,
      groupNs: groupNs
    };
  }

  function kruskal(groups) {
    var cleaned = groups.map(clean);
    var k = cleaned.length;
    var groupNs = cleaned.map(function (g) { return g.length; });
    var groupMedians = cleaned.map(function (g) { return median(g); });
    var all = [];
    cleaned.forEach(function (g) { all = all.concat(g); });
    var N = all.length;
    var rk = ranks(all);
    var rankSums = new Array(k).fill(0);
    var pos = 0;
    cleaned.forEach(function (g, gi) {
      for (var i = 0; i < g.length; i++) rankSums[gi] += rk.ranks[pos++];
    });
    var H = 0;
    for (var gi = 0; gi < k; gi++) {
      if (groupNs[gi] > 0) H += (rankSums[gi] * rankSums[gi]) / groupNs[gi];
    }
    H = (12 / (N * (N + 1))) * H - 3 * (N + 1);
    var tieDenom = 1 - tieCorrectionSum(rk.ties) / (N * N * N - N);
    if (tieDenom > 0) H = H / tieDenom;
    var df = k - 1;
    return {
      test: 'Kruskal-Wallis',
      statistic: H,
      df: df,
      p: chiSquarePValue(H, df),
      // epsilon-squared = H / (N - 1)
      epsilonSquared: N > 1 ? H / (N - 1) : NaN,
      groupMedians: groupMedians,
      groupNs: groupNs
    };
  }

  /* ------------------------------------------------------------------ */
  /* Correlation                                                         */
  /* ------------------------------------------------------------------ */

  function pearsonR(xs, ys) {
    var n = xs.length;
    if (n < 2) return NaN;
    var mx = mean(xs), my = mean(ys);
    var sxy = 0, sxx = 0, syy = 0;
    for (var i = 0; i < n; i++) {
      sxy += (xs[i] - mx) * (ys[i] - my);
      sxx += (xs[i] - mx) * (xs[i] - mx);
      syy += (ys[i] - my) * (ys[i] - my);
    }
    if (sxx === 0 || syy === 0) return NaN;
    return sxy / Math.sqrt(sxx * syy);
  }

  function correlationT(r, n) {
    if (isNaN(r) || n < 3) return NaN;
    if (Math.abs(r) >= 1) return r > 0 ? Infinity : -Infinity;
    return r * Math.sqrt((n - 2) / (1 - r * r));
  }

  function pearson(x, y) {
    var pr = pairs(x, y);
    var r = pearsonR(pr.x, pr.y);
    var t = correlationT(r, pr.n);
    var ci95 = [NaN, NaN];
    if (!isNaN(r) && pr.n > 3 && Math.abs(r) < 1) {
      // Fisher z confidence interval.
      var zr = 0.5 * Math.log((1 + r) / (1 - r));
      var half = normalQuantile(0.975) / Math.sqrt(pr.n - 3);
      ci95 = [Math.tanh(zr - half), Math.tanh(zr + half)];
    } else if (!isNaN(r) && Math.abs(r) >= 1) {
      ci95 = [r, r];
    }
    return {
      test: 'Pearson',
      r: r,
      statistic: t,
      df: pr.n - 2,
      p: tPValue(t, pr.n - 2),
      n: pr.n,
      ci95: ci95
    };
  }

  function spearman(x, y) {
    var pr = pairs(x, y);
    var rho = pr.n >= 2
      ? pearsonR(ranks(pr.x).ranks, ranks(pr.y).ranks)
      : NaN;
    var t = correlationT(rho, pr.n);
    return {
      test: 'Spearman',
      rho: rho,
      statistic: t,
      df: pr.n - 2,
      p: tPValue(t, pr.n - 2),
      n: pr.n
    };
  }

  /* ------------------------------------------------------------------ */
  /* Paired tests                                                        */
  /* ------------------------------------------------------------------ */

  function pairedDifferences(before, after) {
    var pr = pairs(before, after);
    return pr.y.map(function (v, i) { return v - pr.x[i]; }); // after - before
  }

  function pairedT(before, after) {
    var diffs = pairedDifferences(before, after);
    var n = diffs.length;
    var meanDiff = mean(diffs);
    var sdDiff = sampleSD(diffs);
    var se = sdDiff / Math.sqrt(n);
    var statistic = se > 0 ? meanDiff / se : NaN;
    var half = tQuantile(0.975, n - 1) * se;
    return {
      test: 'Paired t-test',
      statistic: statistic,
      df: n - 1,
      p: tPValue(statistic, n - 1),
      n: n,
      meanDiff: meanDiff,
      ci95: [meanDiff - half, meanDiff + half],
      cohenDz: sdDiff > 0 ? meanDiff / sdDiff : NaN
    };
  }

  function wilcoxon(before, after) {
    var diffs = pairedDifferences(before, after)
      .filter(function (d) { return d !== 0; });
    var n = diffs.length;
    var abs = diffs.map(function (d) { return Math.abs(d); });
    var rk = ranks(abs);
    var wPlus = 0, wMinus = 0;
    for (var i = 0; i < n; i++) {
      if (diffs[i] > 0) wPlus += rk.ranks[i]; else wMinus += rk.ranks[i];
    }
    var meanW = (n * (n + 1)) / 4;
    var varW = (n * (n + 1) * (2 * n + 1)) / 24 -
      tieCorrectionSum(rk.ties) / 48;
    var sdW = Math.sqrt(varW);
    var z = 0;
    if (sdW > 0) {
      // Continuity correction toward the mean.
      if (wPlus > meanW) z = (wPlus - meanW - 0.5) / sdW;
      else if (wPlus < meanW) z = (wPlus - meanW + 0.5) / sdW;
    }
    var asymptoticP = normalPValue(z);
    // Exact conditional test for small samples without tied |differences|
    // (as R wilcox.test(exact = TRUE)); zero differences are dropped first.
    var exact = n >= 1 && n <= EXACT_MAX_N && !hasTies(abs);
    var p = exact ? exactSignRankP(wPlus, n) : asymptoticP;
    var total = wPlus + wMinus;
    return {
      test: 'Wilcoxon signed-rank',
      statistic: wPlus,
      z: z,
      p: p,
      pAsymptotic: asymptoticP,
      exact: exact,
      method: exact ? 'exact' : 'normal approximation (ties/continuity corrected)',
      n: n,
      // Matched-pairs rank-biserial correlation.
      rankBiserial: total > 0 ? (wPlus - wMinus) / total : NaN
    };
  }

  /* Student (pooled-variance) two-sample t-test: offered next to Welch when
     the group variances look homogeneous (Levene / Brown-Forsythe). */
  function studentT(a, b) {
    var va = clean(a), vb = clean(b);
    var n1 = va.length, n2 = vb.length;
    if (n1 < 2 || n2 < 2) throw new RangeError('Each group needs at least two values');
    var mean1 = mean(va), mean2 = mean(vb);
    var sd1 = sampleSD(va), sd2 = sampleSD(vb);
    var df = n1 + n2 - 2;
    var pooledVar = ((n1 - 1) * sd1 * sd1 + (n2 - 1) * sd2 * sd2) / df;
    var se = Math.sqrt(pooledVar * (1 / n1 + 1 / n2));
    var meanDiff = mean1 - mean2;
    var statistic = se > 0 ? meanDiff / se : NaN;
    var half = tQuantile(0.975, df) * se;
    var pooledSD = Math.sqrt(pooledVar);
    return {
      test: 'Student t-test (pooled)',
      statistic: statistic,
      df: df,
      p: tPValue(statistic, df),
      mean1: mean1, mean2: mean2,
      sd1: sd1, sd2: sd2,
      n1: n1, n2: n2,
      meanDiff: meanDiff,
      pooledSD: pooledSD,
      ci95: [meanDiff - half, meanDiff + half],
      cohenD: pooledSD > 0 ? meanDiff / pooledSD : NaN
    };
  }

  /* Levene's test for equality of variances. centre = 'mean' gives the
     classic Levene test (as in SPSS); 'median' gives the Brown-Forsythe
     variant that car::leveneTest uses by default. Both are a one-way ANOVA
     on absolute deviations from the group centre. */
  function leveneTest(groups, centre) {
    var mode = centre === 'mean' ? 'mean' : 'median';
    var gs = (groups || []).map(function (g) { return clean(g); })
      .filter(function (g) { return g.length >= 2; });
    if (gs.length < 2) throw new RangeError('Levene test needs at least two groups of two values');
    var k = gs.length;
    var z = gs.map(function (g) {
      var c = mode === 'mean' ? mean(g) : median(g);
      return g.map(function (v) { return Math.abs(v - c); });
    });
    var nTotal = 0, grandSum = 0;
    z.forEach(function (g) { nTotal += g.length; g.forEach(function (v) { grandSum += v; }); });
    var grandMean = grandSum / nTotal;
    var ssb = 0, ssw = 0;
    z.forEach(function (g) {
      var gm = mean(g);
      ssb += g.length * Math.pow(gm - grandMean, 2);
      g.forEach(function (v) { ssw += Math.pow(v - gm, 2); });
    });
    var df1 = k - 1, df2 = nTotal - k;
    var F = ssw > 0 ? (ssb / df1) / (ssw / df2) : NaN;
    return {
      test: mode === 'mean' ? "Levene's test (mean-centred)" :
        "Levene's test / Brown-Forsythe (median-centred)",
      statistic: F,
      df1: df1,
      df2: df2,
      p: isNaN(F) ? NaN : fPValue(F, df1, df2),
      centre: mode,
      n: nTotal
    };
  }

  /* ------------------------------------------------------------------ */
  /* Matrix helpers (small dense matrices, Gauss-Jordan with pivoting)   */
  /* ------------------------------------------------------------------ */

  function transpose(M) {
    return M[0].map(function (_, j) {
      return M.map(function (row) { return row[j]; });
    });
  }

  function matMul(A, B) {
    var n = A.length, m = B[0].length, k = B.length;
    var out = [];
    for (var i = 0; i < n; i++) {
      out.push(new Array(m).fill(0));
      for (var j = 0; j < m; j++) {
        var s = 0;
        for (var t = 0; t < k; t++) s += A[i][t] * B[t][j];
        out[i][j] = s;
      }
    }
    return out;
  }

  function matVec(A, v) {
    return A.map(function (row) {
      var s = 0;
      for (var j = 0; j < v.length; j++) s += row[j] * v[j];
      return s;
    });
  }

  // Inverse via Gauss-Jordan with partial pivoting; null if singular.
  function matInverse(M) {
    var n = M.length;
    var A = M.map(function (row, i) {
      var r = row.slice();
      for (var j = 0; j < n; j++) r.push(i === j ? 1 : 0);
      return r;
    });
    for (var col = 0; col < n; col++) {
      var pivot = col, best = Math.abs(A[col][col]);
      for (var r2 = col + 1; r2 < n; r2++) {
        if (Math.abs(A[r2][col]) > best) { best = Math.abs(A[r2][col]); pivot = r2; }
      }
      if (best < 1e-12) return null;
      if (pivot !== col) { var tmp = A[col]; A[col] = A[pivot]; A[pivot] = tmp; }
      var div = A[col][col];
      for (var j2 = 0; j2 < 2 * n; j2++) A[col][j2] /= div;
      for (var r3 = 0; r3 < n; r3++) {
        if (r3 === col) continue;
        var factor = A[r3][col];
        if (factor === 0) continue;
        for (var j3 = 0; j3 < 2 * n; j3++) A[r3][j3] -= factor * A[col][j3];
      }
    }
    return A.map(function (row) { return row.slice(n); });
  }

  // Inverse with a tiny ridge fallback so collinear designs still return
  // numbers (flagged via the returned `ridged` marker on the array).
  function matInverseSafe(M) {
    var inv = matInverse(M);
    if (inv) return inv;
    var n = M.length;
    var scale = 0;
    for (var i = 0; i < n; i++) scale = Math.max(scale, Math.abs(M[i][i]));
    var ridge = (scale || 1) * 1e-8;
    var M2 = M.map(function (row, i2) {
      return row.map(function (v, j) { return i2 === j ? v + ridge : v; });
    });
    inv = matInverse(M2);
    if (inv) inv.ridged = true;
    return inv;
  }

  // Complete-case design matrix with intercept prepended.
  function designMatrix(X, y) {
    var rows = [], ys = [];
    var p = X && X.length && X[0] ? X[0].length : 0;
    for (var i = 0; i < (X ? X.length : 0); i++) {
      var yv = toNumber(y[i]);
      if (isNaN(yv)) continue;
      var row = [1], ok = true;
      for (var j = 0; j < p; j++) {
        var v = toNumber(X[i][j]);
        if (isNaN(v)) { ok = false; break; }
        row.push(v);
      }
      if (ok) { rows.push(row); ys.push(yv); }
    }
    return { X: rows, y: ys, n: rows.length, predictors: p };
  }

  function coefficientNames(names, predictors) {
    var out = ['(Intercept)'];
    for (var j = 0; j < predictors; j++) {
      out.push(names && names[j] !== undefined && names[j] !== null && names[j] !== ''
        ? String(names[j]) : 'x' + (j + 1));
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* Regression                                                          */
  /* ------------------------------------------------------------------ */

  function linearRegression(X, y, names) {
    var dm = designMatrix(X, y);
    var Xd = dm.X, yv = dm.y, n = dm.n;
    var coefNames = coefficientNames(names, dm.predictors);
    var k = dm.predictors + 1;
    var Xt = transpose(Xd);
    var XtXInv = matInverseSafe(matMul(Xt, Xd));
    var beta = XtXInv ? matVec(XtXInv, matVec(Xt, yv)) : new Array(k).fill(NaN);
    var yMean = mean(yv);
    var rss = 0, tss = 0;
    for (var i = 0; i < n; i++) {
      var fitted = 0;
      for (var j = 0; j < k; j++) fitted += Xd[i][j] * beta[j];
      rss += Math.pow(yv[i] - fitted, 2);
      tss += Math.pow(yv[i] - yMean, 2);
    }
    var dfResidual = n - k;
    var sigma = dfResidual > 0 ? Math.sqrt(rss / dfResidual) : NaN;
    var r2 = tss > 0 ? 1 - rss / tss : NaN;
    var adjR2 = (dfResidual > 0 && n > 1 && !isNaN(r2))
      ? 1 - (1 - r2) * (n - 1) / dfResidual : NaN;
    var tCrit = tQuantile(0.975, dfResidual);
    var coefficients = coefNames.map(function (name, j2) {
      var se = XtXInv && !isNaN(sigma)
        ? sigma * Math.sqrt(Math.max(0, XtXInv[j2][j2])) : NaN;
      var t = se > 0 ? beta[j2] / se : NaN;
      return {
        name: name,
        beta: beta[j2],
        se: se,
        t: t,
        p: tPValue(t, dfResidual),
        ci95: [beta[j2] - tCrit * se, beta[j2] + tCrit * se]
      };
    });
    return {
      test: 'Linear regression',
      n: n,
      r2: r2,
      adjR2: adjR2,
      sigma: sigma,
      dfResidual: dfResidual,
      coefficients: coefficients
    };
  }

  function logisticRegression(X, y, names) {
    var dm = designMatrix(X, y);
    var Xd = dm.X, yv = dm.y, n = dm.n;
    var coefNames = coefficientNames(names, dm.predictors);
    var k = dm.predictors + 1;
    var events = sum(yv);
    var warnings = [];

    // Events per variable (minority class count / predictors).
    if (dm.predictors > 0) {
      var epv = Math.min(events, n - events) / dm.predictors;
      if (epv < 10) {
        warnings.push('Events per variable is ' + epv.toFixed(1) +
          ' (< 10); estimates may be unstable.');
      }
    }

    function sigmoid(eta) {
      if (eta >= 0) return 1 / (1 + Math.exp(-eta));
      var e = Math.exp(eta);
      return e / (1 + e);
    }
    function logLik(beta) {
      var ll = 0;
      for (var i = 0; i < n; i++) {
        var eta = 0;
        for (var j = 0; j < k; j++) eta += Xd[i][j] * beta[j];
        // y*eta - log(1 + exp(eta)), computed stably.
        ll += yv[i] * eta -
          (eta > 0 ? eta + Math.log1p(Math.exp(-eta))
                   : Math.log1p(Math.exp(eta)));
      }
      return ll;
    }
    // Gradient X'(y-p) and Hessian X'WX at beta.
    function gradHess(beta) {
      var grad = new Array(k).fill(0);
      var hess = [];
      for (var a = 0; a < k; a++) hess.push(new Array(k).fill(0));
      for (var i = 0; i < n; i++) {
        var eta = 0;
        for (var j = 0; j < k; j++) eta += Xd[i][j] * beta[j];
        var p = sigmoid(eta);
        var w = Math.max(p * (1 - p), 1e-12);
        var resid = yv[i] - p;
        for (var a2 = 0; a2 < k; a2++) {
          grad[a2] += Xd[i][a2] * resid;
          for (var b = 0; b < k; b++) hess[a2][b] += Xd[i][a2] * w * Xd[i][b];
        }
      }
      return { grad: grad, hess: hess };
    }

    var beta = new Array(k).fill(0);
    // Start the intercept at the marginal log-odds (clipped).
    if (n > 0) {
      var pBar = Math.min(0.999, Math.max(0.001, events / n));
      beta[0] = Math.log(pBar / (1 - pBar));
    }
    var converged = false;
    var iterations = 0;
    var MAXIT = 100;
    for (var iter = 1; iter <= MAXIT; iter++) {
      iterations = iter;
      var gh = gradHess(beta);
      var hessInv = matInverseSafe(gh.hess);
      if (!hessInv) {
        warnings.push('Singular Hessian; model could not be fitted.');
        break;
      }
      var step = matVec(hessInv, gh.grad);
      // Step halving so the log-likelihood never decreases.
      var ll0 = logLik(beta);
      var scale = 1, candidate = beta;
      for (var h = 0; h < 50; h++) {
        candidate = beta.map(function (bj, j) { return bj + scale * step[j]; });
        if (logLik(candidate) >= ll0 - 1e-12) break;
        scale /= 2;
      }
      var maxDelta = 0;
      for (var j3 = 0; j3 < k; j3++) {
        maxDelta = Math.max(maxDelta, Math.abs(candidate[j3] - beta[j3]));
      }
      beta = candidate;
      var maxBeta = Math.max.apply(null, beta.map(Math.abs));
      if (maxBeta > 20) break; // separation: coefficients diverging
      if (maxDelta < 1e-8) { converged = true; break; }
    }

    var finalGH = gradHess(beta);
    var cov = matInverseSafe(finalGH.hess);
    if (cov && cov.ridged) {
      warnings.push('Design matrix is (near-)singular; a small ridge ' +
        'penalty was applied, so standard errors are approximate.');
    }
    var maxAbsBeta = Math.max.apply(null, beta.map(Math.abs));
    if (!converged) {
      warnings.push('Model did not converge within ' + MAXIT +
        ' iterations; results may be unreliable.');
    }
    if (maxAbsBeta > 10) {
      warnings.push('Possible (quasi-)complete separation: at least one ' +
        'coefficient is very large (|beta| > 10), so odds ratios and ' +
        'p-values are unreliable.');
    }

    var zCrit = normalQuantile(0.975);
    var coefficients = coefNames.map(function (name, j) {
      var se = cov ? Math.sqrt(Math.max(0, cov[j][j])) : NaN;
      var z = se > 0 ? beta[j] / se : NaN;
      return {
        name: name,
        beta: beta[j],
        se: se,
        z: z,
        p: normalPValue(z),
        or: Math.exp(beta[j]),
        ci95: [
          Math.exp(beta[j] - zCrit * se),
          Math.exp(beta[j] + zCrit * se)
        ]
      };
    });

    return {
      test: 'Logistic regression',
      n: n,
      events: events,
      converged: converged,
      iterations: iterations,
      warnings: warnings,
      coefficients: coefficients
    };
  }

  /* ------------------------------------------------------------------ */
  /* Reliability                                                         */
  /* ------------------------------------------------------------------ */

  function cronbachAlpha(matrix) {
    var rows = (matrix || []).map(function (row) {
      return (row || []).map(toNumber);
    }).filter(function (row) {
      return row.length > 0 && row.every(function (v) { return !isNaN(v); });
    });
    var n = rows.length;
    var k = n ? rows[0].length : 0;

    function alphaOf(cols) { // cols: array of item indices
      if (cols.length < 2 || n < 2) return NaN;
      var itemVarSum = 0;
      cols.forEach(function (j) {
        itemVarSum += varianceOf(rows.map(function (r) { return r[j]; }));
      });
      var totals = rows.map(function (r) {
        return cols.reduce(function (s, j) { return s + r[j]; }, 0);
      });
      var totalVar = varianceOf(totals);
      if (!totalVar || isNaN(totalVar)) return NaN;
      return (cols.length / (cols.length - 1)) * (1 - itemVarSum / totalVar);
    }

    var allCols = [];
    for (var j = 0; j < k; j++) allCols.push(j);
    var itemStats = allCols.map(function (j2) {
      var item = rows.map(function (r) { return r[j2]; });
      var rest = rows.map(function (r) {
        return allCols.reduce(function (s, c) {
          return c === j2 ? s : s + r[c];
        }, 0);
      });
      return {
        mean: mean(item),
        sd: sampleSD(item),
        itemTotalCorrelation: pearsonR(item, rest), // corrected
        alphaIfDeleted: alphaOf(allCols.filter(function (c) { return c !== j2; }))
      };
    });

    return { alpha: alphaOf(allCols), k: k, n: n, itemStats: itemStats };
  }

  /* ------------------------------------------------------------------ */
  /* Sample size                                                         */
  /* ------------------------------------------------------------------ */

  function checkAlphaPower(alpha, power) {
    if (!(alpha > 0 && alpha < 1)) throw new RangeError('alpha must be between 0 and 1');
    if (!(power > 0 && power < 1)) throw new RangeError('power must be between 0 and 1');
  }

  function checkDropout(dropout) {
    if (!(dropout >= 0 && dropout < 1)) {
      throw new RangeError('dropout must be between 0 and 1 (exclusive of 1)');
    }
  }

  function adjustForDropout(n, dropout) {
    return Math.ceil(n / (1 - dropout));
  }

  // Two-sample comparison of means, Cohen's d, allocation = n2 / n1.
  // t-based iteration (not just the normal approximation), so that
  // d = 0.5, alpha = 0.05, power = 0.80 gives 64 per group.
  function sampleSizeTwoMeans(opts) {
    opts = opts || {};
    var d = opts.d;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var allocation = opts.allocation !== undefined ? opts.allocation : 1;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    var sided = opts.sided || 'two';
    if (!(d > 0)) throw new RangeError('d (effect size) must be > 0');
    if (!(allocation > 0)) throw new RangeError('allocation must be > 0');
    checkAlphaPower(alpha, power);
    checkDropout(dropout);
    if (sided !== 'two' && sided !== 'one') throw new RangeError("sided must be 'two' or 'one'");

    var factor = 1 + 1 / allocation;
    var zSum = normalQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2) + normalQuantile(power);
    var n1 = factor * zSum * zSum / (d * d); // normal-approx start
    for (var i = 0; i < 100; i++) {
      var df = n1 + allocation * n1 - 2;
      var tSum = tQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2, df) + tQuantile(power, df);
      var next = factor * tSum * tSum / (d * d);
      if (Math.abs(next - n1) < 1e-10) { n1 = next; break; }
      n1 = next;
    }
    var n1Final = Math.ceil(n1);
    var n2Final = Math.ceil(allocation * n1);
    var n1Adj = adjustForDropout(n1Final, dropout);
    var n2Adj = adjustForDropout(n2Final, dropout);
    return {
      n1: n1Final,
      n2: n2Final,
      total: n1Final + n2Final,
      n1Adjusted: n1Adj,
      n2Adjusted: n2Adj,
      totalAdjusted: n1Adj + n2Adj
    };
  }

  // Two-sample comparison of proportions, normal approximation with the
  // pooled proportion under H0. allocation = n2 / n1.
  function sampleSizeTwoProportions(opts) {
    opts = opts || {};
    var p1 = opts.p1, p2 = opts.p2;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var allocation = opts.allocation !== undefined ? opts.allocation : 1;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    if (!(p1 > 0 && p1 < 1) || !(p2 > 0 && p2 < 1)) {
      throw new RangeError('p1 and p2 must be between 0 and 1');
    }
    if (p1 === p2) throw new RangeError('p1 and p2 must differ');
    if (!(allocation > 0)) throw new RangeError('allocation must be > 0');
    checkAlphaPower(alpha, power);
    checkDropout(dropout);

    var r = allocation;
    var pBar = (p1 + r * p2) / (1 + r); // pooled under H0
    var sided = opts.sided || 'two';
    if (sided !== 'two' && sided !== 'one') throw new RangeError("sided must be 'two' or 'one'");
    var zAlpha = normalQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2);
    var zPower = normalQuantile(power);
    var term1 = zAlpha * Math.sqrt(pBar * (1 - pBar) * (1 + 1 / r));
    var term2 = zPower * Math.sqrt(p1 * (1 - p1) + (p2 * (1 - p2)) / r);
    var n1 = Math.pow(term1 + term2, 2) / Math.pow(p1 - p2, 2);
    var n1Final = Math.ceil(n1);
    var n2Final = Math.ceil(r * n1);
    var n1Adj = adjustForDropout(n1Final, dropout);
    var n2Adj = adjustForDropout(n2Final, dropout);
    return {
      n1: n1Final,
      n2: n2Final,
      total: n1Final + n2Final,
      n1Adjusted: n1Adj,
      n2Adjusted: n2Adj,
      totalAdjusted: n1Adj + n2Adj
    };
  }

  // Estimating one proportion to within +/- precision (half-width).
  function sampleSizeOneProportion(opts) {
    opts = opts || {};
    var p = opts.p, precision = opts.precision;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    if (!(p > 0 && p < 1)) throw new RangeError('p must be between 0 and 1');
    if (!(precision > 0)) throw new RangeError('precision must be > 0');
    if (!(alpha > 0 && alpha < 1)) throw new RangeError('alpha must be between 0 and 1');
    checkDropout(dropout);
    var z = normalQuantile(1 - alpha / 2);
    var n = Math.ceil((z * z * p * (1 - p)) / (precision * precision));
    var nAdj = adjustForDropout(n, dropout);
    return { n: n, total: n, nAdjusted: nAdj, totalAdjusted: nAdj };
  }

  // Detecting a correlation r, Fisher z transformation.
  function sampleSizeCorrelation(opts) {
    opts = opts || {};
    var r = opts.r;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    if (!(Math.abs(r) > 0 && Math.abs(r) < 1)) {
      throw new RangeError('r must be between -1 and 1 (exclusive, non-zero)');
    }
    checkAlphaPower(alpha, power);
    checkDropout(dropout);
    var zr = 0.5 * Math.log((1 + Math.abs(r)) / (1 - Math.abs(r))); // atanh(|r|)
    var sided = opts.sided || 'two';
    if (sided !== 'two' && sided !== 'one') throw new RangeError("sided must be 'two' or 'one'");
    var zSum = normalQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2) + normalQuantile(power);
    var n = Math.ceil(Math.pow(zSum / zr, 2) + 3);
    var nAdj = adjustForDropout(n, dropout);
    return { n: n, total: n, nAdjusted: nAdj, totalAdjusted: nAdj };
  }


  function sidedZ(alpha, sided) {
    return normalQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2);
  }
  function sidedT(alpha, df, sided) {
    return tQuantile(sided === 'one' ? 1 - alpha : 1 - alpha / 2, df);
  }
  function checkSided(sided) {
    if (sided !== undefined && sided !== 'two' && sided !== 'one') {
      throw new RangeError("sided must be 'two' or 'one'");
    }
  }

  // Paired / one-sample t-test, Cohen dz = mean difference / SD(differences).
  function sampleSizePairedMeans(opts) {
    opts = opts || {};
    var d = opts.d, alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    var sided = opts.sided || 'two';
    if (!(d > 0)) throw new RangeError('d (effect size) must be > 0');
    checkAlphaPower(alpha, power); checkDropout(dropout); checkSided(sided);
    var zSum = sidedZ(alpha, sided) + normalQuantile(power);
    var n = zSum * zSum / (d * d);
    for (var i = 0; i < 100; i++) {
      var tSum = sidedT(alpha, Math.max(1, n - 1), sided) + tQuantile(power, Math.max(1, n - 1));
      var next = tSum * tSum / (d * d);
      if (Math.abs(next - n) < 1e-10) { n = next; break; }
      n = next;
    }
    var nFinal = Math.ceil(n), nAdj = adjustForDropout(nFinal, dropout);
    return { n: nFinal, pairs: nFinal, total: nFinal, nAdjusted: nAdj,
      totalAdjusted: nAdj, sided: sided };
  }

  function fQuantile(p, df1, df2) {
    var lo = 0, hi = 1;
    while (fPValue(hi, df1, df2) > 1 - p && hi < 1e10) hi *= 2;
    for (var i = 0; i < 160; i++) {
      var mid = 0.5 * (lo + hi);
      if (fPValue(mid, df1, df2) > 1 - p) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  // Noncentral F CDF as a Poisson mixture of central F (incomplete beta).
  function noncentralFCDF(x, df1, df2, lambda) {
    if (x <= 0) return 0;
    var z = (df1 * x) / (df1 * x + df2);
    var halfLambda = lambda / 2;
    var weight = Math.exp(-halfLambda);
    var total = 0, cumulativeWeight = 0;
    for (var j = 0; j < 10000; j++) {
      if (j > 0) weight *= halfLambda / j;
      total += weight * incompleteBeta(z, df1 / 2 + j, df2 / 2);
      cumulativeWeight += weight;
      if (j > halfLambda && cumulativeWeight > 1 - 1e-12) break;
    }
    return Math.min(1, Math.max(0, total));
  }

  // One-way ANOVA, Cohen f, equal group sizes, noncentral-F power.
  function sampleSizeANOVA(opts) {
    opts = opts || {};
    var f = opts.f, groups = opts.groups;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    if (!(f > 0)) throw new RangeError('f (Cohen effect size) must be > 0');
    if (!(groups >= 2) || Math.floor(groups) !== groups) throw new RangeError('groups must be an integer >= 2');
    checkAlphaPower(alpha, power); checkDropout(dropout);
    function achievedPower(totalN) {
      var crit = fQuantile(1 - alpha, groups - 1, totalN - groups);
      return 1 - noncentralFCDF(crit, groups - 1, totalN - groups, f * f * totalN);
    }
    var lo = groups + 1, hi = Math.max(groups + 2, 10);
    while (achievedPower(hi) < power && hi < 10000000) hi *= 2;
    while (lo < hi) {
      var mid = Math.floor((lo + hi) / 2);
      if (achievedPower(mid) >= power) hi = mid; else lo = mid + 1;
    }
    var perGroup = Math.ceil(lo / groups);
    var total = perGroup * groups;
    var perGroupAdj = adjustForDropout(perGroup, dropout);
    return { nPerGroup: perGroup, groups: groups, total: total,
      nPerGroupAdjusted: perGroupAdj, totalAdjusted: perGroupAdj * groups,
      achievedPower: achievedPower(total) };
  }

  // Survival / log-rank (Schoenfeld): required events, then total N from
  // the expected overall event probability during follow-up.
  function sampleSizeSurvival(opts) {
    opts = opts || {};
    var hr = opts.hr, eventProbability = opts.eventProbability;
    var alpha = opts.alpha !== undefined ? opts.alpha : 0.05;
    var power = opts.power !== undefined ? opts.power : 0.80;
    var allocation = opts.allocation !== undefined ? opts.allocation : 1; // n2/n1
    var dropout = opts.dropout !== undefined ? opts.dropout : 0;
    var sided = opts.sided || 'two';
    if (!(hr > 0) || hr === 1) throw new RangeError('hr must be > 0 and not equal to 1');
    if (!(eventProbability > 0 && eventProbability <= 1)) {
      throw new RangeError('eventProbability must be between 0 and 1');
    }
    if (!(allocation > 0)) throw new RangeError('allocation must be > 0');
    checkAlphaPower(alpha, power); checkDropout(dropout); checkSided(sided);
    var p1 = 1 / (1 + allocation);
    var zSum = sidedZ(alpha, sided) + normalQuantile(power);
    var events = Math.ceil(zSum * zSum /
      (Math.pow(Math.log(hr), 2) * p1 * (1 - p1)));
    var total = Math.ceil(events / eventProbability);
    var n1 = Math.ceil(total / (1 + allocation));
    var n2 = total - n1;
    var n1Adj = adjustForDropout(n1, dropout), n2Adj = adjustForDropout(n2, dropout);
    return { events: events, n1: n1, n2: n2, total: total,
      n1Adjusted: n1Adj, n2Adjusted: n2Adj, totalAdjusted: n1Adj + n2Adj,
      sided: sided };
  }

  /* ------------------------------------------------------------------ */
  /* Clinical plausibility rules                                         */
  /* Ranges are wide "physiologically possible" bounds for flagging     */
  /* likely data-entry/unit errors, NOT reference/normal ranges.        */
  /* Matching is exact-token based (never substring), so e.g. "age"     */
  /* does not match inside "percentage", and ambiguous one/two-letter   */
  /* codes (k, cr, na, ph, hr, rr, hb) only match as the whole name or  */
  /* inside an explicit longer alias.                                   */
  /* ------------------------------------------------------------------ */

  var CLINICAL_RULES = {
    systolic_bp: {
      key: 'systolic_bp', label: 'Systolic blood pressure',
      min: 40, max: 300, unit: 'mmHg',
      aliases: ['systolic bp', 'systolic blood pressure', 'sbp', 'systolic',
        'الضغط الانقباضي', 'ضغط انقباضي', 'انقباضي']
    },
    diastolic_bp: {
      key: 'diastolic_bp', label: 'Diastolic blood pressure',
      min: 20, max: 200, unit: 'mmHg',
      aliases: ['diastolic bp', 'diastolic blood pressure', 'dbp', 'diastolic',
        'الضغط الانبساطي', 'ضغط انبساطي', 'انبساطي']
    },
    heart_rate: {
      key: 'heart_rate', label: 'Heart rate',
      min: 20, max: 300, unit: 'bpm',
      aliases: ['heart rate', 'pulse rate', 'pulse', 'hr',
        'معدل النبض', 'ضربات القلب', 'النبض', 'نبض']
    },
    respiratory_rate: {
      key: 'respiratory_rate', label: 'Respiratory rate',
      min: 4, max: 80, unit: '/min',
      aliases: ['respiratory rate', 'rr', 'معدل التنفس', 'التنفس', 'تنفس']
    },
    temperature_c: {
      key: 'temperature_c', label: 'Temperature',
      min: 30, max: 45, unit: '°C',
      aliases: ['temperature', 'body temperature', 'temp', 'temp c', 'temperature c',
        'درجة الحرارة', 'الحرارة', 'حرارة'],
      excludeTokens: ['fahrenheit', 'فهرنهايت']
    },
    spo2: {
      key: 'spo2', label: 'Oxygen saturation (SpO2)',
      min: 40, max: 100, unit: '%',
      aliases: ['spo2', 'sao2', 'o2 sat', 'oxygen saturation',
        'oxygen sat', 'تشبع الأكسجين', 'نسبة الأكسجين', 'الأكسجين', 'أكسجين']
    },
    age: {
      key: 'age', label: 'Age',
      min: 0, max: 130, unit: 'years',
      aliases: ['age', 'patient age', 'العمر', 'عمر']
    },
    ph: {
      key: 'ph', label: 'pH',
      min: 6.8, max: 7.8, unit: null,
      aliases: ['ph', 'blood ph', 'arterial ph', 'venous ph', 'ph level',
        'الأس الهيدروجيني']
    },
    potassium: {
      key: 'potassium', label: 'Potassium',
      min: 1.5, max: 9, unit: 'mmol/L',
      aliases: ['potassium', 'serum potassium', 'serum k', 'k+', 'البوتاسيوم', 'بوتاسيوم']
    },
    sodium: {
      key: 'sodium', label: 'Sodium',
      min: 100, max: 180, unit: 'mmol/L',
      aliases: ['sodium', 'serum sodium', 'serum na', 'na', 'na+', 'الصوديوم', 'صوديوم']
    },
    creatinine: {
      key: 'creatinine', label: 'Creatinine',
      min: 0.1, max: 25, unit: 'mg/dL',
      aliases: ['creatinine', 'serum creatinine', 'cr',
        'الكرياتينين', 'كرياتينين'],
      excludeTokens: ['umol', 'µmol', 'μmol']
    },
    glucose: {
      key: 'glucose', label: 'Glucose',
      min: 20, max: 1500, unit: 'mg/dL',
      aliases: ['glucose', 'blood glucose', 'blood sugar', 'fbs', 'rbs',
        'الجلوكوز', 'جلوكوز', 'سكر الدم', 'السكر', 'سكر'],
      excludeTokens: ['mmol']
    },
    hba1c: {
      key: 'hba1c', label: 'HbA1c',
      min: 3, max: 20, unit: '%',
      aliases: ['hba1c', 'a1c', 'glycated hemoglobin', 'glycated haemoglobin',
        'السكر التراكمي', 'الهيموجلوبين السكري'],
      excludeTokens: ['mmol']
    },
    wbc: {
      key: 'wbc', label: 'White blood cell count',
      min: 0.1, max: 250, unit: '×10⁹/L',
      aliases: ['wbc', 'white blood cell count', 'white blood cells',
        'leukocyte count', 'leukocytes', 'كريات الدم البيضاء',
        'خلايا الدم البيضاء']
    },
    platelets: {
      key: 'platelets', label: 'Platelet count',
      min: 5, max: 2000, unit: '×10⁹/L',
      aliases: ['platelets', 'platelet count', 'platelet', 'plt',
        'الصفائح الدموية', 'صفائح دموية', 'الصفائح', 'صفائح']
    },
    hemoglobin: {
      key: 'hemoglobin', label: 'Hemoglobin',
      min: 2, max: 25, unit: 'g/dL',
      aliases: ['hemoglobin', 'haemoglobin', 'hgb', 'hb level', 'hb',
        'الهيموجلوبين', 'هيموجلوبين']
    },
    bmi: {
      key: 'bmi', label: 'Body mass index',
      min: 10, max: 80, unit: 'kg/m²',
      aliases: ['bmi', 'body mass index', 'مؤشر كتلة الجسم', 'كتلة الجسم']
    }
  };

  // Lowercase, split camelCase, and turn separators into spaces.
  // Keeps '+' so "k+"/"na+" stay single tokens; Arabic text is untouched
  // apart from separator handling.
  function normalizeColumnName(name) {
    if (name === null || name === undefined) return '';
    var s = String(name)
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[_\-./()[\]{}:;،|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return s;
  }

  function tokenSequenceIn(tokens, aliasTokens) {
    if (aliasTokens.length === 0 || aliasTokens.length > tokens.length) {
      return false;
    }
    for (var i = 0; i + aliasTokens.length <= tokens.length; i++) {
      var ok = true;
      for (var j = 0; j < aliasTokens.length; j++) {
        if (tokens[i + j] !== aliasTokens[j]) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  }

  // Returns the matching rule object from CLINICAL_RULES, or null.
  // When several rules match, the longest alias wins (so "glycated
  // hemoglobin" is HbA1c, not hemoglobin).
  function matchClinicalRule(columnName) {
    var normalized = normalizeColumnName(columnName);
    if (!normalized) return null;
    var tokens = normalized.split(' ');
    var compact = tokens.join('');
    var best = null, bestScore = -1;
    Object.keys(CLINICAL_RULES).forEach(function (key) {
      var rule = CLINICAL_RULES[key];
      if (rule.excludeTokens && rule.excludeTokens.some(function (t) {
        return tokens.indexOf(t) !== -1;
      })) return;
      // A Fahrenheit temperature must not be checked against a °C range.
      if (key === 'temperature_c' &&
          (tokens.indexOf('f') !== -1 && tokens.indexOf('c') === -1)) return;
      rule.aliases.forEach(function (alias) {
        var aliasNorm = normalizeColumnName(alias);
        var aliasTokens = aliasNorm.split(' ');
        var matched = false;
        if (aliasNorm.length <= 2) {
          // Short codes are ambiguous: whole-name match only.
          matched = normalized === aliasNorm;
        } else {
          matched = tokenSequenceIn(tokens, aliasTokens) ||
            compact === aliasTokens.join('');
        }
        if (matched && aliasNorm.length > bestScore) {
          best = rule;
          bestScore = aliasNorm.length;
        }
      });
    });
    return best;
  }

  // Flags values outside the plausible range for the column. Pure:
  // the input array is never modified. Returns null when no rule
  // matches or options.enabled === false.
  // options: {enabled, minOverride, maxOverride, maxExamples=5}
  function checkClinicalPlausibility(columnName, values, options) {
    options = options || {};
    if (options.enabled === false) return null;
    var rule = matchClinicalRule(columnName);
    if (!rule) return null;
    var min = options.minOverride !== undefined ? options.minOverride : rule.min;
    var max = options.maxOverride !== undefined ? options.maxOverride : rule.max;
    if (typeof min !== 'number' || !isFinite(min) ||
        typeof max !== 'number' || !isFinite(max) || min > max) {
      throw new RangeError('plausibility bounds must be finite with min <= max');
    }
    var maxExamples = options.maxExamples !== undefined ? options.maxExamples : 5;
    if (typeof maxExamples !== 'number' || !isFinite(maxExamples) ||
        maxExamples < 0) {
      throw new RangeError('maxExamples must be a non-negative number');
    }
    maxExamples = Math.floor(maxExamples);
    var raw = values || [];
    var n = 0, missing = 0, below = 0, above = 0, examples = [];
    for (var i = 0; i < raw.length; i++) {
      var v = toNumber(raw[i]);
      if (isNaN(v)) { missing++; continue; }
      n++;
      if (v < min || v > max) {
        if (v < min) below++; else above++;
        if (examples.length < maxExamples) {
          examples.push({ rowIndex: i, value: v });
        }
      }
    }
    return {
      column: columnName,
      ruleKey: rule.key,
      label: rule.label,
      min: min,
      max: max,
      unit: rule.unit,
      n: n,
      missing: missing,
      outOfRangeCount: below + above,
      belowCount: below,
      aboveCount: above,
      examples: examples
    };
  }

  /* ------------------------------------------------------------------ */
  /* Extract a number with a trailing unit, e.g. "130 mmHg" -> 130.     */
  /* Deliberately strict: exactly one number, optionally followed by   */
  /* one unit. Dates, ranges ("120/80", "120-130"), codes ("A12"),     */
  /* text with two numbers, and unit-first strings are rejected        */
  /* (value: null). Plain numbers return changed: false.               */
  /* ------------------------------------------------------------------ */

  var UNIT_NUMBER_RE = /^((?:[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.[0-9]+)(?:[eE][+-]?\d+)?)(?:\s*(%|°[CFcf]|(?:x10|[A-Za-zµμ]+)(?:[/^.\-][A-Za-zµμ0-9]+)*))?$/;

  function extractUnitNumber(value) {
    var rejected = { value: null, changed: false, unit: null, original: value };
    if (typeof value === 'number') {
      if (!isFinite(value)) return rejected;
      return { value: value, changed: false, unit: null, original: value };
    }
    if (typeof value !== 'string') return rejected;
    var s = value.trim();
    if (s === '') return rejected;
    var m = UNIT_NUMBER_RE.exec(s);
    if (!m) return rejected;
    var num = Number(m[1].replace(/,/g, ''));
    if (!isFinite(num)) return rejected;
    if (!m[2]) {
      return { value: num, changed: false, unit: null, original: value };
    }
    return { value: num, changed: true, unit: m[2], original: value };
  }

  /* ------------------------------------------------------------------ */
  /* Survival analysis: Kaplan-Meier and log-rank                        */
  /* status: 1 = event, 0 = censored. Rows with missing time/status     */
  /* (or group, for log-rank) are dropped; negative times and status    */
  /* values other than 0/1 throw.                                       */
  /* ------------------------------------------------------------------ */

  function cleanSurvivalRows(times, status, groups) {
    if (!Array.isArray(times) || !Array.isArray(status) ||
        times.length !== status.length ||
        (groups !== undefined &&
          (!Array.isArray(groups) || groups.length !== times.length))) {
      throw new TypeError('times, status (and groups) must be arrays of equal length');
    }
    var rows = [];
    for (var i = 0; i < times.length; i++) {
      if (isMissing(times[i]) || isMissing(status[i]) ||
          (groups !== undefined && isMissing(groups[i]))) continue;
      var t = toNumber(times[i]);
      var s = toNumber(status[i]);
      if (isNaN(t) || isNaN(s)) continue; // non-numeric counts as missing
      if (t < 0) throw new RangeError('survival times must be >= 0');
      if (s !== 0 && s !== 1) {
        throw new RangeError('status must be 0 (censored) or 1 (event)');
      }
      rows.push({ time: t, status: s, group: groups ? groups[i] : undefined });
    }
    return rows;
  }

  function kaplanMeier(times, status) {
    var rows = cleanSurvivalRows(times, status);
    var n = rows.length;
    var events = rows.filter(function (r) { return r.status === 1; }).length;
    var distinctTimes = Array.from(new Set(rows.map(function (r) {
      return r.time;
    }))).sort(function (a, b) { return a - b; });

    var survival = 1;
    var greenwoodSum = 0; // sum of d / (r (r - d))
    var medianSurvival = null;
    var z = normalQuantile(0.975);
    var steps = distinctTimes.map(function (t) {
      var atRisk = 0, d = 0, c = 0;
      rows.forEach(function (r) {
        if (r.time >= t) atRisk++;
        if (r.time === t && r.status === 1) d++;
        if (r.time === t && r.status === 0) c++;
      });
      if (d > 0) {
        if (atRisk > d) greenwoodSum += d / (atRisk * (atRisk - d));
        survival *= 1 - d / atRisk;
      }
      var se = null, ci95 = [null, null];
      if (survival > 0 && survival < 1) {
        se = survival * Math.sqrt(greenwoodSum);
        // Log-log transformed CI (as in R survival::survfit default).
        var seTheta = Math.sqrt(greenwoodSum) / Math.abs(Math.log(survival));
        ci95 = [
          Math.pow(survival, Math.exp(z * seTheta)),
          Math.pow(survival, Math.exp(-z * seTheta))
        ];
      } else if (survival === 1) {
        se = 0;
        ci95 = [1, 1];
      }
      // survival === 0: Greenwood SE / log-log CI are not estimable.
      if (medianSurvival === null && survival <= 0.5) medianSurvival = t;
      return {
        time: t, atRisk: atRisk, events: d, censored: c,
        survival: survival, se: se, ci95: ci95
      };
    });

    return {
      n: n,
      events: events,
      censored: n - events,
      median: medianSurvival,
      steps: steps
    };
  }

  function logRank(times, status, groups) {
    var rows = cleanSurvivalRows(times, status, groups);
    var groupValues = [];
    rows.forEach(function (r) {
      if (groupValues.indexOf(r.group) === -1) groupValues.push(r.group);
    });
    if (groupValues.length !== 2) {
      throw new RangeError('log-rank test requires exactly two groups');
    }
    var g1 = groupValues[0], g2 = groupValues[1];
    var eventTimes = Array.from(new Set(
      rows.filter(function (r) { return r.status === 1; })
        .map(function (r) { return r.time; })
    )).sort(function (a, b) { return a - b; });

    var observed1 = 0, expected1 = 0, variance = 0;
    eventTimes.forEach(function (t) {
      var r1 = 0, r2 = 0, d1 = 0, d2 = 0;
      rows.forEach(function (r) {
        if (r.time >= t) { if (r.group === g1) r1++; else r2++; }
        if (r.time === t && r.status === 1) {
          if (r.group === g1) d1++; else d2++;
        }
      });
      var r = r1 + r2, d = d1 + d2;
      observed1 += d1;
      expected1 += (d * r1) / r;
      if (r > 1) {
        variance += (r1 * r2 * d * (r - d)) / (r * r * (r - 1));
      }
    });

    var n1 = rows.filter(function (r) { return r.group === g1; }).length;
    var n2 = rows.length - n1;
    var events2 = rows.filter(function (r) {
      return r.group === g2 && r.status === 1;
    }).length;
    var totalEvents = observed1 + events2;
    var diff = observed1 - expected1;
    var statistic = variance > 0 ? (diff * diff) / variance : NaN;
    return {
      groups: [
        { group: g1, n: n1, events: observed1, expected: expected1 },
        { group: g2, n: n2, events: events2, expected: totalEvents - expected1 }
      ],
      observedMinusExpected: diff,
      variance: variance,
      statistic: statistic,
      df: 1,
      p: chiSquarePValue(statistic, 1)
    };
  }

  /* ------------------------------------------------------------------ */
  /* Cox proportional hazards regression (Efron ties)                   */
  /* X: predictor matrix WITHOUT intercept (absorbed in baseline hazard)*/
  /* times/status: status 1=event, 0=censored. Complete cases only.    */
  /* Newton-Raphson on Efron partial likelihood with step halving.      */
  /* ------------------------------------------------------------------ */

  function coxPH(X, times, status, names) {
    if (!Array.isArray(X) || !Array.isArray(times) || !Array.isArray(status) ||
        X.length !== times.length || times.length !== status.length) {
      throw new TypeError('X, times and status must be arrays of equal length');
    }
    var p = X.length && X[0] ? X[0].length : 0;
    if (p < 1) throw new RangeError('Cox regression needs at least one predictor');
    var rows = [];
    for (var i = 0; i < X.length; i++) {
      var t = toNumber(times[i]), s = toNumber(status[i]);
      if (isNaN(t) || isNaN(s)) continue;
      if (t < 0) throw new RangeError('survival times must be >= 0');
      if (s !== 0 && s !== 1) throw new RangeError('status must be 0 (censored) or 1 (event)');
      var x = [], ok = true;
      for (var j = 0; j < p; j++) {
        var v = toNumber(X[i][j]);
        if (isNaN(v)) { ok = false; break; }
        x.push(v);
      }
      if (ok) rows.push({ time: t, status: s, x: x });
    }
    var n = rows.length;
    var events = rows.filter(function (r) { return r.status === 1; }).length;
    if (n < p + 3) throw new RangeError('too few complete cases for Cox regression');
    if (events < 2) throw new RangeError('Cox regression needs at least two events');
    var coefNames = [];
    for (var jn = 0; jn < p; jn++) coefNames.push(names && names[jn] ? String(names[jn]) : 'x' + (jn + 1));
    var warnings = [];
    var epv = events / p;
    if (epv < 10) warnings.push('Events per variable is ' + epv.toFixed(1) +
      ' (< 10); hazard ratios may be unstable.');
    // Constant / near-constant predictors and pairwise collinearity.
    for (var a = 0; a < p; a++) {
      var colA = rows.map(function (r) { return r.x[a]; });
      if (!(varianceOf(colA) > 0)) warnings.push('Predictor "' + coefNames[a] +
        '" is constant in complete cases; its coefficient is not identifiable.');
      for (var b = a + 1; b < p; b++) {
        var colB = rows.map(function (r) { return r.x[b]; });
        var rr = pearsonR(colA, colB);
        if (isFinite(rr) && Math.abs(rr) > 0.95) warnings.push('Predictors "' +
          coefNames[a] + '" and "' + coefNames[b] + '" are highly correlated (|r| = ' +
          Math.abs(rr).toFixed(3) + '); collinearity may inflate standard errors.');
      }
    }

    var eventTimes = Array.from(new Set(rows.filter(function (r) {
      return r.status === 1;
    }).map(function (r) { return r.time; }))).sort(function (u, v) { return u - v; });

    // Efron partial log-likelihood, gradient and observed information.
    function llGradInfo(beta) {
      var ll = 0;
      var grad = new Array(p).fill(0);
      var info = [];
      for (var a2 = 0; a2 < p; a2++) info.push(new Array(p).fill(0));
      var eta = rows.map(function (r) {
        var e = 0;
        for (var j2 = 0; j2 < p; j2++) e += r.x[j2] * beta[j2];
        return e;
      });
      var w = eta.map(function (e) { return Math.exp(Math.max(-700, Math.min(700, e))); });
      eventTimes.forEach(function (t) {
        var risk = [], deaths = [];
        rows.forEach(function (r, idx) {
          if (r.time >= t) risk.push(idx);
          if (r.time === t && r.status === 1) deaths.push(idx);
        });
        var d = deaths.length;
        deaths.forEach(function (idx) {
          ll += eta[idx];
          for (var j3 = 0; j3 < p; j3++) grad[j3] += rows[idx].x[j3];
        });
        function sums(indices) {
          var s0 = 0, s1 = new Array(p).fill(0), s2 = [];
          for (var a3 = 0; a3 < p; a3++) s2.push(new Array(p).fill(0));
          indices.forEach(function (idx) {
            s0 += w[idx];
            for (var a4 = 0; a4 < p; a4++) {
              s1[a4] += w[idx] * rows[idx].x[a4];
              for (var b2 = 0; b2 < p; b2++) s2[a4][b2] += w[idx] * rows[idx].x[a4] * rows[idx].x[b2];
            }
          });
          return { s0: s0, s1: s1, s2: s2 };
        }
        var R = sums(risk), D = sums(deaths);
        for (var l = 0; l < d; l++) {
          var frac = l / d;
          var s0 = R.s0 - frac * D.s0;
          if (!(s0 > 0)) continue;
          ll -= Math.log(s0);
          var meanX = [];
          for (var a5 = 0; a5 < p; a5++) {
            meanX.push((R.s1[a5] - frac * D.s1[a5]) / s0);
            grad[a5] -= meanX[a5];
          }
          for (var a6 = 0; a6 < p; a6++) {
            for (var b3 = 0; b3 < p; b3++) {
              info[a6][b3] += (R.s2[a6][b3] - frac * D.s2[a6][b3]) / s0 -
                meanX[a6] * meanX[b3];
            }
          }
        }
      });
      return { logLik: ll, grad: grad, info: info, eta: eta, weights: w };
    }

    var beta = new Array(p).fill(0);
    var nullFit = llGradInfo(beta);
    var converged = false, iterations = 0, ridged = false;
    var MAXIT = 100;
    for (var iter = 1; iter <= MAXIT; iter++) {
      iterations = iter;
      var fit = llGradInfo(beta);
      var infoInv = matInverseSafe(fit.info);
      if (!infoInv) { warnings.push('Singular information matrix; model could not be fitted.'); break; }
      if (infoInv.ridged) ridged = true;
      var step = matVec(infoInv, fit.grad);
      var scale = 1, candidate = beta;
      for (var h = 0; h < 60; h++) {
        candidate = beta.map(function (bj, j4) { return bj + scale * step[j4]; });
        if (llGradInfo(candidate).logLik >= fit.logLik - 1e-12) break;
        scale /= 2;
      }
      var maxDelta = 0;
      for (var j5 = 0; j5 < p; j5++) maxDelta = Math.max(maxDelta, Math.abs(candidate[j5] - beta[j5]));
      beta = candidate;
      if (Math.max.apply(null, beta.map(Math.abs)) > 20) break; // monotone likelihood
      if (maxDelta < 1e-9) { converged = true; break; }
    }
    var finalFit = llGradInfo(beta);
    var cov = matInverseSafe(finalFit.info);
    if (cov && cov.ridged) ridged = true;
    if (ridged) warnings.push('Information matrix is (near-)singular; a small ridge ' +
      'penalty was applied, so standard errors are approximate. Check collinearity.');
    var maxAbsBeta = Math.max.apply(null, beta.map(Math.abs));
    if (!converged) warnings.push('Model did not converge within ' + MAXIT +
      ' iterations; results may be unreliable.');
    if (maxAbsBeta > 10) warnings.push('Possible monotone likelihood / separation: ' +
      'at least one coefficient is very large (|beta| > 10), so hazard ratios and ' +
      'p-values are unreliable.');

    var zCrit = normalQuantile(0.975);
    var coefficients = coefNames.map(function (name, j6) {
      var se = cov ? Math.sqrt(Math.max(0, cov[j6][j6])) : NaN;
      var z = se > 0 ? beta[j6] / se : NaN;
      return {
        name: name, beta: beta[j6], se: se, z: z, p: normalPValue(z),
        hr: Math.exp(beta[j6]),
        ci95: [Math.exp(beta[j6] - zCrit * se), Math.exp(beta[j6] + zCrit * se)]
      };
    });

    // Overall tests: likelihood ratio, score (at beta=0), Wald.
    var lrStat = 2 * (finalFit.logLik - nullFit.logLik);
    var nullInv = matInverseSafe(nullFit.info);
    var scoreStat = nullInv ? matVec(nullInv, nullFit.grad)
      .reduce(function (s, v, j7) { return s + v * nullFit.grad[j7]; }, 0) : NaN;
    var waldStat = NaN;
    if (cov) {
      var covInv = matInverseSafe(cov);
      if (covInv) waldStat = matVec(covInv, beta)
        .reduce(function (s, v, j8) { return s + v * beta[j8]; }, 0);
    }

    // Harrell concordance over comparable pairs.
    var riskScore = finalFit.eta;
    var comparable = 0, concordant = 0, discordant = 0, tiedRisk = 0;
    for (var i1 = 0; i1 < n; i1++) {
      if (rows[i1].status !== 1) continue;
      for (var i2 = 0; i2 < n; i2++) {
        if (i1 === i2) continue;
        var comparablePair = rows[i2].time > rows[i1].time ||
          (rows[i2].time === rows[i1].time && rows[i2].status === 0);
        if (!comparablePair) continue;
        comparable++;
        if (riskScore[i1] > riskScore[i2]) concordant++;
        else if (riskScore[i1] < riskScore[i2]) discordant++;
        else tiedRisk++;
      }
    }
    var concordance = comparable > 0
      ? (concordant + 0.5 * tiedRisk) / comparable : NaN;

    // Schoenfeld residuals (Efron-averaged risk-set mean for tied events)
    // and a practical proportional-hazards diagnostic: correlation of
    // scaled residuals with ranked event time. This is an approximation
    // to R survival::cox.zph (which the exported R script runs exactly).
    var schoenfeld = [];
    eventTimes.forEach(function (t) {
      var risk = [], deaths = [];
      rows.forEach(function (r, idx) {
        if (r.time >= t) risk.push(idx);
        if (r.time === t && r.status === 1) deaths.push(idx);
      });
      var d = deaths.length;
      var meanX = new Array(p).fill(0);
      for (var l = 0; l < d; l++) {
        var frac = l / d, s0 = 0, s1 = new Array(p).fill(0);
        risk.forEach(function (idx) {
          var wgt = finalFit.weights[idx] *
            (deaths.indexOf(idx) !== -1 ? 1 - frac : 1);
          s0 += wgt;
          for (var j9 = 0; j9 < p; j9++) s1[j9] += wgt * rows[idx].x[j9];
        });
        for (var j10 = 0; j10 < p; j10++) meanX[j10] += (s1[j10] / s0) / d;
      }
      deaths.forEach(function (idx) {
        schoenfeld.push({
          time: t,
          residual: rows[idx].x.map(function (v, j11) { return v - meanX[j11]; })
        });
      });
    });
    var phPer = coefNames.map(function (name, j12) {
      var scaled = schoenfeld.map(function (s) {
        var adj = 0;
        if (cov) for (var k = 0; k < p; k++) adj += cov[j12][k] * s.residual[k];
        return beta[j12] + events * adj;
      });
      var timeRanks = ranks(schoenfeld.map(function (s) { return s.time; })).ranks;
      var rho = pearsonR(scaled, timeRanks);
      var chi = isFinite(rho) && events > 1 ? (events - 1) * rho * rho : NaN;
      return { name: name, rho: rho, statistic: chi, df: 1, p: chiSquarePValue(chi, 1) };
    });
    var phGlobalStat = phPer.reduce(function (s, v) {
      return s + (isFinite(v.statistic) ? v.statistic : 0);
    }, 0);
    var phGlobal = {
      statistic: phGlobalStat, df: p, p: chiSquarePValue(phGlobalStat, p),
      method: 'Scaled Schoenfeld residuals vs ranked event time (approximate; ' +
        'exported R script runs survival::cox.zph)'
    };
    if (phGlobal.p < 0.05 || phPer.some(function (v) { return v.p < 0.05; })) {
      warnings.push('Proportional-hazards diagnostic suggests possible ' +
        'non-proportionality (Schoenfeld p < 0.05); inspect scaled residuals ' +
        'and consider stratification or time-varying effects.');
    }

    return {
      test: 'Cox proportional hazards regression',
      ties: 'efron',
      n: n, events: events, censored: n - events,
      converged: converged, iterations: iterations,
      logLik: finalFit.logLik, nullLogLik: nullFit.logLik,
      likelihoodRatio: { statistic: lrStat, df: p, p: chiSquarePValue(lrStat, p) },
      score: { statistic: scoreStat, df: p, p: chiSquarePValue(scoreStat, p) },
      wald: { statistic: waldStat, df: p, p: chiSquarePValue(waldStat, p) },
      concordance: concordance,
      concordancePairs: { comparable: comparable, concordant: concordant,
        discordant: discordant, tiedRisk: tiedRisk },
      proportionalHazards: { perCovariate: phPer, global: phGlobal },
      warnings: warnings,
      coefficients: coefficients
    };
  }

  /* ------------------------------------------------------------------ */
  /* v1.2 expanded test catalog                                          */
  /* ------------------------------------------------------------------ */

  function betaQuantile(p, a, b) {
    if (!(p >= 0 && p <= 1) || !(a > 0) || !(b > 0)) return NaN;
    if (p === 0) return 0;
    if (p === 1) return 1;
    var lo = 0, hi = 1;
    for (var i = 0; i < 200; i++) {
      var mid = 0.5 * (lo + hi);
      if (incompleteBeta(mid, a, b) < p) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  function adjustPValues(pValues, method) {
    method = method || 'holm';
    var indexed = pValues.map(function (p, i) { return { p: p, i: i }; })
      .filter(function (x) { return isFinite(x.p); })
      .sort(function (a, b) { return a.p - b.p; });
    var m = indexed.length, out = new Array(pValues.length).fill(NaN);
    if (method === 'bonferroni') {
      indexed.forEach(function (x) { out[x.i] = Math.min(1, x.p * m); });
    } else if (method === 'bh') {
      var running = 1;
      for (var i = m - 1; i >= 0; i--) {
        running = Math.min(running, indexed[i].p * m / (i + 1));
        out[indexed[i].i] = Math.min(1, running);
      }
    } else { // Holm
      var run = 0;
      indexed.forEach(function (x, i) {
        run = Math.max(run, (m - i) * x.p);
        out[x.i] = Math.min(1, run);
      });
    }
    return out;
  }

  function oneSampleT(values, mu) {
    mu = mu === undefined ? 0 : toNumber(mu);
    var v = clean(values), n = v.length;
    if (n < 2 || isNaN(mu)) throw new RangeError('one-sample t needs n >= 2 and a numeric reference value');
    var m = mean(v), sd = sampleSD(v), se = sd / Math.sqrt(n);
    var t = se > 0 ? (m - mu) / se : NaN;
    var half = tQuantile(0.975, n - 1) * se;
    return { test: 'One-sample t-test', n: n, mean: m, sd: sd, mu: mu,
      meanDiff: m - mu, ci95: [m - half, m + half], statistic: t, df: n - 1,
      p: tPValue(t, n - 1), cohenD: sd > 0 ? (m - mu) / sd : NaN };
  }

  function wilcoxonOneSample(values, mu) {
    mu = mu === undefined ? 0 : toNumber(mu);
    var v = clean(values);
    if (isNaN(mu)) throw new RangeError('reference value must be numeric');
    var res = wilcoxon(v.map(function () { return mu; }), v);
    res.test = 'Wilcoxon signed-rank (one sample)';
    res.mu = mu; res.median = median(v); res.nTotal = v.length;
    return res;
  }

  function binomialPMF(k, n, p) {
    return Math.exp(logChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
  }

  function oneProportion(successes, n, p0) {
    p0 = p0 === undefined ? 0.5 : p0;
    if (!(n > 0) || successes < 0 || successes > n || !(p0 > 0 && p0 < 1)) {
      throw new RangeError('invalid successes, n or reference proportion');
    }
    var phat = successes / n;
    var pObs = binomialPMF(successes, n, p0), p = 0;
    for (var k = 0; k <= n; k++) {
      var pk = binomialPMF(k, n, p0);
      if (pk <= pObs * (1 + 1e-7)) p += pk;
    }
    var z = normalQuantile(0.975);
    var denom = 1 + z * z / n;
    var centre = (phat + z * z / (2 * n)) / denom;
    var half = z * Math.sqrt(phat * (1 - phat) / n + z * z / (4 * n * n)) / denom;
    return { test: 'Exact binomial test (one proportion)', successes: successes,
      n: n, proportion: phat, p0: p0, p: Math.min(1, p),
      wilsonCI95: [Math.max(0, centre - half), Math.min(1, centre + half)],
      clopperPearsonCI95: [
        successes === 0 ? 0 : betaQuantile(0.025, successes, n - successes + 1),
        successes === n ? 1 : betaQuantile(0.975, successes + 1, n - successes)
      ],
      cohenH: 2 * Math.asin(Math.sqrt(phat)) - 2 * Math.asin(Math.sqrt(p0)) };
  }

  function mcnemar(table) {
    var b = toNumber(table[0][1]), c = toNumber(table[1][0]);
    var a = toNumber(table[0][0]), d = toNumber(table[1][1]);
    if ([a, b, c, d].some(isNaN) || [a, b, c, d].some(function (x) { return x < 0; })) {
      throw new RangeError('McNemar needs a non-negative 2x2 table');
    }
    var discordant = b + c;
    var chi = discordant > 0 ? Math.pow(b - c, 2) / discordant : NaN;
    var chiCorr = discordant > 0 ? Math.pow(Math.max(0, Math.abs(b - c) - 1), 2) / discordant : NaN;
    var exactP = discordant > 0 ? oneProportion(Math.min(b, c), discordant, 0.5).p : NaN;
    var adj = (b === 0 || c === 0) ? 0.5 : 0;
    var or = (b + adj) / (c + adj);
    var seLog = Math.sqrt(1 / (b + adj) + 1 / (c + adj));
    var z = normalQuantile(0.975);
    return { test: 'McNemar test', table: [[a, b], [c, d]], n: a + b + c + d,
      discordant: discordant, statistic: chi, df: 1, p: chiSquarePValue(chi, 1),
      statisticCorrected: chiCorr, pCorrected: chiSquarePValue(chiCorr, 1),
      exactP: exactP, oddsRatio: or,
      oddsRatioCI95: [Math.exp(Math.log(or) - z * seLog), Math.exp(Math.log(or) + z * seLog)] };
  }

  function completeMatrix(matrix) {
    return (matrix || []).map(function (row) { return (row || []).map(toNumber); })
      .filter(function (row) { return row.length > 0 && row.every(function (v) { return !isNaN(v); }); });
  }

  function cochranQ(matrix) {
    var rows = completeMatrix(matrix);
    if (!rows.length || rows[0].length < 2) throw new RangeError('Cochran Q needs complete binary repeated measures');
    var k = rows[0].length;
    if (rows.some(function (r) { return r.length !== k || r.some(function (v) { return v !== 0 && v !== 1; }); })) {
      throw new RangeError('Cochran Q values must be coded 0/1');
    }
    var colSums = new Array(k).fill(0), rowSums = rows.map(sum);
    rows.forEach(function (r) { r.forEach(function (v, j) { colSums[j] += v; }); });
    var numerator = (k - 1) * (k * sum(colSums.map(function (x) { return x * x; })) -
      Math.pow(sum(colSums), 2));
    var denominator = k * sum(rowSums) - sum(rowSums.map(function (x) { return x * x; }));
    var Q = denominator > 0 ? numerator / denominator : NaN;
    return { test: 'Cochran Q test', n: rows.length, k: k, columnSums: colSums,
      proportions: colSums.map(function (x) { return x / rows.length; }),
      statistic: Q, df: k - 1, p: chiSquarePValue(Q, k - 1) };
  }

  function friedman(matrix) {
    var rows = completeMatrix(matrix);
    if (rows.length < 2 || rows[0].length < 2) throw new RangeError('Friedman needs at least 2 complete subjects and 2 conditions');
    var n = rows.length, k = rows[0].length;
    var rankSums = new Array(k).fill(0), tieSum = 0;
    rows.forEach(function (r) {
      var rk = ranks(r);
      tieSum += tieCorrectionSum(rk.ties);
      rk.ranks.forEach(function (v, j) { rankSums[j] += v; });
    });
    var chi = (12 / (n * k * (k + 1))) * sum(rankSums.map(function (x) { return x * x; })) -
      3 * n * (k + 1);
    var denom = 1 - tieSum / (n * k * (k * k - 1));
    if (denom > 0) chi /= denom;
    var posthoc = [];
    for (var i = 0; i < k; i++) for (var j = i + 1; j < k; j++) {
      var w = wilcoxon(rows.map(function (r) { return r[i]; }), rows.map(function (r) { return r[j]; }));
      posthoc.push({ pair: [i, j], statistic: w.statistic, z: w.z, p: w.p,
        rankBiserial: w.rankBiserial });
    }
    var adj = adjustPValues(posthoc.map(function (x) { return x.p; }), 'holm');
    posthoc.forEach(function (x, i) { x.pAdjusted = adj[i]; x.adjustment = 'Holm'; });
    return { test: 'Friedman test', n: n, k: k, rankSums: rankSums,
      meanRanks: rankSums.map(function (x) { return x / n; }),
      statistic: chi, df: k - 1, p: chiSquarePValue(chi, k - 1),
      kendallW: chi / (n * (k - 1)), posthoc: posthoc };
  }

  function symmetricEigenvalues(M) {
    var n = M.length, A = M.map(function (r) { return r.slice(); });
    for (var sweep = 0; sweep < 100; sweep++) {
      var off = 0;
      for (var i = 0; i < n; i++) for (var j = i + 1; j < n; j++) off += A[i][j] * A[i][j];
      if (off < 1e-24) break;
      for (var p = 0; p < n; p++) for (var q = p + 1; q < n; q++) {
        if (Math.abs(A[p][q]) < 1e-15) continue;
        var theta = 0.5 * Math.atan2(2 * A[p][q], A[q][q] - A[p][p]);
        var c = Math.cos(theta), s = Math.sin(theta);
        for (var k2 = 0; k2 < n; k2++) {
          var akp = A[k2][p], akq = A[k2][q];
          A[k2][p] = c * akp - s * akq;
          A[k2][q] = s * akp + c * akq;
        }
        for (var k3 = 0; k3 < n; k3++) {
          var apk = A[p][k3], aqk = A[q][k3];
          A[p][k3] = c * apk - s * aqk;
          A[q][k3] = s * apk + c * aqk;
        }
      }
    }
    return A.map(function (r, i) { return r[i]; });
  }

  function determinant(M) {
    var n = M.length, A = M.map(function (r) { return r.slice(); }), det = 1;
    for (var col = 0; col < n; col++) {
      var pivot = col;
      for (var r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
      if (Math.abs(A[pivot][col]) < 1e-15) return 0;
      if (pivot !== col) { var tmp = A[col]; A[col] = A[pivot]; A[pivot] = tmp; det = -det; }
      det *= A[col][col];
      for (var r2 = col + 1; r2 < n; r2++) {
        var f = A[r2][col] / A[col][col];
        for (var j = col; j < n; j++) A[r2][j] -= f * A[col][j];
      }
    }
    return det;
  }

  function repeatedMeasuresANOVA(matrix) {
    var rows = completeMatrix(matrix);
    if (rows.length < 3 || rows[0].length < 2) throw new RangeError('Repeated-measures ANOVA needs at least 3 complete subjects and 2 conditions');
    var n = rows.length, k = rows[0].length;
    var grand = mean([].concat.apply([], rows));
    var conditionMeans = [];
    for (var j = 0; j < k; j++) conditionMeans.push(mean(rows.map(function (r) { return r[j]; })));
    var subjectMeans = rows.map(mean);
    var ssCondition = n * sum(conditionMeans.map(function (m) { return Math.pow(m - grand, 2); }));
    var ssSubject = k * sum(subjectMeans.map(function (m) { return Math.pow(m - grand, 2); }));
    var ssTotal = 0;
    rows.forEach(function (r) { r.forEach(function (v) { ssTotal += Math.pow(v - grand, 2); }); });
    var ssError = ssTotal - ssCondition - ssSubject;
    var df1 = k - 1, df2 = (n - 1) * (k - 1);
    var F = (ssCondition / df1) / (ssError / df2);
    // Orthonormal Helmert contrasts for sphericity (Mauchly + GG epsilon).
    var contrasts = [];
    for (var c = 1; c < k; c++) {
      var row = new Array(k).fill(0);
      for (var j2 = 0; j2 < c; j2++) row[j2] = 1;
      row[c] = -c;
      var norm = Math.sqrt(sum(row.map(function (x) { return x * x; })));
      contrasts.push(row.map(function (x) { return x / norm; }));
    }
    var cov = [];
    for (var a = 0; a < k; a++) {
      cov.push([]);
      for (var b = 0; b < k; b++) {
        var s = 0;
        rows.forEach(function (r) { s += (r[a] - conditionMeans[a]) * (r[b] - conditionMeans[b]); });
        cov[a].push(s / (n - 1));
      }
    }
    var contrastCov = matMul(matMul(contrasts, cov), transpose(contrasts));
    var eigenvalues = symmetricEigenvalues(contrastCov).map(function (x) { return Math.max(0, x); });
    var trace = sum(eigenvalues);
    var epsilon = trace > 0 ? (trace * trace) / ((k - 1) * sum(eigenvalues.map(function (x) { return x * x; }))) : NaN;
    epsilon = Math.min(1, Math.max(1 / (k - 1), epsilon));
    var mauchlyW = k > 2 && trace > 0
      ? determinant(contrastCov) / Math.pow(trace / (k - 1), k - 1) : 1;
    var mauchlyDf = k > 2 ? (k - 1) * k / 2 - 1 : 0;
    var correction = (2 * Math.pow(k - 1, 2) + (k - 1) + 2) / (6 * (k - 1));
    var mauchlyChi = k > 2 && mauchlyW > 0 ? -(n - 1 - correction) * Math.log(mauchlyW) : NaN;
    var warnings = [];
    if (k > 2 && chiSquarePValue(mauchlyChi, mauchlyDf) < 0.05) {
      warnings.push('Mauchly test suggests sphericity may be violated; use the Greenhouse-Geisser corrected p-value.');
    }
    return { test: 'Repeated-measures ANOVA (one-way within-subjects)', n: n, k: k,
      conditionMeans: conditionMeans, ssCondition: ssCondition, ssSubject: ssSubject,
      ssError: ssError, statistic: F, df1: df1, df2: df2, p: fPValue(F, df1, df2),
      partialEtaSquared: ssCondition / (ssCondition + ssError),
      sphericity: { mauchlyW: mauchlyW, statistic: mauchlyChi, df: mauchlyDf,
        p: k > 2 ? chiSquarePValue(mauchlyChi, mauchlyDf) : NaN,
        greenhouseGeisserEpsilon: epsilon, df1Corrected: df1 * epsilon,
        df2Corrected: df2 * epsilon, pCorrected: fPValue(F, df1 * epsilon, df2 * epsilon) },
      warnings: warnings };
  }

  function olsRSS(X, y) {
    var fit = linearRegression(X, y);
    return { rss: fit.sigma * fit.sigma * fit.dfResidual, dfResidual: fit.dfResidual,
      fit: fit };
  }

  function dummyColumns(values, levels) {
    return levels.slice(1).map(function (lv) {
      return values.map(function (v) { return String(v) === String(lv) ? 1 : 0; });
    });
  }

  function columnsToRows(columns, n) {
    var X = [];
    for (var i = 0; i < n; i++) X.push(columns.map(function (c) { return c[i]; }));
    return X;
  }

  function uniqueLevels(values) {
    var out = [];
    values.forEach(function (v) {
      if (!isMissing(v) && !out.some(function (x) { return String(x) === String(v); })) out.push(v);
    });
    return out.sort(function (a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); });
  }

  function twoWayANOVA(y, factorA, factorB, names) {
    var rows = [];
    for (var i = 0; i < y.length; i++) {
      var yv = toNumber(y[i]);
      if (!isNaN(yv) && !isMissing(factorA[i]) && !isMissing(factorB[i])) {
        rows.push({ y: yv, a: factorA[i], b: factorB[i] });
      }
    }
    var levelsA = uniqueLevels(rows.map(function (r) { return r.a; }));
    var levelsB = uniqueLevels(rows.map(function (r) { return r.b; }));
    if (levelsA.length < 2 || levelsB.length < 2) throw new RangeError('Two-way ANOVA needs two factors with at least two levels each');
    var cellCounts = {};
    rows.forEach(function (r) {
      var key = String(r.a) + '\u0000' + String(r.b);
      cellCounts[key] = (cellCounts[key] || 0) + 1;
    });
    var emptyCells = [];
    levelsA.forEach(function (a) { levelsB.forEach(function (b) {
      if (!cellCounts[String(a) + '\u0000' + String(b)]) emptyCells.push(String(a) + ' x ' + String(b));
    }); });
    if (emptyCells.length) throw new RangeError('Two-way ANOVA interaction is not estimable with empty cells: ' + emptyCells.join(', '));
    var ys = rows.map(function (r) { return r.y; });
    var colsA = dummyColumns(rows.map(function (r) { return r.a; }), levelsA);
    var colsB = dummyColumns(rows.map(function (r) { return r.b; }), levelsB);
    var colsAB = [];
    colsA.forEach(function (ca) { colsB.forEach(function (cb) {
      colsAB.push(ca.map(function (v, i) { return v * cb[i]; }));
    }); });
    var modelA = olsRSS(columnsToRows(colsA, rows.length), ys);
    var modelB = olsRSS(columnsToRows(colsB, rows.length), ys);
    var modelMain = olsRSS(columnsToRows(colsA.concat(colsB), rows.length), ys);
    var modelFull = olsRSS(columnsToRows(colsA.concat(colsB, colsAB), rows.length), ys);
    var mse = modelFull.rss / modelFull.dfResidual;
    function effect(label, ss, df) {
      var F = (ss / df) / mse;
      return { term: label, ss: ss, df: df, meanSquare: ss / df, statistic: F,
        p: fPValue(F, df, modelFull.dfResidual),
        partialEtaSquared: ss / (ss + modelFull.rss) };
    }
    var labelA = names && names[0] ? names[0] : 'Factor A';
    var labelB = names && names[1] ? names[1] : 'Factor B';
    var cellMeans = [];
    levelsA.forEach(function (a) { levelsB.forEach(function (b) {
      var vals = rows.filter(function (r) { return String(r.a) === String(a) && String(r.b) === String(b); })
        .map(function (r) { return r.y; });
      cellMeans.push({ a: a, b: b, n: vals.length, mean: mean(vals), sd: sampleSD(vals) });
    }); });
    return { test: 'Two-way ANOVA (Type II sums of squares)', n: rows.length,
      levelsA: levelsA, levelsB: levelsB, cellMeans: cellMeans,
      effects: [
        effect(labelA, modelB.rss - modelMain.rss, levelsA.length - 1),
        effect(labelB, modelA.rss - modelMain.rss, levelsB.length - 1),
        effect(labelA + ' x ' + labelB, modelMain.rss - modelFull.rss,
          (levelsA.length - 1) * (levelsB.length - 1))
      ],
      residualSS: modelFull.rss, dfResidual: modelFull.dfResidual, mse: mse,
      warnings: ['Type II SS are reported. With unbalanced data, interpret main effects cautiously when the interaction is important.'] };
  }

  function ancova(y, group, covariate, names) {
    var rows = [];
    for (var i = 0; i < y.length; i++) {
      var yv = toNumber(y[i]), xv = toNumber(covariate[i]);
      if (!isNaN(yv) && !isNaN(xv) && !isMissing(group[i])) rows.push({ y: yv, g: group[i], x: xv });
    }
    var levels = uniqueLevels(rows.map(function (r) { return r.g; }));
    if (levels.length < 2 || rows.length < levels.length + 3) throw new RangeError('ANCOVA needs at least two groups and enough complete cases');
    var ys = rows.map(function (r) { return r.y; });
    var colsG = dummyColumns(rows.map(function (r) { return r.g; }), levels);
    var colX = rows.map(function (r) { return r.x; });
    var full = olsRSS(columnsToRows(colsG.concat([colX]), rows.length), ys);
    var covariateOnly = olsRSS(columnsToRows([colX], rows.length), ys);
    var groupOnly = olsRSS(columnsToRows(colsG, rows.length), ys);
    var mse = full.rss / full.dfResidual;
    function effect(label, reduced, df) {
      var ss = reduced.rss - full.rss;
      var F = (ss / df) / mse;
      return { term: label, ss: ss, df: df, statistic: F,
        p: fPValue(F, df, full.dfResidual), partialEtaSquared: ss / (ss + full.rss) };
    }
    var beta = full.fit.coefficients.map(function (c) { return c.beta; });
    var xMean = mean(colX);
    var adjustedMeans = levels.map(function (lv, i) {
      return { group: lv, n: rows.filter(function (r) { return String(r.g) === String(lv); }).length,
        adjustedMean: beta[0] + (i === 0 ? 0 : beta[i]) + beta[beta.length - 1] * xMean };
    });
    // Homogeneity of slopes: group-by-covariate interaction model.
    var interactionCols = colsG.map(function (cg) {
      return cg.map(function (v, i) { return v * colX[i]; });
    });
    var interaction = olsRSS(columnsToRows(colsG.concat([colX], interactionCols), rows.length), ys);
    var slopeSS = full.rss - interaction.rss;
    var slopeF = (slopeSS / (levels.length - 1)) / (interaction.rss / interaction.dfResidual);
    var warnings = [];
    if (fPValue(slopeF, levels.length - 1, interaction.dfResidual) < 0.05) {
      warnings.push('Group-by-covariate interaction suggests slopes may differ; a single ANCOVA adjusted difference may be misleading.');
    }
    return { test: 'ANCOVA (one factor + one covariate)', n: rows.length, levels: levels,
      covariateMean: xMean, adjustedMeans: adjustedMeans,
      effects: [effect(names && names[0] ? names[0] : 'Group', covariateOnly, levels.length - 1),
        effect(names && names[1] ? names[1] : 'Covariate', groupOnly, 1)],
      covariateCoefficient: full.fit.coefficients[full.fit.coefficients.length - 1],
      coefficients: full.fit.coefficients, residualSS: full.rss,
      dfResidual: full.dfResidual, mse: mse,
      slopeHomogeneity: { statistic: slopeF, df1: levels.length - 1,
        df2: interaction.dfResidual, p: fPValue(slopeF, levels.length - 1, interaction.dfResidual) },
      warnings: warnings };
  }

  function gaussLegendre(n) {
    var xs = new Array(n), ws = new Array(n);
    for (var i = 0; i < Math.ceil(n / 2); i++) {
      var z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5));
      for (var iter = 0; iter < 100; iter++) {
        var p0 = 1, p1 = 0;
        for (var j = 0; j < n; j++) {
          var p2 = p1;
          p1 = p0;
          p0 = ((2 * j + 1) * z * p1 - j * p2) / (j + 1);
        }
        var pp = n * (z * p0 - p1) / (z * z - 1);
        var dz = p0 / pp;
        z -= dz;
        if (Math.abs(dz) < 1e-14) break;
      }
      var p00 = 1, p11 = 0;
      for (var j2 = 0; j2 < n; j2++) {
        var p22 = p11;
        p11 = p00;
        p00 = ((2 * j2 + 1) * z * p11 - j2 * p22) / (j2 + 1);
      }
      var derivative = n * (z * p00 - p11) / (z * z - 1);
      xs[i] = -z; xs[n - 1 - i] = z;
      ws[i] = 2 / ((1 - z * z) * derivative * derivative);
      ws[n - 1 - i] = ws[i];
    }
    return { x: xs, w: ws };
  }

  var GL40 = gaussLegendre(40);
  function studentizedRangeCDF(q, k, df) {
    if (q <= 0) return 0;
    if (k < 2 || df <= 0) return NaN;
    var total = 0;
    for (var si = 0; si < GL40.x.length; si++) {
      var s = 1.5 * (GL40.x[si] + 1);
      var ws = 1.5 * GL40.w[si];
      var logFs = Math.log(2) + (df / 2) * Math.log(df / 2) - logGamma(df / 2) +
        (df - 1) * Math.log(s) - df * s * s / 2;
      var inner = 0;
      for (var zi = 0; zi < GL40.x.length; zi++) {
        var z = 6 * GL40.x[zi], wz = 6 * GL40.w[zi];
        inner += wz * normalPDF(z) *
          Math.pow(Math.max(0, normalCDF(z + q * s) - normalCDF(z)), k - 1);
      }
      total += ws * Math.exp(logFs) * k * inner;
    }
    return Math.min(1, Math.max(0, total));
  }

  function studentizedRangeQuantile(p, k, df) {
    var lo = 0, hi = 1;
    while (studentizedRangeCDF(hi, k, df) < p && hi < 100) hi *= 2;
    for (var i = 0; i < 45; i++) {
      var mid = 0.5 * (lo + hi);
      if (studentizedRangeCDF(mid, k, df) < p) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  }

  function tukeyHSD(groups, labels) {
    var cleaned = groups.map(clean);
    var k = cleaned.length, N = sum(cleaned.map(function (g) { return g.length; }));
    var ssw = 0;
    cleaned.forEach(function (g) {
      var m = mean(g);
      g.forEach(function (v) { ssw += Math.pow(v - m, 2); });
    });
    var df = N - k, mse = ssw / df;
    var qCrit = studentizedRangeQuantile(0.95, k, df);
    var out = [];
    for (var i = 0; i < k; i++) for (var j = i + 1; j < k; j++) {
      var diff = mean(cleaned[j]) - mean(cleaned[i]);
      var se = Math.sqrt(mse / 2 * (1 / cleaned[i].length + 1 / cleaned[j].length));
      var q = Math.abs(diff) / se;
      out.push({ pair: [labels ? labels[i] : i, labels ? labels[j] : j],
        difference: diff, se: se, statistic: q,
        pAdjusted: 1 - studentizedRangeCDF(q, k, df),
        ci95: [diff - qCrit * se, diff + qCrit * se], adjustment: 'Tukey HSD' });
    }
    return { mse: mse, df: df, qCritical: qCrit, comparisons: out };
  }

  function dunnPosthoc(groups, labels) {
    var cleaned = groups.map(clean);
    var k = cleaned.length, all = [].concat.apply([], cleaned), N = all.length;
    var rk = ranks(all), meanRanks = [], pos = 0;
    cleaned.forEach(function (g) {
      var s = 0;
      for (var i = 0; i < g.length; i++) s += rk.ranks[pos++];
      meanRanks.push(s / g.length);
    });
    var variance = N * (N + 1) / 12 - tieCorrectionSum(rk.ties) / (12 * (N - 1));
    var out = [];
    for (var i = 0; i < k; i++) for (var j = i + 1; j < k; j++) {
      var z = (meanRanks[j] - meanRanks[i]) /
        Math.sqrt(variance * (1 / cleaned[i].length + 1 / cleaned[j].length));
      out.push({ pair: [labels ? labels[i] : i, labels ? labels[j] : j],
        meanRankDifference: meanRanks[j] - meanRanks[i], statistic: z,
        p: normalPValue(z) });
    }
    var adj = adjustPValues(out.map(function (x) { return x.p; }), 'holm');
    out.forEach(function (x, i) { x.pAdjusted = adj[i]; x.adjustment = 'Holm'; });
    return { meanRanks: meanRanks, comparisons: out };
  }

  function rocAnalysis(scores, outcomes, cutoff) {
    var rows = [];
    for (var i = 0; i < scores.length; i++) {
      var s = toNumber(scores[i]), y = toNumber(outcomes[i]);
      if (!isNaN(s) && (y === 0 || y === 1)) rows.push({ score: s, y: y });
    }
    var pos = rows.filter(function (r) { return r.y === 1; }).map(function (r) { return r.score; });
    var neg = rows.filter(function (r) { return r.y === 0; }).map(function (r) { return r.score; });
    if (!pos.length || !neg.length) throw new RangeError('ROC needs both outcome classes');
    function psi(a, b) { return a > b ? 1 : (a === b ? 0.5 : 0); }
    var auc = mean(pos.map(function (p) { return mean(neg.map(function (n) { return psi(p, n); })); }));
    var v10 = pos.map(function (p) { return mean(neg.map(function (n) { return psi(p, n); })); });
    var v01 = neg.map(function (n) { return mean(pos.map(function (p) { return psi(p, n); })); });
    var variance = (pos.length > 1 ? varianceOf(v10) / pos.length : 0) +
      (neg.length > 1 ? varianceOf(v01) / neg.length : 0);
    var se = Math.sqrt(variance), z = normalQuantile(0.975), ci95;
    if (auc > 0 && auc < 1 && se > 0) {
      var logit = Math.log(auc / (1 - auc));
      var half = z * se / (auc * (1 - auc));
      ci95 = [1 / (1 + Math.exp(-(logit - half))), 1 / (1 + Math.exp(-(logit + half)))];
    } else ci95 = [auc, auc];
    var thresholds = uniqueLevels(rows.map(function (r) { return r.score; }))
      .map(Number).sort(function (a, b) { return b - a; });
    function metricsAt(cut) {
      var tp = pos.filter(function (s) { return s >= cut; }).length;
      var fn = pos.length - tp;
      var fp = neg.filter(function (s) { return s >= cut; }).length;
      var tn = neg.length - fp;
      return { cutoff: cut, tp: tp, fp: fp, tn: tn, fn: fn,
        sensitivity: tp / pos.length, specificity: tn / neg.length,
        ppv: tp + fp ? tp / (tp + fp) : NaN, npv: tn + fn ? tn / (tn + fn) : NaN,
        accuracy: (tp + tn) / rows.length,
        youdenJ: tp / pos.length + tn / neg.length - 1 };
    }
    var curve = [{ threshold: Infinity, fpr: 0, tpr: 0 }]
      .concat(thresholds.map(function (t) {
        var m = metricsAt(t);
        return { threshold: t, fpr: 1 - m.specificity, tpr: m.sensitivity };
      }))
      .concat([{ threshold: -Infinity, fpr: 1, tpr: 1 }]);
    var youden = thresholds.map(metricsAt).sort(function (a, b) {
      return b.youdenJ - a.youdenJ || b.specificity - a.specificity;
    })[0];
    return { test: 'ROC curve (higher score = positive)', n: rows.length,
      nPositive: pos.length, nNegative: neg.length, auc: auc, aucSE: se,
      aucCI95: ci95, aucP: se > 0 ? normalPValue((auc - 0.5) / se) : NaN,
      curve: curve, cutoffMetrics: cutoff === undefined || cutoff === null || isNaN(toNumber(cutoff))
        ? null : metricsAt(toNumber(cutoff)),
      youden: youden,
      warnings: ['Youden cut-off is a data-driven suggestion only; choose and validate cut-offs clinically and externally. PPV/NPV depend on prevalence.'] };
  }

  function cohenKappa(aValues, bValues) {
    var pairsAB = [];
    for (var i = 0; i < Math.min(aValues.length, bValues.length); i++) {
      if (!isMissing(aValues[i]) && !isMissing(bValues[i])) pairsAB.push([aValues[i], bValues[i]]);
    }
    if (pairsAB.length < 2) throw new RangeError('Kappa needs at least two paired ratings');
    var levels = uniqueLevels([].concat.apply([], pairsAB));
    var n = pairsAB.length;
    var po = pairsAB.filter(function (p) { return String(p[0]) === String(p[1]); }).length / n;
    var pe = 0;
    levels.forEach(function (lv) {
      pe += (pairsAB.filter(function (p) { return String(p[0]) === String(lv); }).length / n) *
        (pairsAB.filter(function (p) { return String(p[1]) === String(lv); }).length / n);
    });
    var kappa = pe < 1 ? (po - pe) / (1 - pe) : NaN;
    // Large-sample SE: Fleiss, Cohen & Everitt (1969) / Fleiss (1981) variance,
    // i.e. the delta-method variance of kappa over the multinomial cell
    // probabilities. The older binomial shortcut sqrt(po(1-po)/(n(1-pe)^2))
    // ignores that Pe is itself estimated and gives a CI that is too narrow.
    var se = NaN;
    if (pe < 1) {
      var nLev = levels.length;
      var rowCount = new Array(nLev).fill(0), colCount = new Array(nLev).fill(0);
      var cellCount = [];
      for (var r = 0; r < nLev; r++) cellCount.push(new Array(nLev).fill(0));
      pairsAB.forEach(function (p) {
        var i = levels.findIndex(function (lv) { return String(lv) === String(p[0]); });
        var j = levels.findIndex(function (lv) { return String(lv) === String(p[1]); });
        cellCount[i][j] += 1;
        rowCount[i] += 1;
        colCount[j] += 1;
      });
      var oneMinusPe = 1 - pe, oneMinusPo = 1 - po;
      var eG = 0, eG2 = 0;
      for (var i2 = 0; i2 < nLev; i2++) {
        for (var j2 = 0; j2 < nLev; j2++) {
          var pi = cellCount[i2][j2] / n;
          if (pi === 0) continue;
          var g = ((i2 === j2 ? 1 : 0) * oneMinusPe -
            (rowCount[i2] / n + colCount[j2] / n) * oneMinusPo) /
            (oneMinusPe * oneMinusPe);
          eG += pi * g;
          eG2 += pi * g * g;
        }
      }
      se = Math.sqrt(Math.max(0, (eG2 - eG * eG) / n));
    }
    var z = normalQuantile(0.975);
    return { test: "Cohen's kappa", n: n, levels: levels, observedAgreement: po,
      expectedAgreement: pe, kappa: kappa, se: se,
      ci95: [kappa - z * se, kappa + z * se],
      z: se > 0 ? kappa / se : NaN, p: se > 0 ? normalPValue(kappa / se) : NaN };
  }

  function icc(matrix) {
    var rows = completeMatrix(matrix);
    if (rows.length < 3 || rows[0].length < 2) throw new RangeError('ICC needs at least 3 subjects and 2 raters/measurements');
    var n = rows.length, k = rows[0].length;
    var grand = mean([].concat.apply([], rows));
    var rowMeans = rows.map(mean);
    var colMeans = [];
    for (var j = 0; j < k; j++) colMeans.push(mean(rows.map(function (r) { return r[j]; })));
    var ssRows = k * sum(rowMeans.map(function (m) { return Math.pow(m - grand, 2); }));
    var ssCols = n * sum(colMeans.map(function (m) { return Math.pow(m - grand, 2); }));
    var ssTotal = 0;
    rows.forEach(function (r) { r.forEach(function (v) { ssTotal += Math.pow(v - grand, 2); }); });
    var ssError = ssTotal - ssRows - ssCols;
    var msRows = ssRows / (n - 1), msCols = ssCols / (k - 1);
    var msError = ssError / ((n - 1) * (k - 1));
    var msWithin = (ssTotal - ssRows) / (n * (k - 1));
    var F = msRows / msError;
    return { test: 'Intraclass correlation coefficient', n: n, k: k,
      msSubjects: msRows, msRaters: msCols, msError: msError, msWithin: msWithin,
      icc11: (msRows - msWithin) / (msRows + (k - 1) * msWithin),
      icc21Absolute: (msRows - msError) /
        (msRows + (k - 1) * msError + k * (msCols - msError) / n),
      icc31Consistency: (msRows - msError) / (msRows + (k - 1) * msError),
      icc2kAbsolute: (msRows - msError) / (msRows + (msCols - msError) / n),
      icc3kConsistency: (msRows - msError) / msRows,
      statistic: F, df1: n - 1, df2: (n - 1) * (k - 1), p: fPValue(F, n - 1, (n - 1) * (k - 1)),
      warnings: ['Choose the ICC form from the design: ICC(2,1) for random raters/absolute agreement, ICC(3,1) for fixed raters/consistency.'] };
  }

  function blandAltman(aValues, bValues) {
    var pr = pairs(aValues, bValues);
    if (pr.n < 3) throw new RangeError('Bland-Altman needs at least three complete pairs');
    var diffs = pr.y.map(function (v, i) { return v - pr.x[i]; });
    var means = pr.y.map(function (v, i) { return (v + pr.x[i]) / 2; });
    var bias = mean(diffs), sd = sampleSD(diffs);
    var seBias = sd / Math.sqrt(pr.n);
    var tCrit = tQuantile(0.975, pr.n - 1);
    var lower = bias - 1.96 * sd, upper = bias + 1.96 * sd;
    var seLoa = Math.sqrt(3 * sd * sd / pr.n);
    var proportional = pearson(means, diffs);
    return { test: 'Bland-Altman agreement (B - A)', n: pr.n, means: means,
      differences: diffs, bias: bias, sdDifference: sd,
      biasCI95: [bias - tCrit * seBias, bias + tCrit * seBias],
      limitsOfAgreement: [lower, upper],
      lowerLimitCI95: [lower - tCrit * seLoa, lower + tCrit * seLoa],
      upperLimitCI95: [upper - tCrit * seLoa, upper + tCrit * seLoa],
      proportionalBias: proportional };
  }


  /* ------------------------------------------------------------------ */
  /* Questionnaire scoring                                               */
  /* matrix: one row per respondent, one column per item.               */
  /* options: {reverseIndices, min, max,                                */
  /*           missingPolicy: 'complete' | 'prorate',                    */
  /*           minProportion (prorate only, default 0.5)}               */
  /* Reverse-scored items are recoded as min + max - value, so min/max  */
  /* are required whenever reverseIndices is non-empty. When min/max    */
  /* are given, answered values outside [min, max] throw.               */
  /* ------------------------------------------------------------------ */

  function questionnaireScores(matrix, options) {
    options = options || {};
    var policy = options.missingPolicy !== undefined
      ? options.missingPolicy : 'complete';
    if (policy !== 'complete' && policy !== 'prorate') {
      throw new RangeError("missingPolicy must be 'complete' or 'prorate'");
    }
    var minProportion = options.minProportion !== undefined
      ? options.minProportion : 0.5;
    if (typeof minProportion !== 'number' || isNaN(minProportion) ||
        minProportion < 0 || minProportion > 1) {
      throw new RangeError('minProportion must be between 0 and 1');
    }
    var reverse = new Set(options.reverseIndices || []);
    reverse.forEach(function (idx) {
      if (!Number.isInteger(idx) || idx < 0) {
        throw new RangeError('reverseIndices must be non-negative integers');
      }
    });
    var hasRange = options.min !== undefined || options.max !== undefined;
    if (reverse.size > 0 && !hasRange) {
      throw new RangeError('min and max are required for reverse scoring');
    }
    if (hasRange) {
      if (typeof options.min !== 'number' || !isFinite(options.min) ||
          typeof options.max !== 'number' || !isFinite(options.max) ||
          options.min >= options.max) {
        throw new RangeError('min and max must be finite with min < max');
      }
    }

    var rows = matrix || [];
    var nScored = 0;
    var scores = rows.map(function (row) {
      var items = row || [];
      var nItems = items.length;
      var answered = [];
      for (var j = 0; j < nItems; j++) {
        var v = toNumber(items[j]);
        if (isNaN(v)) continue;
        if (hasRange && (v < options.min || v > options.max)) {
          throw new RangeError(
            'item value ' + v + ' is outside [min, max] = [' +
            options.min + ', ' + options.max + ']');
        }
        if (reverse.has(j)) v = options.min + options.max - v;
        answered.push(v);
      }
      var nAnswered = answered.length;
      var complete = nItems > 0 && nAnswered === nItems;
      var total = null, meanScore = null, prorated = false;
      if (nItems > 0 && nAnswered > 0) {
        if (policy === 'complete' && complete) {
          total = sum(answered);
          meanScore = total / nItems;
        } else if (policy === 'prorate' &&
                   nAnswered / nItems >= minProportion) {
          meanScore = sum(answered) / nAnswered;
          total = meanScore * nItems;
          prorated = !complete;
        }
      }
      if (total !== null) nScored++;
      return {
        total: total,
        mean: meanScore,
        nAnswered: nAnswered,
        nItems: nItems,
        prorated: prorated,
        complete: complete
      };
    });

    return {
      scores: scores,
      nScored: nScored,
      nExcluded: scores.length - nScored
    };
  }

  /* ------------------------------------------------------------------ */

  return {
    mean: mean,
    sampleSD: sampleSD,
    median: median,
    quantile: quantile,
    describeNumeric: describeNumeric,
    frequencies: frequencies,
    welchT: welchT,
    mannWhitney: mannWhitney,
    chiSquare: chiSquare,
    fisherExact2x2: fisherExact2x2,
    fisherFreemanHalton: fisherFreemanHalton,
    chiSquarePostHoc: chiSquarePostHoc,
    effect2x2: effect2x2,
    anova: anova,
    kruskal: kruskal,
    pearson: pearson,
    spearman: spearman,
    pairedT: pairedT,
    wilcoxon: wilcoxon,
    studentT: studentT,
    leveneTest: leveneTest,
    exactSignRankP: exactSignRankP,
    exactMannWhitneyP: exactMannWhitneyP,
    logisticRegression: logisticRegression,
    linearRegression: linearRegression,
    cronbachAlpha: cronbachAlpha,
    sampleSizeTwoMeans: sampleSizeTwoMeans,
    sampleSizeTwoProportions: sampleSizeTwoProportions,
    sampleSizeOneProportion: sampleSizeOneProportion,
    sampleSizeCorrelation: sampleSizeCorrelation,
    sampleSizePairedMeans: sampleSizePairedMeans,
    sampleSizeANOVA: sampleSizeANOVA,
    sampleSizeSurvival: sampleSizeSurvival,
    noncentralFCDF: noncentralFCDF,
    CLINICAL_RULES: CLINICAL_RULES,
    matchClinicalRule: matchClinicalRule,
    checkClinicalPlausibility: checkClinicalPlausibility,
    extractUnitNumber: extractUnitNumber,
    kaplanMeier: kaplanMeier,
    logRank: logRank,
    coxPH: coxPH,
    adjustPValues: adjustPValues,
    oneSampleT: oneSampleT,
    wilcoxonOneSample: wilcoxonOneSample,
    oneProportion: oneProportion,
    mcnemar: mcnemar,
    cochranQ: cochranQ,
    friedman: friedman,
    repeatedMeasuresANOVA: repeatedMeasuresANOVA,
    twoWayANOVA: twoWayANOVA,
    ancova: ancova,
    tukeyHSD: tukeyHSD,
    dunnPosthoc: dunnPosthoc,
    studentizedRangeCDF: studentizedRangeCDF,
    rocAnalysis: rocAnalysis,
    cohenKappa: cohenKappa,
    icc: icc,
    blandAltman: blandAltman,
    questionnaireScores: questionnaireScores,
    normalQuantile: normalQuantile,
    normalCDF: normalCDF,
    tQuantile: tQuantile,
    formatP: formatP
  };
});
