# StatMed — تحليل بيانات الأبحاث الإكلينيكية في المتصفح

StatMed is a clean-room rebuild of a browser-based clinical-research data-analysis
tool. It runs **entirely in the browser with no server**: upload an Excel/CSV file,
define variables, clean transparently, describe, run explicit statistical analyses,
check questionnaire reliability, calculate sample size, and export a Word report,
results CSV, cleaned data, and a private local re-analysis package (R script, SPSS syntax, analysis-plan JSON and audit log).
**Your data never leaves your device.**

> نسخة مستقلة بهوية StatMed. في v1.1.0 دُمجت أفكار مختبرة من ريبو StatMed
> القديم (فحوص معقولية إكلينيكية، استخراج وحدات، audit trail، قوائم إبلاغ
> مختصرة، Kaplan-Meier/log-rank) دون استخدام backend/frontend القديمين أو
> نتائجهما الثابتة. كود Antigravity/Google AI Studio لم يصل ولم يُدمج. تجربة
> الاستخدام موجهة وظيفيًا لمنصات تحليل منشورة، دون نسخ كود أو تصميم أو محتوى
> أي منصة أخرى.

## التشغيل محليًا · Run locally

افتحي `index.html` في المتصفح مباشرة، أو شغّلي خادمًا ثابتًا بسيطًا:

```bash
cd statmed-app
python3 -m http.server 8000
# ثم افتحي http://localhost:8000
```

CSV وExcel يعملان دون اتصال من مجلد المشروع: SheetJS Community Edition
0.20.3 مضمنة محليًا في `vendor/xlsx.full.min.js` (Apache-2.0؛ انظري
`THIRD_PARTY_NOTICES.md`) وتُخزَّن مسبقًا في service worker. ملف HTML الأحادي
للمراجعة السريعة قد يستخدم CDN الرسمي لقراءة Excel عند غياب مجلد `vendor`.

CSV and Excel work offline from the project folder: SheetJS CE 0.20.3 is
vendored locally and precached. The single-file review HTML may fall back to
the official SheetJS CDN for Excel when `vendor/` is absent.

## التثبيت كتطبيق على Android · Install as an app (PWA)

StatMed تطبيق ويب تقدمي (PWA) قابل للتثبيت مثل تطبيقات WebAPK:

1. انشري المجلد على رابط HTTPS (GitHub Pages أو Cloudflare Pages) — الـ PWA
   والـ service worker يحتاجان HTTPS (أو localhost للتجربة).
2. افتحي الرابط في Chrome على Android.
3. إن ظهر زر **Install app** في StatMed اضغطيه، أو من قائمة Chrome ‏(⋮) اختاري
   **Install app** أو **Add to Home screen**.
4. بعد أول تحميل يعمل التطبيق دون اتصال للتحليل وCSV وExcel.
5. تثبيت PWA يحتاج نشر **مجلد المشروع كاملًا** على HTTPS؛ ملف HTML وحده لا
   يكفي للتثبيت/offline الكامل.

البيانات لا تغادر الجهاز في كل الحالات؛ لا يوجد backend ولا حسابات.

## النشر · Deploy (static hosting)

المشروع ملفات ثابتة فقط، فيُنشر كما هو على GitHub Pages أو Cloudflare Pages:

- **GitHub Pages:** أنشئي repository باسم `statmed` وضعي ملفات هذا المجلد في
  جذره (مع `.nojekyll`)، ثم Settings → Pages → Deploy from branch → `main` و`/`
  ليكون الرابط `https://<user>.github.io/statmed/`. بديلًا: ضعي الملفات في
  `/docs`، أو استخدمي GitHub Actions لنشر مجلد فرعي. كل المسارات نسبية وتعمل
  تحت subpath مثل `/statmed/`.
- **Cloudflare Pages:** أنشئي مشروعًا من الـ repository واتركي Build command فارغًا
  وOutput directory هو مجلد المشروع.

No build step, no backend, no environment variables.

## الميزات · Features

0. **Study setup wizard**: سؤال بحثي وهدف رئيسي/فرعي وتصميم دراسة ومجتمع وتعرض ومقارنة وprimary/secondary outcomes ومتغيرات ضبط، ثم ربطها بأعمدة الملف واقتراح خطة تحليل بأسبابها لاعتماد المستخدم قبل التشغيل.
1. **رفع Excel ‏(.xlsx/.xls) وCSV** بالسحب أو الاختيار، اختيار الشيت يدويًا، معاينة،
   وبصمة SHA-256 للملف الأصلي تُعرض في التقرير.
2. **تعريف متغيرات** لكل عمود: identifier (يُستبعد من كل تحليل)، numeric،
   categorical، binary، ordinal، date، ignore — مع اكتشاف مبدئي ومراجعة المستخدم.
3. **تنظيف شفاف**: صفوف/أعمدة فارغة، duplicates باختيار المستخدم، قيم مفقودة
   (leave / median / mean / mode / drop rows)، توحيد نصوص، تحويل أرقام كنص، استخراج رقم من قيم بوحدات (اختياري، مثل 130 mmHg)، وتنبيهات معقولية إكلينيكية قابلة للتعديل/التعطيل دون حذف أو تعديل تلقائي —
   وCleaning log كامل في الواجهة والتقرير وسكربت R. لا تغييرات صامتة.
4. **وصف** رقمي (n, missing, mean, sample SD ‏(n−1), median [Q1–Q3], min–max,
   95% CI, skewness) وفئوي (n و%)، و**Table 1** إجمالي أو حسب مجموعة.
   **رسوم ملونة publication-ready** قابلة للتنزيل PNG/SVG: histogram، bar،
   grouped bar، boxplot، scatter مع خط انحدار، line للقياسات المتكررة،
   Kaplan-Meier، ROC؛ عناوين ومحاور وn وlegend، وخيار أبيض وأسود للمجلات.
5. **كتالوج تحليلات موجه** حسب نوع الناتج وعدد المجموعات والتصميم
   (مستقل/مزدوج/متكرر)، يختار المستخدم متغيراته صراحة: Welch t،
   Mann-Whitney، Chi-square/Fisher مع OR/RR، ANOVA + Tukey HSD،
   Kruskal-Wallis + Dunn-Holm، two-way ANOVA (Type II)، ANCOVA، paired t،
   Wilcoxon، McNemar، Cochran Q، Friedman + Wilcoxon-Holm،
   repeated-measures ANOVA مع Mauchly/Greenhouse-Geisser، one-sample
   t/Wilcoxon، exact binomial، Pearson/Spearman، ROC/AUC (DeLong CI) مع
   sensitivity/specificity/PPV/NPV عند cut-off المستخدم وYouden كاقتراح،
   Cohen kappa، ICC، Bland-Altman، logistic/linear regression.
   كل نتيجة تذكر n والاختبار وstatistic وdf وp وeffect size/CI وتفسيرًا حذرًا.
   **خارج النطاق:** mixed-effects، meta-analysis، multiple imputation،
   propensity، SEM؛ لا ادعاء بـ«كل الاختبارات» حرفيًا.
6. **استبيان**: domains ودرجات مجال/كلية، Cronbach alpha لكل مجال وللكل، corrected item-total، alpha if deleted، بنود معكوسة، معالجة مفقود complete/prorating، cut-offs من المستخدم، مقارنة درجات وارتباطات مجالات.
   **بقاء**: Kaplan-Meier وlog-rank وCox proportional hazards (Efron ties، HR/CI، LR/score/Wald، concordance، Schoenfeld PH diagnostic تقريبي؛ R script يشغّل `cox.zph`).
7. **حجم عينة موثق بالصيغ**: two means، paired/one-sample means، two
   proportions، one proportion (precision)، correlation، one-way ANOVA
   (noncentral F)، survival/log-rank (Schoenfeld events ثم N) — مع
   alpha/power/allocation/dropout وone/two-sided حيث يناسب، والعدد لكل
   مجموعة والإجمالي بعد dropout. حجم عينة logistic غير مضمن لاختلاف صيغه.
8. **قوائم إبلاغ مختصرة** STROBE/CONSORT/PRISMA/SAMPL تفاعلية (ليست النماذج الرسمية الكاملة).
9. **تصدير قابل للمشاركة**: تقرير Word ‏(.doc) بصيغة APA-style يجمع إعداد الدراسة والخطة والتنظيف والرسوم وكل التحليلات وحجم العينة، نتائج CSV، وبيانات منظفة CSV. لا يحتوي التقرير أو CSV النتائج على أكواد إعادة التحليل.
10. **حزمة إعادة التحليل الخاصة بي**: قسم منفصل ينزّل محليًا كود R ‏(`.R`) وكود SPSS ‏(`.sps`) و`analysis-plan.json` و`audit-log.json` للجلسة الحالية، لتعيد الباحثة التحليل بنفسها. تشمل الأكواد قراءة الملف/الشيت، تعريف المتغيرات، التنظيف المختار، الوصف/Table 1، التحليلات المنفذة، الاستبيان، حجم العينة والرسوم قدر الإمكان، مع تصريح بأي مقابل SPSS غير مباشر أو خطوة يدوية. لا تُرفع البيانات أو أكواد الجلسة إلى خادم. لأن التطبيق static بلا server أو حسابات، لا يمكن إخفاء زر الميزة نفسه عمن يفتح لينك التطبيق أو حمايته حماية حقيقية بكلمة سر داخل المتصفح؛ لذلك لا يوجد password gate مضلل. من يفتح اللينك يرى التطبيق دون بيانات أو جلسة شخص آخر، ولا يحصل على أكواد جلسة إلا من ينزّلها من جهازه.
11. **PWA قابلة للتثبيت** على Android والعمل دون اتصال بعد أول تحميل، وبيانات اصطناعية للتجربة وزر Start over. واجهة عربية/إنجليزية RTL متجاوبة.

## التحقق · Validation

كل الحسابات حتمية (deterministic) باستثناء Fisher–Freeman–Halton Monte Carlo
الموثق بالبذرة (seed=20261231 افتراضيًا) وعدد المحاكاة (B=20000) وخطأ Monte Carlo،
ويُستخدم فقط عند تجاوز تعداد الجداول الدقيق حد 2,000,000 جدول؛ لا bootstrap.
دوال الإحصاء مختبرة آليًا مقابل قيم مرجعية من R ‏(base/stats) وscipy على datasets
منشورة (R `sleep` و`PlantGrowth` و`mtcars` وغيرها). التفاصيل في
[VALIDATION.md](VALIDATION.md).

```bash
node tests/stats.test.js        # 144 unit checks vs scipy/R reference values
node tests/validation.test.js   # 41 published-dataset checks (incl. Freireich survival)
node tests/integration.test.js  # 20 pipeline checks
node tests/phase2.test.js       # 256 clinical/units/KM/questionnaire checks
node tests/e2e.test.js          # 25 guided-workflow end-to-end checks
node tests/pwa.test.js          # 13 manifest/service-worker/icon checks
node tests/v12.test.js          # 105 Cox/catalog/charts/sample-size/Excel checks
node tests/v121.test.js         # 30 exact-tests/kappa-CI/model-warning/p-format checks
node tests/external-validation.test.js # 18 published-aggregate external checks
node tests/v122.test.js         # 19 private R/SPSS package + privacy-separation checks
node tests/ams-validation.test.js # 35 AMS published-aggregate checks
node tests/saudi-diarrhea-validation.test.js # 33 Saudi questionnaire checks
node tests/v123.test.js         # 44 Fisher R x C + categorical post-hoc checks
# المجموع: 783 اختبارًا
```

## حدود النسخة · Limitations

- أداة مساعدة مختبرة ضمن نطاق ميزاتها؛ **ليست معتمدة سريريًا ولا بديلًا عن SPSS/R
  أو مراجعة إحصائي وبروتوكول الدراسة**.
- Cox مضمن ومختبر مقابل Gehan؛ فحص Schoenfeld داخل التطبيق تقريبي وسكربت R
  يشغّل `survival::cox.zph`. Mixed models وmeta-analysis وmultiple imputation
  وpropensity خارج النطاق.
- Two-way ANOVA يستخدم Type II SS؛ ANCOVA لعامل واحد وcovariate واحد.
  ROC يفترض أن الدرجة الأعلى تعني إيجابية؛ PPV/NPV تعتمد على الانتشار.
- الـ wizard يقترح خطة ولا يضمن ملاءمتها لبروتوكول الدراسة؛ الاعتماد للباحث/الإحصائي.
- قوائم الإبلاغ مختصرة للمساعدة؛ راجعي الدليل الرسمي الكامل قبل التقديم.
- تنبيهات المعقولية الإكلينيكية تعتمد على اسم العمود ونطاق واسع؛ الوحدات المختلفة
  أو الأطفال/حديثو الولادة قد يحتاجون نطاقات مخصصة.
- Mann-Whitney/Wilcoxon/Spearman تستخدم تقريبًا طبيعيًا مع تصحيح ties (كما في R
  عند وجود ties)؛ للعينات الصغيرة جدًا بلا ties قد تختلف p قليلًا عن exact.
- ملفات Excel الكبيرة جدًا قد تبطئ المتصفح؛ CSV أخف للملفات الضخمة.
- التقرير بصيغة Word-compatible ‏(.doc HTML) يفتح في Word وLibreOffice.
- أكواد R وSPSS المولدة لم تُشغّل فعليًا داخل R أو SPSS في بيئة البناء؛ اختُبر توليدها ومواصفاتها آليًا. بعض مقابلات SPSS تقريبية أو يدوية (مثل Dunn-Holm، استخراج الوحدات، تعويض منوال الفئات، Holm بعد Friedman، حدود Bland-Altman، وحجم العينة)، ويصرّح syntax بذلك.

## بنية المشروع · Project structure

```
index.html    الواجهة
manifest.webmanifest + sw.js + icons/   تثبيت PWA والعمل دون اتصال
styles.css    التنسيق
stats.js      محرك الإحصاء (بلا dependencies، يعمل في المتصفح وNode)
app.js        منطق التطبيق والرسوم والتصدير
vendor/       SheetJS 0.20.3 المحلية + ترخيصها
.nojekyll     نشر GitHub Pages دون Jekyll
THIRD_PARTY_NOTICES.md  إشعارات المكتبات
tests/        اختبارات آلية (Node) وfixture Excel حقيقي
VALIDATION.md توثيق التحقق مقابل المراجع
README.md     هذا الملف
```

## v1.2.1

- Mann-Whitney U وWilcoxon signed-rank: قيم p دقيقة exact للعينات الصغيرة
  بلا ties (وWilcoxon بلا فروق صفرية)، وتقريب طبيعي مصرّح به مع سببه عند
  وجود ties/أصفار أو تجاوز حد exact، في الواجهة والتقرير وCSV وسكربت R.
- نماذج logistic/Cox ذات separation أو عدم تقارب أو EPV<10 أو collinearity
  تظهر بحالة «غير صالح للنشر كما هو» وتنبيه «لا يُنشر هذا النموذج كما هو؛
  راجعه مع إحصائي».
- فترة ثقة Cohen kappa بصيغة Fleiss-Cohen-Everitt القياسية.
- عرض p بأربعة أرقام عشرية قرب حدود الدلالة (0.04–0.06) فلا تظهر 0.0499
  على أنها 0.050.

## v1.2.2

- قسم منفصل «حزمة إعادة التحليل الخاصة بي» لتنزيل R وSPSS وanalysis plan
  وaudit log محليًا من الجلسة الحالية.
- مولّد SPSS syntax جديد مقابل للتحليلات المنفذة قدر الإمكان، مع تعليقات
  عربية وتصريح بالخطوات اليدوية أو غياب مقابل مباشر.
- تحسين سكربت R: ترميز حدث logistic صراحة، فئات مرجعية، درجات مجالات
  الاستبيان وحدود القطع والمقارنات والارتباطات، وTable 1.
- الأكواد لا تُضمّن في التقرير القابل للمشاركة أو CSV النتائج. لا password
  gate؛ الخصوصية هنا أن بيانات/جلسة كل مستخدم تبقى على جهازه ولا تُرفع.

## v1.2.3

- Fisher–Freeman–Halton exact للجداول R×C أكبر من 2×2 (تعريف R `fisher.test`:
  مجموع احتمالات الجداول ذات الهوامش الثابتة الأقل احتمالًا من الجدول المشاهد)،
  ويصبح الاختبار الأساسي تلقائيًا عند أي عدد متوقع < 5. التعداد الدقيق حتى
  2,000,000 جدول؛ بعدها Monte Carlo ببذرة موثقة (seed=20261231، B=20000،
  p=(1+extreme)/(B+1)) مع عرض MC SE وتنبيه صريح أنه تقدير لا exact.
- Post-hoc زوجي بين مستويات متغير التجميع بعد Chi-square/Fisher دال: كل زوج
  جدول 2×C يُختبر بـFisher عند expected<5 وإلا Chi-square، مع p الخام وHolm
  وBonferroni وCramér V وفروق نسب كل فئة، في الواجهة والتقرير وCSV وكود R؛
  SPSS يصرّح بحاجة Exact Tests وغياب مقابل مباشر للـpost-hoc. مقارنات الأعمدة
  متاحة في `categoricalPosthoc(..., {dimension:'columns'})` كعائلة مستقلة.
- تحقق Arar 2024: التعليم×المعرفة exact p=0.0479 مقابل 0.048 منشورة،
  والتعليم×الممارسات p=8.5×10⁻⁶ مقابل <0.001؛ جداول 4×3 بـMonte Carlo
  الموثق طابقت المنشور ضمن خطأ Monte Carlo (انظر VALIDATION.md).
