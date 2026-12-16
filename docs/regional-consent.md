# Regional consent and privacy signals

Catalogue version 2026-12-16. This is a bounded product reference, not a legal
assessment of every country or a statement that any host complies with the law.
This reference has not been reviewed by legal counsel. Laws, regulator guidance, and effective
dates change; the host must review the rules that apply to its activities and
keep its notices, configuration, and operational procedures current. The source
inventory is in [regional-sources.json](regional-sources.json).

## Product floor and scope

Optional services start disabled everywhere and require an affirmative choice
before activation, unless the operator selects the advanced [vendor
mode](vendors.md#basic-and-advanced-mode), which loads Google and Microsoft
tags with denied signals before a choice. If a receipt endpoint is configured,
the grant also waits for its acknowledgement. Static inline configurations can
keep choices locally without a central receipt. This opt-in floor is a product
choice, not a claim that every jurisdiction requires opt-in for every form of
processing. A consent banner cannot itself perform all access, deletion,
correction, appeal, data sharing, sensitive-data, or other requests; the host
must provide appropriate notices and rights-request channels and implement them
across its systems.

Registration remains explicit. The library cannot stop a script or processing
that a host has independently started, reverse code that has already executed,
or delete third-party data. A service's classification and eligibility are the
host's responsibility. Children's data and sensitive information may require
additional controls or may not be suitable for collection at all; a generic
banner does not verify age or parental consent. For example, the [FTC's COPPA
guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions)
describes when verifiable parental consent is required for information collected
from children under 13, subject to exceptions.

## Region selection and signals

Country and subdivision are coarse location hints, not proof of residence,
identity, jurisdiction, or whether a law applies to an operator. Travel, VPNs,
shared networks, inaccurate databases, exemptions, and business thresholds can
all change the assessment. Hosts should use trusted infrastructure if providing
a region hint, reject malformed values, and avoid exposing IP addresses in
receipts. Do not rely on untrusted client-supplied forwarding headers. A missing,
invalid, unavailable, or unreviewed location must retain the strict product
floor; it must not enable services. A host can choose a stricter policy and
provide rights information beyond the location hint.

With `rules_version: "2026-12-16"`, the catalogue has 249 country and
territory codes, 50 states plus DC and six US territory codes, all 13 Canadian
provinces and territories, and eight Australian state and territory codes.
Use lowercase ISO codes as profile keys, except GB uses `uk`. Subdivisions
such as `us-ca`, `ca-qc` and `au-nsw` inherit their country. EEA countries
inherit `eea`. An operator-declared profile also includes its parent. Every
selection includes `global-strict`. Unsupported or untrusted locations keep
the global fallback and operator overlays. Older `2026-12-03` policies retain
the shared EEA and limited national routing until the policy is upgraded.

The browser displays the base notice plus all applicable supplements.
Provide the operator, purposes, providers, data uses, storage lifetime, any
pre-choice requests, effects of refusing and the route for withdrawing. Review
the actual wording for each language. The per-service `descriptions` map
provides localized explanations. A locale match tries the requested tag, its
language, another variant of that language, English and then a stable fallback.

Use `regional.profile_rights[profile][locale]` for local request and appeal
destinations. Specific links take precedence over `regional.rights[locale]`.
Use `regional.blocked_services[profile]` to exclude service IDs even after
acceptance. Exclusions from applicable profiles accumulate. No location
grants permission. For example a policy can exclude a replay service in
the EEA and offer a local appeal route in Colorado.

```json
{
  "rules_version": "2026-12-16",
  "applicable_profiles": [],
  "blocked_services": { "eea": ["replay"] },
  "profile_rights": { "us-co": { "en": { "appeal_url": "/privacy/appeal" } } }
}
```

Review the duration for both acceptance and refusal. The
[CNIL FAQ, question 21](https://cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies/FAQ)
describes six months as a general good practice subject to context.
Use an explicit renewal period where appropriate. Configure until-change
only after checking proof retention and renewal obligations.

An affirmative Global Privacy Control (GPC) signal is an opt-out signal, not an
opt-in. Hosts must propagate applicable opt-outs to all relevant processing,
including processing outside registered browser adapters. A signal's absence is
not permission to sell, share, track, or reinstate a previous grant. Signal
handling, its scope, persistence, and conflicts with an earlier or later choice
must be assessed against the relevant rules; do not silently override a signal
with a general accept action. California recognizes browser opt-out signals for
sale and sharing, and Colorado and Connecticut describe universal opt-out
mechanisms for sale and targeted advertising. See [California](https://privacy.ca.gov/tips/enable-oops/),
[Colorado](https://coag.gov/resources/colorado-privacy-act/), and
[Connecticut](https://portal.ct.gov/en/ag/sections/privacy/the-connecticut-data-privacy-act).

## Where the opt-out link appears

Offer the one-step control independently of the preferences shortcut.
It appears for every US profile and anywhere a service declares sale, sharing,
targeted advertising or unknown optional uses. The request restricts all three
uses while preserving unrelated choices and their expiry. The dialog keeps all
four controls in every region. A positive signal prevents reversal of its
restrictions. Other reversals require an explicit request and a separate
confirmation. Review [California §§7013–15 and 7025–28](https://cppa.ca.gov/regulations/pdf/ccpa_regs_coic.pdf)
for the full link, signal, opt-out and re-entry rules.

Ensure the host provides a working rights destination without JavaScript and a
route for account and downstream requests. Local storage and receipt delivery
cannot show whether every processor has acted.

## Bounded source coverage

The [source inventory](regional-sources.json) lists each supported location
under `jurisdictions`. Read its references alongside the wider `sources` list
and any parent profiles. The status describes the available material.

| Status | How to use the entry |
| --- | --- |
| `reference` | Check the cited law, regulator guidance, case or example against the operator, sector and activity. |
| `secondary_reference` | Verify the summary against current local legislation and regulator guidance. |
| `territorial_review` | Establish which laws extend to this territory and which local provisions apply. |
| `monitor` | Check adoption, amendments and commencement before relying on the provision. |
| `local_review_needed` | The material leaves the general rule for this site unresolved. Obtain local advice before configuring an exception. |

A government website notice illustrates that site's practice. A settlement
describes the parties' obligations. Neither establishes a universal rule.
For Canada and Australia, check whether the cited provisions govern public
bodies or health records before applying them to private websites. No status
supplies an exemption. Source links and scheduled dates do not enable processing.

The tables below describe selected provisions. Check the wider inventory for
other locations. Absence from these examples gives no exemption.

| Area | Source-reviewed considerations |
| --- | --- |
| EEA | The ePrivacy rules cover storage/access technologies beyond cookies, including fingerprinting; national implementing law and regulator guidance matter. The GDPR also applies to personal data processing. See [EDPB technical scope](https://www.edpb.europa.eu/documents/guideline/guidelines-22023-on-technical-scope-of-art-53-of-eprivacy-directive_en) and [banner taskforce report](https://www.edpb.europa.eu/system/files/documents/2023-01/edpb_20230118_report_cookie_banner_taskforce_en.pdf). National guidance differs: [France's CNIL](https://www.cnil.fr/fr/cookies-solutions-pour-les-outils-de-mesure-daudience) describes a narrowly conditional audience-measurement exemption, while [Denmark's regulator](https://www.datatilsynet.dk/regler-og-vejledning/cookies-og-lignende-teknologier/gode-raad-ved-brug-af-cookies-og-lignende-teknologier) describes prior consent for visitor statistics. The product floor still requires opt-in. Consult the country entries in the source inventory. |
| United Kingdom | PECR generally requires prior consent for storage and access unless an exception applies; UK GDPR also matters for personal data. The updated [ICO guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-pecr-rules) addresses exceptions and scope. |
| Switzerland | The [FDPIC factsheet](https://www.edoeb.admin.ch/dam/en/sd-web/ByXs53ExpIEy/20260327%20Merkblatt%20Cookies_EN.pdf) describes transparency and objection under telecom law, and circumstances involving sensitive or high-risk processing that require consent. The global opt-in floor remains in effect. |
| Brazil | The [ANPD cookie guide](https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia-orientativo-cookies-e-protecao-de-dados-pessoais.pdf) discusses consent and other possible LGPD legal bases, transparency, and withdrawal. The host must determine its actual basis. |
| Canada | The federal [Privacy Commissioner guidance](https://www.priv.gc.ca/en/privacy-topics/technology/online-privacy-tracking-cookies/tracking-and-ads/02_05_d_52_ba_01/) addresses consent and shared responsibility in behavioural advertising. Provincial requirements may also apply. |
| Québec | The [Commission d'accès à l'information](https://www.cai.gouv.qc.ca/protection-renseignements-personnels/sujets-et-domaines-dinteret/principaux-changements-loi-25) describes advance information and disabled-by-default identification, location, or profiling functions, as well as rules involving minors. Other provincial laws are not individually reviewed here. |
| United States | State laws differ in applicability, sales, sharing, targeted advertising, profiling, sensitive data, children, notice and signals. The table below lists only source-verified examples; other states use the strict floor and require further review. |
| Australia | [OAIC tracking-pixel guidance](https://www.oaic.gov.au/privacy/privacy-guidance-for-organisations-and-government-agencies/organisations/tracking-pixels-and-privacy-obligations) discusses collection notices, third-party disclosures and sensitive information. |
| Japan | The [Personal Information Protection Commission FAQ](https://www.ppc.go.jp/personalinfo/faq/APPI_QA/) discusses when cookie identifiers may be personally referable information. No comprehensive Japanese cookie-law profile is claimed. |
| South Africa | The [Information Regulator's guidance](https://inforegulator.org.za/guidance-notes/) addresses direct marketing under POPIA; it is not a complete assessment of all tracking. |
| India | The [2025 DPDP Rules](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) have phased commencement. Rules 3, 5–16, 22 and 23 commence 18 months after publication on 2025-11-13. Do not treat all provisions as already operative. |
| New Zealand | The [Privacy Commissioner](https://www.privacy.org.nz/resources-and-learning/a-z-topics/whats-the-difference-between-a-privacy-statement-notice-and-policy/) discusses privacy notices and personal information from cookies and analytics. This is not a complete assessment of tracking rules. |
| South Korea | The [PIPC](https://pipc.go.kr/eng/user/ltn/new/noticeDetail.do?bbsId=BBSMSTR_000000000001&nttId=2772) describes enforcement concerning behavioural data collected for targeted advertising without valid consent. The decision is case-specific. |

## Limits on disclosure, reuse and transfers

The `scope` and `deployment_check` fields in the [source inventory](regional-sources.json)
describe which operators and data a provision covers and what a host should
check. They do not grant permission or set an expiry. Choose a profile from
trusted location data, then decide which sector rules apply to the business.
Keep a service in `regional.blocked_services` where its use is prohibited.
Use `requires_authorization` when a separate process must authorize an action.

### Communications providers

| Location | What a host should check |
| --- | --- |
| Afghanistan | Under the [telecommunications law, Article 53](https://mcit.gov.af/sites/default/files/2020-07/%D9%82%D8%A7%D9%86%D9%88%D9%86%20%D8%AA%D9%86%D8%B8%DB%8C%D9%85%20%D8%AE%D8%AF%D9%85%D8%A7%D8%AA%20%D9%85%D8%AE%D8%A7%D8%A8%D8%B1%D8%A7%D8%AA%DB%8C%20%DB%B1%DB%B3%DB%B8%DB%B9.pdf), explain collection purposes to subscribers in advance and check consent or other permitted grounds for use and disclosure. Check current regulatory directions and exceptions. |
| Eritrea | [Proclamation 102/1998, Article 46](https://tile.loc.gov/storage-services/service/ll/lleritrea/eritrean-proc-102-1998/eritrean-proc-102-1998.pdf) protects communications and service-use information. Its narrow exception for anonymous network statistics does not establish permission for analytics tied to an identifier. |
| Nauru | [Communications and Broadcasting Act, sections 48–49](https://www.wipo.int/wipolex/en/legislation/details/20557) addresses written consent for disclosures, exceptions and correction. The seven-year billing requirement in section 48(4) concerns subscriber information. Set browser choice expiry separately. |
| Niue | [Communications Act 2026, sections 20–22 and 40](https://gov.nu/media/pages/information/7bd384fb96-1784587806/act-386-communications-act-2026.pdf) covers licensed providers and, where regulations specify, providers abroad. Check confidentiality exceptions and retention regulations before sharing consumer information. |
| Samoa | Check written consent or another authorized route under [Telecommunications Act, sections 48–49](https://www.ag.gov.ws/wp-content/uploads/2024/02/Telecommunications-Act-2005.pdf). Section 48(4) provides for written regulatory approval for additional uses such as marketing. An ordinary category choice cannot supply that approval. |
| Solomon Islands | [Telecommunications Act, sections 72–73](https://attorneygenerals.gov.sb/wp-content/uploads/2024/10/Telecommunications-Act-2009-No.-20-of-2009-v4_as-at-050224.pdf) requires covered providers to disclose purposes and limits other uses. Check consent, statutory exceptions and Commission directions. Track the [separate privacy law initiative](https://ecommerce.gov.sb/national-strategy/priority/4). |

### Other processing and unresolved scope

| Location | What a host should check |
| --- | --- |
| Iraq | Check the [constitutional privacy protections](https://iq.parliament.iq/en/wp-content/uploads/sites/3/2024/04/Constitution-of-the-Republic-of-Iraq.pdf) and the [CMC platform framework, Articles 4–6](https://cmc.iq/ar/wp-content/uploads/2025/03/Framework-regulations-for-digital-platforms-and-services-en.pdf). Classify the platform and verify current sector requirements before sending advertising or browsing data. |
| North Korea | [Article 24 of the Information Security Law](https://www.nis.go.kr/resources/down/2022_north_law_01.pdf) concerns registration and reuse of identity information in networked systems. The available text leaves ordinary visitor tracking unresolved. Verify current applicability locally. |
| Palau | For agencies covered by [6 PNCA §§201–203 and 212](https://www.paclii.org/pw/legis/consol_act/alt6244.pdf), review notice, necessity and foreign transfers. Before a transfer, check notification to both the individual and Minister of State, individual consent and any prohibition. |
| Syria | [Law 12/2024, Articles 3–7, 13, 15–18 and 46](https://odd.syria-report.com/wp-content/uploads/2021/03/2024-04-16-Issue15-Part1.pdf) sets 1 January 2025 as its commencement date. Check permitted grounds, withdrawal, sensitive and child data, and transfer permissions. Direct electronic marketing requires separate controls. The [Article 18 record period](https://www.bunud.ai/sy/laws/personal-data-protection-law) runs for three years from the last marketing send. It does not control browser choice expiry. Verify current implementing rules. |
| Tuvalu | [ICT policy section 5.7.2](https://ict.gov.tv/wp-content/uploads/2024/11/Tuvalu-National-ICT-Policy_final-y.pdf) sets a legislative goal. Verify enactment and commencement in the [government index](https://tuvalu-legislation.tv/cms/legislation/index/by-alphabetical.html) before relying on a general data protection statute. |
| Yemen | [Law 13/2012, Articles 2 and 50–57](https://www.undp-aciac.org/publications/Yemen_acc_info.pdf) covers public bodies and includes personal data provisions with broader wording. Check private-sector scope, written consent exceptions, transfer safeguards, and access and correction rights. |

## United States: source-verified examples

Dates below are general effective dates, not necessarily the dates of every
amendment or obligation. Eligibility thresholds and exceptions vary. These
entries do not represent a complete state-by-state legal audit.

| State | General effective date | Selected authoritative source |
| --- | --- | --- |
| California | 2020-01-01 | [California Attorney General](https://www.oag.ca.gov/news/press-releases/attorney-general-becerra-issues-statement-day-one-ccpa-enforcement-know-your) and [privacy rights](https://privacy.ca.gov/california-privacy-rights/rights-under-the-california-consumer-privacy-act/); amendments and signals have separate effective dates. |
| Colorado | 2023-07-01 | [Colorado Attorney General](https://coag.gov/resources/colorado-privacy-act/); universal opt-out recognition began 2024-07-01. |
| Connecticut | 2023-07-01 | [Connecticut Attorney General](https://portal.ct.gov/en/ag/sections/privacy/the-connecticut-data-privacy-act); universal opt-out recognition began 2025-01-01. |
| Delaware | 2025-01-01 | [Delaware Department of Justice](https://attorneygeneral.delaware.gov/fraud/personal-data-privacy-portal/frequently-asked-questions/); universal opt-out recognition began 2026-01-01. |
| Florida | 2024-07-01 | [Florida Statutes §501.705](https://www.flsenate.gov/Laws/Statutes/2026/501.705); its scope and thresholds differ from other state laws. |
| Iowa | 2025-01-01 | [Iowa Code chapter 715D](https://www.legis.iowa.gov/docs/code/2026/715D.html); the sensitive-data provisions differ from opt-in regimes. |
| Indiana | 2026-01-01 | [Indiana Attorney General consumer data rights](https://www.in.gov/attorneygeneral/files/Indiana-Consumer-Data-Protection_Consumer-Bill-of-Rights_CDPCBOR.pdf). |
| Kentucky | 2026-01-01 | [Kentucky Attorney General](https://www.ag.ky.gov/about/Office-Divisions/ODP/KCDPA/Pages/default.aspx); opt-outs and consent for sensitive data are distinct. |
| Maryland | 2025-10-01 | [Maryland Attorney General](https://oag.maryland.gov/resources-info/Pages/data-privacy.aspx); a [legislative note](https://mgaleg.maryland.gov/2024RS/fnotes/bil_0001/sb0541.pdf) says certain obligations apply only prospectively to processing from 2026-04-01. |
| Minnesota | 2025-07-31 | [Minnesota Attorney General](https://www.ag.state.mn.us/Office/Communications/2025/07/28_MCDPA.asp); the law includes distinct protections for minors and sensitive data. |
| Montana | 2024-10-01 | [Montana Code §30-14-2803](https://mca.legmt.gov/bills/mca/title_0300/chapter_0140/part_0280/section_0030/0300-0140-0280-0030.html); consult current amendments. |
| Nebraska | 2025-01-01 | [Nebraska Attorney General](https://protectthegoodlife.nebraska.gov/data-privacy-homepage). |
| New Hampshire | 2025-01-01 | [New Hampshire RSA chapter 507-H](https://gc.nh.gov/rsa/html/LII/507-H/507-H-mrg.htm); consult the current statute for details. |
| New Jersey | 2025-01-15 | [New Jersey P.L. 2023 chapter 266](https://pub.njleg.gov/Bills/2022/PL23/266_.HTM). |
| Oregon | 2024-07-01 | [Oregon Department of Justice privacy FAQ](https://www.doj.state.or.us/consumer-protection/id-theft-data-breaches/privacy/privacy-law-faqs-for-consumers/); identifies the Act and its effective date. Rights and exceptions are not reviewed here. |
| Rhode Island | 2026-01-01 | [Rhode Island General Laws](https://webserver.rilegislature.gov/Statutes/TITLE6/6-48.1/INDEX.htm); applicability varies by provision. |
| Tennessee | 2025-07-01 | [Tennessee Attorney General guidance](https://www.tn.gov/attorneygeneral/news/2025/4/30/pr25-25.html). |
| Texas | 2024-07-01 | [Texas Attorney General](https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/consumer-privacy-rights/texas-data-privacy-and-security-act); sale, targeted advertising, sensitive data and children's data have distinct requirements. |
| Utah | 2023-12-31 | [Utah Legislature](https://le.utah.gov/xcode/Title13/Chapter61/C13-61-S302_2022050420231231.pdf); review current amendments and scope. |
| Virginia | 2023-01-01 | [Virginia Attorney General](https://oag.state.va.us/consumer-protection/files/tips-and-info/Virginia-Consumer-Data-Protection-Act-Summary-7-1-26.pdf); rights and exemptions depend on the facts. |

Track the upcoming provisions in [Louisiana](https://www.legis.la.gov/Legis/BillInfo.aspx?i=250945),
[Oklahoma](https://www.oklegislature.gov/BillInfo.aspx?Bill=SB546),
[Alabama](https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2026RS/HB351-enr.pdf)
and [Vermont](https://legislature.vermont.gov/statutes/section/09/061a/02415b).
A missing general-law entry leaves the local assessment open. This does not imply the absence of an applicable law or signal
obligation. Consult current state law and regulator guidance before selecting
state-specific notices or asserting rights.
