# Framework packs: changelog

Every change from the vendored Ops Portal 0.7.0 catalogues (`src/main/engine/frameworks/*.json`, commit 0fd5d9c) is listed here and in the pack's own `pack.json` → `corrections`. The parity test (WP6, AC-10) allows exactly these differences and no others. `scripts/build-packs.js` applies them; never hand-edit a generated `controls.json`.

Corrections come from the cybersecurity-specialist's review of 30 Oct 2026 (`MSP_Ops_Portal_App/docs/reviews/2026-10-30/cybersecurity-specialist.md`), as required by spec D6.

## 2026.12 (v0.1, first pack release)

### Generated
- 11 legacy packs: `ce`, `cis-ig1`, `csf`, `dora`, `e8`, `hipaa`, `ins`, `iso`, `nis2`, `pci`, `popia`. Rows, ratings, `tested`, `gap` and `source` are copied from the vendored JSON; `group` is precomputed with the engine's own `groupOf` rule; `strict` carries the engine's STRICT "all" checks (CE, PCI, E8: `mfa`, `privMfa`).
- `name`, `unit`, `assessor`, `note`, `groups`, `lead` and `scope` (the engine's `extra`) come from the vendored `FRAMEWORKS` list. Packs with no `extra` get a short scope line written for this app (`SCOPE` in the build script); HIPAA's is the specialist's §6 line.
- `effective` dates are the framework editions' publication or application dates, from background knowledge: **Inferred**, to be confirmed in the row-by-row source check (specialist risk 4). `reviewBy` is 2027-06-01 for every pack (six months).

### Already in 0.7.0 (checked by the build, no change)
- **F2** CE A4.R7 is rated `partial`, not `full`.
- **F3** POPIA 19(2)(c) is `attest` with no `evidence` check.

### Applied in the packs
| Ref | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|
| F4 | popia | 19(2)(a) | `checks` os, patch, assets, dmarc → assets; `tested` and `gap` rewritten to match | Yes |
| F4 | csf | ID.RA-01 | `checks` os, patch → assets; `tested` and `gap` rewritten to match | Yes |
| F5 | pci | (pack) | `unit` → "requirements and selected sub-requirements"; `lead` added: coverage is not over every PCI DSS requirement | No (wording) |
| F6 | nis2 | 21(2)(e) | `checks` os, patch, hostFw, boundary, malware → os, patch; `tested` and `gap` rewritten to match | Yes |
| F7 | dora | Art 15 | renamed "RTS on ICT risk management (Delegated Regulation (EU) 2024/1774)"; still `not_assessed` | No (name) |

Note for the specialist: after F6, no NIS2 row cites `malware`, `hostFw` or `boundary`, so NIS2 shows no evidence for those safeguards. The 0.7.0 `gap` text on 21(2)(e) said the Implementing Regulation puts malware protection (Annex 6.9) under (e). Please confirm F6 or name the row they belong to.

### Not applied (outside D6's F2-F7)
- **F8** (POLICY risk-assessment refs to CSF ID.RA-05 and DORA Art 8(3)) and **F9** (CE refs on POLICY questions; `appHarden` wording; per-framework stale threshold). The governance cross-walk keeps the 0.7.0 POLICY refs exactly, so the vendored `policy` counts still match. F9(c) arrives with LCC `params` in v0.2.

### Common controls (`common-controls.json` 2026.12)
- 17 technical LCCs, one per live engine check (each check feeds exactly one). `LCC-EV-01` (inspector freshness) is marked `frameworkRef: false`: no framework row may cite it (F3).
- Governance LCCs GV-01 to GV-12 from the specialist's table, plus **GV-13 to GV-16** for the four Essential Eight practice questions in the engine's POLICY list (application control, macros, application hardening, application patching), so every POLICY question has a GV. GV-13 and GV-16 become technical LCCs (EP-10, EP-06) once checks exist.
- Governance cross-walks in each `pack.json`: `origin: "policy"` entries carry the 0.7.0 POLICY refs exactly (some are labels, not row IDs, as in 0.7.0). `origin: "crosswalk"` entries (GV-06 to GV-12) are new, onto existing attest-rated rows: **Inferred** GRC mapping by the developer, for the specialist to review.

### Not yet shipped
- ~~`gdpr32` and `ce-plus` (WP7)~~: shipped, see "2026.12 · WP7 new content" below.

## 2026.12 · v0.1 product review corrections (30 Nov 2026, `docs/reviews/2026-11-30-v0.1`, FIX-A items A3 and A10)

Numbered **C8 to C12**. The PM's review called the A3 items "F8-F11", but F8 and F9 above already name two 30 Oct items that were not applied, so these use a separate letter to keep the audit trail unambiguous. `scripts/build-packs.js` applies them; CE+ re-copies the CE rows on every build, so each CE change below reaches `ce-plus` too.

| Ref | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|
| C8 | ce (and ce-plus) | A8.R1 | `rating` full → partial; `gap`: "Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested." The malware check never sees unmanaged devices, so PASS over-claimed "every in-scope device". | Yes |
| C9 | cis-ig1 | 10.1 | `rating` full → partial; same population `gap` | Yes |
| C10 | ins | INS-05 | `rating` full → partial; same population `gap` | Yes |
| C11 | ins | INS-09 | `rating` full → partial; `gap`: "DKIM not tested." | Yes |
| C12 | ce (and ce-plus) | A7.R4, A7.R9, A8.R2, A8.R5 | `tested` / `gap` rewritten in plain assessor language (A7.R4 no longer quotes the engine's 98% threshold; it states that any account without MFA fails) | No (wording) |
| C12 | every legacy pack | 104 rows (ce 9, cis-ig1 19, csf 10, dora 7, e8 4, hipaa 9, ins 3, iso 25, nis2 3, pci 12, popia 3) | Developer notes ("the page maps…", file:line references, "Compliance does not use…", "launchpoint") rewritten or removed by the `PLAIN` table in the build script. `test/packs.test.js` lints every shipped pack for these patterns. | No (wording) |

A pack test now fails if any `full` row cites the `malware` or `dmarc` check.

## 2026.12 · WP7 new content: `gdpr32` and `ce-plus` (spec D6)

New packs, written by hand (not generated; `scripts/build-packs.js` doesn't touch them). They cite common controls (`lccs`), never raw check keys, so `common-controls.json` stays the single place a check is mapped. No legacy pack changed, so parity (AC-10) is unaffected. `recommend.json` already carried the rules for both (WP5); WP7 adds no rules (see `docs/build/wp7.md`).

### Row-by-row source check (D6 gate)
Checked by the cybersecurity-specialist on 30 Nov 2026 against the primary texts. **Verified** = the provision or requirement exists with this number and the row's name and summary match its wording; **Unverified** rows would have to be rated `attest` (none are).

Sources read:
- UK GDPR, revised text, Articles 32, 33 and 34 on legislation.gov.uk (`/eur/2016/679/article/32`, `/33`, `/34`), and the EU text as adopted on 27 Apr 2016 (`/article/32/adopted`, `/article/33/adopted`). EUR-Lex itself refused automated fetches (empty response), so the EU wording was checked through legislation.gov.uk's "as adopted" copy; the EUR-Lex ELI link is kept as the official citation.
- ICO, "A guide to data security" (checked live): names encryption, backups and restore, and regular testing (vulnerability scanning, penetration testing); says the guidance is under review after the Data (Use and Access) Act 2025.
- NCSC, Cyber Essentials: Requirements for IT Infrastructure v3.3 (April 2026), full text read (the pack's URL and the NCSC resources-page URL both return the PDF).
- NCSC, Cyber Essentials Plus Test Specification v3.2 (April 2025), full text read. The NCSC resources page lists v3.2 as the current Plus test specification beside the v3.3 requirements; it does not say whether a v3.3-aligned test specification will replace it (**Unverified**: re-check at `reviewBy`).

#### gdpr32 (8 rows: 0 full, 3 partial, 5 attest)
| Pack | Row | Check | Evidence and notes |
|---|---|---|---|
| gdpr32 | 32(1)(a) | Verified | Same wording in the EU and UK texts ("pseudonymisation and encryption of personal data"). Rated `partial`: endpoint disk encryption (LCC-EP-07) only. |
| gdpr32 | 32(1)(b) | Verified | Same wording in both texts. Rated `partial`. The choice of LCCs (ID-01, ID-02, ID-07, EP-02, EP-04, EP-05) is this pack's mapping (**Inferred**, guided by the ICO guide); Article 32 lists no controls. |
| gdpr32 | 32(1)(c) | Verified | Same wording in both texts. Rated `partial`: backup jobs (LCC-BK-01); restore testing is GV-04. |
| gdpr32 | 32(1)(d) | Verified | Same wording in both texts. `attest` (GV-08). |
| gdpr32 | 32(2) | Verified | Same wording in both texts. `attest` (GV-01, GV-07). |
| gdpr32 | 32(4) | Verified | EU "Union or Member State law"; UK "domestic law" (S.I. 2019/419, from 31 Dec 2020). Both named on the row. `attest` (GV-02). |
| gdpr32 | 33 | Verified | EU 33(1): competent supervisory authority, 72 hours where feasible; 33(5) breach documentation. The UK revised text names "the Commission" after amendments of 30 Sep 2026 (S.I. 2026/386, 2026/1015); that this is the Information Commission that replaces the ICO is **Inferred** from the Data (Use and Access) Act 2025. `attest` (GV-12, GV-03). |
| gdpr32 | 34 | Verified | 34(1) high-risk communication to data subjects; the UK amendments touch 34(4) only. `attest` (GV-12). |

Not a row: Article 32(3) (codes of conduct and certification "may be used as" a means of demonstrating compliance; UK wording amended 20 Aug 2025 by the Data (Use and Access) Act 2025). It is not a requirement, so the pack's scope text names it and it isn't scored. The specialist's estimate was "about 7 rows: 0 full, 3 partial, 4 attest"; Articles 33 and 34 are kept as two rows because they are two duties with different triggers.

#### ce-plus (43 rows: the 37 CE rows unchanged, plus 6 test rows rated `not_assessed`)
CE+ mode is an overlay (`mode: { of: "ce" }`): it is unavailable whenever the CE pack is. Its first 37 rows are byte-for-byte the CE pack's rows, so a check has the same status in CE and CE+ (AC-11); a test enforces this. The `strict` list (`mfa`, `privMfa`) and the A2.R1 scope cross-walk are the same as CE's.

| Pack | Row | Check | Evidence and notes |
|---|---|---|---|
| ce-plus | A2.R1 | Verified | v3.3 §D "Scope": whole infrastructure or a well-defined sub-set; scope boundary; end-user devices required. |
| ce-plus | A2.R2 | Verified | §D: "Cloud services cannot be excluded from scope" (new definitive statement in v3.3). |
| ce-plus | A2.R3 | Verified | §D (i) BYOD, (ii) home and remote working, (v) accounts used by third parties. |
| ce-plus | A4.R1 | Verified | Firewalls: "protect every device in scope with a correctly configured firewall". |
| ce-plus | A4.R2 | Verified | Firewalls: change default administrative passwords, or disable remote admin access. |
| ce-plus | A4.R3 | Verified | Firewalls: admin interface not reachable from the internet unless documented need plus MFA or IP allow list. |
| ce-plus | A4.R4 | Verified | Firewalls: block unauthenticated inbound connections by default. |
| ce-plus | A4.R5 | Verified | Firewalls: inbound rules approved and documented by an authorised person, with the business need. |
| ce-plus | A4.R6 | Verified | Firewalls: remove or disable unnecessary rules. |
| ce-plus | A4.R7 | Verified | Firewalls: software firewall on devices used on untrusted networks. |
| ce-plus | A5.R1 | Verified | Secure configuration: remove and disable unnecessary user accounts. |
| ce-plus | A5.R2 | Verified | Secure configuration: change default or guessable passwords. |
| ce-plus | A5.R3 | Verified | Secure configuration: remove or disable unnecessary software. |
| ce-plus | A5.R4 | Verified | Secure configuration: disable auto-run. |
| ce-plus | A5.R5 | Verified | Secure configuration: users authenticated before access to organisational data or services. |
| ce-plus | A5.R6 | Verified | Device unlocking: biometric, password or PIN before access. |
| ce-plus | A5.R7 | Verified | Device unlocking: throttling (10 guesses in 5 minutes) or lock after 10 attempts. |
| ce-plus | A5.R8 | Verified | Device unlocking: PIN or password of at least 6 characters. |
| ce-plus | A6.R1 | Verified | Security update management: licensed and supported; removed when unsupported (or sub-set). |
| ce-plus | A6.R2 | Verified | Security update management: automatic updates enabled where possible. |
| ce-plus | A6.R3 | Verified | Security update management: critical or high-risk (CVSS v3 7+) updates within 14 days. The OS/firmware vs application split into R3 and R4 is the pack's own (the NCSC text covers all software in one bullet). |
| ce-plus | A6.R4 | Verified | As A6.R3, for applications. |
| ce-plus | A7.R1 | Verified | User access control: process to create and approve user accounts. |
| ce-plus | A7.R2 | Verified | User access control: unique credentials before access. |
| ce-plus | A7.R3 | Verified | User access control: remove or disable accounts no longer required (leavers, inactivity). |
| ce-plus | A7.R4 | Verified | User access control: MFA where available; cloud services must always use MFA. |
| ce-plus | A7.R5 | Verified | User access control: separate accounts for administrative activities only. |
| ce-plus | A7.R6 | Verified | User access control: remove or disable special access privileges when no longer required. |
| ce-plus | A7.R7 | Verified | Password-based authentication: brute-force protection (MFA, throttling or lockout). |
| ce-plus | A7.R8 | Verified | Password-based authentication: quality by MFA, 12+ characters, or 8+ with a deny list. |
| ce-plus | A7.R9 | Verified | User access control requirements "include third party accounts", and §D (v). The row is the pack's own split, not a separate NCSC bullet. |
| ce-plus | A7.R10 | Verified | Password-based authentication: process to change passwords promptly on known or suspected compromise. |
| ce-plus | A8.R1 | Verified | Malware protection: a mechanism active on all devices in scope. |
| ce-plus | A8.R2 | Verified | Anti-malware: updated in line with vendor recommendations. |
| ce-plus | A8.R3 | Verified | Anti-malware: prevent malware from running and the execution of malicious code. |
| ce-plus | A8.R4 | Verified | Anti-malware: prevent connections to malicious websites. |
| ce-plus | A8.R5 | Verified | Application allow listing as the alternative option for all in-scope devices. |
| ce-plus | TS.Scope | Verified | Test spec "Before you begin": scope matches the self-assessment, verified by technical means; sub-sets segregated; sample identified ("Sample testing"). The row ID is this pack's own; the spec has no number for this step. |
| ce-plus | TC1 | Verified | Test case 1: Remote vulnerability assessment (sub-test 1.1). |
| ce-plus | TC2 | Verified | Test case 2: Check patching, by authenticated vulnerability scan of devices (sub-test 2.1; critical/high or CVSS v3 7+, fix available more than 14 days). |
| ce-plus | TC3 | Verified | Test case 3: Check malware protection (sub-tests 3.1, 3.1.1 email, 3.1.2 browser, 3.1.3 manual checks, 3.2 certificate-based allow listing). |
| ce-plus | TC4 | Verified | Test case 4: Check multi-factor authentication configuration (4.1; all cloud services, user and admin, untrusted device or incognito session). |
| ce-plus | TC5 | Verified | Test case 5: Check account separation (5.1). |

Findings for the CE pack's owner (no change made here, because CE+ must stay identical to CE): none of the 37 rows is wrong against v3.3. Two rows (A6.R4, A7.R9) are the pack's own splits of a single NCSC sentence, which their `source` text already implies by saying the R-numbering is the order of the NCSC bullets; consider saying "split by this pack" on those two.

## 2026.12 · WP6 roll-up rules (`src/main/report/rollup.js`, spec D2-D4)

The roll-up ports `engine/panels/compliance.js:280-325` rule for rule. These additions can only lower a result (pass → in part, fail or no evidence), never raise one. Each is a switch in `rollup(…, { gates })`, all on in the app. The parity test (`test/parity.test.js`, AC-10) runs every scenario with `recency` off and allows exactly the differences these rules explain; with every switch off the statuses match the vendored engine exactly, except the catalogue corrections above (F4, F6, which change only which checks a row cites).

| Ref | Switch | Rule | Why |
|---|---|---|---|
| D4a | `recency` | A check whose oldest source is over 90 days old, or never produced data, becomes No evidence · STALE (`unread`). 31-90 days scores with AGING. Limits are one global setting (`report/recency.js LIMITS`). | An old inspector proves nothing either way (spec D4). |
| D4b | `recency` | A passing backup check is capped at IN PART, reason "job recency not verified", unless its jobs' last-success dates are present and all within 2 days (then pass), or one is older (then FAIL). | The engine only fails backup jobs whose metric name reads as a failure; a "Success" job last run in 2019 passes. Liongard's docs (read-only lg-readme, 30 Nov 2026) name no last-success field, so no collector supplies the dates in v0.1. |
| R1 | `strictPopulation` | Under a STRICT "all" rule (CE, CE+, PCI, E8 MFA), a check the engine passes while its own population shows a gap (`pop.passing < pop.evaluated`) fails the control. | The engine passes "MFA for all users" at a rounded 98%: 46 of 47 people passes (AC-09). |
| R2 | `zeroPopulation` | A check that passes over 0 evaluated items is No evidence ("0 of 0"), in every framework. | GR-2: 0 of 0 is never a pass (e.g. "Leavers removed" with no disabled accounts at all). |
| R3 | `attestCap` | An attestation expires 12 months after its `at` date (or at its own `until`, if sooner), measured from the report clock; one with no readable `at` has expired. | GR-3, D19. The engine reads only `until`. |
| R3 (FIX-A A5) | `attestCap` | An accepted risk (exception) also ends 12 months after its `at` date, if its `until` is later. The register refuses an `until` more than 12 months ahead. | Review A5: accepted risks had no maximum horizon. |
| R4 (live fix L3) | `coverage` | A check whose population read fewer items than were in scope (`pop.evaluated < pop.inScope`, or the engine's `pop.noData` count) is never a plain pass: PASS becomes IN PART with the reason "not every <device> could be read". FAIL and IN PART keep their status. Under a STRICT rule the capped check stays IN PART (an unread item is unknown, not a failure) unless what was read shows a gap (R1). The report prints the unread count beside every such result. | Owner decision Q5 (1 Dec 2026): a live test run printed host firewall PASS "10 of 10" with 13 managed endpoints in scope. |
| R5 (live should-fix L17) | `patchAge` | A `patch` check that FAILs with no age signal (`pop.pastWindow` absent or 0) is IN PART (`partial`, `patchCap: true`, `was: 'fail'`); every non-pass patch result carries the reason "updates waiting; age and severity unknown". With `pop.pastWindow` > 0 (endpoints with an update older than the window, a future engine field) the FAIL stands. The one rule that moves a FAIL; it never makes a pass and never touches NO EVIDENCE. | Cybersecurity-specialist F4 (1 Dec 2026): the engine has no update age or severity, so the CE 14-day, E8 and PCI one-month windows can't be applied; one optional update waiting failed CE A6.R3 in a live test run. |
| R6 (must-fix M4, 2 Dec 2026) | `estate` | The managed-only device checks (`malware`, `edrAll`, `patch`, `hostFw`, `encrypt`) count managed endpoints only. When the `assets` check has a current result showing endpoints seen with no management, a PASS on one of them is IN PART (`estateCap: { code: 'unmanagedDevices', n, of, text }`, reason "27 of 40 endpoints seen are not managed and were not checked"). Every device check (and `os`) carries `estate = { seen, managed, unmanaged, evaluated, notChecked }`; each control its device checks back carries `estate` too. FAIL and IN PART keep their status; a stale or unread `assets` check caps nothing. | Cybersecurity-specialist M4 (2 Dec 2026): CE A8.R1 printed "13 of 13" PASS beside 27 unmanaged endpoints; the in-scope denominator is every device seen. |

## 2026.12 · Live should-fix (1 Dec 2026, `docs/reviews/2026-12-01-live`, items L13 and L17; frameworks package)

Numbered **C13 to C17** (continuing C8-C12). `scripts/build-packs.js` applies them; CE+ re-copies the CE rows, so the CE ones reach `ce-plus`. Notes: `docs/build/live-should-frameworks.md`.

| Ref | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|
| C13 | ce (and ce-plus) | A4.R1 | `checks` hostFw, boundary → hostFw. The boundary check fails on subscription, HA, health and warranty items, which are MSP upkeep, not a CE firewall requirement (cyber F5). `proposedChecks` gains `boundaryPresent` ("a firewall exists and reports"). | Yes |
| C13 | pci | 1 | `checks` hostFw, boundary → hostFw | Yes |
| C13 | pci | 1.2.1 | `rating` partial → attest, `checks` boundary → none (rule-set configuration standards are the client's to confirm); `ratingWithProposed` partial with `fwInboundDefault` | Yes |
| C14 | cis-ig1 | 12.1 | Still scored by `boundary`; `proposedChecks` fwFirmwareSupport, fwFirmwareCurrent; `gap` says HA and health findings count here until the engine separates firmware from health | No (wording) |
| C14 | ce (and ce-plus), pci | A6.R1, 6.3.3 | Firmware belongs here (not under A4.R1); not scored until the engine reports firmware separately; PCI 6.3.3 `proposedChecks` gains fwFirmwareCurrent | No (wording) |
| C15 | ce (and ce-plus), e8 | A6.R3, E8-PO | `gap`: updates waiting print IN PART ("updates waiting; age and severity unknown") unless Liongard shows an update past the window (roll-up rule R5) | No (wording; R5 changes the status) |
| C16 | cis-ig1 | 1.1 | `rating` partial → attest; the `assets` check stays as supporting evidence (seeing endpoints shows an inventory exists; unmanaged devices are CIS 1.2, already mapped) | Yes |
| C16 | pci | 12.5.1 | `rating` partial → attest; `assets` supporting only | Yes |
| C16 | pci | 12 | `checks` assets, training → training | Yes |
| C17 | ce (and ce-plus) | A8.R1 | New field `context: ["assets"]`: the asset check shown beside the row, never scored; `gap` names it | No |
| C12 | ce, cis-ig1, csf, dora, e8, hipaa, ins, iso, nis2, pci, popia | rows naming Ops Portal pages | "Identity & access", "Customer stack page", "Network & firmware" rewritten at source by the `PLAIN` table (live review L9, pack side); `LINT` now rejects every Ops Portal page name (`OPS_PAGE_NAMES`, the same list as `report/editions.js OPS_PAGES`) | No (wording) |

`test/parity.test.js` allows C13 and C16 rows to change status (they are checked against their own checks in `test/live-should-frameworks.test.js`) and logs R5.

Not done here (needs an engine check, noted for collect-engine): split `boundary` into firmware/support (`fwFirmwareSupport`, `fwFirmwareCurrent`: CIS 12.1, CE A6.R1, PCI 6.3.3) and health (MSP upkeep, no framework result), plus `boundaryPresent` for CE A4.R1 / PCI 1.2.1; a patch age signal (`pop.pastWindow`) so R5 can let a real breach FAIL. Other rows still citing `boundary` (CSF PR.IR-01, DORA Art 9(4)(b), INS-13, ISO 8.20, POPIA 19(2)(b)) and inventory rows citing `assets` (CSF ID.AM-01, DORA Art 8(4), HIPAA 164.310(d)(2)(iii), ISO 5.9, NIS2 21(2)(i)) are unchanged pending the specialist's review.

### Recommender (`recommend.json` 2026.12, L13; owner decision Q6)
- `supersedes`: NIS2 is "Covered by DORA for this entity (NIS2 Art 4)" when DORA is Baseline or Likely required and the client answered Yes to "regulated financial entity". NIS2 then sits under Not applicable with that reason and an `override` line; the MSP can still tick it.
- A second (non-alongside) baseline is Recommended, not Baseline (`secondBaseline` text): a client in Ireland and the UK (IE + GB) gets CE as the lead baseline and CIS as Recommended.
- Every rule has `possibly`: the reason as a conditional ("If the client supplies the US federal government: …"), used under Possibly applies. DORA and NIS2 have `answered`: the reason names the MSP's Yes.
- `alsoRelevant`: "Also relevant, available on request." for a Recommended framework left out with no reason.

## 2026.12 · Framework-native report layout (1 Dec 2026, `docs/research/2026-12-01-sample-reports/SPEC.md`; pack-data package)

Owner decisions Q1-Q4 and Q6-Q8 (1 Dec 2026). Numbered **C18 to C26** (continuing C8-C17). `scripts/build-packs.js` applies them to the 11 generated packs; CE+ re-copies the CE rows, so each CE change reaches `ce-plus`. `gdpr32` and `ce-plus` (pack block and CE+ test rows) are edited by hand. **No change here moves a status** (`affectsStatus: false` on every entry); the only roll-up difference is the insurance row order. Notes: `docs/build/fw-pack-data.md`.

| Ref | Spec | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|---|
| C18 | S2a | every pack (and `ce-plus`, `gdpr32` by hand) | (pack) | `assessor` rewritten to say who carries out a formal assessment (the basis box called it "Who certifies"). Only CE, CE+ and ISO use the word "certification" | No (wording) |
| C19 | S7a | iso | (governance GV-02) | **Decision, no data change.** GV-02 (information security policy) means Annex A **A.5.1** (Policies for information security), not Clause 5.1 (Leadership). The `refs` value stays `"5.1"` because it is the row ID that `edits.js governanceCites` links to; it displays as A.5.1 through the new `report.idPrefix: "A."`. "Clause 6.1.2" (GV-01) stays as written. For the cybersecurity-specialist to confirm | No |
| C20 | S7b | hipaa | (pack) | The empty 164.314 group is removed. 164.314 was not opened in the S26 check (V15 covers 164.308, .310, .312, .316), so no rows were added from an unchecked source (G9) | No |
| C21 | S7c, S26 | ce (and ce-plus) | A6.R3, A6.R4, A7.R4 (`summary`); every row (`source`) | The "(Unverified)" automatic-fail notes now cite the Danzell v16 question set: a No to A6.4 / A6.5 is automatic fail; for A7.R4 "some answers" (A7.15 to A7.17; A7.15 has a different trigger). Every row's source says the question numbers were checked against two CB-hosted copies of IASME's v16 booklet | No (wording) |
| C22 | S7d, Q6 | e8 | (pack) | `banner`: ASD Essentials (October 2026); this report uses the E8 Maturity Model (November 2023); E8 results don't carry over. Banner only, no new pack | No |
| C23 | S7e | ins | (pack) | Rows reordered into the carriers' topic order with 10 topic groups (IT management and third-party access → email → MFA → privileged access → endpoint → remote access → patching → backups → incident response → training). No row content changes; the parity test compares rows by ID | No |
| C24 | S26 | nis2 | every row (`source`) | "Section numbering from secondary sources, Unverified" replaced by the Official Journal citation (V6); (j) cites Annex 11.6 and 11.7 and says the Annex has no section on secured communications | No (wording) |
| C25 | S26 | e8 | E8-PA, E8-PO, E8-MFA, E8-RAP, E8-RB (`summary`); every row (`source`) | ML1 summaries corrected to the model (V10): 48 hours for critical or exploited vulnerabilities, scanning cadences, MFA scope and factor rule, the RAP exception is "explicitly authorised for online services", backups restore to a common point and can't be changed by unprivileged accounts. Sources say "checked", not "from memory, Unverified" | No (wording) |
| C26 | S26 | csf | ID.AM-03, ID.IM-02, PR.AA-05, PR.AT-02 (`name`); GV.OC (`note`) | Names made verbatim to CSWP 29 (V12, V13); the "Unverified verbatim" note now cites CSWP 29 | No (wording) |

### New presentation data (S1, S2b/c, S3, S4, S5, S6, S12, S14; no status effect, so not corrections)
- Every one of the 13 packs has a `report` block (schema `$defs.report`): `view` (CE, CE+, CIS, HIPAA, ins, NIS2, DORA, GDPR 32, POPIA `table`; PCI `grid`; E8 `strategy`; ISO `soa`; CSF `profile`), `rowNoun`, `notOfficial`, `disclaimers`, `lint`, and where they apply `refLabel`, `idPrefix` (ISO `A.`), `vocab` and `superGroups` (PCI's six goals; insurance's four topic clusters).
- `vocab`: assessor-owned (legend only, G6) for CE, CE+ (nearest CB marking), PCI (nearest finding) and E8 (nearest of ASD's seven outcomes); client-owned ("Suggested …" per row) for ISO, CSF, HIPAA and insurance. CIS, NIS2, DORA, GDPR 32 and POPIA have no official status scale, so no `vocab`. G7 holds in every map: NO EVIDENCE, ATTESTED, AWAITING and NOT ASSESSED never map to a passing term; IN PART never maps to a passing term; RISK ACCEPTED maps to a not-met term.
- Row `xref` (S4), only from references `verification.md` marks Confirmed: CE / CE+ Danzell v16 question numbers on 36 of 37 rows (A7.R9 has none: no v16 question is specific to third-party accounts); NIS2 Annex sections of 2024/2690 (10 rows); DORA RTS 2024/1774 articles (18 rows; "see …" where the link is ours; Art 5, 13 and 13(6) have none); GDPR 32 ICO security outcomes (8 rows, all "see …").
- Row `badge` (S4) on all 44 HIPAA rows: R / A from the CFR, **Standard** on the 9 standards (164.308(a)(2), (a)(8), (b)(1); 164.310(b), (c); 164.312(b), (d); 164.316(a), (b)(1)). `ra` is unchanged.
- Row `autoFail` (S12): CE and CE+ A6.R3, A6.R4, A7.R4 (V1, V2; not A6.R1).
- Row `prep` (S14): CE+ TS.Scope and TC1 to TC5, paraphrased from the CE+ Test Specification v3.2 (V4). The rows stay `not_assessed`; the loader refuses `prep` on any other rating.

### S26 verification ticks (sources opened by the cybersecurity-specialist, `verification.md` §0)
- [x] **CE / CE+ question numbers**: IASME Danzell v16 booklet, two CB-hosted copies (V1 ergos.uk, V2 ukcybersecurity.co.uk), with IASME's page confirming Danzell is current (V3). IASME's own PDF refused the download; the owner can close that by adding it to the repo by hand.
- [x] **CE+ preparation items**: NCSC CE+ Test Specification v3.2 (V4).
- [x] **NIS2 Annex numbering**: Implementing Regulation (EU) 2024/2690 on EUR-Lex (V6).
- [x] **E8 assessment guide and model**: ASD assessment process guide (V9), maturity model ML1 (V10), transition guide for the banner (V11).
- [x] **CSF wording**: NIST CSF 2.0 Reference Tool export (V12) checked against CSWP 29 (V13).
- [x] DORA RTS 2024/1774 (V7, V8), ICO security outcomes (V14), HIPAA R/A labels (V15): used for `xref` and `badge` only; the DORA third-party source citation and the GDPR/HIPAA row text are out of this round's S26 scope.
- [ ] PCI SAQ lists, Prioritized Approach v4.0.1, PCI trademark guidance, CIS mark list (®) and CIS licence wording: not opened, so nothing here relies on them (no ®, no CC BY-NC-ND line, no milestones).

## 2026.12 · Must-fix, engine-truth (2 Dec 2026, `docs/reviews/2026-12-02-report-review/cybersecurity-specialist.md` §4)

Refs are the review's own item numbers (**M1**, **M2**, **M3**, **M6**, **M8**). `scripts/build-packs.js` applies them to the generated packs (CE+ re-copies the CE rows); `gdpr32` is edited by hand. Roll-up rule R6 (M4) is in the roll-up table above. Notes: `docs/build/mf-engine-truth.md`.

| Ref | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|
| M1 | dora | Art 8(7) | `rating` partial → attest; `os` kept as supporting input (never scored on an attest row); `tested`/`gap` say the out-of-support list is input to the yearly legacy-system risk assessment, which the entity confirms. Never FAIL from `os` | Yes |
| M2 | dora | Art 8(4) | `rating` partial → attest; `assets` supporting only (the PCI 12.5.1 / CIS 1.1 pattern, C16); `proposedChecks` assetInventory, `ratingWithProposed` partial. A device Liongard found is identified; "not managed" is not "not inventoried" | Yes |
| M3 | pci | 12.3.4 | `rating` partial → attest; `os` supporting input; the 12-monthly technology review is an attestation | Yes |
| M8 | dora | Art 15 | **Row removed** (correction `fields: ["removed"]`). Art 15 mandates the RTS and places no obligation on the entity; the RTS 2024/1774 articles stay on Arts 6-14 as the reference line (`xref`). DORA has 20 rows | Yes (one NOT ASSESSED row fewer) |
| M6 | ce (and ce-plus), cis-ig1, csf, dora, e8, gdpr32, hipaa, ins, iso, nis2, pci, popia | every row an `mfa` or `privMfa` check backs (18 rows, plus CE+ A7.R4 by copy) | New row field `caveats` = "MFA is read as registration reported by each source, not enforcement: Conditional Access and security defaults are not read."; the same sentence appended to `gap` where the gap didn't already say "registration, not enforcement" | No (wording) |

### Recommender (`recommend.json`, M10)
- The DORA rule carries `leads: true` (schema `recommend.rules[].leads`): for a regulated EU financial entity, DORA is the binding regime and should lead the report. `report/recommend.js` does not read the field yet (request in the notes); until it does, the region baseline (CE for a UK + IE client) still leads.


## 2026.12 · Re-check, data-fixes (2 Dec 2026, `docs/reviews/2026-12-02-report-review/*-recheck.md`)

| Ref | Pack | Control | Change | Changes a status? |
|---|---|---|---|---|
| C27 | pci | (pack) | Scope note: "with the sub-requirements Liongard tests part of" (was an over-claim of coverage) | No |
| C27 | nis2, csf | (pack) | Scope line: Liongard "tests part of" the technical measures / outcomes | No |
| C27 | popia | 19(3) | Gap: "then shows which parts of it Liongard tests" | No |
| N1 | ce (and ce-plus by copy) | A4.R2, A7.R9, A8.R2, A8.R5 | New row field `outside` (type, owner, evidence): A4.R2 owner MSP; the other three a client statement | No |
| N1 | pci | 9, 11 | `outside`: Req 9 physical, client; Req 11 assessor test, third party ("ASV or penetration tester"), evidence the ASV scan and pen-test reports (M7) | No |
| N1 | popia | s20, 21(2) | `outside`: owner MSP (the operator) | No |
| — | ce-plus | TS.* test cases (hand-written) | `tested` starts "Not tested by Liongard: the Certification Body tests this." (was "Not assessed: performed by …") | No |

## 2026.12 · v0.2 content: `cmmc-l1` and `soc2` (4 Dec 2026)

Owner request: build CMMC Level 1 and SOC 2 readiness. The packs are hand-written content, like `gdpr32`: `scripts/new-packs-cmmc-soc2.js` writes them, and `build-packs.js` doesn't touch them. Rows cite common controls (`lccs`) only. `recommend.json`: both frameworks now point at their packs (the `v0.2` placeholders are gone); the rules were already there (`usFederalSupplier` → CMMC L1 required; SOC 2 certification → SOC 2 recommended). `validate.js` allows `www.aicpa-cima.com` as a source host.

### Sources read (4 Dec 2026)
- FAR 52.204-21(b)(1)(i)-(xv), clause dated Nov 2021: exact wording, from the eCFR (current to 2 Dec 2026; the web page refuses automated reads, so the eCFR versioner API was used).
- 32 CFR Part 170 (CMMC Program, 89 FR 83092, effective 16 Dec 2024): 170.14(c) identifier format and Level 1 scope; 170.15 Level 1 self-assessment (all requirements MET, annual, affirmation in SPRS; no POA&M, also 170.21(a)(1)); 170.15(c)(1)(ii) Table 2, the identifiers and NIST SP 800-171 r2 mapping. DFARS acquisition rule effective 10 Nov 2025 (90 FR 43560), so Phase 1 started then (**Inferred** from 170.3(e)(1)).
- **Not read:** the DoD CIO Level 1 Assessment Guide (dodcio.defense.gov refuses automated reads). Its short practice titles aren't used; the row names are this pack's plain wording of the FAR text.
- AICPA 2017 Trust Services Criteria with revised points of focus (2022): the AICPA PDF needs a login, so the 33 Common Criteria IDs and topics were checked against secondary listings and against EY's note that the 2022 revision did not change the criteria. Criterion names are **paraphrased** (the AICPA text is licensed). The AICPA published exposure drafts of proposed 2027 criteria on 16 Nov 2026; the pack banner says so.

### Row-by-row source check
**Verified** = the requirement exists with this ID and the row matches its substance. For SOC 2 that means the ID and topic match two independent listings of the AICPA criteria (the primary text could not be opened); no SOC 2 row quotes the AICPA wording.

#### cmmc-l1 (15 rows: 0 full, 8 partial, 2 attest, 5 not assessed)
| Pack | Row | Check | Note |
|---|---|---|---|
| cmmc-l1 | AC.L1-b.1.i | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.1.1 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-ID-06, LCC-ID-07, LCC-EP-01). |
| cmmc-l1 | AC.L1-b.1.ii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.1.2 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-ID-04). |
| cmmc-l1 | AC.L1-b.1.iii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.1.20 confirmed in 32 CFR 170.15 Table 2. `not_assessed`. |
| cmmc-l1 | AC.L1-b.1.iv | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.1.22 confirmed in 32 CFR 170.15 Table 2. `not_assessed`. |
| cmmc-l1 | IA.L1-b.1.v | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.5.1 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-EP-01). |
| cmmc-l1 | IA.L1-b.1.vi | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.5.2 confirmed in 32 CFR 170.15 Table 2. `not_assessed`. MFA results deliberately not mapped: Level 1 does not require MFA. |
| cmmc-l1 | MP.L1-b.1.vii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.8.3 confirmed in 32 CFR 170.15 Table 2. `not_assessed`. |
| cmmc-l1 | PE.L1-b.1.viii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.10.1 confirmed in 32 CFR 170.15 Table 2. `attest` (LCC-GV-09). |
| cmmc-l1 | PE.L1-b.1.ix | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.10.3, 3.10.4, 3.10.5 confirmed in 32 CFR 170.15 Table 2. `attest` (LCC-GV-09). One FAR requirement, three NIST requirements (3.10.3, 3.10.4, 3.10.5). |
| cmmc-l1 | SC.L1-b.1.x | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.13.1 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-NW-01). |
| cmmc-l1 | SC.L1-b.1.xi | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.13.5 confirmed in 32 CFR 170.15 Table 2. `not_assessed`. |
| cmmc-l1 | SI.L1-b.1.xii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.14.1 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-EP-05, LCC-EP-04). |
| cmmc-l1 | SI.L1-b.1.xiii | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.14.2 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-EP-02). |
| cmmc-l1 | SI.L1-b.1.xiv | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.14.4 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-EP-02). |
| cmmc-l1 | SI.L1-b.1.xv | Verified | FAR (b)(1) wording and NIST SP 800-171 r2 3.14.5 confirmed in 32 CFR 170.15 Table 2. `partial` (LCC-EP-02). |

#### soc2 (33 rows: 0 full, 10 partial, 18 attest, 5 not assessed)
| Pack | Row | Check | Note |
|---|---|---|---|
| soc2 | CC1.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-02). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC1.2 | Verified | ID and topic match the secondary listings; name paraphrased. `not_assessed`. The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC1.3 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-06). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC1.4 | Verified | ID and topic match the secondary listings; name paraphrased. `not_assessed`. The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC1.5 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-06). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC2.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-07, LCC-GV-11). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC2.2 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-PE-01). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC2.3 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-12). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC3.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-01). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC3.2 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-01). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC3.3 | Verified | ID and topic match the secondary listings; name paraphrased. `not_assessed`. The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC3.4 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-10). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC4.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-08). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC4.2 | Verified | ID and topic match the secondary listings; name paraphrased. `not_assessed`. The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC5.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-02). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC5.2 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-02). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC5.3 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-02). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.1 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-EP-01, LCC-ID-02, LCC-EP-07). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.2 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-ID-07, LCC-ID-06). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.3 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-ID-04). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.4 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-09). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.5 | Verified | ID and topic match the secondary listings; name paraphrased. `not_assessed`. The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.6 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-NW-01, LCC-ID-01, LCC-EM-01). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.7 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-EP-07). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC6.8 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-EP-02). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC7.1 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-EP-05, LCC-EP-04). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC7.2 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-EP-03). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC7.3 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-03). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC7.4 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-03). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC7.5 | Verified | ID and topic match the secondary listings; name paraphrased. `partial` (LCC-BK-01). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC8.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-10). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC9.1 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-01, LCC-GV-04). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |
| soc2 | CC9.2 | Verified | ID and topic match the secondary listings; name paraphrased. `attest` (LCC-GV-05). The LCC choice is this pack's mapping (**Inferred**); the criteria list no controls. |

### Review corrections (4 Dec 2026, `docs/reviews/2026-12-04-cmmc-soc2`, cybersecurity-specialist: 4 Must, 18 Should)
Applied in `scripts/new-packs-cmmc-soc2.js` and recorded in each pack's `corrections`. Ratings that changed, so the source-check lines above read as before for these rows:
- **cmmc-l1 SI.L1-b.1.xiv:** `partial` (EP-02) → `not_assessed`. The malware check reads presence and on/off, never signature currency (F3).
- **cmmc-l1 IA.L1-b.1.v:** `partial` (EP-01) → `not_assessed`. A device a discovery tool lists is identified, so EP-01 can't fail 3.5.1 (F4).
- **soc2 CC1.1:** `attest` (GV-02) → `not_assessed`. A security policy isn't a code of conduct (F16).
- **soc2 CC3.4:** GV-10 → GV-01 (significant-change assessment belongs to risk assessment) (F17). GV-10 now cross-walks CC8.1 only.
- **soc2 CC6.6:** EM-01 (DMARC) removed (F19).

Other changes:
- **Outside blocks:** every `not_assessed` row now has an `outside` block saying who closes it and with what. Without one, rows such as board oversight and media destruction printed "an export or screenshot from the tool, the IT provider" (F2).
- **IN PART terms:** neither pack prints NOT MET or "Gap to close" when Liongard found nothing wrong but tests only part (F1). The engine split between "a check found a gap" and "partial coverage" is still open, and affects PCI too.
- **CMMC wording:** Specialized Assets and FCI scope (F6); final-not-draft and six-year retention (F9); risk, attested and notes per 32 CFR 170.24(b) (F7, F8); 3.1.2 wording (F12); 3.14.5 wording (F5); "result", not "score" (F23); 170.14(c)(2) citation (F24); more lint phrases.
- **Boundary rows** (SC.L1-b.1.x, CC6.6): the check covers switches, access points and network monitors as well as firewalls (F11). The engine change to firewall roles only, and to counting bad rows, is still open.
- **SOC 2 banner:** corrected to the AICPA's announcement of 28 Oct 2026, comments to 15 Jan 2027, application to engagements beginning on or after 31 Dec 2027; it also prints under the framework on the results page (`report.bannerInResults`, new schema flag). `reviewBy` is now 2027-02-01 (F14).
- **SOC 2 wording:** Type 1 disclaimer (F15); BitLocker-alert wording on CC6.1 and CC6.7 (F18); CC7.5 gap (F20); CC6.5 name (F21); CC3.1, CC6.4 and lead wording (F28, F29, F30); risk term (F31); lint phrases and the "SOC 2 report" option label (F32).
- **Recommender:** a new question, "Holds or bids for DoD contracts that involve Federal Contract Information (FCI)" (`dodSupplierFci`), makes CMMC L1 required. A plain US federal supplier now gets CMMC L1 as recommended (F10), and "No" to federal supply answers the DoD question too.
- **Coverage tile:** now reads "need evidence from another source", in all nine languages. There is no assessor at Level 1, and a CPA never supplies evidence (F13).
- **SOC 2 source trail (F34):** the secondary listings used are opensecurityarchitecture.org (source check, 4 Dec 2026) and cyberday.ai and watchdogsecurity.io (review, 4 Dec 2026). The AICPA PDF still needs a login.
- **Left:** the engine split for IN PART (F1, also PCI) and the firewall-only boundary check (F11), for the architect. The evidence-date mismatch on the cover (F22). Recheck FAR 52.204-21 when the Revolutionary FAR Overhaul Part 4/52 rule is final (F27). GV-11 on AC.L1-b.1.i is there for the scope statement, not as evidence for 3.1.1 (F26). Not applied (Nice to have): CC7.1 + EP-01 (F33), a "Not applicable" answer for statements (F35).
