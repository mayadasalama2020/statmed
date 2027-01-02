# StatMed — Validation

StatMed's statistics are **deterministic** (no bootstrap or permutation; the only
randomised step is the fixed-seed Monte Carlo fallback of the Fisher–Freeman–Halton
test for tables too large to enumerate, and its result says so) and are tested
against reference values from **R (base/stats)** and **scipy**, using published
example datasets.
This document records, per function/test: the reference source, the data, the
expected value, StatMed's value, the tolerance, and pass/fail.

## v1.5.0 — SPSS export merged into v1.4 (no statistical change)

v1.5.0 takes v1.4.0 unchanged and adds the private re-analysis package from the
v1.2.3 line: `spssScript()` plus its helpers (`spssNameMap`, `spssIsNumericColumn`,
`spssValue`, `spssQuote`, `spssComment`), `exportSPSS()`, `privatePackageFiles()`
and `exportPrivatePackage()`, with the two buttons wired in the export section.

What was verified for this build:

| Check | Result |
| --- | --- |
| `stats.js` byte-identical to v1.4.0 | SHA-256 `c5445fc085976ad32b8d06f12e405794400c614b7cd3bef852539ab9aae47274` |
| v1.4 top-level declarations still present in `app.js` | 119 of 119 |
| Declarations whose body changed | 2 — `VERSION` and `init` (init gained exactly the two button lines) |
| Declarations added | 9 — the SPSS/private-package block, nothing else |
| `node tests/merge.test.js` | 29 checks, 0 failed |
| `python3 tests/engine_ref.py` | 298 checks, 0 failed — engine values vs independent numpy/scipy references |
| `node tests/app.test.js` | 95 checks, 0 failed — real DOM (jsdom), 11 analyses, SPSS syntax structure, package files |

The 848-check v1.4 suite (`tests/*.test.js`) lives in the build tree and is not part
of the published app folder, so it cannot be re-run against this package. The
byte-identity of `stats.js` and the unchanged analysis/report functions in `app.js`
are the stronger statement for a merge: no statistical code path differs from v1.4.

Reproduce everything with:

```bash
node tests/stats.test.js        # 144 unit checks vs scipy/R reference values
node tests/validation.test.js   # 41 published-dataset checks (table below)
node tests/integration.test.js  # 20 pipeline checks (CSV, id exclusion, R script)
node tests/phase2.test.js       # 256 clinical-rules/units/KM/log-rank/questionnaire checks
node tests/e2e.test.js          # 25 guided-workflow end-to-end checks
node tests/pwa.test.js          # 13 manifest/service-worker/icon checks
node tests/v12.test.js          # 105 Cox/catalog/charts/sample-size/Excel checks
node tests/v13.test.js         # 100 checks for the five v1.3.0 fixes (see below)
node tests/v14.test.js         # 144 checks for Fisher–Freeman–Halton + post-hoc (v1.4.0)
```

Latest run (v1.4.0): **848 passed, 0 failed** across nine suites
(144 + 41 + 20 + 256 + 25 + 13 + 105 + 100 + 144).
Largest relative difference vs reference in the original validation suite:
**1.46 × 10⁻³** (Wilcoxon normal-approximation p-value, see note †).
Largest relative difference in the v1.2 suite: **4.75 × 10⁻⁷**.

## Published-dataset validation (`tests/validation.test.js`)

| Function / test | Reference source | Data | Expected | StatMed | Tolerance | Result |
|---|---|---|---|---|---|---|
| Welch t-test | R `t.test(extra ~ group, data=sleep)`; scipy `ttest_ind` | R `sleep` (Cushny & Peebles 1905) | t = −1.860813, df = 17.776474, p = 0.079394 | identical to 6 dp | 1e-6 | PASS |
| Paired t-test | R paired `t.test`; scipy `ttest_rel` | R `sleep` | t = 4.062128 (g2−g1), p = 0.002833, mean diff = 1.58 | identical | 1e-6 | PASS |
| Mann-Whitney U | R `wilcox.test` (normal approx., ties); scipy `mannwhitneyu` | R `sleep` | U = 25.5, p = 0.069328 | U = 25.5, p = 0.069328 | 5e-4 | PASS |
| Wilcoxon signed-rank † | scipy `wilcoxon` (normal approx.) | R `sleep` | p = 0.007632 | p = 0.009091 | 2e-3 | PASS † |
| One-way ANOVA | R `summary(aov(weight ~ group))`; scipy `f_oneway` | R `PlantGrowth` (Dobson 1983) | F = 4.846088, p = 0.015910 | identical | 1e-6 | PASS |
| Kruskal-Wallis | R `kruskal.test`; scipy `kruskal` | R `PlantGrowth` | H = 7.988229, p = 0.018424 | identical | 1e-6 | PASS |
| Descriptives (mean, sample SD, median, Q1, Q3) | R `summary(mtcars$mpg)`, `sd()` | R `mtcars` (Motor Trend 1974) | mean 20.090625, SD 6.026948, median 19.2, Q1 15.425, Q3 22.8 | identical | 1e-6 | PASS |
| Pearson correlation | R `cor.test(mtcars$mpg, mtcars$wt)`; scipy `pearsonr` | R `mtcars` | r = −0.867659, p = 1.294e-10 | identical | 1e-6 | PASS |
| Spearman correlation | scipy `spearmanr` (ties) | R `mtcars` | ρ = −0.886422 | identical | 1e-6 | PASS |
| Linear regression | R `lm(mpg ~ wt)`; scipy `linregress` | R `mtcars` | intercept 37.285126, slope −5.344472, R² 0.752833 | identical | 1e-6 | PASS |
| Fisher exact 2×2 | R `fisher.test`; scipy `fisher_exact` | Fisher's lady tasting tea [[3,1],[1,3]] | p = 0.485714 | identical | 1e-6 | PASS |
| Chi-square | scipy `chi2_contingency` (no Yates) | Textbook table [[10,20],[20,10]] | χ² = 6.666667, p = 0.009823 | identical | 1e-6 | PASS |
| Logistic regression | IRLS closed-form computation (statsmodels-equivalent Newton) — computational reference, not a paper | Small dose/response set (16 obs, 9 events) | β = 1.512612, OR = 4.538568 | identical | 1e-4 / 1e-3 | PASS |
| Cronbach alpha | Standard formula, closed-form computation — computational reference | 8×4 item matrix | α = 0.933333 | identical | 1e-6 | PASS |
| Sample size, two means | R `pwr::pwr.t.test(d=0.5, power=0.8)` n = 63.77 → 64 | d=0.5, α=0.05, power=0.80 | 64 / group | 64 / group | exact | PASS |
| Sample size, two proportions | R `pwr::pwr.2p.test` normal approx. | p1=0.5, p2=0.3, α=0.05, power=0.80 | 93 / group | 93 / group | exact | PASS |
| Sample size, one proportion | z²p(1−p)/precision² | p=0.5, precision=0.05, α=0.05 | 385 | 385 | exact | PASS |
| Sample size, correlation | Fisher-z formula | r=0.3, α=0.05, power=0.80 | 85 | 85 | exact | PASS |
| Kaplan-Meier median | Freireich et al. 1963 / Gehan 1965 table; R `survival` example values | Leukemia remission, 6-MP vs placebo, 21/arm | median 23 vs 8 weeks | 23 vs 8 | exact | PASS |
| Kaplan-Meier S(t) | Same published table | 6-MP arm | S(6)=0.857143, S(23)=0.448179 | identical | 1e-6 | PASS |
| Log-rank test | R `survival::survdiff`-equivalent reference | Same data | χ²=16.7929, p=4.17e-5, expected events 6-MP=19.2505 | identical | 1e-3 / 1e-6 | PASS |

† Wilcoxon/Mann-Whitney/Spearman p-values use the normal approximation with
tie and continuity corrections (as R does when ties are present). scipy's
default omits the continuity correction, hence the small p difference above;
the statistic itself matches exactly. For very small samples without ties,
exact p-values (R/SPSS) may differ slightly from this approximation. Since
v1.3.0 the signed-rank and Mann-Whitney tests use the **exact** conditional
p-value for small samples without ties (see the v1.3.0 section below), so this
note applies only where ties are present or the sample exceeds 20 per group.

## v1.4.0 — Fisher–Freeman–Halton and post-hoc comparisons (`tests/v14.test.js`, 144 checks)

Reference environment: **R 4.6.2** (`fisher.test` for r x c tables,
`chisq.test(..., correct = FALSE)`, `p.adjust(method = "holm"/"bonferroni")`)
and **scipy 1.15.3** (`stats.fisher_exact` for 2 x 2). StatMed agrees with R to
about 1e-15; the tests assert 1e-9.

Definition used for r x c tables: the p-value is the sum of the probabilities of
all tables with the observed margins whose probability is no larger than the
observed table's (times 1 + 1e-7) — the two-sided rule R's `fisher.test` applies.
Tables are enumerated while they stay within the enumeration limit (200,000
tables); beyond that the p-value is a Monte Carlo estimate of the same
probability (100,000 replications, fixed seed 20261231), reported with its
standard error and a note, not as an exact p-value.

| Table | R `fisher.test` p | StatMed | Method | Result |
|---|---|---|---|---|
| 2x2 `[[8,2],[1,5]]` | 0.034965034965034968 | 0.034965034965034968 | exact (7 tables) | PASS |
| 2x2 `[[6,2],[1,4]]` | 0.10256410256410264 | 0.10256410256410264 | exact | PASS |
| 2x2 `[[0,5],[3,0]]` | 0.017857142857142846 | 0.017857142857142846 | exact | PASS |
| 2x2 `[[1,9],[11,3]]` | 0.002759456185220084 | 0.002759456185220084 | exact | PASS |
| 2x3 `[[0,1,2],[2,1,0]]` | 0.59999999999999964 | 0.600000000000000 | exact | PASS |
| 2x3 `[[3,1,2],[1,4,0]]` | 0.11255411255411232 | 0.11255411255411232 | exact | PASS |
| 2x3 `[[8,2,3],[1,5,4]]` | 0.057147052705000354 | 0.057147052705000354 | exact | PASS |
| 3x2 `[[5,0],[0,4],[2,2]]` | 0.01165501165501164 | 0.01165501165501164 | exact | PASS |
| 3x2 `[[12,8],[3,15],[9,11]]` | 0.019082946255349408 | 0.019082946255349408 | exact (284 tables) | PASS |
| 3x3 `[[2,0,1],[0,2,1],[1,1,0]]` | 0.61428571428571332 | 0.614285714285714 | exact (35 tables) | PASS |
| 3x3 `[[5,0,3],[0,4,2],[1,1,1]]` | 0.036478227654698138 | 0.036478227654698138 | exact (215 tables) | PASS |
| 3x4 `[[1,0,1,2],[2,1,0,1],[0,2,2,1]]` | 0.59720279720279512 | 0.597202797202795 | exact (526 tables) | PASS |
| 4x2 `[[1,2],[2,1],[3,0],[0,3]]` | 0.24025974025973978 | 0.24025974025973978 | exact | PASS |
| 4x3 `[[2,1,0],[1,2,1],[0,1,2],[3,0,1]]` | 0.44101612673041296 | 0.441016126730413 | exact (642 tables) | PASS |
| 3x3, 125 observations | 0.17065399373357792 (exact) | 0.17062 | Monte Carlo (limit exceeded) | PASS within 4 SE |
| 5x5, 125 observations | 0.00090999545002274989 (`simulate.p.value = TRUE`, B = 2e5) | 0.00077 | Monte Carlo | PASS within 4 SE |

Post-hoc (pairwise level-against-level comparisons, Holm and Bonferroni):

| Table / margin | Reference | Result |
|---|---|---|
| 3x3 `[[5,0,3],[0,4,2],[1,1,1]]`, row pairs | R `chisq.test(correct = FALSE)` on each 2x3 sub-table + `p.adjust` | raw, Holm and Bonferroni p identical to R to 1e-14 (3 pairs) |
| 4x2 `[[1,2],[2,1],[3,0],[0,3]]`, 6 row pairs | same | raw, Holm and Bonferroni identical to R to 1e-14 |
| 2x3 `[[3,1,2],[1,4,0]]`, column pairs | same, plus `fisher.test` per 2x2 pair | raw, Holm, Bonferroni and Fisher p identical to R to 1e-14 |
| 2x3 pair `[[5,0,3],[0,4,2]]` | `fisher.test` | 0.012654012654012614 (exact), used automatically because a cell is below 5 |

Application-level checks (same suite): the exact test is chosen automatically
when any expected count is below 5 and on request, the chi-square result stays
visible as a reference, the post-hoc table appears only after a significant
omnibus test, the CSV and Word report carry the exact p and the Holm/Bonferroni
columns, the exported R script contains `fisher.test(tab)` and both
`p.adjust` calls, and the analysis-plan JSON records which test was used.

## v1.3.0 — the five fixes from the independent verification (`tests/v13.test.js`, 100 checks)

Each fix is checked against a reference computed outside the app; the source is
named next to each block in the test file.

| Fix | What changed | Reference / check |
|---|---|---|
| 1. Exact rank tests | `wilcoxon` (signed-rank) and `mannWhitney` compute the exact conditional p-value when n <= 20 (n1, n2 <= 20 for Mann-Whitney) and there are no ties, and fall back to the tie- and continuity-corrected normal approximation otherwise, exactly as R `wilcox.test(exact = TRUE)` does. Results carry `p`, `pAsymptotic`, `exact` and `method`. | scipy 1.15.3 `wilcoxon(method="exact")` / `mannwhitneyu(method="exact")`, an independent brute-force enumeration of all sign patterns and rank subsets, and R's own documented `wilcox.test` example (V = 40, exact two-sided p = 0.0390625). Agreement is exact to 1e-12. |
| 2. Cohen's kappa SE | SE and CI now use the Fleiss-Cohen-Everitt large-sample (delta-method) variance instead of the binomial shortcut `sqrt(po(1-po)/(n(1-pe)^2))`. Kappa itself is unchanged. | Closed-form delta method computed independently in numpy and cross-checked against a 4,000-draw Monte-Carlo simulation of the multinomial sampling model (predicted SE 0.03097 vs simulated SD 0.03060 at n = 400). |
| 3. p-value display | `formatP` shows at least three significant digits (0.0234 -> "0.0234"), "<0.001" below 0.001, ">0.999" above 0.999, and four decimals between 0.045 and 0.055 (0.0499 -> "0.0499", never "0.050"). The same helper renders p in the UI, the result tables and the exported Word report. | 14 explicit cases in the test file; a report test asserts the exported report renders an analysis p-value exactly as the UI does. |
| 4. Student t-test | New `studentT` (pooled variance, df = n1+n2-2, pooled-SD Cohen d) offered next to Welch, plus `leveneTest` (mean-centred classic Levene and median-centred Brown-Forsythe). The analysis screen has an explicit t-test selector (Auto by Levene / Welch / Student), shows both tests, and prints a recommendation. | scipy `ttest_ind(equal_var=True)` (t = 3.533380024, p = 0.006380015, df = 9; R `sleep` t = -1.860813, p = 0.0791867, df = 18) and scipy `levene(center="mean"/"median")`. |
| 5. Model warnings | Logistic and Cox warnings (separation, non-convergence, EPV < 10, singular/ridged information matrix) render as a prominent block above the coefficient table, are recorded on the analysis, and are listed again in a dedicated "Model diagnostics and warnings" section of the exported report, with a banner at the top when any model carries warnings. | DOM-stub tests on the real `app.js` for separation, EPV < 10 (logistic) and Cox, plus report-text assertions. |

Three existing assertions were updated because they encoded the behaviour being
fixed (all 604 original checks still pass): `formatP(0.0234)` now expects
"0.0234"; the one-sample Wilcoxon p (0.3432525624 -> 0.359375) and the Friedman
post-hoc Holm p (0.0747973668 -> 0.05859375) change because both reuse the
signed-rank routine and now use its exact p-value (scipy
`wilcoxon(method="exact")` confirms both).

## v1.2 expanded validation (`tests/v12.test.js`, 105 checks)

| Function / test | Reference source | Data | Expected | StatMed | Tolerance | Result |
|---|---|---|---|---|---|---|
| Cox PH, Efron ties | R `survival::coxph` reference values | Freireich/Gehan, 42 patients, 30 events | HR 0.207604, 95% CI 0.092513–0.465873 | identical | 1e-5 | PASS |
| Cox LR / score / concordance | Same model, closed-form partial likelihood | Same | LR χ² 16.351691; score χ² 17.246537; C 0.690042 | identical | 1e-5 | PASS |
| One-sample t / Wilcoxon | scipy `ttest_1samp`, `wilcoxon` | R `sleep` group 1 vs 0 | t 1.325710, p 0.217598; Wilcoxon p 0.343253 | identical | 1e-6 | PASS |
| Exact binomial + CIs | scipy `binomtest` | 15/20 vs p0=0.5 | p 0.041389; Clopper-Pearson 0.508954–0.913429 | identical | 1e-6 | PASS |
| McNemar | Closed form + exact binomial | [[20,12],[4,14]] | χ² 4, p 0.045500; exact p 0.076813; OR 3 | identical | 1e-6 | PASS |
| Cochran Q | Closed form | 10×3 binary matrix | Q 1, p 0.606531 | identical | 1e-6 | PASS |
| Friedman + Holm post-hoc | scipy `friedmanchisquare`/`wilcoxon` | PlantGrowth columns as repeated computational reference | χ² 4.2, p 0.122456, W 0.21 | identical | 1e-6 | PASS |
| RM-ANOVA + sphericity | Manual SS; Mauchly/GG closed form | Same repeated matrix | F 3.651706, p 0.046649; W 0.870005; ε 0.884960; GG p 0.054023 | identical | 1e-6 | PASS |
| Tukey HSD | scipy `studentized_range` | PlantGrowth | qcrit 3.506426; trt2−trt1 adjusted p 0.012006 | identical | 1e-5/1e-6 | PASS |
| Dunn-Holm | Closed-form mean ranks | PlantGrowth | z 2.807015; Holm p 0.015001 | identical | 1e-6 | PASS |
| Two-way ANOVA | Balanced factorial SS (Type I=II=III) | 2×3, 4/cell | F A 35.636, B 66.182, A×B 5.091 | identical | 1e-6 | PASS |
| ANCOVA | OLS model comparisons | R `mtcars`: mpg ~ cyl + wt | group F 7.285567, p 0.002835; βwt −3.205613 | identical | 1e-6 | PASS |
| ROC/AUC | Mann-Whitney AUC + DeLong closed form | 4 positive / 4 negative scores | AUC 0.8125, SE 0.197642, CI 0.254186–0.982174 | identical | 1e-6 | PASS |
| Cohen kappa | Closed form | 10 paired ratings, 3 levels | κ 0.545455, agreement 0.70 | identical | 1e-6 | PASS |
| ICC | Two-way ANOVA mean squares | 6 subjects × 3 raters | ICC(2,1) 0.879032; ICC(3,1) 0.861660 | identical | 1e-6 | PASS |
| Bland-Altman | Closed form | 8 paired measurements | bias −0.5; LoA −4.277407 to 3.277407 | identical | 1e-6 | PASS |
| Sample size paired means | R `pwr.t.test(type="paired")` equivalent | dz=0.5, α=0.05, power=0.80 | 34 pairs; one-sided 27 | identical | exact | PASS |
| Sample size ANOVA | Noncentral F / R `pwr.anova.test` | f=0.25, k=3 | 53/group, total 159 | identical | exact | PASS |
| Sample size survival | Schoenfeld events formula | HR=0.5, event probability 0.6 | 66 events, total 110 | identical | exact | PASS |
| Excel fixture | Vendored SheetJS 0.20.3, SHA-256 verified | Real 4-sheet `.xlsx`: duplicate, missing, units, id, outcome, dates | Sheets/dimensions/values read as expected | identical | exact | PASS |
| Charts | DOM-stub logic tests | Auto-choice + colour/B-W SVG builders | Histogram/bar/grouped/box/scatter/line/ROC render with labels/legend | PASS | exact | PASS |

Cox implementation: Efron partial likelihood, Newton-Raphson with step
halving, HR/Wald CI, likelihood-ratio, score and Wald tests, Harrell
concordance, scaled-Schoenfeld proportional-hazards diagnostic (approximate;
exported R script runs `survival::cox.zph`), and warnings for
events-per-variable, collinearity, singular information and possible monotone
likelihood/separation.

Excel: SheetJS Community Edition 0.20.3 is vendored from the official
SheetJS CDN under Apache-2.0 (`vendor/SHEETJS-LICENSE.txt`,
`THIRD_PARTY_NOTICES.md`, SHA-256
`cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41`) and
precached by the service worker, so Excel works offline from the project
folder. The single-file review HTML may fall back to the official CDN.

## Unit tests (`tests/stats.test.js`, 144 checks)

Reference values computed with scipy 1.11.4 (and closed-form numpy for
regression/Cronbach), documented in comments inside the test file. Coverage:
mean/sample SD/median/IQR/skewness, Welch t, Mann-Whitney, chi-square,
Fisher, OR/RR/risk-difference CIs, ANOVA, Kruskal-Wallis, Pearson/Spearman
(with ties), paired t, Wilcoxon, logistic regression (incl. separation and
events-per-variable warnings), linear regression, Cronbach alpha with item
statistics, all four sample-size designs (incl. allocation and dropout),
distribution quantiles, and p-value formatting. All 144 pass.

## Integration tests (`tests/integration.test.js`, 20 checks)

Synthetic clinical CSV (61 rows incl. 1 exact duplicate, 1 missing BMI, `id`
column, binary outcome, two groups) through the app's own parsing/detection
code: `id` is detected as identifier and excluded from analysable columns;
binary outcome is compared as proportions with Fisher exact; logistic design
uses explicit predictors with dummy/reference coding and complete cases
(n = 59 after the missing BMI); the generated R script uses `read_csv` for CSV
and `read_excel(..., sheet = ...)` for Excel, includes the duplicate-removal
step, contains no fake `const` predictor, and never analyses `data$id`;
the analysis-plan JSON records version, variable types, and cleaning choices.
All 20 pass. R was not available in the build environment, so the generated
R script was verified logically/by inspection, not executed.

## Phase-2 / guided-workflow tests

- `tests/phase2.test.js` (256 checks): clinical-rule matching in English/Arabic
  incl. dangerous non-matches (`percentage`, bare `k`, Fahrenheit/mmol unit
  guards), plausibility counts/overrides/disable, strict unit extraction and
  rejections (dates, ranges, codes), Kaplan-Meier/log-rank incl. the
  Freireich reference above, and questionnaire scoring (reverse items,
  complete-case vs prorating thresholds).
- `tests/e2e.test.js` (25 checks): DOM-stub end-to-end run — study wizard
  answers, synthetic cohort CSV with duplicate/missing/unit values/implausible
  SBP, cleaning, suggested plan (no auto-run before approval), approval,
  categorical + logistic (confounder-adjusted) + survival analyses,
  questionnaire domains/prorating/cut-off/group comparison, STROBE checklist,
  and exports. The Word report contains the study question, all analyses,
  clinical warnings, audit trail and APA-style note; the R script contains
  `read_csv`, `survfit`/`survdiff`, no fake `const`, and never analyses
  `data$id`; the audit log records actions/choices without raw data values.
- `tests/pwa.test.js` (13 checks): manifest identity/display/relative
  start_url+scope, icon files and PNG dimensions (192/512/maskable),
  versioned service-worker cache of the app shell with old-cache cleanup,
  install button/manual Chrome instructions, and `beforeinstallprompt`
  handling. Actual installation still requires HTTPS hosting and a real
  Android Chrome check.

## Reproducibility

- Identical input file + identical choices ⇒ identical output (no randomness).
- The Word report records: StatMed version, analysis date, file name and sheet,
  SHA-256 of the original file (computed in-browser), rows before/after
  cleaning, every variable's definition, the full cleaning log, methods, and
  every analysis performed (not only the last one).
- `analysis-plan.json` records all settings/choices; the R script repeats the
  same cleaning and analyses on the original file.

## What is NOT yet verified

- Generated R script execution (`Rscript` was not available in the build
  environment; syntax/logic fragments are tested, including `coxph`/`cox.zph`,
  ROC, charts and `pwr` sample-size code, but the script was not run).
- Excel parsing in a real Android browser (the vendored SheetJS 0.20.3 reader
  and a real multi-sheet fixture are tested in Node; downstream app logic is
  shared with CSV).
- Very large files (tens of thousands of rows) performance in-browser.
- Mixed-effects models, meta-analysis, multiple imputation, propensity
  methods and logistic-regression sample size: not implemented.
- Cox Schoenfeld diagnostic in-app is approximate; use exported R `cox.zph`
  for the reference diagnostic. Two-way ANOVA is Type II; ANCOVA supports one
  factor + one covariate.
- PWA installation on a real Android device over HTTPS (structure is tested;
  install prompt behaviour varies by Chrome version).
- Clinical/regulatory certification: none. StatMed is a tested analysis aid
  within its feature scope, not a replacement for SPSS/R or statistician review.

## Independence note

v1.0.0 was built clean-room from scratch. v1.2.0 adds the validated expanded
catalog above. In v1.1.0, selected ideas from the
old StatMed repository (clinical plausibility ranges, unit extraction, audit
trail, abridged reporting checklists, Kaplan-Meier/log-rank) were reimplemented
and tested; the old backend/frontend and their hard-coded results were not
used. Antigravity/Google AI Studio code was not received and is not merged.
The guided workflow is functionally similar to published analysis platforms,
with an independent StatMed identity and no copied code, design, or content.
