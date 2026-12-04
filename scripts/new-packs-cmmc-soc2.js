#!/usr/bin/env node
// One-off source for the two v0.2 content packs (4 Dec 2026, owner request): CMMC Level 1 (`cmmc-l1`) and SOC 2
// readiness (`soc2`). Like gdpr32 and ce-plus, these packs are hand-written content, not generated from the vendored
// Ops Portal catalogues (build-packs.js leaves them alone). This script writes src/main/packs/<id>/pack.json and
// controls.json so the content lives in one reviewable file; run it again after editing.
//   node scripts/new-packs-cmmc-soc2.js
// Rows cite common controls (`lccs`), never raw check keys. Ratings: partial = Liongard tests part of it; attest =
// a statement the client or IT provider records (governance LCCs only); not_assessed = outside what Liongard sees.
const fs = require('node:fs');
const path = require('node:path');
const PACKS = path.join(__dirname, '../src/main/packs');
const VERSION = '2026.12', REVIEW = '2027-06-01';

// ---------- CMMC Level 1 ----------
const FAR = 'https://www.ecfr.gov/current/title-48/chapter-1/subchapter-H/part-52/subpart-52.2/section-52.204-21';
const CMMC_RULE = 'https://www.ecfr.gov/current/title-32/subtitle-A/chapter-I/subchapter-G/part-170';
const src = (n, r) => `FAR 52.204-21(b)(1)(${n}) (clause dated Nov 2021); CMMC identifier and NIST SP 800-171 r2 ${r} from 32 CFR 170.15(c)(1)(ii), Table 2. ${FAR} and ${CMMC_RULE} (both checked 4 Dec 2026, eCFR current to 2 Dec 2026)`;
const cm = (id, n, r, group, name, summary, rating, lccs, tested, gap, outside) => ({ id, xref: `NIST SP 800-171 r2 ${r}`, name, summary, rating, lccs, tested, gap, source: src(n, r), group, ...(outside ? { outside } : {}) });
const CMMC_ROWS = [
  cm('AC.L1-b.1.i', 'i', '3.1.1', 'AC', 'Only authorised users, processes and devices can access the systems',
    'Limit information system access to authorized users, processes acting on behalf of authorized users, or devices (including other information systems).', 'partial',
    ['LCC-ID-06', 'LCC-ID-07', 'LCC-EP-01'],
    'Enabled accounts that have not signed in for 90 days or are reported stale; disabled accounts still present in other tools; endpoints on the network with no RMM, EDR or agent.',
    'Not tested: whether each account is authorised (there is no list of authorised users to compare with), service and process accounts, device authentication to the network (for example 802.1X), and systems that don’t report to Liongard. Liongard can’t tell which systems process Federal Contract Information (FCI); the client declares the assessment scope.'),
  cm('AC.L1-b.1.ii', 'ii', '3.1.2', 'AC', 'Users can only run the transactions and functions they are allowed to',
    'Limit information system access to the types of transactions and functions that authorized users are permitted to execute.', 'partial',
    ['LCC-ID-04'],
    'Whether top-level admin roles are held by everyday accounts, a sign that access isn’t limited to the functions each user needs.',
    'Not tested: the contractor’s definition of what each role may do (3.1.2[a]), application and file-share permissions, and least privilege beyond admin roles.'),
  cm('AC.L1-b.1.iii', 'iii', '3.1.20', 'AC', 'Connections to and use of external systems are verified and controlled',
    'Verify and control/limit connections to and use of external information systems.', 'not_assessed', [],
    'Nothing technical.',
    'Personal devices, third-party and cloud systems used with FCI, and the rules for connecting to them are outside what Liongard reads.',
    { type: 'policy', owner: 'client', evidence: 'The list of external systems used with FCI (cloud, personal devices, partner systems) and the rule that limits their use.' }),
  cm('AC.L1-b.1.iv', 'iv', '3.1.22', 'AC', 'Information posted on public systems is controlled',
    'Control information posted or processed on publicly accessible information systems.', 'not_assessed', [],
    'Nothing technical.',
    'Who may post to public websites and social media, and the review that keeps FCI off them, are processes Liongard can’t see.',
    { type: 'policy', owner: 'client', evidence: 'Who may post to public sites, and a record of the review that keeps FCI off them.' }),
  cm('IA.L1-b.1.v', 'v', '3.5.1', 'IA', 'Users, processes and devices are identified',
    'Identify information system users, processes acting on behalf of users, or devices.', 'not_assessed', [],
    'Nothing scored. Liongard’s device and identity inventories (listed in the evidence annex of a CIS or CSF report) can support 3.5.1[a] and [c], but don’t show that every user, process and device is identified. Unmanaged devices are judged under AC.L1-b.1.i, not here: a device a discovery tool lists is identified.',
    'Shared or generic accounts, service and process identities, and devices that never appear to a discovery tool.',
    { type: 'policy', owner: 'msp', evidence: 'The account and device inventory of each in-scope system, with service accounts named.' }),
  cm('IA.L1-b.1.vi', 'vi', '3.5.2', 'IA', 'Identities are authenticated before access is allowed',
    'Authenticate (or verify) the identities of those users, processes, or devices, as a prerequisite to allowing access to organizational information systems.', 'not_assessed', [],
    'Nothing scored. Liongard reports MFA registration, but Level 1 does not require MFA, so MFA results are not used to judge this requirement.',
    'Whether every system asks for a password or other authenticator before access, default passwords changed, and device authentication. Liongard’s MFA registration data (in a CIS or CSF report) shows which accounts use a second factor; Level 1 doesn’t require MFA, so it isn’t scored here.',
    { type: 'policy', owner: 'msp', evidence: 'The sign-in policy of each in-scope system (directory password policy export), and confirmation that default passwords were changed.' }),
  cm('MP.L1-b.1.vii', 'vii', '3.8.3', 'MP', 'Media holding FCI is sanitised or destroyed before disposal or reuse',
    'Sanitize or destroy information system media containing Federal Contract Information before disposal or release for reuse.', 'not_assessed', [],
    'Nothing technical.',
    'Disposal and reuse of disks, laptops, phones and paper is a process with records (for example certificates of destruction) that Liongard can’t see.',
    { type: 'physical', owner: 'client', evidence: 'Sanitisation or destruction records (certificates of destruction) for disposed or reused media.' }),
  cm('PE.L1-b.1.viii', 'viii', '3.10.1', 'PE', 'Physical access to systems and equipment is limited to authorised people',
    'Limit physical access to organizational information systems, equipment, and the respective operating environments to authorized individuals.', 'attest',
    ['LCC-GV-09'], 'Nothing technical.', 'Recorded as a statement (governance: physical access is controlled).'),
  cm('PE.L1-b.1.ix', 'ix', '3.10.3, 3.10.4, 3.10.5', 'PE', 'Visitors are escorted and physical access is logged and controlled',
    'Escort visitors and monitor visitor activity; maintain audit logs of physical access; and control and manage physical access devices.', 'attest',
    ['LCC-GV-09'], 'Nothing technical.', 'Recorded as a statement (governance: physical access is controlled), with the visitor log and key or badge records as evidence.'),
  cm('SC.L1-b.1.x', 'x', '3.13.1', 'SC', 'Communications are monitored, controlled and protected at the boundaries',
    'Monitor, control, and protect organizational communications (i.e., information transmitted or received by organizational information systems) at the external boundaries and key internal boundaries of the information systems.', 'partial',
    ['LCC-NW-01'],
    'Network devices Liongard inspects (firewalls, and also switches, access points and network monitors): critical findings such as expired security subscriptions or firmware. Firewall rules aren’t read.',
    'Not tested: the firewall rules themselves, key internal boundaries, cloud network controls, and boundaries Liongard doesn’t inspect.'),
  cm('SC.L1-b.1.xi', 'xi', '3.13.5', 'SC', 'Public-facing systems are on separate subnetworks',
    'Implement subnetworks for publicly accessible system components that are physically or logically separated from internal networks.', 'not_assessed', [],
    'Nothing technical.',
    'Network segmentation (DMZ or VLAN design) isn’t read from the inspectors. Confirm it from the network design; with no public-facing systems this requirement is NOT APPLICABLE, which counts as MET.',
    { type: 'policy', owner: 'msp', evidence: 'A network diagram showing public-facing systems in a separate DMZ or VLAN, or a statement that there are none (N/A).' }),
  cm('SI.L1-b.1.xii', 'xii', '3.14.1', 'SI', 'System flaws are identified, reported and corrected in time',
    'Identify, report, and correct information and information system flaws in a timely manner.', 'partial',
    ['LCC-EP-05', 'LCC-EP-04'],
    'Windows updates waiting on agent-reporting endpoints, and devices on an operating system past end of support.',
    'Not tested: application and firmware patching, macOS and Linux updates, how fast flaws are fixed (no severity or age is read), and vulnerability scanning.'),
  cm('SI.L1-b.1.xiii', 'xiii', '3.14.2', 'SI', 'Malicious code protection is in place',
    'Provide protection from malicious code at appropriate locations within organizational information systems.', 'partial',
    ['LCC-EP-02'],
    'An EDR or active antivirus on each managed endpoint that reports protection data.',
    'Not tested: email and web filtering, servers and endpoints that don’t report protection, and unmanaged endpoints.'),
  cm('SI.L1-b.1.xiv', 'xiv', '3.14.4', 'SI', 'Malicious code protection is kept up to date',
    'Update malicious code protection mechanisms when new releases are available.', 'not_assessed', [],
    'Nothing scored. Liongard’s Windows agent reports Microsoft Defender’s signatures-out-of-date flag, but no check uses it yet.',
    'Signature and engine currency of every anti-malware product on in-scope endpoints.',
    { type: 'integration', owner: 'msp', evidence: 'An AV/EDR console export showing signature and engine version and last update per endpoint.' }),
  cm('SI.L1-b.1.xv', 'xv', '3.14.5', 'SI', 'Systems are scanned periodically and files from outside are scanned in real time',
    'Perform periodic scans of the information system and real-time scans of files from external sources as files are downloaded, opened, or executed.', 'partial',
    ['LCC-EP-02'],
    'An anti-malware product reported on each managed endpoint that reports protection data, and Microsoft Defender’s real-time protection not reported off. Real-time status of third-party products isn’t read.',
    'Not tested: the defined scan frequency (3.14.5[a]), evidence that scans ran (3.14.5[b]), and scanning on endpoints that don’t report protection.'),
];
const CMMC = {
  schema: 1, id: 'cmmc-l1', key: 'CMMCL1', name: 'CMMC Level 1',
  edition: 'CMMC Level 1 (32 CFR Part 170): the 15 FAR 52.204-21 basic safeguarding requirements',
  version: VERSION, effective: '2024-12-16', reviewBy: REVIEW,
  regions: ['US'], verticals: ['defence', 'publicSector', 'any'],
  unit: 'requirements',
  assessor: 'the contractor’s own annual self-assessment, affirmed in SPRS by a senior official',
  note: 'The 15 Level 1 security requirements that protect Federal Contract Information (FCI), as listed in FAR 52.204-21(b)(1) and adopted by 32 CFR 170.14(c)(2). Each is shown with its CMMC identifier and the NIST SP 800-171 r2 requirement it matches.',
  lead: 'At Level 1 every requirement must be MET: there is no partial credit and no plan of action. Liongard shows the state of some technical safeguards on the systems that report to it; the rest are the contractor’s processes and physical controls, recorded as statements.',
  scope: 'Assesses only the technical safeguards Liongard can see on the systems that report to it. It does not identify which systems process, store or transmit Federal Contract Information; the contractor declares the assessment scope. It is not a CMMC self-assessment result, an SPRS entry or an affirmation, and it is not a Level 2 (NIST SP 800-171, CUI) assessment. Liongard cannot inspect Microsoft 365 GCC High tenants. Results cover every system Liongard sees. Systems that don’t handle FCI, and Specialized Assets (IoT, OT, government-furnished and test equipment), are outside Level 1 scope (32 CFR 170.19(b)) and may be among the devices counted here.',
  groups: { AC: 'Access Control (AC)', IA: 'Identification and Authentication (IA)', MP: 'Media Protection (MP)', PE: 'Physical Protection (PE)', SC: 'System and Communications Protection (SC)', SI: 'System and Information Integrity (SI)' },
  strict: [],
  report: {
    view: 'table', rowNoun: 'Requirement',
    refLabel: 'NIST SP 800-171 r2 = the matching requirement in NIST SP 800-171 Revision 2, as the CMMC Level 1 identifiers state.',
    notOfficial: 'Mapped to CMMC Level 1 terms. Not a CMMC self-assessment, an SPRS score or an affirmation of compliance.',
    disclaimers: [
      'Only the contractor’s own Level 1 self-assessment, affirmed in SPRS by a senior official, establishes CMMC Level 1 status.',
      'At Level 1 every requirement must be MET; IN PART means not met until it is fixed.',
      'Which systems handle Federal Contract Information, and so are in scope, is the contractor’s decision.',
      'Liongard cannot inspect Microsoft 365 GCC High tenants.',
      'Results cover every system Liongard sees. Systems that don’t handle FCI, and Specialized Assets (IoT, OT, government-furnished and test equipment), are outside Level 1 scope (32 CFR 170.19(b)) and may be among the devices counted here.',
      'Evidence for a CMMC assessment must be final, not draft (32 CFR 170.24(b)(1)); a contractor that relies on an issued version of this report must keep it for six years from its CMMC Status Date (170.15(c)(2)).',
    ],
    vocab: {
      label: 'Nearest CMMC result', owner: 'client',
      map: { pass: 'MET, on what Liongard tested', inpart: 'Not shown as MET: fix any gap, evidence the untested objectives', fail: 'NOT MET', risk: 'NOT MET unless fixed under an operational plan of action', attested: 'Contractor’s statement recorded (the contractor decides MET)', awaiting: 'Contractor to confirm', na: 'Contractor to confirm', noEvidence: 'Contractor to confirm' },
      notes: { inpart: 'Level 1 scores each requirement MET or NOT MET in its entirety; read IN PART as not yet shown as MET.', risk: 'A POA&M is never allowed at Level 1. A temporary deficiency being fixed under an operational plan of action, or an enduring exception, can still be MET (32 CFR 170.24(b)(1)).', attested: 'At Level 1 the contractor is the assessor and keeps the evidence. NOT APPLICABLE (for example SC.L1-b.1.xi with no public-facing systems) counts as MET (170.24(b)(3)).' },
    },
    lint: ['CMMC certified', 'CMMC compliant', 'CMMC Level 1 (certified|compliant|achieved)', 'C3PAO', 'SPRS score of 110', 'Final Level 1 Self', 'CMMC Status', 'affirm(s|ed)? (continuing )?compliance', 'all (15 )?requirements (are )?MET'],
  },
  governance: [
    { lcc: 'LCC-GV-09', origin: 'crosswalk', refs: ['PE.L1-b.1.viii', 'PE.L1-b.1.ix'] },
    { lcc: 'LCC-GV-11', origin: 'crosswalk', refs: ['AC.L1-b.1.i'] },
  ],
  sources: [FAR, CMMC_RULE],
  corrections: [
    { ref: 'F3', control: 'SI.L1-b.1.xiv', fields: ['rating', 'lccs', 'tested', 'gap', 'outside'], affectsStatus: true, why: 'The malware check reads presence and on/off only, never signature currency (4 Dec review F3). Now not assessed, with an AV/EDR console export as the evidence.' },
    { ref: 'F4', control: 'IA.L1-b.1.v', fields: ['rating', 'lccs', 'tested', 'gap', 'outside'], affectsStatus: true, why: 'Unmanaged-but-discovered devices are identified, so EP-01 cannot fail 3.5.1 (4 Dec review F4). Now not assessed; unmanaged devices stay under AC.L1-b.1.i.' },
    { ref: 'F1', control: null, fields: ['report'], affectsStatus: false, why: 'IN PART (Liongard tests only part, nothing may have failed) no longer prints a bare NOT MET (4 Dec review F1). Risk, attested and notes follow 32 CFR 170.24(b) (F7, F8).' },
  ],
};

// ---------- SOC 2 readiness (Security: the Common Criteria) ----------
const TSC = 'https://www.aicpa-cima.com/resources/download/2017-trust-services-criteria-with-revised-points-of-focus-2022';
const tsc = id => `AICPA Trust Services Criteria (2017, with revised points of focus, 2022), ${id}. Names here are paraphrased; the licensed AICPA text is not reproduced. ${TSC} (checked 4 Dec 2026)`;
const sc = (id, group, name, rating, lccs, tested, gap, outside) => ({ id, name, rating, lccs, tested, gap, source: tsc(id), group, ...(outside ? { outside } : {}) });
const ST = 'Recorded as a statement';
const SOC2_ROWS = [
  sc('CC1.1', 'CC1', 'Commitment to integrity and ethical values', 'not_assessed', [], 'Nothing technical.', 'Integrity and ethical values are shown by a code of conduct and how it is enforced, which Liongard can’t see. An information security policy is not a code of conduct.', { type: 'policy', owner: 'client', evidence: 'Code of conduct, staff acknowledgements, and how breaches of it are handled.' }),
  sc('CC1.2', 'CC1', 'Board independence and oversight of internal control', 'not_assessed', [], 'Nothing technical.', 'Governance structure and board oversight are outside what Liongard sees.', { type: 'policy', owner: 'client', evidence: 'Board or owner minutes showing oversight of internal control and security.' }),
  sc('CC1.3', 'CC1', 'Structures, reporting lines and responsibilities set by management', 'attest', ['LCC-GV-06'], 'Nothing technical.', `${ST} (governance: a named person is responsible for information security).`),
  sc('CC1.4', 'CC1', 'Attracting, developing and keeping competent people', 'not_assessed', [], 'Nothing technical.', 'Hiring, background checks and competence are HR processes. Security awareness training is shown under CC2.2.', { type: 'policy', owner: 'client', evidence: 'Hiring, background-check and competence records (HR).' }),
  sc('CC1.5', 'CC1', 'People held accountable for their internal control responsibilities', 'attest', ['LCC-GV-06'], 'Nothing technical.', `${ST} (governance: a named person is responsible for information security).`),
  sc('CC2.1', 'CC2', 'Relevant, quality information is used to support internal control', 'attest', ['LCC-GV-07', 'LCC-GV-11'], 'Nothing technical.', `${ST} (governance: data is inventoried and classified; the systems in scope are declared).`),
  sc('CC2.2', 'CC2', 'Security information and responsibilities are communicated internally', 'partial', ['LCC-PE-01'],
    'Security awareness training enrolment for licensed users, where a training platform (for example KnowBe4) reports to Liongard.',
    'Not tested: policy acknowledgement, internal communication of responsibilities and how security issues are reported internally.'),
  sc('CC2.3', 'CC2', 'Relevant matters are communicated with external parties', 'attest', ['LCC-GV-12'], 'Nothing technical.', `${ST} (governance: a breach notification process is in place), with customer and supplier commitments as evidence.`),
  sc('CC3.1', 'CC3', 'Objectives are specified clearly enough to identify risks', 'attest', ['LCC-GV-01'], 'Nothing technical.', `${ST} (governance: a risk assessment was done in the last 12 months), with the documented objectives (service commitments and system requirements) it was based on.`),
  sc('CC3.2', 'CC3', 'Risks to objectives are identified and analysed', 'attest', ['LCC-GV-01'], 'Nothing technical.', `${ST} (governance: a risk assessment was done in the last 12 months).`),
  sc('CC3.3', 'CC3', 'The potential for fraud is considered when assessing risk', 'not_assessed', [], 'Nothing technical.', 'Fraud risk assessment is outside what Liongard sees.', { type: 'policy', owner: 'client', evidence: 'The risk assessment’s fraud-risk section.' }),
  sc('CC3.4', 'CC3', 'Changes that could affect internal control are identified and assessed', 'attest', ['LCC-GV-01'], 'Nothing technical.', `${ST} (governance: a risk assessment was done in the last 12 months), with the record of how significant business, leadership and technology changes were assessed.`),
  sc('CC4.1', 'CC4', 'Internal control is evaluated through ongoing or separate evaluations', 'attest', ['LCC-GV-08'], 'Nothing technical.', `${ST} (governance: vulnerability scanning and penetration testing are done), with internal audit or control reviews as evidence.`),
  sc('CC4.2', 'CC4', 'Control deficiencies are evaluated and communicated in time', 'not_assessed', [], 'Nothing technical.', 'How deficiencies are tracked and reported to management is a process Liongard can’t see.', { type: 'policy', owner: 'client', evidence: 'The deficiency log and how it is reported to management.' }),
  sc('CC5.1', 'CC5', 'Control activities are selected and developed to reduce risk', 'attest', ['LCC-GV-02'], 'Nothing technical.', `${ST} (governance: an approved information security policy).`),
  sc('CC5.2', 'CC5', 'General controls over technology are selected and developed', 'attest', ['LCC-GV-02'], 'Nothing technical.', `${ST} (governance: an approved information security policy). The technical controls themselves are shown under CC6 to CC8.`),
  sc('CC5.3', 'CC5', 'Control activities are deployed through policies and procedures', 'attest', ['LCC-GV-02'], 'Nothing technical.', `${ST} (governance: an approved information security policy).`),
  sc('CC6.1', 'CC6', 'Logical access security over information assets', 'partial', ['LCC-EP-01', 'LCC-ID-02', 'LCC-EP-07'],
    'Endpoints with no RMM, EDR or agent (the asset inventory), MFA on every account with admin rights, and no open BitLocker alert or tool reporting disk encryption off on Windows endpoints with the Liongard agent (encryption status itself isn’t read).',
    'Not tested: access control in applications and databases, network segmentation, macOS FileVault and endpoints without the agent, encryption of servers, databases and cloud storage, and key management. MFA is read as registration, not enforcement.'),
  sc('CC6.2', 'CC6', 'Users are registered, authorised and removed', 'partial', ['LCC-ID-07', 'LCC-ID-06'],
    'Disabled accounts still present in other tools, and enabled accounts unused for 90 days or more.',
    'Not tested: the approval records for new access, and how quickly leavers are removed (no leaver dates are read).'),
  sc('CC6.3', 'CC6', 'Access is granted, changed and removed by role, with least privilege', 'partial', ['LCC-ID-04'],
    'Whether top-level admin roles sit on dedicated admin accounts.',
    'Not tested: role design, segregation of duties, and periodic access reviews.'),
  sc('CC6.4', 'CC6', 'Physical access to facilities and assets is restricted', 'attest', ['LCC-GV-09'], 'Nothing technical.', `${ST} (governance: physical access is controlled). For hosted systems the provider’s physical controls are usually carved out of the examination; the client reviews the provider’s SOC report (see CC9.2).`),
  sc('CC6.5', 'CC6', 'Protections stay on assets until their data can no longer be read or recovered', 'not_assessed', [], 'Nothing technical.', 'Secure disposal of equipment and media is a process with records Liongard can’t see.', { type: 'physical', owner: 'client', evidence: 'Asset disposal and data-destruction records.' }),
  sc('CC6.6', 'CC6', 'Protection against threats from outside the system boundary', 'partial', ['LCC-NW-01', 'LCC-ID-01'],
    'Network devices Liongard inspects (firewalls, and also switches, access points and network monitors): critical findings such as expired security subscriptions or firmware; and MFA for every person. Firewall rules aren’t read. Email anti-spoofing (SPF, DKIM, DMARC) protects recipients of the client’s mail rather than the system boundary, so it isn’t scored here.',
    'Not tested: firewall rules, remote access design, web application protection, and external attack surface. MFA is read as registration, not enforcement.'),
  sc('CC6.7', 'CC6', 'Movement and removal of information is restricted and protected', 'partial', ['LCC-EP-07'],
    'No open BitLocker alert, and no tool reporting disk encryption off, on Windows endpoints with the Liongard agent. Encryption status itself isn’t read.',
    'Not tested: macOS FileVault and endpoints without the agent, encryption in transit (TLS, VPN), email encryption, data loss prevention, and removable media controls.'),
  sc('CC6.8', 'CC6', 'Unauthorised or malicious software is prevented or detected', 'partial', ['LCC-EP-02'],
    'An EDR or active antivirus on each managed endpoint that reports protection data.',
    'Not tested: application allow-listing, software installation rights, and endpoints that don’t report protection.'),
  sc('CC7.1', 'CC7', 'Configuration changes and new vulnerabilities are detected', 'partial', ['LCC-EP-05', 'LCC-EP-04'],
    'Windows updates waiting on agent-reporting endpoints, and operating systems past end of support.',
    'Not tested: configuration baselines and change detection, vulnerability scanning results, and application patching.'),
  sc('CC7.2', 'CC7', 'System components are monitored for anomalies', 'partial', ['LCC-EP-03'],
    'An EDR sensor on every managed endpoint.',
    'Not tested: log collection and review, SIEM or alert monitoring, and whether anyone acts on alerts.'),
  sc('CC7.3', 'CC7', 'Security events are evaluated to decide whether they are incidents', 'attest', ['LCC-GV-03'], 'Nothing technical.', `${ST} (governance: an incident response plan is written and tested).`),
  sc('CC7.4', 'CC7', 'Security incidents are responded to under a defined programme', 'attest', ['LCC-GV-03'], 'Nothing technical.', `${ST} (governance: an incident response plan is written and tested).`),
  sc('CC7.5', 'CC7', 'Recovery from security incidents', 'partial', ['LCC-BK-01'],
    'Backup systems reporting to Liongard, and failed or warning backup jobs in their data.',
    'Not tested: restore testing (asked as a statement under CC9.1), recovery plans and lessons learned. Backup and recovery are also covered by the Availability criteria (A1.2, A1.3), which are not in this pack.'),
  sc('CC8.1', 'CC8', 'Changes to systems are authorised, tested, approved and implemented', 'attest', ['LCC-GV-10'], 'Nothing technical.', `${ST} (governance: changes to systems are approved and recorded).`),
  sc('CC9.1', 'CC9', 'Risks from business disruption are identified and mitigated', 'attest', ['LCC-GV-01', 'LCC-GV-04'], 'Nothing technical.', `${ST} (governance: a risk assessment was done; restoring from backup has been tested).`),
  sc('CC9.2', 'CC9', 'Risks from vendors and business partners are assessed and managed', 'attest', ['LCC-GV-05'], 'Nothing technical.', `${ST} (governance: suppliers’ security risk is reviewed).`),
];
const SOC2 = {
  schema: 1, id: 'soc2', key: 'SOC2', name: 'SOC 2 readiness (Security)',
  edition: 'AICPA Trust Services Criteria (2017, revised points of focus 2022): Security, the Common Criteria CC1 to CC9',
  version: VERSION, effective: '2022-10-31', reviewBy: '2027-02-01',   // after the 2027 TSC comment period closes (15 Jan 2027)
  regions: ['US', 'UK', 'EU', 'AU', 'ZA', 'Other'], verticals: ['any'],
  unit: 'criteria',
  assessor: 'an independent CPA firm, in a SOC 2 examination',
  note: 'The 33 Common Criteria (the Security category), which apply in every SOC 2 examination whichever categories are in scope. The Availability, Confidentiality, Processing Integrity and Privacy criteria are not in this pack.',
  lead: 'SOC 2 is an examination by a CPA firm of the service organisation’s own description of its system and the controls it chose. Most of the Common Criteria are about governance, risk and process. Liongard shows the state of some technical controls on the systems that report to it, at one point in time; the rest are recorded as statements. The criteria are applied to the client’s service commitments and system requirements. Where the MSP runs controls (patching, EDR, backups), the MSP is usually a subservice organisation, and the auditor will ask for its SOC report or test its controls.',
  banner: 'The AICPA has exposed proposed 2027 Trust Services Criteria (announced 28 Oct 2026; comments to 15 Jan 2027). If approved they apply to SOC 2 engagements beginning on or after 31 Dec 2027, with early adoption allowed. The draft consolidates and renumbers the Common Criteria, so this pack’s CC references will change. This pack uses the 2017 criteria (revised points of focus, 2022), which apply to current engagements.',
  scope: 'A readiness view only. It does not describe the system or set its boundaries (the service organisation does), does not test how controls operated over a period (a Type 2 examination does), and covers only the Security category. It is not a SOC 2 report or a CPA’s opinion. Liongard can’t tell which systems are inside the SOC 2 system boundary; the client declares that.',
  groups: { CC1: 'CC1 · Control environment', CC2: 'CC2 · Communication and information', CC3: 'CC3 · Risk assessment', CC4: 'CC4 · Monitoring activities', CC5: 'CC5 · Control activities', CC6: 'CC6 · Logical and physical access', CC7: 'CC7 · System operations', CC8: 'CC8 · Change management', CC9: 'CC9 · Risk mitigation' },
  strict: [],
  report: {
    view: 'table', rowNoun: 'Criterion',
    notOfficial: 'Mapped to AICPA Trust Services Criteria terms. Not a SOC 2 report, a description of the system or a CPA’s opinion.',
    disclaimers: [
      'Only a SOC 2 examination by an independent CPA firm results in a SOC 2 report.',
      'Evidence is from one pull at one point in time; a Type 2 examination tests how controls operated over a period.',
      'Nor is it a Type 1 examination: a Type 1 report is a CPA’s opinion on the system description and on whether controls are suitably designed, at a date.',
      'The service organisation chooses its controls and describes its system; this report does neither.',
      'Trust Services Criteria © AICPA. Criterion names are paraphrased here; the licensed text is not reproduced.',
    ],
    vocab: {
      label: 'Readiness reading', owner: 'client',
      map: { pass: 'Evidence seen for the tested part', inpart: 'Not yet shown: close any gap listed, and evidence the untested part', fail: 'Gap to close before the examination', risk: 'Gap the client accepts (may be a deviation or a qualified opinion)', attested: 'Client to evidence', awaiting: 'Client to evidence', na: 'Client to evidence', noEvidence: 'Client to evidence' },
    },
    lint: ['SOC 2 certified', 'SOC 2 compliant', 'SOC 2 certification', 'unqualified opinion', 'clean opinion', 'SOC 2 Type (1|2|I|II) report', 'SOC 2 (ready|audited|passed)', 'passed (a |the )?SOC 2', 'AICPA (certified|approved)'],
    bannerInResults: true,
  },
  governance: [
    { lcc: 'LCC-GV-01', origin: 'crosswalk', refs: ['CC3.1', 'CC3.2', 'CC3.4', 'CC9.1'] },
    { lcc: 'LCC-GV-02', origin: 'crosswalk', refs: ['CC5.1', 'CC5.2', 'CC5.3'] },
    { lcc: 'LCC-GV-03', origin: 'crosswalk', refs: ['CC7.3', 'CC7.4'] },
    { lcc: 'LCC-GV-04', origin: 'crosswalk', refs: ['CC9.1'] },
    { lcc: 'LCC-GV-05', origin: 'crosswalk', refs: ['CC9.2'] },
    { lcc: 'LCC-GV-06', origin: 'crosswalk', refs: ['CC1.3', 'CC1.5'] },
    { lcc: 'LCC-GV-07', origin: 'crosswalk', refs: ['CC2.1'] },
    { lcc: 'LCC-GV-08', origin: 'crosswalk', refs: ['CC4.1'] },
    { lcc: 'LCC-GV-09', origin: 'crosswalk', refs: ['CC6.4'] },
    { lcc: 'LCC-GV-10', origin: 'crosswalk', refs: ['CC8.1'] },
    { lcc: 'LCC-GV-11', origin: 'crosswalk', refs: ['CC2.1'] },
    { lcc: 'LCC-GV-12', origin: 'crosswalk', refs: ['CC2.3'] },
  ],
  sources: [TSC],
  corrections: [
    { ref: 'F16', control: 'CC1.1', fields: ['rating', 'lccs', 'gap', 'outside'], affectsStatus: true, why: 'A security policy is not a code of conduct; CC1.1 is no longer attested through GV-02 (4 Dec review F16).' },
    { ref: 'F17', control: 'CC3.4', fields: ['lccs', 'gap'], affectsStatus: false, why: 'Significant-change assessment is part of the risk assessment (GV-01), not system change control (GV-10, now CC8.1 only) (4 Dec review F17).' },
    { ref: 'F19', control: 'CC6.6', fields: ['lccs', 'tested'], affectsStatus: true, why: 'Email anti-spoofing protects recipients, not the system boundary; a DMARC gap no longer fails CC6.6 (4 Dec review F19).' },
    { ref: 'F1', control: null, fields: ['report'], affectsStatus: false, why: 'IN PART no longer prints "Gap to close" when nothing failed (4 Dec review F1); the 2027 banner corrected and also printed on the results page (F14).' },
  ],
};

// M6: every full/partial row an MFA check backs carries the registration caveat as data (build-packs.js CAVEATS).
const MFA_CAVEAT = require('./build-packs').CAVEATS.mfaRegistration;
const MFA_LCCS = ['LCC-ID-01', 'LCC-ID-02'];
for (const c of [...CMMC_ROWS, ...SOC2_ROWS]) if (['full', 'partial'].includes(c.rating) && c.lccs.some(l => MFA_LCCS.includes(l))) c.caveats = [MFA_CAVEAT];

function write(pack, rows) {
  const dir = path.join(PACKS, pack.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.json'), `${JSON.stringify(pack, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'controls.json'), `${JSON.stringify(rows, null, 2)}\n`);
  const by = r => rows.filter(c => c.rating === r).length;
  console.log(`${pack.id}: ${rows.length} rows (${by('full')} full, ${by('partial')} partial, ${by('attest')} attest, ${by('not_assessed')} not assessed)`);
}
write(CMMC, CMMC_ROWS);
write(SOC2, SOC2_ROWS);
module.exports = { CMMC, SOC2, CMMC_ROWS, SOC2_ROWS };
