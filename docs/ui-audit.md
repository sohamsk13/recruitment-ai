# UI audit against the reference images

Every image in the shared ChatGPT conversation (16 images, not copied into this repository) read
one by one, the interface elements and implied features listed flat, and each checked against the
build. Marks: **built** = working screen and API, **partial** = the capability exists but the
screen does not show all of it, **missing** = not built, with the reason in one line.

Excluded by instruction: the AI interviewer and the coding assessment. Those appear in images 03,
04 and 16 and are marked out-of-scope rather than missing.

---

## 00 TheDevFactory "Recruiter OS" (dark) — job workspace shell
| Element | Mark | Where it lives |
| --- | --- | --- |
| Global search in the header | built | search field in the sidebar, routes to semantic search |
| "New job" primary action | built | Requisitions → Create requisition |
| Job header with title, status badge, priority badge | built | job workspace header, `Pill` row (location, work mode, competency counts) |
| Pipeline progress with per-stage counts | built | "Pipeline progress" card on the job workspace |
| Conversion funnel with per-stage % | built | Analytics funnel, conversion vs previous stage, CSV export |
| Tabs: Overview / Pipeline / Shortlist / Analytics / Settings | built | Overview, Pipeline, Shortlist, Interviews tabs + global Analytics and Settings |
| Kanban cards with source icon, % match, location, added date | partial | cards carry % match, citations, notes, days-in-stage; no source icon (single synthetic source) and no added date |
| Hiring-team avatars on the job | missing | single-seat product; roles and permissions are a multi-tenant concern, not a screen |

## 01 Juicebox — recruiter search
| Element | Mark | Where it lives |
| --- | --- | --- |
| Natural-language search bar | built | Semantic search |
| Result cards with avatar, title, company, location | built | Candidates directory and semantic search passages |
| Match score per result | built | score bar on directory rows and candidate header |
| "AI summary" on the result | partial | summary is on the candidate page (cited), not inline on each row |
| Shortlist button on the row | partial | shortlisting happens from the candidate page / triage decisions, not from the row |
| Saved searches sidebar | missing | needs a saved-query table; not built |

## 02 HireAI — semantic JD matching (primary visual spec)
| Element | Mark | Where it lives |
| --- | --- | --- |
| JD panel with highlighted requirement spans | built | job workspace, citation-highlighted JD |
| Competency match list with % bars | built | competency graph + candidate coverage bars |
| Candidate report with summary, strengths, gaps | built | candidate page three-column report |
| Citation chip per claim, click to source span | built | evidence panel: quote, document, offsets; guarded by the database trigger |
| "Why this candidate" reasoning | built | decision reasons + per-competency strengths |

## 03 XENONSTACK — agent architecture diagram
| Element | Mark | Where it lives |
| --- | --- | --- |
| Named agent stages with tools between them | built | workflow canvas on the job workspace, driven by the orchestrator's node list |
| Live per-stage status while a run executes | built | run panel with SSE stream, checkpoints, retries |
| Resume-from-checkpoint | built | `/runs/{id}/resume`, "Re-run from failed node" |
| AI interviewer node | out of scope | excluded by the user |

## 04 Interview-as-a-service
| Element | Mark | Where it lives |
| --- | --- | --- |
| Automated interview scheduling and interviewer marketplace | out of scope | the AI interviewer is excluded; human interview records are built instead |

## 05 Recruitee — pipeline board
| Element | Mark | Where it lives |
| --- | --- | --- |
| Stage columns with counts | built | Pipeline board, seven stages, per-stage dots |
| Drag a card between stages | built | drag-and-drop with an explicit stage event that wins over the derived decision |
| Card meta: match, citations, notes, days in stage | built | pipeline cards |
| Candidate avatar and source | partial | initials avatar built; source column not shown |

## 06 Analytics dashboard
| Element | Mark | Where it lives |
| --- | --- | --- |
| KPI tiles | built | Analytics KPI row: screened, shortlisted, conversion, open flags |
| Stage funnel | built | Analytics funnel with per-stage conversion |
| Score distribution | built | Analytics histogram |
| Skill supply vs demonstrated use | built | Analytics skills table |
| Flags by kind | built | Analytics flags panel |
| Time-to-hire trend | missing | needs hire timestamps over months; seed data covers one cycle, so the chart would be a straight line |
| Source/channel breakdown | missing | single ingestion source; a channel chart would be invented data |

## 07 Boost — dark analytics
| Element | Mark | Where it lives |
| --- | --- | --- |
| KPI cards with delta vs previous period | partial | KPIs built, deltas need a second comparison period the seed does not have |
| Trend line chart | missing | no time series in the data; would be fabricated |
| Dark theme variant | missing | one light theme shipped; a dark variant is styling only and was not worth the surface area |

## 08 HireDNA — candidate profile
| Element | Mark | Where it lives |
| --- | --- | --- |
| Profile header with role, location, years | built | candidate page header |
| Competency gauges / bars | built | coverage bars per competency with citation counts |
| Experience timeline | partial | evidence is listed by source document with offsets, not as a chronological role timeline |
| Notes list with author and date | built | notes panel with author and timestamp |
| Documents with source links | built | evidence panel cites document and span; document list on the candidate page |

## 09 DevUI — tool-calling chat
| Element | Mark | Where it lives |
| --- | --- | --- |
| Chat with grounded answers | built | Copilot, answers carry citations |
| Tool-call cards with arguments | partial | copilot shows the tools it used and their results; arguments are not rendered as cards |
| Trace/events panel | partial | run panel shows node-level trace; per-tool arguments are not exposed |

## 10 Inkelog — workflow builder
| Element | Mark | Where it lives |
| --- | --- | --- |
| Node canvas with connected stages | built | workflow canvas (read-only projection of the live run graph) |
| Block palette and drag-to-add | missing | the pipeline stages are fixed by the orchestrator, so a palette would edit nothing |
| Inspector with publish and versioning | missing | same reason; run configuration is the competency graph, which is editable |

## 11 Neo4j — graph explorer
| Element | Mark | Where it lives |
| --- | --- | --- |
| Node graph of candidates, skills, companies | built | Talent graph: 12 competency nodes, 24 candidate nodes, 142 cited links |
| Edge weight from real evidence | built | an edge exists only where a verified claim links a candidate to a competency |
| Sidebar filters on the graph | built | job selector and a "N+ citations per link" filter |
| Node inspector | built | click a node: candidate shows its cited competencies, competency shows who cites it |

## 12 Dribbble — visual workflow builder
| Element | Mark | Where it lives |
| --- | --- | --- |
| Canvas of connected steps with a side panel | built | workflow canvas + run panel |
| Editable step configuration | missing | steps are code, not user-authored blocks (see 10) |

## 13 SaffHire — verification
| Element | Mark | Where it lives |
| --- | --- | --- |
| Verification summary with a risk badge | built | integrity view + sidebar citation guard (0 mismatched of 525 claims) |
| Per-document check list with source | built | evidence integrity view: claim, source, verdict |
| Background-check vendor integrations | missing | needs vendor contracts and candidate consent; not a screen I can build |

## 14 Talowiz — talent mapping
| Element | Mark | Where it lives |
| --- | --- | --- |
| Skill demand vs supply view | built | Analytics skills table: candidates vs production evidence |
| Geographic talent map | missing | needs real market data; a map of synthetic candidates would be decoration |
| Market filters (region, seniority) | partial | seniority filter on the candidates directory; no region map |
| Graph view of talent relationships | built | Talent graph (image 11's interaction model, rendered from Postgres) |

## 15 CQAR — candidate comparison
| Element | Mark | Where it lives |
| --- | --- | --- |
| Side-by-side comparison matrix with grades | built | Compare, head-to-head |
| Top-pick banner with lead | built | Compare banner (lead in points, citation count) |
| Radar chart | built | Compare radar view |
| Per-candidate strengths panel | built | Compare bottom row |

## 16 Ashby — interview notetaker
| Element | Mark | Where it lives |
| --- | --- | --- |
| Interview list with status and interviewer | built | Interviews tab per job |
| Structured feedback capture | built | record yes/no with notes; feedback renders inline |
| Transcript capture and summarisation | out of scope | that is the AI interviewer surface the user excluded |

---

## Still out, one line each
- **AI interviewer** — excluded by the user; nothing in the ranking or evidence path depends on it.
- **Coding assessment** — excluded by the user alongside the interviewer.
- **Outreach sequences and email sending** — no sending identity or consent model was approved, and sending as the user is not something I can authorise here.
- **Block palette / editable workflow builder (10, 12)** — the stages are the orchestrator's code; a palette would edit nothing real.
- **Time-series analytics (06, 07)** — the seed covers one cycle, so trends would be invented.
- **Market map and channel breakdown (06, 14)** — would be fabricated data over synthetic candidates.
- **Public deployment and GitHub push** — held back on purpose until the user says go.
- **docker-compose** — written and unverified: no docker daemon in this environment.
