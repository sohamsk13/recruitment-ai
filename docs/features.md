# Feature map

Two sources feed this build: the shared ChatGPT conversation (17 Dec, 01:19)
and the shorter proposal in the app chat (17 Dec, 01:14). This file records
everything those two list, then says what the MVP actually does. The AI
interviewer is out by instruction; everything else was fair game.

## 1. Job description analysis
- Turn a rough JD into structured hiring requirements.
- Extract mandatory vs optional skills, years of experience, domain requirements.
- Weighted evaluation criteria the recruiter can edit.
- Flag unrealistic or conflicting requirements.
- Generate interview questions from the JD. *(out with the interviewer)*

## 2. Candidate sourcing
- Natural-language candidate search.
- Bulk resume upload and parsing.
- Search the internal candidate database.
- Import from authorised integrations.
- Filters: skills, experience, location, expected salary.
- Similar-candidate lookup from an existing profile.
- Recommend adjacent candidates who do not match exactly but have transferable skills.
- Duplicate profile detection.
- Semantic search: embeddings + metadata filters + reranking.

## 3. Resume intelligence
- PDF/DOCX parsing, bulk.
- Extract experience, education, hard and soft skills, projects, certifications.
- Employment gaps surfaced for recruiter review.
- Accurate experience calculation.
- Match against requirements; list missing mandatory skills and transferable skills.
- Compare several candidates.
- Flag inconsistent or unverifiable claims rather than declaring them false.
- Evidence-based scoring: every score traceable to a resume line, never an
  invented justification.

## 4. Multi-agent system
- Specialised agents: job analysis, sourcing, resume intelligence, matching,
  verification, assessment, interview, evaluation, communication, scheduling.
- Orchestration with shared state and tool calling, not agents calling each
  other ad hoc.
- Conditional workflows, retries and fallbacks.
- Human-in-the-loop approval before anything reaches a candidate.
- Workflow checkpoints and resumability.
- Token and cost tracking, execution traces.

## 5. AI interview and assessment
- AI technical interviewer with follow-ups and structured feedback. *(out by instruction)*
- Coding assessment: editor, test-case execution, hidden tests, complexity
  analysis, AI code review. *(out with the interviewer)*

## 6. Recruitment CRM and workflow
- Multiple openings, candidate pipeline, kanban board, status tracking.
- Recruiter assignment, interview scheduling, feedback forms, internal notes,
  communication history, offer management.
- Candidate consent and data deletion.
- Recruitment analytics.

## 7. Recruiter copilot
- Natural-language questions over the recruitment database.
- Candidate comparison, "which shortlisted candidates have Kafka experience",
  interview-question generation, email drafting.
- Copilot calls application tools rather than only generating text.
- Destructive or external actions require authorisation and confirmation.

## 8. Enterprise analytics
- Time to hire, cost per hire, conversion, source effectiveness, per-job
  progress, recruiter productivity, feedback analytics, drop-off, offer
  acceptance, skill availability, bottleneck prediction.

## 9. Backend engineering
- Service split, event-driven processing, durable workflows, background work,
  caching, vector database, indexing and partitioning, API gateway,
  real-time updates, object storage, observability, AI observability,
  keyword search, rate limiting, retries/circuit breakers/idempotency,
  RBAC, tenant isolation, audit logs.

## 10. Frontend engineering
- Typed App Router app, TanStack Query, form validation, server-side
  pagination and filtering, virtualised tables, real-time workflow progress,
  drag-and-drop pipeline, agent execution traces, streaming, optimistic
  updates, role dashboards, responsive, keyboard and screen-reader support.

## 11. Differentiators
- Candidate intelligence graph.
- No-code recruitment automation.
- Resume claim verification.
- Talent market intelligence.
- Candidate comparison engine.
- Interview memory.

## 12. Safeguards
- No protected characteristics or proxies in ranking.
- Job-related, auditable criteria.
- Recruiters can inspect and challenge any recommendation.
- Never auto-reject on a model score alone.
- Consent, encryption, tenant isolation, retention and deletion.
- Bias testing, accommodations, human accountability for the decision.

---

# What this MVP builds

The wedge is narrow on purpose: **nothing about a candidate is asserted
without a citation**. Everything below is working, tested, and runs with no
API key.

| Feature | Status |
| --- | --- |
| JD to competency graph, editable weights, must/nice, JD citation per competency | Built |
| Conflicting/unrealistic requirement detection (years band, wish-list musts, skill count) | Built |
| Resume ingestion: paste or upload, section-aware parsing, profile extraction | Built |
| Cited claim extraction: exact quote + character span per skill | Built |
| Storage-level citation guard (a trigger rejects a quote that is not the cited text) | Built |
| Weighted ranking with per-competency coverage and gap analysis | Built |
| Transferable-skill credit, labelled as transferable, never as the real thing | Built |
| Counterfactuals ("would rank #1 if Kafka were evidenced") | Built |
| Silver-medalist rediscovery: re-rank a rejected pool against a new JD | Built |
| Semantic + keyword hybrid search over resume chunks (pgvector) | Built |
| Agent graph with checkpoints, retries, step traces, cost/token accounting | Built |
| Resumable runs after a failure or a deliberate pause | Built |
| Human triage with reason codes and a full decision audit trail | Built |
| Recruiter cockpit: ranked list, evidence drawer, source highlighting, keyboard triage | Built |
| Optional LLM layer whose output is dropped unless its quote exists in the document | Built, off by default |
| Offline evaluation harness (precision@5 against hand-labelled golden sets) | Built |
| Recruiter dashboard: pipeline funnel, skill availability, activity, flag counts | Built |
| Kanban pipeline board with stages, drag to move, stage audit trail | Built |
| Candidate workspace: profile, cited evidence, resume, notes, interviews, similar candidates, decision history | Built |
| Verification agent: declared-only skills, stated-vs-dated years, overlapping roles, undated experience | Built |
| Candidate comparison across up to four candidates, evidence on every cell | Built |
| Recruiter copilot with tool calling (rank, skill, counts, flags, compare, retrieval fallback) and citations | Built |
| Analytics: stage funnel and conversion, score distribution, rejection reasons, flags, skill availability | Built |
| Bulk resume upload with duplicate detection, consent/deletion (erase candidate data, scoped to the uploading account) | Built |
| Public-read boundary stated in the product: sign-in, upload panel, candidates empty state | Built |
| Plain-text-only ingest: PDF, DOCX and image uploads refused at both services | Built |
| 24-hour retention: uploads erased automatically, one audit row per removal | Built |
| Interview scheduling, feedback form and interview memory (what was already probed) | Built |
| AI interviewer and coding assessment | Excluded by the brief |
| Offers, calendar-synced scheduling, email to candidates, Neo4j graph, Kafka, S3, real auth | Deferred, see README |

Deferred items are deferred for a stated reason in the README rather than
half-built: a stub screen is worse than an honest "not built".
