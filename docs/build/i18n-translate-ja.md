# i18n — translate-ja (Japanese, 1 Dec 2026)

## What I built (files)
- `src/main/report/i18n/ja.json` (new): every key en.json has (774 + `_about`), translated for an MSP's client reading a
  cyber security pre-assessment, formal register (です・ます; 貴社 for the client as reader). Placeholders, list lengths and
  `**bold**` marks identical to en.json. Plurals carry only CLDR `other` (Japanese has one category); counters 件/台/人.
- `src/main/report/i18n/status.json`: `ja` entry gained `"machine": true` (edited additively; still `reviewed:false`).
- `test/i18n-ja.test.js` (new, 5 tests): every key / no extras / kind / placeholders (each plural form) / bold / list
  length / no empty strings (except where en is empty: `render.footer.pageAfter`); claim patterns compile; status words
  distinct with no Latin letters; status.json state; a rendered ja report (lang="ja" dir="ltr", the machine notice in
  Japanese then English, translated not-a-certification and framework-English lines, translated chips, pack `notOfficial`
  present, same locked facts and words as English, no unfilled `{placeholder}`, footer, CSV header); the linter flags ten
  Japanese claim sentences and none of three ordinary ones.

## Terminology (NISC / IPA / JIS Q 27001・27002 usage)
control 管理策 · evidence 証跡 · check チェック · MFA 多要素認証 · accepted risk 受容リスク / リスク受容 · attestation 申告 ·
finding 指摘事項 · remediation 是正 · assessor 評価者 · Certification Body 認証機関 · Statement of Applicability 適用宣言書 ·
Report on Compliance 準拠性報告書 · attestation of compliance 準拠証明書 · inspector インスペクター · endpoint エンドポイント ·
security awareness training セキュリティ意識向上トレーニング · spoofing なりすまし.

## Status words (exact meaning, same glyph/class; Japanese has no case)
PASS 合格 · IN PART 一部合格 · FAIL 不合格 · RISK ACCEPTED リスク受容 · ATTESTED 申告済み · AWAITING ATTESTATION 申告待ち ·
NOT ASSESSED 未評価 · NO EVIDENCE 証跡なし · AGING 鮮度低下 · STALE 陳腐化. Sentences that quote a status word use the
same Japanese word in 「」 (model.recency, model.backup, methodRules, needs.statementsText).

## Honesty lines
`model.notCertificationLead` 認証ではありません。 and `notCertificationRest` / `model.basis` name every excluded form
(認証、監査意見、準拠性報告書（Report on Compliance）、SOCレポート、準拠証明書（attestation of compliance）) with the
English form names kept in brackets so they cannot be misread. "never a pass" → 合格とはなりません / 合格として計上することはありません;
"Not a technical pass" → 技術的な合格ではありません. Pack `notOfficial` lines are framework text and stay English (by design).

## lint.claims (ja)
準拠 (any use, as the brief's example), コンプライアンス達成/確保/確認/保証, 適合しています/適合済み, 認証取得/認証済み/認証された,
"<scheme> 認証企業", 認定取得/認定を受け, 承認済み/承認された, 監査・審査に合格/通過/クリア, 監査対応完了, 基準・要件・規格を満たす,
満たしています, 保証します, 完全に/100%安全, 万全のセキュリティ, 鉄壁, (サイバー)保険に加入可能/付保可能 (insurable), 授与 (awarded),
準拠性報告書, 準拠証明書, 自己評価質問票, 適用宣言書 (unless "への入力"/"の作成資料"), 監査報告書, 保証評価/保証格付, and the
English form names. No `\b` (no spaces in Japanese). Bare 認証 is deliberately NOT flagged (多要素認証 is everyday wording).
Only MSP text is linted, so the report's own Japanese sentences (which name these forms to deny them) never warn.

## Tests and suite
`node --test "test/**/*.test.js"`: 604 tests, 598 pass, 5 skipped (LGCR_QA), 1 fail = the engine-vendoring dry run
(`core-vendored.test.js`, expected until the lead re-syncs). Goldens untouched and passing; English output unchanged
(no code changed).

## Left / notes
- Machine-drafted: needs a native reviewer (set `reviewed:true`, `reviewer`, `date` in status.json).
- Some dates the foundation prints as ISO (e.g. provenance `2026-11-16～2026-11-30`, basis "text effective 2026-04"); that
  is the foundation's formatting, not the locale file.
- Concatenated fragments (`render.cover.supersedes`+`supersedesEnd`, `render.mark.compensating`, `render.mark.stillFail`,
  footer page parts) use full-width brackets and 。; the footer reads "ページ n / m".

## Touched outside my package
- `status.json`: `ja` entry only (added `machine:true`). Nothing under `src/renderer/`, no code, engine, pack or golden.
