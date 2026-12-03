# i18n — translate-ar (Modern Standard Arabic, 1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/ar.json`: every key en.json has (774 + `_about`), translated for an MSP's client reading a cyber
  security pre-assessment. Register: formal MSA, the client addressed in the plural of respect (منكم، اطلبوا). Placeholders,
  list lengths and `**bold**` marks identical to en.json. RTL comes from the foundation (`dirOf('ar')` = rtl, logical CSS).
- `lint.claims` (ar): 33 regular-expression sources (see below).
- `src/main/report/i18n/status.json`: `ar` entry gained `machine:true` and `drafted` (edited additively; `reviewed:false`).
- `test/i18n-ar.test.js` (new, 6 tests): every key / nothing extra / kind / placeholders (each plural form; only `one`/`two`
  may omit `{count}`, and `one` must then say واحد) / bold / list length / no empty strings; plural forms are Arabic CLDR
  categories; claim patterns compile and use no `\b`; plural output for 0, 1, 2, 3, 10, 11, 99, 100, 101; Latin digits;
  status words distinct with no Latin letters and the exact mapping; status.json state and `dirOf`; a rendered ar report
  (`<html lang="ar" dir="rtl">`, machine notice in Arabic then English, translated not-a-certification and
  framework-English lines, translated chips and none in English, pack `notOfficial` present, same locked facts and words
  as English, no unfilled `{placeholder}`, footer الصفحة, CSV header); the linter flags 17 Arabic claim sentences and none of
  8 ordinary ones.

## Terminology (as in regional use: NCA ECC (KSA), UAE IA/NESA, Qatar NIA; ISO 27001 Arabic usage)
control ضابط/ضوابط · evidence أدلة · check فحص · MFA التحقق متعدد العوامل (MFA) · inspector أداة الفحص (Inspector) ·
endpoint نقطة نهاية · accepted risk مخاطرة مقبولة · attestation إقرار · finding نتيجة/ملاحظة · remediation معالجة/إصلاح ·
assessor مُقيِّم · auditor مدقق · Certification Body جهة منح الشهادة · Statement of Applicability بيان قابلية التطبيق ·
spoofing الانتحال · malware البرمجيات الضارة · backup النسخ الاحتياطي · firmware البرامج الثابتة · leaver موظف مغادر ·
break-glass account حساب طوارئ (break-glass) · MSP مزوّد الخدمات المُدارة (MSP). Product, tool and scheme names stay Latin
(Liongard, Cyber Essentials, PCI DSS, SOC, EDR, RMM, SPF/DKIM/DMARC).

## Status words (exact meaning, same glyph/class; Arabic has no case)
PASS ناجح · IN PART ناجح جزئيًا · FAIL فاشل · RISK ACCEPTED مخاطرة مقبولة · ATTESTED مُقَرّ به · AWAITING ATTESTATION بانتظار الإقرار ·
NOT ASSESSED غير مُقيَّم · NO EVIDENCE لا توجد أدلة · AGING يتقادم · STALE متقادم. Sentences that quote a status word use the
same word in «» (method rules, basis lines). Deliberately NOT ملتزم/ممتثل ("compliant", the NCA ECC assessment words): those
are claim words and are on the linter list.

## Honesty lines
`model.notCertificationLead` ليس شهادة. `notCertificationRest` / `model.basis` deny every form (شهادة، رأي تدقيق، تقرير امتثال
(Report on Compliance)، تقرير SOC، إقرار امتثال (Attestation of Compliance)) with the English form names in brackets so they
cannot be misread. "never a pass" لا يُحتسب نجاحًا أبدًا; "Not a technical pass" ليس نجاحًا تقنيًا; "Indicative only: the
formal finding is the assessor's" استرشادي فقط: الحكم الرسمي للمُقيِّم. Pack `notOfficial` lines are framework text and stay
English (by design).

## Plurals
Arabic CLDR: one (1), two (2), few (3-10), many (11-99), other (0, 100+). one/two use the noun alone (شخص واحد، شخصان) as
Arabic requires; the count is still exact because those categories hold only 1 and 2 (the test pins this). 0 prints
"0 <noun>" through `other` (no `zero` form, so no wording like "no one" that could read differently from the number).
`unit.*` have no `two`: `t.unit` passes count 2 for "the generic plural".

## lint.claims (ar)
Readable sources (the JSON holds them expanded: optional harakat/tatweel after each letter, alef أإآا / ya يى / ة ه variants,
`\s+` for spaces, `[ء-ْـ]*` for the rest of a word; up to two words may sit between a verb and its object
because Arabic is verb-first):
متوافق · ممتثل · امتثال/التزام كامل|تام|شامل|مطلق · تحقيق/ضمان/تأكيد/إثبات الامتثال · ملتزم (تمامًا) بالمعيار|بمتطلبات|بضوابط|بالإطار|باللائحة ·
مطابق للمعيار|للمتطلبات · معتمد (certified, accredited, approved) · مصادق عليه · موافق عليه · حاصل|حائز|حصل|نال على شهادة|اعتماد|ترخيص ·
مُنح/منحت … شهادة|اعتماد (awarded) · شهادة امتثال|مطابقة|اعتماد · يستوفي/مستوفٍ … المتطلبات (not after غير) · يلبي … المتطلبات ·
يفي بالمتطلبات · اجتاز/نجح … التدقيق|المراجعة|التقييم|الفحص|الاختبار (passed) · جاهز للتدقيق (audit-ready) ·
قابل|مؤهل للتأمين · يمكن التأمين عليه (insurable) · نضمن|يضمن|تضمن|أضمن|نكفل|مضمون (word start, so يتضمن is not hit) ·
آمن تمامًا|بالكامل|100 · 100% آمن · منيع · خالٍ من الثغرات · تقرير امتثال|تدقيق · رأي تدقيق · إقرار امتثال ·
بيان قابلية التطبيق (not after مدخل إلى) · استبيان التقييم الذاتي · خطة عمل الجاهزية · تصنيف|تقييم|درجة الضمان.
Not flagged (ordinary wording): يتضمن, منح الصلاحيات, بيانات الاعتماد (credentials), يعتمد على, ضمان الأجهزة (warranty),
المصادقة (authentication), غير مستوفٍ, نجح النسخ الاحتياطي. Bare شهادة and bare امتثال are not flagged. Known false positives
(warnings only): متوافق مع ويندوز ("compatible with") and معتمد in the sense "adopted"; the brief names both words, so they stay.
English patterns apply too (the linter adds en + the language's own list). Only MSP text is linted.

## Tests and suite
`node --test "test/**/*.test.js"`: 635 tests, 629 pass, 5 skipped (LGCR_QA), 1 fail = the engine-vendoring dry run
(`core-vendored.test.js`, expected until the lead re-syncs). Goldens untouched and passing; no code changed, so English output
is unchanged.

## Left / notes
- Machine-drafted: needs a native reviewer (set `reviewed:true`, `reviewer`, `date` in status.json). Points worth a reviewer's
  eye: ناجح/فاشل as the status pair (vs مستوفى/غير مستوفى), "certification" شهادة, and the masdar style of fix lines (ربط…، تفعيل…).
- Dates print through `Intl` (`30 نوفمبر 2026`, Latin digits); Gulf readers may prefer the Levantine/Iraqi month names
  (تشرين الثاني) only if the report later supports `ar-SY`/`ar-IQ` regions — that is the foundation's choice, not this file's.
- Concatenated fragments (`render.mark.stillFail`, `render.cover.supersedesEnd`, footer page parts) keep the English punctuation
  slots; the footer reads "الصفحة n من m".

## Touched outside my package
- `status.json`: `ar` entry only. Nothing under `src/renderer/`, no code, engine, pack or golden.
