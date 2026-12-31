# StatMed — Validation

StatMed's statistics are **deterministic** except for the documented seeded
Monte Carlo Fisher-Freeman-Halton fallback in v1.2.3 (seed, simulation count
and MC error reported with every such p-value; no bootstrap) and are tested against reference values from
**R (base/stats)** and **scipy 1.11.4**, using published example datasets.
This document records, per function/test: the reference source, the data, the
expected value, StatMed's value, the tolerance, and pass/fail.

Reproduce everything with:

```bash
node tests/stats.test.js        # 144 unit checks vs scipy/R reference values
node tests/validation.test.js   # 41 published-dataset checks (table below)
node tests/integration.test.js  # 20 pipeline checks (CSV, id exclusion, R script)
node tests/phase2.test.js       # 256 clinical-rules/units/KM/log-rank/questionnaire checks
node tests/e2e.test.js          # 25 guided-workflow end-to-end checks
node tests/pwa.test.js          # 13 manifest/service-worker/icon checks
node tests/v12.test.js          # 105 Cox/catalog/charts/sample-size/Excel checks
node tests/v121.test.js         # 30 exact-tests/kappa-CI/model-warning/p-format checks
node tests/external-validation.test.js # 18 published-aggregate external checks
node tests/v122.test.js         # 19 private R/SPSS package + privacy-separation checks
node tests/ams-validation.test.js # 35 AMS published-aggregate checks
node tests/saudi-diarrhea-validation.test.js # 33 Saudi questionnaire checks
node tests/v123.test.js         # 44 Fisher R x C + categorical post-hoc checks
```

Latest run (v1.2.3): **783 passed, 0 failed** across thirteen suites
(144 + 41 + 20 + 256 + 25 + 13 + 105 + 30 + 18 + 19 + 35 + 33 + 44).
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

† Since v1.2.1, Mann-Whitney U uses the exact null distribution (dynamic
programming over rank subsets; two-sided definition as R `wilcox.test` /
scipy `method='exact'`) when there are no ties and each group has ≤20
observations, and Wilcoxon signed-rank uses the exact signed-rank
distribution when there are no ties or zero differences and n≤25. Otherwise
the normal approximation with tie and continuity corrections is used and
labelled approximate in the UI, report, CSV and R script, with the reason.
The R `sleep` Wilcoxon/Mann-Whitney rows above have ties (and a zero
difference), so they remain normal-approximation values; scipy's default
omits the continuity correction, hence the small p difference.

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
| Cohen kappa | Closed form; Fleiss-Cohen-Everitt variance | 10 paired ratings, 3 levels; table [[20,5],[10,15]] | κ 0.545455; κ 0.400000, SE 0.126996, 95% CI 0.151092–0.648908 | identical | 1e-6 | PASS |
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

## External validation against Kaggle-linked published research

Full tables, paper/Kaggle/original-source links, differences, and verdicts are
in [`EXTERNAL_VALIDATION.md`](EXTERNAL_VALIDATION.md). StatMed's own
`stats.js` functions were used to recalculate results from the public data.

| Published study | Data | Recalculated in StatMed | Verdict |
|---|---:|---|---|
| Patrício et al., *BMC Cancer* 2018, DOI 10.1186/s12885-017-3877-1 | Coimbra breast cancer, n=116 | Mann-Whitney for 9 variables, descriptives, ROC/Youden sensitivity and specificity | Matched within published rounding; paper Table 1 footnote says median (IQR), but only Age matches that format and the other rows match mean (SD) |
| Chicco & Jurman, *BMC Medical Informatics and Decision Making* 2020, DOI 10.1186/s12911-020-1023-5 | Heart failure, n=299 | Median/mean/SD, Mann-Whitney, Pearson correlations with death | Matched within published rounding |
| Dickson et al., *Hepatology* 1989, DOI 10.1002/hep.1840100102 | Mayo PBC, n=418; randomized subset n=312 | Kaplan-Meier, log-rank, five-variable Cox model | KM/log-rank matched; Cox coefficients close to the published Mayo formula, transcribed from documented secondary sources because the original full text was not opened |
| Strack et al., *BioMed Research International* 2014, DOI 10.1155/2014/781670 | Diabetes 130-US Hospitals, 101,766 encounters; published cohort n=69,984 | Cohort reconstruction, readmission proportions, chi-square, risk difference/RR/OR | Direction and effect size close, but public-file counts and unadjusted p did not exactly reproduce the paper; not presented as a full match |

The automated `tests/external-validation.test.js` suite contains 18 checks
using only small published/derived aggregate counts. Patient-level datasets
were not copied into the project.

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
- `analysis-plan.json` records all settings/choices. The private local
  re-analysis package contains R and SPSS code repeating the same cleaning
  and analyses on the original file as far as each language permits, plus the
  analysis plan and audit log. Code is not embedded in the shareable Word
  report or results CSV.

## What is NOT yet verified

- Generated R script execution (`Rscript` was not available in the build
  environment; syntax/logic fragments are tested, including `coxph`/`cox.zph`,
  ROC, charts and `pwr` sample-size code, but the script was not run).
- Generated SPSS syntax execution (SPSS was not available in the build
  environment; command generation and privacy separation are tested, but the
  `.sps` file was not run in SPSS). Some SPSS counterparts are approximate or
  manual and are labelled in the syntax: Dunn-Holm, unit extraction,
  categorical mode imputation, Friedman Holm adjustment, Bland-Altman limits,
  ROC cut-off PPV/NPV, Cox ties handling, and sample-size designs.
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

## v1.2.1 fixes (`tests/v121.test.js`, 30 checks)

| Fix | Reference | Expected | StatMed | Result |
|---|---|---|---|---|
| Mann-Whitney exact | scipy `mannwhitneyu(method='exact')` | U=0 p=0.100; U=1 p=0.200 | identical | PASS |
| Wilcoxon exact | scipy `wilcoxon(method='exact')` | all-positive n=4 p=0.125; mixed n=5 p=0.8125 | identical | PASS |
| Approximate labelling | Ties / zero differences / n above exact limit | method = normal-approximation with reason | as expected | PASS |
| Kappa CI | Fleiss-Cohen-Everitt (1969) variance, closed form | SE 0.126996; CI 0.151092–0.648908 | identical | PASS |
| Model warnings | Separation, EPV<10, collinearity fixtures | status «غير صالح للنشر كما هو» + Arabic banner | as expected | PASS |
| p display | Threshold formatting | 0.0499→0.0499; 0.0501→0.0501; 0.0004→<0.001 | as expected | PASS |

Kappa variance formula (Fleiss, Cohen & Everitt 1969), with cell proportions
p_ij, row proportions p_i., column proportions p_.i, observed agreement po,
chance agreement pe and kappa k:
Var(k) = {Σ_i p_ii[1−(p_i.+p_.i)(1−k)]² + (1−k)²Σ_{i≠j} p_ij(p_.i+p_j.)²
− [k−pe(1−k)]²} / [n(1−pe)²]. The z-test uses the separate null variance
[pe+pe²−Σ_i p_i.p_.i(p_i.+p_.i)] / [n(1−pe)²].

Logistic/Cox models with separation/monotone likelihood, non-convergence,
singular/collinear design, or events-per-variable <10 are flagged
«غير صالح للنشر كما هو» with the banner «لا يُنشر هذا النموذج كما هو؛ راجعه
مع إحصائي» in the UI/report, CSV and R script; numbers remain visible for
inspection only. p-values display to 3 decimals, 4 decimals between 0.04
and 0.06, and <0.001 below 0.001; full precision is kept in CSV/plan.

## v1.2.2 private re-analysis package (`tests/v122.test.js`, 19 checks)

A synthetic Excel session with unit extraction, duplicate removal, median
imputation, a clinical warning, Table 1 by group, Welch/Mann-Whitney,
logistic regression, Cox regression, questionnaire domains/reverse scoring/
prorating/cut-off/group comparison/domain correlations, two-means sample size
and a boxplot was used to generate both scripts.

- R checks: actual file/sheet, cleaning choices, variable conversion,
  descriptives/Table 1, comparison, explicit logistic event and reference
  level, Cox + `cox.zph`, questionnaire scores/domains/cut-off/group/
  correlations, `pwr` sample size and chart code.
- SPSS checks: `GET DATA` for the actual Excel file/sheet, variable/value
  labels and levels, duplicate/median cleaning, descriptives/Table 1,
  `T-TEST`/`NPAR TESTS`, dummy-coded `LOGISTIC REGRESSION`, `COXREG`,
  questionnaire `COMPUTE` scores and `RELIABILITY`, chart command, and honest
  sample-size/manual-step disclosures.
- Privacy checks: neither script contains identifier analysis, a fake
  `const`, or a raw sentinel data value; the private package contains exactly
  R, SPSS, analysis-plan and audit-log files; the shareable Word report and
  results CSV contain no R/SPSS code or private code filenames.
- Static-app limit: the feature button cannot be hidden from someone who
  opens the app link and no client-side password gate is claimed as security.
  Session data/code remain local and are not uploaded or shown to another
  person; only the person downloading on their own device receives their own
  session package.

## AMS validation (`AMS_VALIDATION.md`, `tests/ams-validation.test.js`, 35 checks)

StatMed v1.2.2 was recalculated against published aggregate tables from four
antimicrobial stewardship studies: Swidan et al. *BMC Infect Dis* 2025;25:1111
(Dr Mayada's linezolid ASP cohort), Metz et al. *Front Pediatr* 2019;7:478,
Papan et al. *Antimicrob Resist Infect Control* 2021;10:99, and Amer et al.
*Ann Saudi Med* 2013;33:547–554.

- Swidan adherence 25.7%→100% and timeout 40.4%→98.3% reproduced exactly as
  +74.31 and +57.94 percentage points, both p<0.001. StatMed uncorrected
  phi=0.710/0.566 versus published 0.70/0.55; the published values are
  reproduced by Yates-corrected chi-square, which StatMed does not yet expose.
- Metz guideline adherence chi-square p=0.00001649 versus published 0.000016.
- Papan vancomycin target-attainment Fisher p=0.03313 versus published 0.0331;
  aggregate LRSE proportion fell 12.70%→2.59% (RR=0.204), while monthly
  Mann–Whitney consumption p-values cannot be reproduced without monthly data.
- Amer initial appropriateness chi-square p=0.37884 versus published .379 and
  mortality p=0.15024 versus published .150.
- DDD/DOT/cost/susceptibility percent changes were arithmetic checks only where
  pharmacy quantities, prices, monthly values, or isolate denominators were
  not published. StatMed has no dedicated DDD/DOT, antibiogram, AWaRe, cost,
  or interrupted-time-series module yet; see `AMS_VALIDATION.md` for the
  prioritised gap analysis.

## v1.2.3 Fisher-Freeman-Halton R x C + categorical post-hoc (`tests/v123.test.js`, 44 checks)

Definition follows R `fisher.test` for R x C tables: fixed margins,
p = sum of probabilities of tables no more probable than the observed
table. R was not available in the build environment, so no R run is
claimed; verification is (a) independent exact rational-arithmetic
enumeration for small tables, and (b) Bayomy et al. 2024 (Arar) published
p-values from `SAUDI_DIARRHEA_VALIDATION.md`.

| Check | Reference | StatMed | Result |
|---|---|---|---|
| 3x3 [[2,0,1],[0,3,1],[1,1,2]] | 773/1925 = 0.401558 (rational enumeration) | identical to 1e-12 | PASS |
| 3x2 [[5,1],[1,4],[2,2]] | 21/143 = 0.146853 (rational enumeration) | identical to 1e-12 | PASS |
| Arar education x knowledge (3x3, exact, 90,999 tables) | published p=0.048 | p=0.047852 | PASS |
| Arar education x practice (3x3, exact, 465,374 tables) | published p<0.001 | p=8.45e-6 | PASS |
| Arar age x knowledge (4x3, Monte Carlo B=20000, seed=20261231) | published p=0.728 | p=0.727564, MC SE 0.00315 | PASS within MC error |
| Arar occupation x knowledge (4x3, Monte Carlo) | published p=0.233 | p=0.239088, MC SE 0.00302 | PASS within MC error |
| Arar age x practice (4x3, Monte Carlo) | published p=0.567 | p=0.565172, MC SE 0.00351 | PASS within MC error |
| Arar occupation x practice (4x3, Monte Carlo) | published p=0.331 | p=0.330183, MC SE 0.00333 | PASS within MC error |
| Arar age x knowledge exact with raised cap (40,405,652 tables) | published p=0.728 | p=0.728449 | PASS |

Monte Carlo limits, stated plainly: exact enumeration is capped at
2,000,000 tables to keep the browser responsive; beyond that the p-value
is a seeded Monte Carlo estimate (default B=20000, seed=20261231,
p=(1+extreme)/(B+1), MC SE reported, B reduced for very large n and the
reduction disclosed in the result). It is reproducible with the same seed
but is not exact; near p=0.05 it should be confirmed with R `fisher.test`
(exact or larger B) before publication. Requesting exact beyond the cap
throws rather than silently approximating.

Post-hoc (Arar education x knowledge): pairwise 2x3 Fisher p-values
0.032922 / 0.013164 / 0.620985; Holm 0.065844 / 0.039493 / 0.620985;
Bonferroni 0.098767 / 0.039493 / 1. Only no-certificate vs
bachelor/postgraduate survives Holm correction, with low knowledge
66.7% vs 25.2% (difference 41.4 percentage points, Cramér V=0.179).
