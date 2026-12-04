#!/usr/bin/env node
// Build the 11 legacy framework packs (D6) from the vendored Ops Portal catalogues.
//   src/main/engine/frameworks/<file>.json  →  src/main/packs/<id>/pack.json + controls.json
// The vendored files are never edited (D1). The 30 Oct catalogue corrections F2-F7 are applied here, in data, where
// Ops Portal 0.7.0 doesn't already have them, and every one is recorded in the pack's `corrections` list and in
// src/main/packs/CHANGELOG.md, so the parity test (WP6) knows which differences from the vendored engine are deliberate.
//
// Output is deterministic (no clock, sorted keys where order doesn't matter), so `--check` can prove the committed
// packs match what this script would build.
//
// Usage: node scripts/build-packs.js            write the packs
//        node scripts/build-packs.js --check    exit 1 if any committed pack differs from a fresh build
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
// The 0.7.1 catalogues the corrections were written against (scripts/pack-baseline/README.md). The live engine
// (src/main/engine) carries the corrections already since Ops Portal 0.8.0.
const ENGINE = path.join(ROOT, 'scripts/pack-baseline/engine-0.7.1');
const PACKS = path.join(ROOT, 'src/main/packs');
const COMPLIANCE = require(path.join(ENGINE, 'panels/compliance.js'));

// Pack content version and review date. Every pack is reviewed six months after release (spec, "What ships when").
const PACK_VERSION = '2026.12';
const REVIEW_BY = '2027-06-01';

// Pack id → vendored file and engine key (the key the vendored compute() uses, so WP6 can compare like for like).
// STRICT: checks where the framework says "all", so MFA on only some accounts fails (copied from compliance.js:57,
// which the vendored module doesn't export).
// regions / verticals: descriptive tags for the framework card; the recommender's rules live in recommend.json.
const ALL_VERTICALS = ['any'];
const LEGACY = [
  { id: 'ce', file: 'ce', key: 'CE', strict: ['mfa', 'privMfa'], edition: 'v3.3 (Danzell)', effective: '2026-04', regions: ['UK'], verticals: ALL_VERTICALS },
  { id: 'cis-ig1', file: 'cis-ig1', key: 'CIS', edition: 'v8.1, Implementation Group 1', effective: '2024-06', regions: ['UK', 'EU', 'US', 'AU', 'ZA', 'Other'], verticals: ALL_VERTICALS },
  { id: 'pci', file: 'pci', key: 'PCI', strict: ['mfa', 'privMfa'], edition: 'v4.0.1', effective: '2024-06', regions: ['UK', 'EU', 'US', 'AU', 'ZA', 'Other'], verticals: ['retail', 'any'] },
  { id: 'hipaa', file: 'hipaa', key: 'HIPAA', edition: '45 CFR Part 164 Subpart C (Security Rule as in force)', effective: '2013-03-26', regions: ['US'], verticals: ['healthcare'],
    banner: 'Security Rule NPRM not final: the 2025 proposed amendments are not in force, and this pack does not score them.' },
  { id: 'nis2', file: 'nis2', key: 'NIS2', edition: 'Directive (EU) 2022/2555, Article 21', effective: '2024-10-18', regions: ['EU'], verticals: ['healthcare', 'finance', 'publicSector', 'criticalInfra', 'defence'] },
  { id: 'dora', file: 'dora', key: 'DORA', edition: 'Regulation (EU) 2022/2554', effective: '2025-01-17', regions: ['EU'], verticals: ['finance'] },
  { id: 'csf', file: 'csf', key: 'CSF', edition: '2.0', effective: '2024-02-26', regions: ['US', 'Other'], verticals: ALL_VERTICALS },
  { id: 'iso', file: 'iso', key: 'ISO', edition: 'ISO/IEC 27001:2022 Annex A', effective: '2022-10-25', regions: ['UK', 'EU', 'US', 'AU', 'ZA', 'Other'], verticals: ALL_VERTICALS },
  { id: 'e8', file: 'e8', key: 'E8', strict: ['mfa', 'privMfa'], edition: 'Maturity Model, Maturity Level One', effective: '2023-11', regions: ['AU'], verticals: ALL_VERTICALS },
  { id: 'popia', file: 'popia', key: 'POPIA', edition: 'Act 4 of 2013, with the Regulations 2018', effective: '2021-07-01', regions: ['ZA'], verticals: ALL_VERTICALS },
  { id: 'ins', file: 'ins', key: 'INS', edition: 'Liongard insurer question set', effective: '2026-10', regions: ['UK', 'EU', 'US', 'AU', 'ZA', 'Other'], verticals: ALL_VERTICALS },
];

// Framework-specific scope line for packs whose vendored entry has no `extra` (the basis template adds the
// common "not a certification" wording). HIPAA's is the specialist's §6 line.
const SCOPE = {
  HIPAA: 'Assessed against the Security Rule as in force. The 2025 proposed amendments are not final. Liongard can’t tell which systems hold electronic protected health information; the client declares that.',
  NIS2: 'Whether the client is an essential or important entity is set by the member state’s transposition; the client confirms it. Liongard tests part of the technical measures only.',
  DORA: 'Applies to EU financial entities; the client confirms it is in scope. The detailed requirements are in Commission Delegated Regulation (EU) 2024/1774.',
  CIS: 'Liongard can’t tell which systems are in scope; the client declares that.',
  CSF: 'CSF 2.0 is an outcomes framework, not a certification. Liongard tests part of the technical outcomes, on the systems that report to it.',
  ISO: 'Liongard can’t tell which systems are inside the ISMS scope; the client declares that. Clauses 4-10 (the management system) are not in this pack.',
  E8: 'Assessed at Maturity Level One only. Liongard can’t see most of the Essential Eight strategies directly; those are answered as statements.',
  INS: 'Insurers word their questions differently; confirm each answer against the insurer’s own proposal form.',
};

// ---------- 30 Oct 2026 catalogue corrections (cybersecurity-specialist review, docs/reviews/2026-10-30 in the
// Ops Portal). F2 and F3 are already in 0.7.0; build() asserts they still hold. F4-F7 are applied here. ----------
const ASSETS_TESTED = 'Endpoints seen by discovery tools that have no RMM, EDR or Liongard agent.';
const ALREADY = [
  { ref: 'F2', pack: 'ce', control: 'A4.R7', holds: c => c.rating === 'partial', what: 'A4.R7 rated partial, not full' },
  { ref: 'F3', pack: 'popia', control: '19(2)(c)', holds: c => c.rating === 'attest' && !c.checks.includes('evidence'), what: '19(2)(c) attest, no evidence-freshness check' },
];
const CORRECTIONS = [
  { ref: 'F4', pack: 'popia', control: '19(2)(a)', affectsStatus: true,
    why: 'An identification control was mapped to finding checks, so finding a risk failed the identification control. Now unmanaged-device discovery only.',
    set: { checks: ['assets'],
      tested: ASSETS_TESTED,
      gap: 'Shows whether Liongard’s discovery finds devices outside management; it does not test the client’s risk identification. Unsupported operating systems, missing updates and spoofable domains are missing safeguards and are evidenced under 19(2)(b), not here. People, process, supplier and physical risks, and the risk assessment itself, are the client’s. Liongard sees systems, not personal information: the client scopes which systems hold it.' } },
  { ref: 'F4', pack: 'csf', control: 'ID.RA-01', affectsStatus: true,
    why: 'An identification subcategory was mapped to finding checks (os, patch). Now unmanaged-device discovery only.',
    set: { checks: ['assets'],
      tested: ASSETS_TESTED,
      gap: 'Shows unmanaged devices Liongard’s discovery finds; it does not identify, validate or record vulnerabilities (no CVE scanning). Unsupported operating systems and missing updates are evidenced under ID.AM-08 and PR.PS-02.' } },
  { ref: 'F6', pack: 'nis2', control: '21(2)(e)', affectsStatus: true,
    why: 'Host firewall, boundary firewall and malware protection are protective safeguards, not acquisition, development and maintenance. Now os and patch only.',
    set: { checks: ['os', 'patch'],
      tested: 'Every endpoint seen (managed and unmanaged) whose operating system is past its vendor end-of-support date. Agent-reporting Windows endpoints with any update waiting in Windows Update (AvailableUpdates). No severity, no age, no third-party applications, no firmware.',
      gap: 'Patching has no age or severity; no CVE scanning and no vulnerability disclosure process. Firewalls and malware protection are not evidenced under this measure (30 Oct review F6).' } },
  { ref: 'F7', pack: 'dora', control: 'Art 15', affectsStatus: false,
    why: 'Article 15 is the mandate for the RTS, not an obligation on the financial entity. Renamed; still not assessed.',
    set: { name: 'RTS on ICT risk management (Delegated Regulation (EU) 2024/1774)' } },
  { ref: 'F5', pack: 'pci', control: null, affectsStatus: false,
    why: 'PCI mixes the 12 principal requirements with selected sub-requirements, so "N of 32 requirements" read as a share of all of PCI DSS.',
    pack_set: { unit: 'requirements and selected sub-requirements',
      lead: 'Coverage is over the 12 principal requirements and the sub-requirements Liongard can test, not every PCI DSS requirement.' } },

  // ---------- v0.1 product review corrections (docs/reviews/2026-11-30-v0.1, FIX-A items A3 and A10). Numbered C8-C12,
  // not F8-F11 as the PM wrote, because F8 and F9 already name two 30 Oct items in CHANGELOG.md ("Not applied"). ----------
  // A3: the malware check only sees managed Windows endpoints, and the dmarc check doesn't test DKIM, so a PASS on these
  // rows over-claimed (CE A8.R1 printed PASS on 11 of 11 managed endpoints with 28 of 39 seen endpoints unmanaged).
  { ref: 'C8', pack: 'ce', control: 'A8.R1', affectsStatus: true,
    why: 'The malware check tests managed Windows endpoints only, so it can\'t show protection on "every in-scope device": full → partial.',
    set: { rating: 'partial',
      gap: 'Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested. EDR is not required by Cyber Essentials and is not counted here.' } },
  { ref: 'C9', pack: 'cis-ig1', control: '10.1', affectsStatus: true,
    why: 'The malware check tests managed Windows endpoints only: full → partial.',
    set: { rating: 'partial', gap: 'Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested.' } },
  { ref: 'C10', pack: 'ins', control: 'INS-05', affectsStatus: true,
    why: 'The malware check tests managed Windows endpoints only, so it can\'t show "every endpoint": full → partial.',
    set: { rating: 'partial', gap: 'Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested.' } },
  { ref: 'C11', pack: 'ins', control: 'INS-09', affectsStatus: true,
    why: 'The question names SPF, DKIM and DMARC; the dmarc check tests SPF and DMARC only: full → partial.',
    set: { rating: 'partial', gap: 'DKIM not tested. Only domains with an Internet Domain/DNS inspector are checked.' } },
  // A10: rows whose text was a developer's note, rewritten in plain assessor language (no status change).
  { ref: 'C12', pack: 'ce', control: 'A7.R4', affectsStatus: false,
    why: 'Plain assessor language: the 98% pass threshold text described the engine, not this report, which fails the requirement on any account without MFA.',
    set: {
      tested: 'Enabled people and admin accounts, and whether each has MFA reported in every system it exists in. MFA here is registration as reported by the source (for Microsoft 365, isMFARegistered, which needs Entra ID P1 and stays "Enabled" after MFA is switched off). Cyber Essentials says MFA must always be used, so any account without MFA fails this requirement.',
      gap: 'Registration, not enforcement: Conditional Access and security defaults are not read. Microsoft 365 per-user MFA needs Entra ID P1. Cloud services without a Liongard inspector are not seen.' } },
  { ref: 'C12', pack: 'ce', control: 'A7.R9', affectsStatus: false,
    why: 'Plain assessor language: the text cited source files.',
    set: { tested: 'Nothing scored.',
      gap: 'Not tested: this report does not separate third-party (for example MSP support) accounts from the client\'s own. The client confirms how third-party accounts are controlled.' } },
  { ref: 'C12', pack: 'ce', control: 'A8.R2', affectsStatus: false,
    why: 'Plain assessor language: the text cited source files and raw field names.',
    set: { gap: 'Not tested: anti-malware signature age and update status are collected for some products but not scored in this report. The client confirms updates follow the vendor\'s recommendations.' } },
  { ref: 'C12', pack: 'ce', control: 'A8.R5', affectsStatus: false,
    why: 'Plain assessor language: the text cited a skill file and raw field names.',
    set: { gap: 'Only needed for devices that rely on application allow listing instead of anti-malware. Not tested in this report; where an allow-listing product is deployed, the client confirms it is enforced.' } },

  // ---------- Live should-fix L17 (docs/reviews/2026-12-01-live, product-manager L17; cybersecurity-specialist F3-F6).
  // C13-C17. Patch age (F4) is a roll-up rule (R5, src/main/report/rollup.js); the texts here say what it prints. ----------
  // F5: the boundary check fails on support/security subscription, HA, health and warranty items (MSP housekeeping, not a
  // client control), so it no longer scores CE A4.R1, PCI 1 or PCI 1.2.1. Firmware (CIS 12.1, CE A6.R1, PCI 6.3.3) waits
  // on a separate engine check (proposed `fwFirmwareSupport` / `fwFirmwareCurrent`, collect-engine).
  { ref: 'C13', pack: 'ce', control: 'A4.R1', affectsStatus: true,
    why: 'The boundary check fails on licence, HA, health and warranty items, none of which is a Cyber Essentials firewall requirement (live review L17, F5). Now host firewall only; boundary firewalls wait for a check that a firewall exists and reports.',
    set: { checks: ['hostFw'],
      tested: 'Windows Firewall on for the domain, private and public profiles on agent-reporting Windows endpoints. Boundary firewall support, subscription, HA, health and warranty findings are not scored here: they are upkeep for the IT provider, not a firewall requirement.',
      gap: 'Tests that a host firewall is on, not that it is "correctly configured". Boundary firewalls are not scored here: Liongard does not yet separate "a firewall exists and reports" from its licence, HA and warranty status. Firewall rules and admin exposure are not read. macOS, Linux and mobile firewalls are not read by Liongard; cloud data-flow policies (Azure NSG, AWS security groups) are not read.',
      proposedChecks: ['macFw', 'cloudNsg', 'boundaryPresent'] } },
  { ref: 'C13', pack: 'pci', control: '1', affectsStatus: true,
    why: 'Requirement 1 rolls up 1.2.1 and 1.5.1; the boundary check (licence, HA, health, warranty) no longer scores it (live review L17, F5). Now host firewall only.',
    set: { checks: ['hostFw'],
      tested: 'Roll-up of 1.5.1 (host firewalls on agent-reporting Windows endpoints). 1.2.1 is answered by the client. Boundary firewall support, subscription, HA, health and warranty findings are not scored here.',
      gap: 'Rule-set review, CDE segmentation and inbound/outbound restriction are not tested. Liongard does not know which systems are in the cardholder data environment (CDE); results cover every system Liongard sees, which the QSA must reconcile to the CDE.' } },
  { ref: 'C13', pack: 'pci', control: '1.2.1', affectsStatus: true,
    why: '1.2.1 is about configuration standards for network security control rule sets; the boundary check reads support, licence, HA, health and warranty, none of which bears on it (live review L17, F5). Now answered by the client.',
    set: { rating: 'attest', checks: [],
      tested: 'Nothing scored. Liongard does not read firewall rule sets or configuration standards.',
      gap: 'The client confirms that configuration standards for network security control rule sets are defined, implemented and maintained. Boundary firewall support, licence, HA, health and warranty findings do not bear on this requirement and are not counted here. Liongard does not know which systems are in the cardholder data environment (CDE).',
      proposedChecks: ['fwInboundDefault'], ratingWithProposed: 'partial' } },
  { ref: 'C14', pack: 'cis-ig1', control: '12.1', affectsStatus: false,
    why: 'Firmware is this safeguard\'s subject (live review L17, F5): the proposed firmware checks are recorded here, and the gap says the boundary check still counts HA and health items until the engine separates them.',
    set: { proposedChecks: ['fwFirmwareSupport', 'fwFirmwareCurrent'],
      gap: 'Firmware version currency (installed against available) is not tested; switches and access points are not in the check. Until Liongard separates firmware and support status from health findings, HA and health errors on a firewall also count here.' } },
  { ref: 'C14', pack: 'ce', control: 'A6.R1', affectsStatus: false,
    why: 'Unsupported firewall and router firmware belongs here, not under A4.R1 (live review L17, F5). Not scored until the engine has a firmware check (proposed fwFirmwareSupport).',
    set: { gap: 'Operating systems only. Firewall and router firmware support status belongs here but is not scored until Liongard reports it separately from the firewall\'s licence and health; applications and browsers are not tested; licensing is not tested.' } },
  { ref: 'C14', pack: 'pci', control: '6.3.3', affectsStatus: false,
    why: 'Unsupported firewall firmware belongs here (live review L17, F5); patch results without age or severity print IN PART (R5, F4).',
    set: { proposedChecks: ['critPatch14d', 'fwFirmwareCurrent'],
      gap: 'No criticality or age, so the one-month rule cannot be applied: updates waiting print IN PART ("updates waiting; age and severity unknown"), not FAIL, unless Liongard shows an update past the window. Windows OS only; firewall firmware is not scored until Liongard reports it separately. Liongard does not know which systems are in the cardholder data environment (CDE); results cover every system Liongard sees, which the QSA must reconcile to the CDE.' } },
  // F4: what the patch cap (R5) prints, in the rows the live review named.
  { ref: 'C15', pack: 'ce', control: 'A6.R3', affectsStatus: false,
    why: 'Wording: a patch result with no age or severity prints IN PART (roll-up rule R5, live review L17, F4).',
    set: { gap: 'No severity and no age, so the 14-day rule cannot be applied: updates waiting print IN PART ("updates waiting; age and severity unknown"), not FAIL, unless Liongard shows an update past the 14 days. Firewall and router firmware are not tested. Windows only.' } },
  { ref: 'C15', pack: 'e8', control: 'E8-PO', affectsStatus: false,
    why: 'Wording: a patch result with no age or severity prints IN PART (roll-up rule R5, live review L17, F4).',
    set: { gap: 'Patch age is not measured, so the 2-week / one-month windows cannot be applied: updates waiting print IN PART ("updates waiting; age and severity unknown"), not FAIL, unless Liongard shows an update past the window. Network device firmware not tested; vulnerability scanning not evidenced.' } },
  // F6: seeing endpoints shows an inventory exists; unmanaged devices are an unauthorised-asset problem (CIS 1.2, already
  // mapped). The inventory rows become client-confirmed, with the asset check as supporting evidence.
  { ref: 'C16', pack: 'cis-ig1', control: '1.1', affectsStatus: true,
    why: 'Unmanaged devices are an unauthorised-asset finding (1.2), not proof the inventory is missing (live review L17, F6). The asset check stays as supporting evidence; the client confirms the inventory.',
    set: { rating: 'attest', ratingWithProposed: 'partial',
      tested: 'Supporting only: the endpoints Liongard sees (managed and unmanaged), which shows an inventory source exists. Its completeness and review are not tested, so the client confirms them.',
      gap: 'Unmanaged devices are scored under 1.2 (unauthorised assets), not here. Liongard\'s Asset Inventory (endpoint, RMM and discovery sources together) is an inventory, but its completeness and review are not tested.' } },
  { ref: 'C16', pack: 'pci', control: '12.5.1', affectsStatus: true,
    why: 'Unmanaged devices are not proof that the inventory of in-scope components is missing (live review L17, F6). The asset check stays as supporting evidence; the client confirms the inventory.',
    set: { rating: 'attest', ratingWithProposed: 'partial',
      tested: 'Supporting only: the endpoints Liongard sees (managed and unmanaged), which shows an inventory source exists. Which components are in PCI scope, and whether the inventory is kept current, are not tested.',
      gap: 'The client confirms the inventory of system components in PCI DSS scope. Unmanaged devices Liongard sees are listed as supporting evidence, not scored here.' } },
  { ref: 'C16', pack: 'pci', control: '12', affectsStatus: true,
    why: 'Requirement 12 (policies and programs) no longer fails on unmanaged devices (live review L17, F6): 12.5.1 is answered by the client. Now training only.',
    set: { checks: ['training'],
      tested: 'Roll-up of 12.6.3; 12.5.1 is answered by the client and the rest are governance questions.' } },
  // F3: CE A8 shows how much of the estate the malware result covers (context, never scored).
  { ref: 'C17', pack: 'ce', control: 'A8.R1', affectsStatus: false,
    why: 'Context: the asset check (endpoints seen with no management) is shown beside A8.R1 and never scored there (live review L17, F3).',
    set: { context: ['assets'],
      gap: 'Managed Windows endpoints only; macOS, Linux, mobile and unmanaged devices not tested. The endpoints seen with no management (the asset check, shown beside this requirement as context) have no malware evidence here. EDR is not required by Cyber Essentials and is not counted here.' } },
];

// ---------- Framework-native report layout (docs/research/2026-12-01-sample-reports/SPEC.md S2, S4, S5, S6, S7, S12,
// S26; owner decisions Q1-Q4, Q6-Q8 of 1 Dec 2026). Numbered C18 to C26, continuing C8-C17. Every reference added here
// is marked Confirmed in docs/research/2026-12-01-sample-reports/verification.md (G9); none changes a status. ----------
const CHECKED = '1 Dec 2026';

// S2a: who carries out a formal assessment, written truthfully per framework ("Who certifies" was false for most).
// Only CE, CE+ and ISO have a certification, so only they use the word.
const ASSESSOR = {
  CE: 'an IASME-licensed Certification Body',
  CIS: 'no formal scheme exists for the Controls; the organisation itself or an independent assessor',
  PCI: 'a QSA or ISA, or the entity’s own SAQ, as the acquirer decides',
  HIPAA: 'no formal scheme exists; HHS Office for Civil Rights enforces the Security Rule',
  NIS2: 'the competent authority or an independent reviewer',
  DORA: 'the financial entity’s management body and internal audit',
  CSF: 'no formal scheme exists; the organisation itself or an independent assessor it chooses',
  ISO: 'an accredited certification body',
  E8: 'no formal scheme exists; an assessor following ASD’s Essential Eight assessment process',
  POPIA: 'the Information Officer; the Information Regulator enforces',
  INS: 'the insurer, through its own application form',
};
for (const L of LEGACY) CORRECTIONS.push({ ref: 'C18', pack: L.id, control: null, affectsStatus: false,
  why: 'Spec 2026-12-01 S2a: the basis box labelled this field "Who certifies", which is false for frameworks with no certification. Rewritten to say who carries out a formal assessment.',
  pack_set: { assessor: ASSESSOR[L.key] } });

// S7b: HIPAA 164.314 (organizational requirements) was declared as a group with no rows. 164.314 was not opened in the
// S26 check (verification.md V15 covers 164.308, .310, .312, .316), so no row is added (G9); the empty group goes.
{
  const hipaaGroups = { '164.308': 'Administrative safeguards (164.308)', '164.310': 'Physical safeguards (164.310)', '164.312': 'Technical safeguards (164.312)', '164.316': 'Policies and documentation (164.316)' };
  CORRECTIONS.push({ ref: 'C20', pack: 'hipaa', control: null, affectsStatus: false,
    why: 'Spec S7b: the 164.314 group had no rows. 164.314 was not opened in the S26 source check, so the empty group is removed rather than rows added from an unchecked source.',
    pack_set: { groups: hipaaGroups } });
}

// S7c + S26 (CE): the three automatic-fail rows cite the Danzell v16 question set (verification.md §1: A6.4, A6.5,
// A7.15-A7.17 are marked automatic fail; A7.15 fails on a different trigger, so A7.R4 says "some answers").
CORRECTIONS.push(
  { ref: 'C21', pack: 'ce', control: 'A6.R3', affectsStatus: false,
    why: 'Spec S7c, S26: the automatic-fail note was "(Unverified)"; checked against IASME’s Danzell v16 question set (verification.md §1).',
    set: { summary: 'Install updates within 14 days of release where they fix vendor-rated critical or high-risk vulnerabilities, CVSS v3 7 or above, or the vendor gives no severity. The Danzell v16 question set marks a No to this question (A6.4) as automatic fail.' } },
  { ref: 'C21', pack: 'ce', control: 'A6.R4', affectsStatus: false,
    why: 'Spec S7c, S26: the automatic-fail note was "Unverified"; checked against IASME’s Danzell v16 question set (verification.md §1).',
    set: { summary: 'The same 14-day rule for applications, including associated files and extensions. The Danzell v16 question set marks a No to this question (A6.5) as automatic fail.' } },
  { ref: 'C21', pack: 'ce', control: 'A7.R4', affectsStatus: false,
    why: 'Spec S7c, S26: the automatic-fail note rested on a vendor summary; checked against IASME’s Danzell v16 question set (verification.md §1).',
    set: { summary: 'Implement MFA where available; authentication to cloud services must always use MFA. The Danzell v16 question set marks some answers here as automatic fail (A7.15 to A7.17).' } },
);

// S7d (owner Q6: banner only). ASD's transition guide (verification.md V11) supports each clause; E8 is not withdrawn.
CORRECTIONS.push({ ref: 'C22', pack: 'e8', control: null, affectsStatus: false,
  why: 'Spec S7d, owner decision Q6: ASD Essentials banner (verification.md §3b, V11).',
  pack_set: { banner: 'ASD published ASD Essentials in October 2026. This report uses the Essential Eight Maturity Model (November 2023); Essential Eight results do not carry over to ASD Essentials.' } });

// S7e: insurance rows in the carriers' usual topic order, with topic groups (spec §2.8). Row content is unchanged.
const INS_GROUPS = {
  it: 'IT management and third-party access', email: 'Email security', mfa: 'Multi-factor authentication',
  priv: 'Privileged access and accounts', endpoint: 'Endpoint protection and monitoring', remote: 'Remote access and network perimeter',
  patch: 'Patching and end-of-life software', backup: 'Backups', ir: 'Incident response and business continuity', training: 'Security awareness training',
};
const INS_ROWS = [
  ['INS-17', 'it'], ['INS-09', 'email'], ['INS-01', 'mfa'], ['INS-03', 'priv'], ['INS-11', 'priv'], ['INS-14', 'priv'],
  ['INS-04', 'endpoint'], ['INS-05', 'endpoint'], ['INS-12', 'endpoint'], ['INS-16', 'endpoint'], ['INS-02', 'remote'], ['INS-13', 'remote'],
  ['INS-07', 'patch'], ['INS-08', 'patch'], ['INS-06', 'backup'], ['INS-15', 'ir'], ['INS-10', 'training'],
];
CORRECTIONS.push({ ref: 'C23', pack: 'ins', control: null, affectsStatus: false,
  why: 'Spec S7e: rows reordered into the carriers’ usual topic order (IT management, email, MFA, privileged access, endpoint, remote access, patching, backups, incident response, training) with topic groups. No row’s content or status changes.',
  pack_set: { groups: INS_GROUPS }, rowGroups: Object.fromEntries(INS_ROWS), order: INS_ROWS.map(([id]) => id) });

// S26 (CE, NIS2, E8, CSF): sources and wording checked against the opened primaries (verification.md §1-§4).
const NIS2_OJ = 'https://eur-lex.europa.eu/legal-content/EN/TXT/HTML/?uri=OJ:L_202402690';
const E8_MODEL = 'https://www.cyber.gov.au/publication/essential-eight-maturity-model';
const REWRITES = [
  { ref: 'C27', pack: 'popia', field: 'gap', control: '19(3)',
    from: 'then shows what Liongard evidences against it.', to: 'then shows which parts of it Liongard tests.',
    why: 'Re-check 2 Dec 2026: coverage wording; Liongard tests part of a framework, it does not evidence it.' },
  { ref: 'C21', pack: 'ce', field: 'source',
    from: ' Requirement numbering (R1, R2...) is the order of the NCSC bullets in this section, not IASME question numbers; Danzell question numbers are Unverified.',
    to: ` Requirement numbering (R1, R2...) is the order of the NCSC bullets in this section, not IASME question numbers. The IASME Danzell v16 question numbers on the reference line were checked on ${CHECKED} against two Certification Body-hosted copies of IASME’s v16 question booklet (IASME’s own download was refused); the question wording is IASME’s and is not reproduced.`,
    why: 'Spec S26 (CE): Danzell v16 question numbers checked (verification.md §1, V1-V3).' },
  { ref: 'C24', pack: 'nis2', field: 'source',
    from: '(section numbering from secondary sources, Unverified against the Official Journal)',
    to: `(checked against the Official Journal on ${CHECKED}, ${NIS2_OJ}); the Annex applies to the entity types listed in Article 1 of that Regulation`,
    why: 'Spec S26 (NIS2): Annex section numbers checked against the Official Journal (verification.md §2, V6).' },
  { ref: 'C24', pack: 'nis2', field: 'source', control: '21(2)(j)',
    from: 'Annex section 11.7 (',
    to: 'Annex sections 11.6 (authentication) and 11.7 (multi-factor authentication); the Annex has no section on secured voice, video, text or emergency communications (',
    why: 'Spec S26 (NIS2): (j) is Annex-backed for authentication and MFA only (verification.md §2).' },
  { ref: 'C25', pack: 'e8', field: 'source',
    from: '; ML1 thresholds paraphrased from memory, Unverified against the current model text.',
    to: `; ML1 requirements paraphrased from the model (last reviewed 27 Nov 2023) and checked on ${CHECKED}: ${E8_MODEL}`,
    why: 'Spec S26 (E8): ML1 text checked against the maturity model (verification.md §3c, V10).' },
  { ref: 'C26', pack: 'csf', field: 'note',
    from: 'Subcategory wording is from CSF 2.0 core as recalled and should be checked against the NIST CSF 2.0 Reference Tool (Unverified verbatim).',
    to: `Subcategory wording is verbatim from NIST CSWP 29 (CSF 2.0, 26 Feb 2024), checked on ${CHECKED}.`,
    why: 'Spec S26 (CSF): row names checked against CSWP 29 and the CSF 2.0 Reference Tool (verification.md §4, V12, V13).' },
];

// Re-check (2 Dec 2026, cyber §2 / UI N6): "Liongard evidences" over-claims coverage; Liongard tests part of these.
CORRECTIONS.push(
  { ref: 'C27', pack: 'pci', control: null, affectsStatus: false, why: 'Re-check 2 Dec 2026: the scope note over-claimed coverage; Liongard tests part of these sub-requirements.',
    pack_set: { note: 'Requirements 1–12, with the sub-requirements Liongard tests part of' } },
  { ref: 'C27', pack: 'nis2', control: null, affectsStatus: false, why: 'Re-check 2 Dec 2026: the scope line over-claimed coverage of technical measures; Liongard tests part of them.',
    pack_set: { scope: SCOPE.NIS2 } },
  { ref: 'C27', pack: 'csf', control: null, affectsStatus: false, why: 'Re-check 2 Dec 2026: the scope line over-claimed coverage of technical outcomes; Liongard tests part of them.',
    pack_set: { scope: SCOPE.CSF } },
);

// S26 (E8): the five ML1 summaries verification.md §3c corrects (paraphrased from the model; ASD text is CC BY 4.0).
CORRECTIONS.push(
  { ref: 'C25', pack: 'e8', control: 'E8-PA', affectsStatus: false, why: 'Spec S26 (E8): 48 hours applies to critical or exploited vulnerabilities; asset discovery and scanning cadences added (verification.md §3c).',
    set: { summary: 'ML1: automated asset discovery at least fortnightly; vulnerability scanning daily for internet-facing services and at least weekly for office productivity suites, web browsers, email clients, PDF software and security products; patches for internet-facing services within 2 weeks, or within 48 hours when the vulnerability is vendor-rated critical or a working exploit exists; those application classes patched within 2 weeks; unsupported online services and applications removed.' } },
  { ref: 'C25', pack: 'e8', control: 'E8-PO', affectsStatus: false, why: 'Spec S26 (E8): 48 hours applies to critical or exploited vulnerabilities (verification.md §3c).',
    set: { summary: 'ML1: OS patches on internet-facing services within 2 weeks, or within 48 hours when the vulnerability is vendor-rated critical or a working exploit exists; on workstations, non-internet-facing servers and network devices within one month; unsupported operating systems replaced.' } },
  { ref: 'C25', pack: 'e8', control: 'E8-MFA', affectsStatus: false, why: 'Spec S26 (E8): scope and factor rule as the model words them (verification.md §3c).',
    set: { summary: 'ML1: MFA for users of the organisation’s online services and of third-party online services that process, store or communicate sensitive data; for other third-party online services where available; for customers of online services that hold sensitive customer data; MFA combines something the user has with something they know, or something they have that is unlocked by something they know or are.' } },
  { ref: 'C25', pack: 'e8', control: 'E8-RAP', affectsStatus: false, why: 'Spec S26 (E8): the exception is accounts explicitly authorised for online services, not "privileged service accounts" (verification.md §3c).',
    set: { summary: 'ML1: privileged access validated when first requested; a separate privileged account for privileged users; privileged accounts (except those explicitly authorised to access online services) prevented from accessing the internet, email and web services; separate privileged and unprivileged operating environments, with log-on restricted between them in both directions.' } },
  { ref: 'C25', pack: 'e8', control: 'E8-RB', affectsStatus: false, why: 'Spec S26 (E8): restore to a common point, secure and resilient retention, and unprivileged accounts unable to change any backup (verification.md §3c).',
    set: { summary: 'ML1: backups of data, applications and settings performed and retained in line with business criticality and continuity requirements; synchronised so they restore to a common point in time; retained securely and resiliently; restoration tested in disaster recovery exercises; unprivileged accounts can’t access other accounts’ backups and can’t modify or delete backups.' } },
);
// S26 (CSF): four row names made verbatim to CSWP 29 (NIST text, US Government work).
CORRECTIONS.push(
  { ref: 'C26', pack: 'csf', control: 'ID.AM-03', affectsStatus: false, why: 'Spec S26 (CSF): name made verbatim to CSWP 29 (verification.md §4).',
    set: { name: 'Representations of the organization’s authorized network communication and internal and external network data flows are maintained' } },
  { ref: 'C26', pack: 'csf', control: 'ID.IM-02', affectsStatus: false, why: 'Spec S26 (CSF): name made verbatim to CSWP 29 (verification.md §4).',
    set: { name: 'Improvements are identified from security tests and exercises, including those done in coordination with suppliers and relevant third parties' } },
  { ref: 'C26', pack: 'csf', control: 'PR.AA-05', affectsStatus: false, why: 'Spec S26 (CSF): name made verbatim to CSWP 29 (verification.md §4).',
    set: { name: 'Access permissions, entitlements, and authorizations are defined in a policy, managed, enforced, and reviewed, and incorporate the principles of least privilege and separation of duties' } },
  { ref: 'C26', pack: 'csf', control: 'PR.AT-02', affectsStatus: false, why: 'Spec S26 (CSF): name made verbatim to CSWP 29 (verification.md §4).',
    set: { name: 'Individuals in specialized roles are provided with awareness and training so that they possess the knowledge and skills to perform relevant tasks with cybersecurity risks in mind' } },
);

// ---------- S4, S12: per-row presentation fields (no status effect; not corrections of vendored fields). ----------
// ---------- Must-fix, engine-truth (2 Dec 2026, docs/reviews/2026-12-02-report-review/cybersecurity-specialist.md §4,
// items M1-M3, M6, M8). Refs are the review's own M-numbers. ----------
// M1-M3: an out-of-support or unmanaged device list is INPUT to a review or an inventory duty, not proof the duty is
// unmet. The rows become client-confirmed; the check stays on the row as supporting input (the PCI 12.5.1 pattern,
// C16): an attest row's checks are never scored, so they can never FAIL it.
const EOS_SUPPORTING = 'Supporting only: every endpoint seen (managed and unmanaged) whose operating system is past its vendor end-of-support date.';
CORRECTIONS.push(
  { ref: 'M1', pack: 'dora', control: 'Art 8(7)', affectsStatus: true,
    why: 'Article 8(7) requires a yearly ICT risk assessment of legacy systems. An unsupported operating system does not show that the assessment is missing, so the os check no longer fails the row (2 Dec review M1). The out-of-support list stays as supporting input; the entity confirms the assessment.',
    set: { rating: 'attest', checks: ['os'],
      tested: `${EOS_SUPPORTING} It lists legacy systems the assessment should cover; it does not show whether the assessment was done.`,
      gap: 'The financial entity confirms that it carries out a specific ICT risk assessment of all legacy ICT systems at least yearly, and before and after connecting technologies, applications or systems. Out-of-support endpoints Liongard sees are supporting input, not scored here.' } },
  { ref: 'M2', pack: 'dora', control: 'Art 8(4)', affectsStatus: true,
    why: 'Article 8(4) is an identification and mapping duty. Liongard found the devices, so they are identified; not being managed is not proof that they are missing from the inventory (2 Dec review M2, the pattern already applied to PCI 12.5.1 and CIS 1.1 by C16). The asset check is supporting input only; the entity confirms the identification and mapping.',
    set: { rating: 'attest', checks: ['assets'], proposedChecks: ['assetInventory'], ratingWithProposed: 'partial',
      tested: 'Supporting only: the endpoints Liongard sees (managed and unmanaged), which shows an asset identification source exists. Whether all information and ICT assets (including remote sites, network resources and hardware) are identified, and the critical ones mapped, is not tested.',
      gap: 'The financial entity confirms its identification of information and ICT assets and the mapping of the critical ones and their dependencies. Unmanaged devices Liongard sees are listed as supporting evidence, not scored here.' } },
  { ref: 'M3', pack: 'pci', control: '12.3.4', affectsStatus: true,
    why: 'Requirement 12.3.4 is a 12-monthly review of hardware and software technologies. The end-of-support list is input to that review, not the review, so the os check no longer fails the requirement (2 Dec review M3). Supporting input only; the review is an attestation.',
    set: { rating: 'attest', checks: ['os'],
      tested: `${EOS_SUPPORTING} It is input to the review; it does not show the review was done.`,
      gap: 'The review itself is an attestation: the client confirms that hardware and software technologies in use are reviewed at least every 12 months, including continued vendor support and end-of-life plans. Out-of-support endpoints Liongard sees are supporting input, not scored here. Liongard does not know which systems are in the cardholder data environment (CDE).' } },
  // M8: Article 15 is the mandate for the RTS, not an obligation on the financial entity. The row goes; the RTS
  // 2024/1774 articles it stood for are already cited on Arts 6-14 (`xref`).
  { ref: 'M8', pack: 'dora', control: 'Art 15', affectsStatus: true, remove: true,
    why: 'Article 15 mandates the regulatory technical standards; it places no obligation on the financial entity, so it is not a control to report (2 Dec review M8). Removed: the RTS 2024/1774 articles are cited on the rows they refine (Arts 6-14, reference line), so nothing the RTS asks is lost.' },
);
// M6: every MFA-backed row says MFA is read as registration, not enforcement (it was only in E8 and CE A7.R4).
const CAVEATS = Object.freeze({
  mfaRegistration: 'MFA is read as registration reported by each source, not enforcement: Conditional Access and security defaults are not read.',
});
const MFA_CHECKS = Object.freeze(['mfa', 'privMfa']);
const SAYS_REGISTRATION = /registration[^.]*not enforcement/i;
// Adds the caveat to one row (in place). Returns the fields it changed.
function mfaCaveat(row, checksOf) {
  if (!['full', 'partial'].includes(row.rating) || !checksOf(row).some(k => MFA_CHECKS.includes(k))) return [];
  const fields = [];
  const caveats = [...(row.caveats || [])];
  if (!caveats.includes(CAVEATS.mfaRegistration)) { row.caveats = [...caveats, CAVEATS.mfaRegistration]; fields.push('caveats'); }
  if (!SAYS_REGISTRATION.test(row.gap || '')) { row.gap = [row.gap, CAVEATS.mfaRegistration].filter(Boolean).join(' '); fields.push('gap'); }
  return fields;
}

const DZ = q => `Q ${q} (Danzell v16)`;
// Re-check N1/M7 (2 Dec 2026): who closes an attest / not-assessed row outside Liongard, where inference from the row
// text gets it wrong (contracts.md "Re-check — data-fixes"). CE rows reach CE+ through cePlusControls().
const OUTSIDE = {
  ce: {
    'A4.R2': { type: 'policy', owner: 'msp', evidence: 'A signed MSP statement that every firewall default password was changed, ideally with the password-vault record.' },
    'A7.R9': { type: 'policy', owner: 'client', evidence: 'A signed client statement of how third-party (for example MSP support) accounts are controlled.' },
    'A8.R2': { type: 'policy', owner: 'client', evidence: 'A signed client statement that anti-malware updates follow the vendor’s recommendations.' },
    'A8.R5': { type: 'policy', owner: 'client', evidence: 'A signed client statement that application allow listing is enforced where it replaces anti-malware.' },
  },
  pci: {
    '9': { type: 'physical', owner: 'client', evidence: 'Physical access records for the cardholder data environment (visitor log, badge or key records) and the client’s statement.' },
    '11': { type: 'assessor', owner: 'thirdParty', ownerLabel: 'ASV or penetration tester', evidence: 'The ASV external scan reports and the penetration-test report.' },
  },
  popia: {
    's20': { type: 'policy', owner: 'msp', evidence: 'A signed MSP statement that it processes only with the client’s authorisation and keeps the information confidential.' },
    '21(2)': { type: 'policy', owner: 'msp', evidence: 'The MSP’s breach-notification procedure and the contract term that requires it.' },
  },
};

const ROW_FIELDS = {
  ce: {
    'A2.R1': { xref: DZ('A2.1, A2.2, A2.2.1, A2.2.2, A2.6') }, 'A2.R2': { xref: DZ('A2.9') }, 'A2.R3': { xref: DZ('A2.4.1, A2.4.2, A2.6, A2.8') },
    'A4.R1': { xref: DZ('A4.1, A4.1.1, A4.1.2') }, 'A4.R2': { xref: DZ('A4.2, A4.2.1') }, 'A4.R3': { xref: DZ('A4.9, A4.10, A4.11') },
    'A4.R4': { xref: DZ('A4.7') }, 'A4.R5': { xref: DZ('A4.5, A4.8') }, 'A4.R6': { xref: DZ('A4.6') }, 'A4.R7': { xref: DZ('A4.1.1') },
    'A5.R1': { xref: DZ('A5.2') }, 'A5.R2': { xref: DZ('A5.3') }, 'A5.R3': { xref: DZ('A5.1') }, 'A5.R4': { xref: DZ('A5.8') },
    'A5.R5': { xref: DZ('A5.4, A5.5') }, 'A5.R6': { xref: DZ('A5.9, A5.10') }, 'A5.R7': { xref: DZ('A5.10') }, 'A5.R8': { xref: DZ('A5.10') },
    'A6.R1': { xref: DZ('A6.1, A6.2, A6.3, A6.3.1, A6.6, A6.7') }, 'A6.R2': { xref: DZ('A6.4.1, A6.5.1') },
    'A6.R3': { xref: DZ('A6.4, A6.4.2'), autoFail: true }, 'A6.R4': { xref: DZ('A6.5, A6.5.2'), autoFail: true },
    'A7.R1': { xref: DZ('A7.1, A7.5') }, 'A7.R2': { xref: DZ('A7.2') }, 'A7.R3': { xref: DZ('A7.3') },
    'A7.R4': { xref: DZ('A7.14–A7.17'), autoFail: true }, 'A7.R5': { xref: DZ('A7.6, A7.7') }, 'A7.R6': { xref: DZ('A7.9') },
    'A7.R7': { xref: DZ('A7.10') }, 'A7.R8': { xref: DZ('A7.11') }, 'A7.R10': { xref: DZ('A7.13') },
    // A7.R9: no v16 question is specific to third-party accounts (Unverified): no reference.
    'A8.R1': { xref: DZ('A8.1') }, 'A8.R2': { xref: DZ('A8.2') }, 'A8.R3': { xref: DZ('A8.2') }, 'A8.R4': { xref: DZ('A8.3') }, 'A8.R5': { xref: DZ('A8.4, A8.5') },
  },
  nis2: {
    '21(2)(a)': { xref: 'IR 2024/2690 Annex 1, 2' }, '21(2)(b)': { xref: 'IR 2024/2690 Annex 3' }, '21(2)(c)': { xref: 'IR 2024/2690 Annex 4, 13' },
    '21(2)(d)': { xref: 'IR 2024/2690 Annex 5' }, '21(2)(e)': { xref: 'IR 2024/2690 Annex 6 (6.3, 6.6–6.10), 13' }, '21(2)(f)': { xref: 'IR 2024/2690 Annex 7' },
    '21(2)(g)': { xref: 'IR 2024/2690 Annex 8' }, '21(2)(h)': { xref: 'IR 2024/2690 Annex 9' }, '21(2)(i)': { xref: 'IR 2024/2690 Annex 10, 11, 12, 13' },
    '21(2)(j)': { xref: 'IR 2024/2690 Annex 11.6, 11.7 (MFA part only)' },
  },
  // "see" = our own cross-reference (verification.md "Confirmed (mapping ours)"); without it the RTS article cites the DORA provision.
  dora: {
    'Art 6': { xref: 'RTS 2024/1774 Art 2, 3, 27' }, 'Art 7': { xref: 'see RTS 2024/1774 Art 9' }, 'Art 8(1)': { xref: 'RTS 2024/1774 Art 4, 5' },
    'Art 8(4)': { xref: 'see RTS 2024/1774 Art 4, 5' }, 'Art 8(7)': { xref: 'RTS 2024/1774 Art 4, 8' }, 'Art 9(2)': { xref: 'RTS 2024/1774 Art 2, 8, 9, 10, 11' },
    'Art 9(3)': { xref: 'see RTS 2024/1774 Art 11, 14' }, 'Art 9(4)(a)': { xref: 'see RTS 2024/1774 Art 2' }, 'Art 9(4)(b)': { xref: 'see RTS 2024/1774 Art 13' },
    'Art 9(4)(c)': { xref: 'see RTS 2024/1774 Art 20, 21' }, 'Art 9(4)(d)': { xref: 'see RTS 2024/1774 Art 6, 7, 21' }, 'Art 9(4)(e)': { xref: 'RTS 2024/1774 Art 17' },
    'Art 9(4)(f)': { xref: 'RTS 2024/1774 Art 10' }, 'Art 10': { xref: 'RTS 2024/1774 Art 12, 23' }, 'Art 11': { xref: 'RTS 2024/1774 Art 22, 24, 25, 26' },
    'Art 12': { xref: 'see RTS 2024/1774 Art 8, 25, 26' }, 'Art 14': { xref: 'RTS 2024/1774 Art 24' },   // Art 15 removed (M8)
    // Art 5, Art 13, Art 13(6): no Title II article (verification.md §5): no reference.
  },
};
// HIPAA (S4): the CFR's own label. Standards (no implementation specification of their own) badge "Standard".
const HIPAA_STANDARDS = new Set(['164.308(a)(2)', '164.308(a)(8)', '164.308(b)(1)', '164.310(b)', '164.310(c)', '164.312(b)', '164.312(d)', '164.316(a)', '164.316(b)(1)']);
const hipaaBadge = row => HIPAA_STANDARDS.has(row.id) ? 'Standard' : row.ra === 'A' ? 'A' : 'R';

// ---------- S1, S2b/c, S3, S5, S6: the pack.report block per legacy pack (ce-plus and gdpr32 carry theirs by hand). ----------
const NOT_CLIENT = 'Client to decide';
const REPORT = {
  ce: {
    view: 'table', rowNoun: 'Requirement',
    refLabel: 'Q = question numbers in IASME’s Danzell v16 self-assessment question set (numbers only; the question wording is IASME’s).',
    notOfficial: 'Mapped to Cyber Essentials v3.3 terms. Not the IASME self-assessment, its marking or a certificate.',
    disclaimers: [
      'The client’s board, or an equivalent senior person, approves and signs the self-assessment; this report does not answer it for them.',
      'These results do not predict whether a Certification Body will certify the client.',
      'Some answers in the question set are marked as automatic fail; the rows they relate to are flagged.',
    ],
    vocab: { label: 'Nearest Cyber Essentials marking', owner: 'assessor',
      map: { pass: 'Compliant, if the assessor agrees', inpart: 'Non-compliant until fixed (no partial answer)', fail: 'Non-compliant',
        risk: 'Non-compliant (no risk acceptance)', attested: 'The client’s answer; the assessor marks it', awaiting: 'Not yet answered',
        na: 'Outside this report', noEvidence: 'Not evidenced here' },
      notes: { inpart: 'The self-assessment has no partial answer: read IN PART as not met until it is fixed.',
        risk: 'Cyber Essentials has no risk acceptance: an accepted risk is still a No answer.',
        attested: 'A client statement recorded by the MSP; the Certification Body decides whether the answer is acceptable.' } },
    lint: ['Cyber Essentials ready', '\\bCE ready\\b', '\\bCE certified', 'Cyber Essentials certified', 'passed CE\\b', 'passed Cyber Essentials', 'will pass Cyber Essentials', 'Readiness Action Plan'],
  },
  pci: {
    view: 'grid', rowNoun: 'Requirement',
    notOfficial: 'Mapped to PCI DSS v4.0.1 terms. Not a Report on Compliance, Self-Assessment Questionnaire or Attestation of Compliance.',
    disclaimers: [
      'Only the PCI Security Standards Council’s own forms, completed as the acquirer or payment brand requires, validate PCI DSS compliance.',
      'The acquirer or payment brand decides whether the entity validates through an assessor or a self-assessment.',
      'Liongard and the MSP are not acting as a QSA, ISA or ASV.',
      'The cardholder data environment (CDE) has not been identified or validated: results cover every system Liongard sees.',
      'PCI DSS is a standard of the PCI Security Standards Council.',
    ],
    vocab: { label: 'Nearest PCI DSS finding', owner: 'assessor',
      map: { pass: 'In Place, pending the assessor’s testing', inpart: 'Not in Place (PCI DSS has no partial result)', fail: 'Not in Place',
        risk: 'Not in Place (PCI DSS has no risk acceptance)', attested: 'Entity statement, not tested', awaiting: 'Not evidenced here',
        na: 'Not evidenced here (not the same as Not Tested)', noEvidence: 'Not evidenced here (not the same as Not Tested)' },
      notes: { inpart: 'PCI DSS has no partial result: read IN PART as not met until it is fixed.',
        risk: 'PCI DSS has no risk acceptance; the route is a compensating control, which the assessor validates.',
        attested: 'A client statement recorded by the MSP; not the attestation in an Attestation of Compliance.' } },
    superGroups: [
      { title: 'Goal 1 · Build and maintain a secure network and systems', groups: ['1', '2'] },
      { title: 'Goal 2 · Protect account data', groups: ['3', '4'] },
      { title: 'Goal 3 · Maintain a vulnerability management program', groups: ['5', '6'] },
      { title: 'Goal 4 · Implement strong access control measures', groups: ['7', '8', '9'] },
      { title: 'Goal 5 · Regularly monitor and test networks', groups: ['10', '11'] },
      { title: 'Goal 6 · Maintain an information security policy', groups: ['12'] },
    ],
    lint: ['PCI compliant', 'PCI DSS compliant', 'PCI certified', 'PCI DSS certified', 'In Place with CCW', 'QSA[- ]approved', 'Compensating Controls? Worksheet'],
  },
  iso: {
    view: 'soa', rowNoun: 'Control', idPrefix: 'A.',
    refLabel: 'A.x.y = ISO/IEC 27001:2022 Annex A control; management-system clauses are written “Clause n”.',
    notOfficial: 'Mapped to ISO/IEC 27001:2022 Annex A terms. Not a Statement of Applicability, an audit report or a conformity decision.',
    disclaimers: [
      'Technical evidence for Annex A controls only; the management-system requirements in clauses 4 to 10 are not assessed.',
      'Which controls apply, why, and the ISMS scope are the client’s decisions.',
      'Only an accredited certification body’s audit can lead to certification; this report does not.',
    ],
    vocab: { label: 'Suggested implementation status', owner: 'client',
      map: { pass: 'Implemented, on what Liongard tested', inpart: 'Partially implemented', fail: 'Not implemented', risk: 'Not implemented (risk accepted)',
        attested: NOT_CLIENT, awaiting: NOT_CLIENT, na: NOT_CLIENT, noEvidence: NOT_CLIENT } },
    lint: ['ISO certified', 'ISO 27001 certified', 'ISO compliant', 'major nonconformit(y|ies)', 'minor nonconformit(y|ies)', 'recommend(ed)? for certification', 'Stage [12] audit', 'surveillance audit'],
  },
  csf: {
    view: 'profile', rowNoun: 'Outcome',
    notOfficial: 'Mapped to NIST CSF 2.0 terms. Not a NIST assessment; NIST does not review or endorse it.',
    disclaimers: [
      'The CSF is voluntary and outcome-based: its outcomes are not a checklist.',
      'The Target Profile, priorities and any Tier are the client’s choices; this report does not set them.',
    ],
    vocab: { label: 'Suggested status (your Current Profile)', owner: 'client',
      map: { pass: 'Met, on what Liongard tested', inpart: 'Partly met', fail: 'Not met', risk: 'Not met (risk accepted)',   // lead: never "achieved" (G3)
        attested: NOT_CLIENT, awaiting: NOT_CLIENT, na: NOT_CLIENT, noEvidence: NOT_CLIENT } },
    lint: ['NIST compliant', 'CSF compliant', 'NIST certified', 'CSF certified', '\\bTier \\d\\b', 'NIST[- ]approved'],
  },
  e8: {
    view: 'strategy', rowNoun: 'Strategy',
    notOfficial: 'Mapped to Essential Eight Maturity Model (November 2023) terms, target Maturity Level One. Not an Essential Eight assessment report.',
    disclaimers: [
      'An independent pre-assessment against selected Maturity Level One requirements of the Essential Eight Maturity Model (November 2023).',
      'Not an assessment under ASD’s Essential Eight assessment process, not endorsed by ASD, and it does not establish a maturity level.',
      'Strategies marked ATTESTED rest on client statements, the lowest evidence quality in ASD’s assessment guide.',
    ],
    vocab: { label: 'Nearest ASD assessment outcome', owner: 'assessor',
      map: { pass: 'Effective, pending assessment', inpart: 'Ineffective (no partial outcome)', fail: 'Ineffective',
        risk: 'Not implemented; Alternate control only with a recorded compensating control', attested: 'Not assessed: client statement only (evidence quality Poor)',
        awaiting: 'Not assessed', na: 'Not assessed', noEvidence: 'No visibility' },
      notes: { inpart: 'The Essential Eight has no partial result: a strategy is met at a level only when every requirement at that level is met.',
        risk: 'Risk acceptance can’t stand in for a strategy; without adequate compensating controls ASD treats it as not implemented.',
        attested: 'A client statement recorded by the MSP: the lowest evidence quality (Poor) in ASD’s assessment guide.' } },
    lint: ['Maturity Level (One|Two|Three|1|2|3) (achieved|attained|met)', 'achieved Maturity Level', 'ML[123] (achieved|attained|met)', 'E8 compliant', 'Essential Eight compliant', 'Essential Eight certified', 'Essential Eight Assessment Report'],
  },
  'cis-ig1': {
    view: 'table', rowNoun: 'Safeguard',
    notOfficial: 'Mapped to CIS Controls v8.1 Implementation Group 1 terms. Not a CIS or CIS-CSAT assessment.',
    disclaimers: [
      'Independent: not authorised, sponsored or approved by the Center for Internet Security (CIS).',
      'Results are not CIS-CSAT scores; no certification exists for the CIS Controls.',
      'Safeguard numbers and titles are from CIS Controls v8.1, which CIS publishes.',
    ],
    lint: ['CIS certified', 'CIS compliant', 'CSAT score', 'CIS[- ]approved', 'IG1 compliant'],
  },
  hipaa: {
    view: 'table', rowNoun: 'Standard or specification',
    refLabel: 'R = Required, A = Addressable implementation specification; Standard = a standard with no specification of its own (45 CFR Part 164).',
    notOfficial: 'Mapped to HIPAA Security Rule (45 CFR Part 164 Subpart C) terms. Not a risk analysis or a HIPAA audit.',
    disclaimers: [
      'Not a HIPAA certification: HHS does not endorse or recognise private certifications.',
      'A technical input to the client’s risk analysis under 164.308(a)(1)(ii)(A), not the risk analysis itself.',
    ],
    vocab: { label: 'Suggested implementation status', owner: 'client',
      map: { pass: 'Implemented, on what Liongard tested', inpart: 'Partially implemented', fail: 'Not implemented', risk: 'Not implemented (risk accepted)',
        attested: NOT_CLIENT, awaiting: NOT_CLIENT, na: NOT_CLIENT, noEvidence: NOT_CLIENT },
      notes: { risk: 'An accepted risk still counts as not met. For an Addressable specification, record why it isn’t reasonable and appropriate, and any equivalent alternative measure, in your risk analysis.' } },
    lint: ['HIPAA certified', 'HIPAA compliant', 'HIPAA certification', 'OCR[- ]approved', 'this (report )?is (your|the) risk analysis'],
  },
  ins: {
    view: 'table', rowNoun: 'Question',
    notOfficial: 'Mapped to the topics cyber insurers commonly ask about. Not an insurer’s application form or a statement of insurability.',
    disclaimers: [
      'Evidence as of the date shown on this report.',
      'The applicant’s officer signs the insurer’s form and should re-check each answer when signing and again before cover starts.',
      'Insurers word their questions differently: answer each insurer’s own form.',
    ],
    vocab: { label: 'Suggested answer on an insurer’s form', owner: 'client',
      map: { pass: 'Yes, on what Liongard tested', inpart: 'Partly', fail: 'No', risk: 'No (explain the accepted risk)',
        attested: 'Client to answer', awaiting: 'Client to answer', na: 'Client to answer', noEvidence: 'Client to answer' } },
    superGroups: [
      { title: 'Organisation and email', groups: ['it', 'email'] },
      { title: 'Identity and access', groups: ['mfa', 'priv'] },
      { title: 'Endpoints, network and patching', groups: ['endpoint', 'remote', 'patch'] },
      { title: 'Resilience and people', groups: ['backup', 'ir', 'training'] },
    ],
    lint: ['insurable', 'qualifies for (cover|coverage|insurance)', 'meets (the )?insurer(’|\')?s? requirements', 'guaranteed? cover', 'premium reduction'],
  },
  nis2: {
    view: 'table', rowNoun: 'Measure',
    refLabel: 'IR 2024/2690 Annex = section of the Annex to Commission Implementing Regulation (EU) 2024/2690, for the entity types listed in its Article 1.',
    notOfficial: 'Mapped to NIS2 Article 21(2) terms. Not a supervisory or audit report.',
    disclaimers: [
      'Does not establish compliance with NIS2 or its national transposition.',
      'Decisions and approvals of the management body are the client’s.',
    ],
    lint: ['NIS2 compliant', 'NIS2 certified', 'enforcement notice'],
  },
  dora: {
    view: 'table', rowNoun: 'Article',
    refLabel: 'RTS 2024/1774 = Commission Delegated Regulation (EU) 2024/1774. “see” marks our own cross-reference; without it the RTS article cites the DORA provision itself.',
    notOfficial: 'Mapped to DORA (Regulation (EU) 2022/2554) terms. Not the review report on the ICT risk management framework or a register of information.',
    disclaimers: [
      'Does not establish compliance with DORA.',
      'Approval and review of the ICT risk management framework are for the financial entity’s management body.',
    ],
    lint: ['DORA compliant', 'DORA certified', 'register of information', 'Article 27 report', 'enforcement notice'],
  },
  popia: {
    view: 'table', rowNoun: 'Section',
    notOfficial: 'Mapped to POPIA (Act 4 of 2013) terms. Not a personal information impact assessment or an Information Regulator assessment.',
    disclaimers: [
      'Does not establish compliance with POPIA.',
      'Decisions are the responsible party’s and its Information Officer’s.',
    ],
    lint: ['POPIA compliant', 'POPIA certified', '\\bPIIA\\b', 'enforcement notice'],
  },
};

// A10: the vendored rows carry notes written for the Ops Portal's developers ("the page maps…", file:line references,
// "Compliance does not use it"). They print in auditor reports, so each is rewritten here in plain assessor language.
// Exact fragment → replacement, applied in order to every row's name, summary, tested, gap and note. A row that changes
// is logged as correction C12 (wording only). LINT then rejects anything left over (build() throws), and
// test/packs.test.js runs the same LINT over every shipped pack.
const PLAIN = [
  [' (src/main/panels/network.js:9-10, 70, 73) and, per vendor, WAN management exposure (skills/cyber-essentials-dashboard/references/firewall-vendors.md), but Compliance does not use either.',
    ' and, for some vendors, WAN management exposure, but this report does not score them.'],
  [/\s*\((?:see memory note on stale evidence; )?(?:(?:CIS|CE|PCI) skill )?[\w-]+\.md:[\d-]+\)/g, ''],
  ['(Identity & access flags shared mailboxes on network gear, network.js:116)', '(shared mailboxes on network devices are flagged)'],
  ['are not read by the page;', 'are not read by Liongard;'],
  ['The remediation list on the page can show the follow-up.', 'The remediation plan in this report can show the follow-up.'],
  ['but the page does not use it.', 'but this report does not use it.'],
  ['The page asks it only as the E8 "Application control" question.', 'This report asks it only as the Essential Eight "Application control" governance question.'],
  ['(the hostFw check covers all managed endpoints, servers included; the page maps it only to 4.5)', '(the host firewall check covers all managed endpoints, servers included)'],
  ['Identity & access already builds a cross-system account inventory; Compliance does not test it.', 'Liongard builds a cross-system account inventory, but this report does not test it.'],
  ['The page uses 90 days (identity.js:7); CIS says 45.', 'This report counts an account as stale after 90 days; CIS says 45.'],
  ['Nothing scored. The page currently maps the user-MFA check here, which does not test VPN or remote network access.', 'Nothing scored. The user MFA check does not test VPN or remote network access, so it is not counted here.'],
  ['Network-device admin MFA (network.js collects it) is not included;', 'Network-device admin MFA is collected but not included;'],
  ['The page\'s remediation list is supporting material', 'This report\'s remediation plan is supporting material'],
  ['Nothing scored. The page maps the Windows Update check here, which does not cover third-party applications.', 'Nothing scored. The Windows Update check does not cover third-party applications, so it is not counted here.'],
  ['the page\'s "Applications are patched within a month" question is an attestation.', 'the "Applications are patched within a month" governance question is an attestation.'],
  ['AVs[].State.updateStatus and Defender AntivirusSignatureAge are collected; coverage.js already computes sigOld but Compliance ignores it.', 'Anti-malware update status and Microsoft Defender signature age are collected but not scored in this report.'],
  ['Nothing scored. The page maps the backup check here; a monitored backup is not a documented process.', 'Nothing scored. A monitored backup is not a documented data recovery process, so the backup check is not counted here.'],
  [' The page maps boundary to 4.4 instead, which is the server-firewall safeguard.', ''],
  ['Liongard\'s launchpoint list names providers that have an inspector; useful prompt, incomplete inventory.', 'Liongard\'s list of connected systems names providers that have an inspector: a useful prompt, but an incomplete inventory.'],
  ['Answered on the page as "', 'Answered in this report as the governance question "'],
  ['(the page\'s technical checks do not reach them)', '(Liongard\'s technical checks do not reach them)'],
  ['Policy questions on the page', 'Answered as governance questions in this report'],
  ['Policy question on the page', 'Answered as a governance question in this report'],
  ['Software lists and the launchpoint list exist but are not used.', 'Software lists and the list of connected systems exist but are not used in this report.'],
  ['Not tested by the page.', 'Not tested by Liongard.'],
  ['The page maps DMARC here; DMARC prevents', 'DMARC prevents'],
  ['The page maps Liongard inspector freshness here; that is configuration monitoring by the MSP, not network event monitoring.', 'Liongard\'s own inspector freshness is configuration monitoring by the MSP, not network event monitoring, so it is not counted here.'],
  [' Not mapped on the page today.', ''],
  [' Not mapped to insurance on the page today.', ''],
  [' The page maps the OS check to Art 9(2) instead.', ''],
  [' The page maps boundary to 9(4)(c), which is access control.', ''],
  [' The page maps encryption to 9(4)(c).', ''],
  [' The page maps patching to 9(2).', ''],
  [' The page also maps Liongard inspector freshness here, which is not detection of anomalies.', ' Liongard\'s own inspector freshness is not detection of anomalies and is not counted here.'],
  ['Nothing scored. The page maps Liongard\'s own inspector freshness here; that is not a review of ePHI system activity.', 'Nothing scored. Liongard\'s own inspector freshness is not a review of ePHI system activity, so it is not counted here.'],
  [' The page also maps patching here (over-claim).', ''],
  ['Nothing scored. The page maps boundary firewall health to 164.312(e)(1); it does not test transmission security.', 'Nothing scored. Boundary firewall health does not test transmission security.'],
  ['Nothing scored. The page maps user and admin MFA to this, but neither tests VPN or remote access tools.', 'Nothing scored. The user and admin MFA checks do not test VPN or remote access tools.'],
  ['Cloud service list from launchpoints can support it.', 'The list of cloud services connected to Liongard can support it.'],
  ['Not mapped on the page today; endpoint protection', 'Not tested in this report; endpoint protection'],
  ['Technological control the page does not test.', 'Technological control Liongard does not test.'],
  [' The page also maps edrAll here; ISO does not require EDR specifically.', ' ISO does not require EDR specifically, so EDR is not counted here.'],
  ['Nothing scored. The page maps Liongard inspector freshness here; that is not monitoring of networks and systems for anomalous behaviour.', 'Nothing scored. Liongard\'s own inspector freshness is not monitoring of networks and systems for anomalous behaviour.'],
  ['Nothing scored. The page maps Liongard inspector freshness here; that measures Liongard\'s evidence quality, not the entity\'s effectiveness assessment.', 'Nothing scored. Liongard\'s own inspector freshness measures Liongard\'s evidence quality, not the entity\'s effectiveness assessment.'],
  [' The page also maps malware, EDR and DMARC here; the Implementing Regulation places those under (e).', ' Malware protection, EDR and DMARC are not counted here; the Implementing Regulation places them under (e).'],
  ['Nothing scored. The page maps disk encryption to 3.5.1, which concerns rendering PAN unreadable wherever stored.', 'Nothing scored. Disk encryption is not counted under 3.5.1, which concerns rendering PAN unreadable wherever stored.'],
  [' The page also maps edrAll here; PCI does not require EDR.', ' PCI does not require EDR, so EDR is not counted here.'],
  [' Not currently mapped on the page.', ' Not tested in this report.'],
  ['Nothing scored. The page maps Liongard inspector freshness to 10.7.1, which was a service-provider-only requirement superseded by 10.7.2 on 31 March 2025, and in any case concerns the entity\'s security control systems, not Liongard.',
    'Nothing scored. Liongard\'s own inspector freshness is not counted under 10.7.1 (a service-provider-only requirement superseded by 10.7.2 on 31 March 2025); that requirement concerns the entity\'s security control systems, not Liongard.'],
  ['(12.1.1, 12.3.1, 12.8.1, 12.10.1 are on the page as questions)', '(12.1.1, 12.3.1, 12.8.1 and 12.10.1 are governance questions in this report)'],
  [' The page maps the OS check to 6.3.3 instead.', ''],
  [' The page maps training to 12.6.1 (the programme), which is the policy half.', ''],
  ['Each saved snapshot (compliance-history.json) is a dated verification.', 'Each saved evidence snapshot is a dated verification.'],
  ['Nothing scored. The page\'s "suppliers\' security risk is reviewed" question', 'Nothing scored. The "suppliers\' security risk is reviewed" governance question'],
  ['Nothing scored. The page\'s incident response plan question is supporting.', 'Nothing scored. The incident response plan governance question is supporting.'],
  ['Nothing scored on Compliance.', 'Nothing scored.'],
  // Live review L9 (pack side): Ops Portal page names never print in a report.
  [' (Identity & access "Admins without MFA")', ''],
  ['The Customer stack page lists systems that may process personal information;', 'Liongard\'s list of connected systems shows systems that may process personal information;'],
  ['The Customer stack page lists cloud services that have a Liongard inspector', 'Liongard\'s list of connected systems shows cloud services that have a Liongard inspector'],
  ['Dark web findings on Identity & access can prompt it', 'Dark web findings in Liongard\'s identity data can prompt it'],
  ['Firewall HA state is read by Network & firmware but not scored here.', 'Firewall HA state is read by Liongard but not scored here.'],
  ['Identity inventory exists on Identity & access;', 'Liongard builds an identity inventory;'],
  ['MSP accounts without MFA are found on Identity & access but not used here.', 'MSP accounts without MFA are found in Liongard\'s identity data but not used here.'],
  ['Identity & access source disagreements are about accounts', 'identity source disagreements are about accounts'],
  ['(MSP accounts without MFA on Identity & access)', '(MSP accounts without MFA in Liongard\'s identity data)'],
];
const PLAIN_FIELDS = ['name', 'summary', 'tested', 'gap', 'note'];
function plain(s) {
  let out = s;
  for (const [from, to] of PLAIN) out = typeof from === 'string' ? out.split(from).join(to) : out.replace(from, to);
  return out;
}

// Developer-note patterns that must never print in a report (A10). Exported for test/packs.test.js, which applies it to
// every shipped pack (generated or hand-written). Pack metadata the report never prints (generatedFrom, corrections,
// sources, source URLs) is not checked.
// Live review L9: Ops Portal page names (the same list as report/editions.js OPS_PAGES).
const OPS_PAGE_NAMES = /Licence reconciliation|Identity & access|Network & firmware|Email & domain security|Inspector health|Customer stack page/;
const LINT = [/\.(js|md):\d/, /the page/i, /Compliance does not use/, /Compliance (does not test|ignores)/, /src\//, /launchpoint/i, /\b[\w-]+\.(js|json|md)\b/, OPS_PAGE_NAMES];
const LINT_ROW_FIELDS = PLAIN_FIELDS;
const LINT_PACK_FIELDS = ['name', 'note', 'scope', 'lead', 'banner', 'unit'];
// lintPack({ pack, controls }) → ['<pack> <row> <field>: <pattern>'] (empty when clean).
// Every printed string of a pack's report block (S1): checked by the same lint.
const reportStrings = r => !r ? [] : [r.rowNoun, r.refLabel, r.notOfficial, ...(r.disclaimers || []),
  ...(r.vocab ? [r.vocab.label, ...Object.values(r.vocab.map || {}), ...Object.values(r.vocab.notes || {})] : []),
  ...(r.superGroups || []).map(g => g.title)];
function lintPack({ pack, controls }) {
  const out = [];
  const hit = (where, v) => { if (typeof v !== 'string') return; for (const re of LINT) if (re.test(v)) out.push(`${pack.id} ${where}: ${re}`); };
  for (const f of LINT_PACK_FIELDS) hit(`(pack) ${f}`, pack[f]);
  for (const g of Object.values(pack.groups || {})) hit('(pack) groups', g);
  for (const v of reportStrings(pack.report)) hit('(pack) report', v);
  for (const r of controls) {
    for (const f of LINT_ROW_FIELDS) hit(`${r.id} ${f}`, r[f]);
    hit(`${r.id} xref`, r.xref);
    for (const p of r.prep || []) hit(`${r.id} prep`, p);
    for (const c of r.caveats || []) hit(`${r.id} caveats`, c);   // M6
  }
  return out;
}

// ---------- Governance cross-walk (D5). GV-01..05 and GV-13..16 carry the vendored POLICY refs exactly
// (origin "policy": some are labels, not row IDs, as in 0.7.0). GV-06..12 are new cross-walks onto existing
// attest-rated rows (origin "crosswalk"; every ID must exist in the pack). ----------
const POLICY_LCC = { riskAssess: 'LCC-GV-01', policy: 'LCC-GV-02', irPlan: 'LCC-GV-03', restoreTest: 'LCC-GV-04', suppliers: 'LCC-GV-05',
  appControl: 'LCC-GV-13', macros: 'LCC-GV-14', appHarden: 'LCC-GV-15', patchApps: 'LCC-GV-16' };
const CROSSWALK = {
  'LCC-GV-06': { HIPAA: ['164.308(a)(2)'], ISO: ['5.2'], CSF: ['GV.RR'], POPIA: ['s55(1)'], CIS: ['17.1'], DORA: ['Art 5'] },
  'LCC-GV-07': { CIS: ['3.2'], ISO: ['5.12'], CSF: ['ID.AM-07'], HIPAA: ['164.308(a)(7)(ii)(E)'], POPIA: ['s17'], DORA: ['Art 8(1)'] },
  'LCC-GV-08': { PCI: ['11'], CIS: ['7.1'], CSF: ['ID.RA-08'], NIS2: ['21(2)(f)'], HIPAA: ['164.308(a)(8)'] },
  'LCC-GV-09': { PCI: ['9'], ISO: ['7.1'], HIPAA: ['164.310(a)(2)(ii)'], CSF: ['PR.AA-06'] },
  'LCC-GV-10': { ISO: ['8.32'], DORA: ['Art 9(4)(e)'], CSF: ['ID.RA-07'] },
  'LCC-GV-11': { CE: ['A2.R1'] },
  'LCC-GV-12': { POPIA: ['22(1)-(2)'], CSF: ['RS.CO'], DORA: ['Art 14'], HIPAA: ['164.308(a)(6)(ii)'] },
};

// Which group a control sits in (port of compliance.js groupOf / POPIA_GROUP, precomputed so packs are self-contained).
const POPIA_GROUP = id => { if (/^reg/.test(id)) return 'reg'; const n = parseInt(id.replace(/^s/, ''), 10); return n === 8 ? 'acc' : n <= 12 ? 'lim' : n <= 14 ? 'pur' : n === 15 ? 'fur' : n === 16 ? 'qual' : n <= 18 ? 'open' : n <= 22 ? 'sec' : n <= 24 ? 'dsp' : 'io'; };
const groupOf = (fw, raw) => fw === 'POPIA' ? POPIA_GROUP(raw.id) : raw.iasme_section || raw.theme || (fw === 'CSF' ? raw.id.slice(0, 2) : fw === 'HIPAA' ? raw.id.slice(0, 7) : ['CIS', 'PCI'].includes(fw) ? raw.id.split('.')[0] : '');

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
// Source URLs cited by the rows (official and secondary), in first-seen order, trailing punctuation trimmed.
const urlsIn = text => (String(text).match(/https?:\/\/[^\s)]+/g) || []).map(u => u.replace(/[.,;:]+$/, ''));

// One control row in pack form. Only fields the vendored catalogue has are copied; nothing is invented.
function rowOf(fw, raw) {
  const row = { id: raw.id, name: raw.name, summary: raw.framework_text_summary || '', rating: raw.rating, checks: [...(raw.checks || [])],
    tested: raw.tested || '', gap: raw.gap || '', source: raw.source || '', group: groupOf(fw, raw) };
  if (raw.required_or_addressable) row.ra = raw.required_or_addressable;
  if (raw.level) row.level = raw.level;
  if (raw.parent) row.parent = raw.parent;
  if (raw.note) row.note = raw.note;
  if (raw.proposed_checks && raw.proposed_checks.length) row.proposedChecks = [...raw.proposed_checks];
  if (raw.rating_with_proposed) row.ratingWithProposed = raw.rating_with_proposed;
  return row;
}

// Build every legacy pack in memory: { [id]: { pack, controls } }. Throws if a correction no longer applies.
function build() {
  const out = {};
  for (const L of LEGACY) {
    const file = path.join(ENGINE, 'frameworks', `${L.file}.json`);
    const bytes = fs.readFileSync(file);
    const raw = JSON.parse(bytes);
    const meta = COMPLIANCE.FRAMEWORKS.find(f => f.key === L.key);
    if (!meta) throw new Error(`No vendored framework entry for ${L.key}`);
    const controls = raw.map(r => rowOf(L.key, r));
    const corrections = [];
    for (const a of ALREADY.filter(x => x.pack === L.id)) {
      const c = controls.find(x => x.id === a.control);
      if (!c || !a.holds(c)) throw new Error(`${a.ref} (${a.what}) no longer holds in the vendored ${L.file}.json: add it as a correction.`);
    }
    const pack = {
      schema: 1, id: L.id, key: L.key, name: meta.name, edition: L.edition, version: PACK_VERSION, effective: L.effective, reviewBy: REVIEW_BY,
      regions: L.regions, verticals: L.verticals, unit: meta.unit, assessor: meta.assessor, note: meta.note,
      scope: meta.extra || SCOPE[L.key] || '',
      groups: Object.fromEntries(Object.entries(meta.groups || {}).map(([k, v]) => [String(k), v])),
      strict: L.strict || [],
    };
    if (meta.lead) pack.lead = meta.lead;
    if (L.banner) pack.banner = L.banner;
    for (const c of CORRECTIONS.filter(x => x.pack === L.id)) {
      if (c.control) {
        const row = controls.find(x => x.id === c.control);
        if (!row) throw new Error(`${c.ref}: control ${c.control} is not in ${L.file}.json`);
        if (c.remove) controls.splice(controls.indexOf(row), 1);   // M8: a row that is not a control of the framework
        else Object.assign(row, JSON.parse(JSON.stringify(c.set)));
      }
      if (c.pack_set) Object.assign(pack, JSON.parse(JSON.stringify(c.pack_set)));
      // C23 (S7e): new row groups and a new row order; row content is unchanged.
      if (c.rowGroups) for (const row of controls) if (c.rowGroups[row.id]) row.group = c.rowGroups[row.id];
      if (c.order) {
        if (c.order.length !== controls.length || !controls.every(r => c.order.includes(r.id))) throw new Error(`${c.ref}: the new ${L.id} order must list every row once`);
        controls.sort((a, b) => c.order.indexOf(a.id) - c.order.indexOf(b.id));
      }
      const fields = [...(c.remove ? ['removed'] : Object.keys(c.set || c.pack_set || {})), ...(c.rowGroups ? ['group'] : []), ...(c.order ? ['order'] : [])];
      corrections.push({ ref: c.ref, control: c.control, fields, affectsStatus: c.affectsStatus, why: c.why });
    }
    // A10: plain assessor language over every row; each row it changes is logged as C12 (merged with an explicit C12).
    for (const row of controls) {
      const changed = PLAIN_FIELDS.filter(f => typeof row[f] === 'string' && plain(row[f]) !== row[f]);
      if (!changed.length) continue;
      for (const f of changed) row[f] = plain(row[f]);
      const prev = corrections.find(x => x.ref === 'C12' && x.control === row.id);
      if (prev) prev.fields = [...new Set([...prev.fields, ...changed])];
      else corrections.push({ ref: 'C12', control: row.id, fields: changed, affectsStatus: false, why: 'Plain assessor language: a note written for the Ops Portal\'s developers (its page, source files or launchpoints) was rewritten or removed.' });
    }
    // S26: source and wording rewrites (verification.md), logged per row under their C-ref (merged with an explicit one).
    for (const w of REWRITES.filter(x => x.pack === L.id)) {
      let hits = 0;
      for (const row of controls) {
        if (w.control && row.id !== w.control) continue;
        if (typeof row[w.field] !== 'string' || !row[w.field].includes(w.from)) continue;
        row[w.field] = row[w.field].split(w.from).join(w.to);
        hits++;
        const prev = corrections.find(x => x.ref === w.ref && x.control === row.id);
        if (prev) prev.fields = [...new Set([...prev.fields, w.field])];
        else corrections.push({ ref: w.ref, control: row.id, fields: [w.field], affectsStatus: false, why: w.why });
      }
      if (!hits) throw new Error(`${w.ref}: rewrite of ${L.id} ${w.field} no longer matches any row`);
    }
    // S4, S12: per-row presentation fields (reference line, badge, automatic-fail flag). No status effect.
    for (const [id, f] of Object.entries(ROW_FIELDS[L.id] || {})) {
      const row = controls.find(x => x.id === id);
      if (!row) throw new Error(`ROW_FIELDS: ${L.id} has no row ${id}`);
      Object.assign(row, f);
    }
    if (L.id === 'hipaa') for (const row of controls) row.badge = hipaaBadge(row);
    // Re-check N1/M7: an explicit `outside` block where the report's type/owner inference contradicts the row text.
    for (const [id, o] of Object.entries(OUTSIDE[L.id] || {})) {
      const row = controls.find(x => x.id === id);
      if (!row) throw new Error(`OUTSIDE: ${L.id} has no row ${id}`);
      if (!['attest', 'not_assessed'].includes(row.rating)) throw new Error(`OUTSIDE: ${L.id} ${id} is ${row.rating}; an outside block is for attest or not_assessed rows`);
      row.outside = JSON.parse(JSON.stringify(o));
      corrections.push({ ref: 'N1', control: id, fields: ['outside'], affectsStatus: false,
        why: 'Re-check N1/M7 (2 Dec 2026): the outside-view type and owner were inferred and contradicted the row text; the row now states who closes it and with what evidence.' });
    }
    // M6: the MFA registration caveat on every MFA-backed row, logged per row (merged with an earlier M6 entry).
    for (const row of controls) {
      const changed = mfaCaveat(row, r => r.checks || []);
      if (!changed.length) continue;
      corrections.push({ ref: 'M6', control: row.id, fields: changed, affectsStatus: false,
        why: 'MFA is read as registration, not enforcement; the caveat was printed only in some rows (2 Dec review M6). Now carried as row data (`caveats`) and in the gap on every row an MFA check backs.' });
    }
    // S1: the framework-native report block (view, wording, vocabulary, super-groups, lint phrases).
    if (REPORT[L.id]) pack.report = JSON.parse(JSON.stringify(REPORT[L.id]));
    // Governance: the vendored POLICY questions for this framework, then the new cross-walks.
    const governance = [];
    for (const q of COMPLIANCE.POLICY) {
      const refs = q.refs[L.key] || [];
      if (refs.length) governance.push({ lcc: POLICY_LCC[q.key], origin: 'policy', refs: [...refs] });
    }
    for (const [lcc, refs] of Object.entries(CROSSWALK)) if (refs[L.key]) governance.push({ lcc, origin: 'crosswalk', refs: [...refs[L.key]] });
    pack.governance = governance;
    pack.sources = [...new Set(controls.flatMap(c => urlsIn(c.source)))];
    pack.corrections = corrections;
    pack.generatedFrom = { file: `src/main/engine/frameworks/${L.file}.json`, sha256: sha256(bytes), opsPortal: '0.7.0' };
    const problems = lintPack({ pack, controls });
    if (problems.length) throw new Error(`Developer notes left in ${L.id} (add a PLAIN rewrite):\n  ${problems.join('\n  ')}`);
    out[L.id] = { pack, controls };
  }
  return out;
}

// CE+ (WP7, hand-written) is an overlay of CE: its first rows must be the CE rows exactly (test/packs-new.test.js).
// So every CE correction reaches CE+ here: the CE rows are re-copied and the CE+ test-case rows after them are kept.
function cePlusControls(ceControls, dir) {
  const f = path.join(dir, 'ce-plus', 'controls.json');
  let cur;
  try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  const ids = new Set(ceControls.map(c => c.id));
  return [...JSON.parse(JSON.stringify(ceControls)), ...cur.filter(c => !ids.has(c.id))];
}

const text = v => JSON.stringify(v, null, 2) + '\n';

// Write (or, with check, compare) every pack. Returns the list of files that differ from a fresh build.
function run({ check = false, dir = PACKS } = {}) {
  const built = build();
  const differ = [];
  const files = Object.entries(built).flatMap(([id, { pack, controls }]) => [[id, 'pack.json', pack], [id, 'controls.json', controls]]);
  const plus = cePlusControls(built.ce.controls, dir);
  if (plus) files.push(['ce-plus', 'controls.json', plus]);
  for (const [id, name, value] of files) {
    {
      const f = path.join(dir, id, name);
      let cur = null;
      try { cur = fs.readFileSync(f, 'utf8'); } catch {}
      if (cur === text(value)) continue;
      differ.push(path.relative(ROOT, f));
      if (!check) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text(value)); }
    }
  }
  return differ;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  const differ = run({ check });
  if (check) {
    for (const f of differ) console.log(`out of date: ${f}`);
    console.log(`${differ.length} pack file(s) differ from a fresh build`);
    process.exit(differ.length ? 1 : 0);
  }
  console.log(differ.length ? `wrote ${differ.length} file(s):\n  ${differ.join('\n  ')}` : 'packs already up to date');
}

module.exports = { build, run, LEGACY, CORRECTIONS, ALREADY, POLICY_LCC, CROSSWALK, PACK_VERSION, REVIEW_BY, PLAIN, plain, LINT, lintPack, OPS_PAGE_NAMES,
  ASSESSOR, REPORT, ROW_FIELDS, REWRITES, HIPAA_STANDARDS, INS_ROWS, reportStrings, CAVEATS, MFA_CHECKS, mfaCaveat };
