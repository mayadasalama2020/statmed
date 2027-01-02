# StatMed — تحليل بيانات الأبحاث الإكلينيكية في المتصفح

StatMed is a clean-room rebuild of a browser-based clinical-research data-analysis
tool. It runs **entirely in the browser with no server**: upload an Excel/CSV file,
define variables, clean transparently, describe, run explicit statistical analyses,
check questionnaire reliability, calculate sample size, and export a Word report,
results CSV, cleaned data, a reproducible R script, an SPSS syntax file, and an analysis-plan JSON.
**Your data never leaves your device.**

> **v1.5.0** يجمع v1.4 مع **تصدير SPSS**: حزمة إعادة تحليل خاصة (سكربت R + syntax
> SPSS + خطة التحليل JSON + سجل التدقيق JSON) وزر مستقل لتنزيل syntax SPSS. لم
> يتغير أي حساب إحصائي عن v1.4 — ملف `stats.js` مطابق بايت ببايت (SHA-256
> `c5445fc0…`)، ودوال التحليل والتقرير في `app.js` لم يُمسّ جسم أي منها؛ كل ما
> أُضيف هو تسع دوال لتوليد SPSS وربط الزرين. التفاصيل في [VALIDATION.md](VALIDATION.md).
>
> **v1.4.0** يضيف: **Fisher–Freeman–Halton** كاختبار exact للجداول R×C أكبر من
> 2×2 (يُستخدم تلقائيًا لو أي خلية متوقعة < 5 أو باختيار المستخدم، ويطابق R
> `fisher.test`، ومع تعداد الجداول الكبير يتحول إلى Monte Carlo بـ100,000 تكرار
> وseed ثابت ويُذكر ذلك في النتيجة)، و**مقارنات بعدية زوجية** بعد chi-square دال
> (كل مستوى مقابل كل مستوى، بتصحيح Holm وBonferroni، مع تحذير الخلايا الصغيرة
> واقتراح Fisher للأزواج التي فيها خلية متوقعة < 5). التفاصيل في
> [VALIDATION.md](VALIDATION.md).
>
> **v1.3.0** يعالج نتائج التحقق المستقل لـ v1.2: قيم p الدقيقة (exact) لاختباري
> Wilcoxon signed-rank وMann-Whitney في العينات الصغيرة (n ≤ 20 بلا ties، كما في
> R `wilcox.test(exact = TRUE)`) مع الرجوع للتقريب الطبيعي المصحح للـ ties في
> العينات الكبيرة، صيغة Fleiss القياسية للخطأ المعياري لـCohen kappa (kappa نفسها
> لم تتغير)، عرض p بثلاثة أرقام معنوية على الأقل مع أربعة أرقام بين 0.045 و0.055،
> Student t-test (pooled) كخيار صريح بجوار Welch مع فحص Levene وتوصية بأيهما
> يُستخدم، وإظهار تحذيرات logistic/Cox (separation، عدم التقارب، EPV < 10) في
> الواجهة والتقرير وليس في JSON فقط. التفاصيل في [VALIDATION.md](VALIDATION.md).
>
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
9. **تصدير**: تقرير Word ‏(.doc) بصيغة APA-style يجمع إعداد الدراسة والخطة والتنظيف والرسوم وكل التحليلات وحجم العينة، نتائج CSV، بيانات منظفة CSV، سكربت R صحيح، `analysis-plan.json`، وسجل تدقيق `audit-log.json` بلا قيم بيانات خام.
10. **PWA قابلة للتثبيت** على Android والعمل دون اتصال بعد أول تحميل، وبيانات اصطناعية للتجربة وزر Start over. واجهة عربية/إنجليزية RTL متجاوبة.

## التحقق · Validation

كل الحسابات حتمية (deterministic): لا bootstrap ولا permutation، والخطوة العشوائية
الوحيدة هي بديل Monte Carlo لاختبار Fisher–Freeman–Halton على جدول أكبر من حد
التعداد، وهو بذرة (seed) ثابتة ويُعلن عنها في النتيجة.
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
node tests/v13.test.js          # 100 إصلاحات التحقق المستقل: exact tests، kappa SE، عرض p، Student t + Levene، التحذيرات
node tests/v14.test.js          # 144 Fisher–Freeman–Halton (مقابل R) + post-hoc (Holm/Bonferroni) + الربط بالواجهة والتقرير
# المجموع: 848 اختبارًا (كلها ناجحة)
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
- Mann-Whitney/Wilcoxon signed-rank يستخدمان p الدقيقة (exact) للعينات الصغيرة
  (n ≤ 20، وبلا ties في القيم) كما في R `wilcox.test(exact = TRUE)`، والتقريب
  الطبيعي المصحح للـ ties والاستمرارية خارج ذلك (كما يفعل R عند وجود ties).
  Spearman وتصحيحات post-hoc تعتمد على التقريب الطبيعي.
- ملفات Excel الكبيرة جدًا قد تبطئ المتصفح؛ CSV أخف للملفات الضخمة.
- التقرير بصيغة Word-compatible ‏(.doc HTML) يفتح في Word وLibreOffice.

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
