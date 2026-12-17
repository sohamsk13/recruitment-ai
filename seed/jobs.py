"""The two requisitions the demo runs on."""

JOBS = [
    dict(
        title="Senior Backend Engineer - Payments Platform",
        company="Northwind Labs",
        location="Pune, India",
        work_mode="hybrid",
        salary_min_lpa=28,
        salary_max_lpa=42,
        raw_jd="""Senior Backend Engineer - Payments Platform
Northwind Labs | Pune, India (hybrid) | 3-6 years

About the role
You will own the services that move money across our marketplace: payouts, refunds and reconciliation for 40 million monthly transactions.

What you will do
- Design and ship services in Java 17 and Spring Boot
- Own PostgreSQL schemas and the queries that run against them
- Build event-driven flows on Kafka between the payments and ledger services
- Break the remaining monolith into microservices with clear contracts
- Run what you build on Docker and Kubernetes in AWS
- Mentor two engineers and review their pull requests

What we need
- 3-6 years of backend experience, most of it in Java
- Strong Spring Boot and REST API design
- Hands-on PostgreSQL, including indexing and query tuning
- Experience with Kafka or a similar event streaming platform
- Comfortable with Docker and Kubernetes in production
- Nice to have: Terraform, observability with Prometheus and Grafana, prior fintech experience

What we offer
- 28-42 LPA depending on level
- Hybrid: three days a week in the Pune office""",
    ),
    dict(
        title="AI Engineer - Applied GenAI",
        company="Northwind Labs",
        location="Bengaluru, India",
        work_mode="remote",
        salary_min_lpa=22,
        salary_max_lpa=34,
        raw_jd="""AI Engineer - Applied GenAI
Northwind Labs | Bengaluru, India (remote-friendly) | 1-4 years

About the role
We are building a recruiting copilot and you will own the retrieval and agentic parts of it.

What you will do
- Build LLM features end to end in Python and FastAPI
- Own the retrieval stack: chunking, embeddings, vector search and reranking
- Build RAG pipelines with LangChain and LangGraph
- Evaluate prompts and models against a labelled golden set
- Ship everything behind an approval queue so nothing reaches a candidate without a human saying yes

What we need
- 1-4 years of software engineering experience, including production Python
- Hands-on LLM application work: RAG, embeddings and vector search
- FastAPI or a comparable Python web framework
- Solid SQL and PostgreSQL
- Nice to have: LangGraph, agentic tool calling, Docker, AWS

What we offer
- 22-34 LPA depending on level
- Remote-friendly with a Bengaluru office""",
    ),
]

# Hand-labelled expectations used by scripts/eval.py. These are the
# candidates a hiring manager would want at the top for each requisition.
GOLDEN = {
    "Senior Backend Engineer - Payments Platform": [
        "Aditya Rane", "Lakshmi Narayanan", "Priya Nair", "Aishwarya Patil", "Sneha Kulkarni",
    ],
    "AI Engineer - Applied GenAI": [
        "Ananya Rao", "Siddharth Menon", "Pooja Shetty", "Rohan Kulkarni", "Ritika Bose",
    ],
}
