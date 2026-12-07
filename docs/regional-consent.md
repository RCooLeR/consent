# Regional consent and privacy signals

Last reviewed: 2026-12-03. This is a bounded product reference, not a legal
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

The profile catalog identifies `global-strict`, `eea`, `uk`, `ch`, `br`,
`ca`, `ca-qc`, `us`, `au`, `nz`, `jp`, `kr`, `za`, and `in`, and provides
`us-` identifiers for all 50 states and the District of Columbia. These are
routing and presentation identifiers; their existence does not establish that
any jurisdiction has a comprehensive privacy law, or that its detailed legal
requirements are implemented. Unrecognized locations use `global-strict`.
The browser can show host-supplied regional notices and rights links alongside
the base notice, and applies configured sale, sharing, targeted-advertising and
sensitive-data restrictions to registered services. A GPC signal also restricts
marketing services. Service processing declarations determine which configured
restrictions apply; undeclared processing is treated conservatively. These
controls do not supply the host's legal text or execute rights requests.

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

The one-step "Do not sell or share my personal information" control, either a
page element with `data-consent-opt-out` or the library's floating button, shows
only when the visitor's selection includes `us` or a `us-` profile. The profile
may be detected from a trusted location or declared by the operator in
`applicable_profiles`.

The control belongs to the US state model, in which a business may sell, share or
target advertising until a person opts out, and offers a visible way to do so.
Under `global-strict`, `eea`, `uk` and the other profiles this library leaves
optional services off until the visitor opts in. A "do not sell" link there
suggests a sale which is not happening and competes with the preferences control,
which is how consent is given and withdrawn. Every US profile counts, including
states without a reviewed law, to err toward offering the control.

Check these limits before relying on it:

- A US visitor whose location the host cannot establish gets `global-strict` and
  no link. A host without trusted location, or one which must offer the control
  to everyone, declares a US profile such as `us-ca` in `applicable_profiles`.
- [Advanced vendor mode and regional Google defaults](vendors.md#basic-and-advanced-mode)
  start some processing before a choice; assess whether to declare a profile.
- Only this control is affected. The dialog keeps all four restriction choices in
  every region, and GPC and `Sec-GPC` restrict sale, sharing and targeted
  advertising everywhere, with or without a link.
- This is a presentation rule, not a determination of which law applies.

## Bounded source coverage

These rows describe the focus of the cited source review, not a promise that a
dedicated runtime profile, all rights, every subdivision, or all legal changes
are implemented. A country absent from this table is **unknown**, not exempt.

| Area | Source-reviewed considerations |
| --- | --- |
| EEA | The ePrivacy rules cover storage/access technologies beyond cookies, including fingerprinting; national implementing law and regulator guidance matter. The GDPR also applies to personal data processing. See [EDPB technical scope](https://www.edpb.europa.eu/system/files/2023-11/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_en.pdf) and [banner taskforce report](https://www.edpb.europa.eu/system/files/documents/2023-01/edpb_20230118_report_cookie_banner_taskforce_en.pdf). National guidance differs: [France's CNIL](https://www.cnil.fr/fr/node/677) describes a narrowly conditional audience-measurement exemption, while [Denmark's regulator](https://www.datatilsynet.dk/regler-og-vejledning/cookies-og-lignende-teknologier/gode-raad-ved-brug-af-cookies-og-lignende-teknologier) describes prior consent for visitor statistics. The product floor still requires opt-in. Other national implementations are not individually reviewed here. |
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
| Other countries | No jurisdiction-specific consent rules are claimed as reviewed in this reference. Strict fallback applies; the host must assess applicable law. |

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
| Florida | 2024-07-01 | [Florida Attorney General report](https://www.myfloridalegal.com/sites/default/files/2025-01/digital-bill-of-rights-annual-report.pdf); its scope and thresholds differ from other state laws. |
| Iowa | 2025-01-01 | [Iowa Code chapter 715D](https://www.legis.iowa.gov/docs/code/2025/715D.html); the sensitive-data provisions differ from opt-in regimes. |
| Indiana | 2026-01-01 | [Indiana Attorney General consumer data rights](https://secure.in.gov/attorneygeneral/files/Consumer_Data-Bill-of-Rights.pdf). |
| Kentucky | 2026-01-01 | [Kentucky Attorney General](https://www.ag.ky.gov/about/Office-Divisions/ODP/KCDPA/Pages/default.aspx); opt-outs and consent for sensitive data are distinct. |
| Maryland | 2025-10-01 | [Maryland Attorney General](https://oag.maryland.gov/resources-info/Pages/data-privacy.aspx); a [legislative note](https://mgaleg.maryland.gov/2024RS/fnotes/bil_0001/sb0541.pdf) says certain obligations apply only prospectively to processing from 2026-04-01. |
| Minnesota | 2025-07-31 | [Minnesota Attorney General](https://www.ag.state.mn.us/Office/Communications/2025/07/28_MCDPA.asp); the law includes distinct protections for minors and sensitive data. |
| Montana | 2024-10-01 | [Montana session laws, chapter 681](https://leg.mt.gov/content/Publications/sales/2023SessionLaws_VOL3.pdf); consult current amendments. |
| Nebraska | 2025-01-01 | [Nebraska Attorney General](https://protectthegoodlife.nebraska.gov/data-privacy-homepage). |
| New Hampshire | 2025-01-01 | [Attorneys general state law exhibit](https://cdn.attorneygeneral.gov/wp-content/uploads/10.29_GM_Consent-Order-merged.pdf); consult the current statute for details. |
| New Jersey | 2025-01-15 | [New Jersey Data Privacy Law overview](https://www.nj.gov/grc/meetings/present/RMS%20GRC%20Annual%20OPRA%20seminar%20December%2011%202025.pdf). |
| Oregon | 2024-07-01 | [State attorneys general settlement exhibit](https://www.attorneygeneral.gov/wp-content/uploads/10.29_GM_Consent-Order-merged.pdf); identifies the Act and its effective date. Rights and exceptions are not reviewed here. |
| Rhode Island | 2026-01-01 | [Rhode Island General Laws](https://webserver.rilegislature.gov/Statutes/TITLE6/6-48.1/INDEX.htm); applicability varies by provision. |
| Tennessee | 2025-07-01 | [Tennessee code publication](https://www.capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2025/TNCodeBill_Volume1_2025.pdf). |
| Texas | 2024-07-01 | [Texas Attorney General](https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/consumer-privacy-rights/texas-data-privacy-and-security-act); sale, targeted advertising, sensitive data and children's data have distinct requirements. |
| Utah | 2023-12-31 | [Utah Legislature](https://le.utah.gov/Session/2022/bills/static/SB0227.html); review current amendments and scope. |
| Virginia | 2023-01-01 | [Virginia Attorney General](https://oag.state.va.us/consumer-protection/files/tips-and-info/Virginia-Consumer-Data-Protection-Act-Summary-7-1-26.pdf); rights and exemptions depend on the facts. |

Other states and territories have not been individually reviewed in this
reference. This does not imply the absence of an applicable law or signal
obligation. Consult current state law and regulator guidance before selecting
state-specific notices or asserting rights.
