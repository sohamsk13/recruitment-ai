"""Synthetic candidate pool.

Every resume here is generated prose, written so that each sentence makes one
claim the extractor can cite. The pool is deliberately mixed: strong Java
backend engineers, GenAI engineers, and a few people who would rank low for
either role, because a ranking demo where everyone is great proves nothing.
"""

from __future__ import annotations

import random
from datetime import date

from app.skills import skill_name

TEMPLATES: dict[str, list[str]] = {
    "java": [
        "Built and maintained {n} Java services handling {scale} requests a day",
        "Designed a Java 17 module for {domain} settlement and reconciliation",
        "Wrote Java libraries used by {n} teams across the {domain} platform",
    ],
    "spring-boot": [
        "Developed Spring Boot microservices for {domain} onboarding and KYC",
        "Owned Spring Boot REST controllers and JPA repositories for {domain}",
        "Upgraded a Spring Boot 2 service to 3 with zero downtime",
    ],
    "microservices": [
        "Split a {domain} monolith into {n} microservices behind an API gateway",
        "Designed microservice contracts and idempotency keys for {domain} flows",
    ],
    "rest-api": [
        "Designed REST APIs used by {n} internal clients and 2 partner banks",
        "Documented and versioned REST endpoints for the {domain} API",
    ],
    "kafka": [
        "Led migration from RabbitMQ to Kafka for {domain} events, cutting end-to-end latency {pct}%",
        "Built Kafka consumers with exactly-once semantics for {domain} ledger updates",
    ],
    "rabbitmq": [
        "Ran RabbitMQ queues for {domain} notifications and retries",
    ],
    "event-driven": [
        "Moved the {domain} pipeline to an event-driven design with an outbox table",
    ],
    "postgresql": [
        "Owned PostgreSQL schema design and query tuning for the {domain} ledger",
        "Cut a reporting query from {secs}s to 90ms with PostgreSQL partitioning",
    ],
    "mysql": ["Maintained MySQL replicas and slow-query tuning for {domain}"],
    "redis": [
        "Added Redis caching that took p99 from {ms}ms to 40ms on the {domain} path",
    ],
    "mongodb": ["Modelled {domain} documents in MongoDB with compound indexes"],
    "elasticsearch": ["Built Elasticsearch indexing for {n} million {domain} records"],
    "docker": ["Containerised {n} services with Docker and standardised base images"],
    "kubernetes": [
        "Ran {n} services on Kubernetes with horizontal autoscaling and pod disruption budgets",
    ],
    "aws": [
        "Operated the stack on AWS (ECS, S3, SQS, CloudWatch) with cost alerts",
    ],
    "gcp": ["Deployed workloads on GCP with Cloud Run and BigQuery exports"],
    "azure": ["Ran services on Azure App Service and Azure SQL"],
    "terraform": ["Wrote Terraform modules for VPC, RDS and ECS provisioning"],
    "ci-cd": [
        "Set up CI/CD with GitHub Actions: build, test, image scan, deploy in under 9 minutes",
    ],
    "jenkins": ["Maintained Jenkins pipelines for {n} services"],
    "observability": [
        "Instrumented services with OpenTelemetry and built Grafana dashboards for {domain} SLOs",
    ],
    "system-design": [
        "Designed the {domain} ledger for {scale} writes a day with idempotent retries",
        "Wrote the design doc for a multi-region {domain} failover plan",
    ],
    "performance-tuning": [
        "Profiled and tuned the {domain} hot path, doubling throughput on the same hardware",
    ],
    "tdd": ["Kept JUnit and Testcontainers coverage above 80% on {n} services"],
    "code-review": ["Reviewed {n} pull requests a week and ran the team's design review"],
    "mentoring": ["Mentored {n} junior engineers through their first on-call rotation"],
    "agile": ["Ran sprint planning and demos for a {n}-person squad"],
    "security": ["Hardened {domain} endpoints against OWASP top ten findings"],
    "oauth": ["Implemented OAuth2 and JWT based auth for the {domain} API"],
    "graphql": ["Exposed a GraphQL gateway over {n} backend services"],
    "grpc": ["Replaced internal JSON calls with gRPC between {n} services"],
    "python": [
        "Wrote Python tooling that reconciled {n} thousand {domain} records nightly",
        "Built Python services for {domain} data preparation",
    ],
    "fastapi": [
        "Built FastAPI services exposing {domain} scoring endpoints to {n} internal teams",
        "Shipped a FastAPI inference gateway with request batching and timeouts",
    ],
    "flask": ["Maintained a Flask admin service for {domain} operations"],
    "django": ["Built Django back office screens for {domain} analysts"],
    "llm": [
        "Integrated an LLM into the {domain} workflow with guardrails and prompt versioning",
        "Evaluated three LLMs on {n} labelled {domain} examples before picking one",
    ],
    "rag": [
        "Built a RAG pipeline with chunking, hybrid retrieval and reranking over {n}k documents",
    ],
    "embeddings": [
        "Generated sentence-transformer embeddings for {n}k {domain} documents and stored them in pgvector",
    ],
    "vector-search": [
        "Ran vector search over {n}k chunks in pgvector with metadata filters and recall@10 measured",
    ],
    "langchain": [
        "Built the retrieval and tool-calling layer with LangChain and custom retrievers",
    ],
    "langgraph": [
        "Modelled a multi-step review workflow as a LangGraph graph with checkpoints",
    ],
    "agentic-ai": [
        "Shipped an agent that drafts {domain} replies and calls internal tools behind an approval queue",
    ],
    "prompt-engineering": ["Versioned prompts and ran A/B tests on {n} thousand requests"],
    "fine-tuning": ["Fine-tuned a small model on {n}k {domain} examples and shipped it behind a flag"],
    "pytorch": ["Trained ranking models in PyTorch and exported them for serving"],
    "tensorflow": ["Trained a TensorFlow classifier for {domain} triage"],
    "scikit-learn": ["Built scikit-learn baselines that set the bar for the ranking work"],
    "pandas": ["Wrote pandas pipelines over {n} million {domain} rows"],
    "numpy": ["Vectorised {domain} feature computation with NumPy"],
    "mlops": ["Set up MLflow tracking and model registry for {n} models"],
    "javascript": ["Built internal dashboards in JavaScript and React"],
    "typescript": ["Built typed React frontends in TypeScript for {domain} ops"],
    "react": ["Built a React console for {domain} analysts with server-side pagination"],
    "nextjs": ["Shipped a Next.js admin app with server components"],
    "nodejs": ["Wrote Node.js services for {domain} webhooks"],
    "express": ["Built Express APIs for {domain} partner integrations"],
    "go": ["Wrote Go services for {domain} ingest"],
    "cpp": ["Wrote C++ matching code for the {domain} engine"],
    "csharp": ["Maintained .NET services for {domain} reporting"],
    "sql": ["Wrote complex SQL for {domain} reconciliation reports"],
    "spark": ["Ran Spark jobs over {n} million {domain} events"],
    "airflow": ["Orchestrated {n} nightly pipelines in Airflow"],
    "data-structures": ["Coached the team on data structures and complexity trade-offs"],
    "linux": ["Debugged production issues on Linux with strace and perf"],
    "nginx": ["Configured nginx and TLS termination for the public API"],
    "github-actions": ["Wrote reusable GitHub Actions workflows for {n} repositories"],
}

DOMAINS = ["payments", "lending", "insurance", "logistics", "marketplace", "banking", "telecom"]
PLACES = ["Pune, India", "Bengaluru, India", "Mumbai, India", "Hyderabad, India",
          "Gurugram, India", "Chennai, India", "Remote, India"]

# name, city, years, headline, domain, core, secondary, weak, roles, project, ai
POOL: list[dict] = [
    dict(name="Priya Nair", city="Pune, India", years=6.4, domain="payments",
         headline="Backend engineer, payments infrastructure",
         core=["java", "spring-boot", "kafka", "postgresql"],
         secondary=["microservices", "docker", "kubernetes", "redis", "rest-api", "aws"],
         weak=["terraform", "gcp"],
         roles=[("Senior Software Engineer", "Razorpay", "Jun 2022", None),
                ("Software Engineer", "Zeta", "Jul 2020", "May 2022")],
         project="Built a RAG assistant with LangChain and pgvector over runbooks for the on-call team",
         education="B.E. Computer Engineering, COEP Pune, 2020"),
    dict(name="Arjun Mehta", city="Bengaluru, India", years=4.2, domain="banking",
         headline="Java backend engineer, core banking",
         core=["java", "spring-boot", "postgresql", "rest-api"],
         secondary=["microservices", "docker", "ci-cd", "tdd", "rabbitmq"],
         weak=["kafka", "aws"],
         roles=[("Software Engineer II", "ThoughtWorks", "Aug 2022", None),
                ("Software Engineer", "Persistent Systems", "Jul 2021", "Jul 2022")],
         project="Wrote a Spring Boot service that reconciles 200k banking transactions nightly",
         education="B.Tech Information Technology, VIT Vellore, 2021"),
    dict(name="Sneha Kulkarni", city="Pune, India", years=5.1, domain="lending",
         headline="Backend engineer, credit systems",
         core=["java", "spring-boot", "kafka", "microservices"],
         secondary=["postgresql", "docker", "aws", "system-design", "rest-api"],
         weak=["kubernetes"],
         roles=[("Senior Engineer", "CRED", "Mar 2022", None),
                ("Engineer", "PubMatic", "Jun 2020", "Feb 2022")],
         project="Built an event-driven credit decision service on Kafka with idempotent retries",
         education="B.E. Computer Science, MIT WPU Pune, 2020"),
    dict(name="Rahul Deshpande", city="Hyderabad, India", years=3.4, domain="insurance",
         headline="Software engineer, policy services",
         core=["java", "spring-boot", "postgresql"],
         secondary=["rest-api", "docker", "ci-cd", "tdd", "agile"],
         weak=["kafka", "microservices"],
         roles=[("Software Engineer", "Druva", "Sep 2023", None),
                ("Associate Engineer", "Infosys", "Aug 2022", "Aug 2023")],
         project="Built Spring Boot policy services with 85% JUnit coverage",
         education="B.E. Information Science, BMS College, 2022"),
    dict(name="Aditya Rane", city="Mumbai, India", years=7.3, domain="payments",
         headline="Staff engineer, distributed systems",
         core=["java", "kafka", "system-design", "microservices"],
         secondary=["spring-boot", "postgresql", "kubernetes", "docker", "aws", "event-driven"],
         weak=["python"],
         roles=[("Staff Software Engineer", "PhonePe", "Jan 2021", None),
                ("Senior Software Engineer", "Paytm", "May 2018", "Dec 2020")],
         project="Designed a multi-region ledger for 90 million daily writes with idempotent retries",
         education="B.Tech Computer Science, IIT Bombay, 2018"),
    dict(name="Meera Iyer", city="Bengaluru, India", years=2.6, domain="logistics",
         headline="Backend engineer, fleet services",
         core=["java", "spring-boot"],
         secondary=["postgresql", "rest-api", "docker", "git"],
         weak=["kafka", "aws", "kubernetes"],
         roles=[("Software Engineer", "Delhivery", "Aug 2024", None),
                ("Graduate Engineer Trainee", "TCS", "Jul 2023", "Jul 2024")],
         project="Built a Spring Boot shipment tracking API for 40 partner fleets",
         education="B.E. Computer Engineering, PICT Pune, 2023"),
    dict(name="Karan Shah", city="Pune, India", years=4.8, domain="marketplace",
         headline="Backend engineer, marketplace services",
         core=["java", "spring-boot", "kafka", "redis"],
         secondary=["postgresql", "docker", "aws", "microservices", "performance-tuning"],
         weak=["kubernetes", "terraform"],
         roles=[("Software Engineer II", "BrowserStack", "Nov 2021", None),
                ("Software Engineer", "Icertis", "Jul 2020", "Oct 2021")],
         project="Cut checkout p99 from 900ms to 220ms with Redis caching and query rewrites",
         education="B.Tech Computer Engineering, VIT Pune, 2020"),
    dict(name="Divya Raghavan", city="Chennai, India", years=5.6, domain="banking",
         headline="Senior Java engineer, trade finance",
         core=["java", "spring-boot", "postgresql", "microservices"],
         secondary=["kafka", "docker", "kubernetes", "rest-api", "aws", "ci-cd"],
         weak=["gcp"],
         roles=[("Senior Software Engineer", "Citi", "Feb 2021", None),
                ("Software Engineer", "Barclays", "Jun 2019", "Jan 2021")],
         project="Implemented OAuth2 and JWT auth across 12 trade finance microservices",
         education="B.E. Computer Science, Anna University, 2019"),
    dict(name="Nikhil Joshi", city="Pune, India", years=1.4, domain="telecom",
         headline="Junior backend engineer",
         core=["java", "spring-boot"],
         secondary=["postgresql", "rest-api", "tdd"],
         weak=["kafka", "docker", "aws", "microservices"],
         roles=[("Software Engineer", "Amdocs", "Aug 2025", None),
                ("Intern", "Amdocs", "Jan 2025", "Jul 2025")],
         project="Built a Spring Boot billing API as part of the graduate programme",
         education="B.E. Electronics and Telecommunication, SPPU, 2025"),
    dict(name="Aishwarya Patil", city="Mumbai, India", years=6.9, domain="insurance",
         headline="Lead backend engineer, claims",
         core=["java", "spring-boot", "kafka", "system-design"],
         secondary=["postgresql", "microservices", "docker", "kubernetes", "rest-api", "observability"],
         weak=["python"],
         roles=[("Lead Engineer", "ICICI Lombard", "Apr 2021", None),
                ("Senior Engineer", "Capgemini", "Aug 2017", "Mar 2021")],
         project="Led the claims platform redesign: 14 microservices, Kafka events, 99.95% availability",
         education="B.E. Computer Science, VJTI Mumbai, 2017"),
    dict(name="Vikram Singh", city="Gurugram, India", years=3.9, domain="logistics",
         headline="Backend engineer, integrations",
         core=["java", "spring-boot", "postgresql"],
         secondary=["rest-api", "rabbitmq", "docker", "aws", "ci-cd"],
         weak=["kafka", "microservices", "system-design"],
         roles=[("Software Engineer II", "Shiprocket", "Oct 2022", None),
                ("Software Engineer", "Nagarro", "Jul 2021", "Sep 2022")],
         project="Built partner integration services on RabbitMQ with retry and dead-letter queues",
         education="B.Tech IT, Manipal Institute of Technology, 2021"),
    dict(name="Tanvi Bhatt", city="Pune, India", years=4.5, domain="marketplace",
         headline="Full-stack engineer, seller tools",
         core=["javascript", "typescript", "react", "nodejs"],
         secondary=["postgresql", "express", "docker", "nextjs"],
         weak=["java", "kafka"],
         roles=[("Software Engineer II", "Postman", "Jan 2023", None),
                ("Software Engineer", "Mindtickle", "Aug 2021", "Dec 2022")],
         project="Built a typed React console for seller payouts with server-side pagination",
         education="B.E. Computer Science, COEP Pune, 2021"),
    dict(name="Rohan Kulkarni", city="Bengaluru, India", years=2.1, domain="ai",
         headline="ML engineer, applied GenAI",
         core=["python", "llm", "rag", "langchain"],
         secondary=["embeddings", "vector-search", "fastapi", "langgraph", "postgresql", "sql"],
         weak=["postgresql", "docker", "aws"],
         roles=[("AI Engineer", "Freshworks", "Mar 2025", None),
                ("ML Intern", "Freshworks", "Jul 2024", "Feb 2025")],
         project="Built a RAG support assistant over 60k help articles with LangChain and pgvector",
         education="B.Tech Computer Science, IIIT Hyderabad, 2024"),
    dict(name="Ananya Rao", city="Bengaluru, India", years=4.7, domain="ai",
         headline="Applied AI engineer, retrieval systems",
         core=["python", "rag", "embeddings", "vector-search"],
         secondary=["llm", "langchain", "langgraph", "fastapi", "postgresql", "sql"],
         weak=["kubernetes"],
         roles=[("Senior AI Engineer", "Postman", "Feb 2023", None),
                ("ML Engineer", "Swiggy", "Jul 2021", "Jan 2023")],
         project="Ran vector search over 400k chunks in pgvector, lifting recall@10 from 0.61 to 0.84",
         education="B.Tech Computer Science, NIT Trichy, 2021"),
    dict(name="Siddharth Menon", city="Remote, India", years=5.3, domain="ai",
         headline="AI engineer, agentic workflows",
         core=["python", "agentic-ai", "langgraph", "llm"],
         secondary=["fastapi", "langchain", "rag", "embeddings", "postgresql", "sql"],
         weak=["java"],
         roles=[("Senior AI Engineer", "Zoho", "May 2022", None),
                ("Backend Engineer", "Freshworks", "Jun 2020", "Apr 2022")],
         project="Modelled a multi-step review workflow as a LangGraph graph with checkpoints and approval gates",
         education="B.E. Computer Science, BITS Pilani, 2020"),
    dict(name="Isha Verma", city="Hyderabad, India", years=3.1, domain="ai",
         headline="ML engineer, ranking and retrieval",
         core=["python", "embeddings", "pytorch", "llm"],
         secondary=["vector-search", "fastapi", "pandas", "numpy", "scikit-learn", "mlops"],
         weak=["rag", "docker"],
         roles=[("ML Engineer", "Swiggy", "Sep 2023", None),
                ("Data Scientist", "ZS Associates", "Aug 2022", "Aug 2023")],
         project="Trained a PyTorch ranking model and served it behind a FastAPI endpoint",
         education="M.Tech Data Science, IIIT Bangalore, 2022"),
    dict(name="Manav Gupta", city="Gurugram, India", years=1.8, domain="ai",
         headline="AI engineer, LLM applications",
         core=["python", "llm", "prompt-engineering"],
         secondary=["langchain", "fastapi", "pandas", "embeddings"],
         weak=["rag", "vector-search", "postgresql"],
         roles=[("AI Engineer", "Genpact", "Jun 2025", None),
                ("Associate Engineer", "Genpact", "Aug 2024", "May 2025")],
         project="Built an LLM drafting tool for insurance claims with prompt versioning",
         education="B.Tech Computer Science, DTU Delhi, 2024"),
    dict(name="Pooja Shetty", city="Mumbai, India", years=6.1, domain="ai",
         headline="Senior ML engineer, applied NLP",
         core=["python", "llm", "rag", "embeddings"],
         secondary=["pytorch", "vector-search", "fastapi", "langchain", "postgresql", "sql"],
         weak=["kubernetes"],
         roles=[("Senior ML Engineer", "Dream11", "Mar 2022", None),
                ("ML Engineer", "Quantiphi", "Jul 2019", "Feb 2022")],
         project="Fine-tuned a small model on 90k support examples and shipped it behind a flag",
         education="M.Sc. Computer Science, IIT Madras, 2019"),
    dict(name="Farhan Qureshi", city="Pune, India", years=4.0, domain="lending",
         headline="Data engineer, analytics platform",
         core=["python", "sql", "spark", "airflow"],
         secondary=["postgresql", "pandas", "aws", "docker"],
         weak=["java", "llm"],
         roles=[("Data Engineer", "Credit Suisse", "Nov 2022", None),
                ("Data Analyst", "Syntel", "Jul 2021", "Oct 2022")],
         project="Orchestrated 40 nightly Spark pipelines in Airflow over 200 million lending events",
         education="B.E. Information Technology, SPPU, 2021"),
    dict(name="Neha Kapoor", city="Delhi, India", years=2.9, domain="banking",
         headline="QA automation engineer",
         core=["python", "tdd", "sql"],
         secondary=["docker", "ci-cd", "postgresql"],
         weak=["java", "kafka"],
         roles=[("QA Engineer", "HCLTech", "Feb 2024", None),
                ("Test Engineer", "Cognizant", "Sep 2022", "Jan 2024")],
         project="Built a pytest suite covering 300 banking API contracts",
         education="B.Tech IT, Amity University, 2022"),
    dict(name="Sameer Joshi", city="Pune, India", years=3.6, domain="telecom",
         headline=".NET engineer, billing systems",
         core=["csharp", "sql", "azure"],
         secondary=["rest-api", "ci-cd", "agile"],
         weak=["java", "docker", "kafka"],
         roles=[("Software Engineer", "Amdocs", "Aug 2023", None),
                ("Engineer", "Persistent Systems", "Jul 2022", "Jul 2023")],
         project="Maintained .NET billing services on Azure App Service",
         education="B.E. Computer Science, MIT Pune, 2022"),
    dict(name="Lakshmi Narayanan", city="Chennai, India", years=8.2, domain="banking",
         headline="Principal engineer, payments platform",
         core=["java", "system-design", "kafka", "microservices"],
         secondary=["spring-boot", "postgresql", "kubernetes", "aws", "docker", "observability"],
         weak=["python"],
         roles=[("Principal Engineer", "Standard Chartered", "Jan 2020", None),
                ("Senior Engineer", "Infosys", "Jun 2016", "Dec 2019")],
         project="Designed the payments platform for 12 million daily transactions across three regions",
         education="B.E. Computer Science, College of Engineering Guindy, 2016"),
    dict(name="Kabir Malhotra", city="Bengaluru, India", years=2.3, domain="marketplace",
         headline="Backend engineer, growth",
         core=["java", "spring-boot", "postgresql"],
         secondary=["redis", "docker", "rest-api", "performance-tuning"],
         weak=["kafka", "kubernetes", "microservices"],
         roles=[("Software Engineer", "Meesho", "Sep 2024", None),
                ("Intern", "Meesho", "Jan 2024", "Aug 2024")],
         project="Built growth experiment services in Spring Boot with Redis-backed flags",
         education="B.Tech Computer Science, PES University, 2024"),
    dict(name="Ritika Bose", city="Kolkata, India", years=5.9, domain="insurance",
         headline="Backend engineer, document processing",
         core=["python", "fastapi", "llm", "postgresql"],
         secondary=["rag", "embeddings", "docker", "aws", "postgresql"],
         weak=["langchain", "vector-search"],
         roles=[("Senior Backend Engineer", "Allstate", "Apr 2022", None),
                ("Backend Engineer", "TCS", "Jul 2019", "Mar 2022")],
         project="Built FastAPI services that extract structured fields from claim documents with an LLM",
         education="B.E. Computer Science, Jadavpur University, 2019"),
]

TITLES_BY_LEVEL = ["Software Engineer", "Senior Software Engineer", "Staff Software Engineer"]


JUNIOR_PREFIXES = (
    "Contributed to a project that ",
    "Assisted the team on work that ",
    "As part of the graduate programme, ",
)


def _bullets(slugs: list[str], domain: str, rng: random.Random, limit: int,
             junior: bool = False) -> list[str]:
    bullets: list[str] = []
    seen: set[str] = set()
    for slug in slugs:
        if slug in seen:
            continue
        seen.add(slug)
        options = TEMPLATES.get(slug)
        if not options:
            continue
        template = rng.choice(options)
        sentence = template.format(
            n=rng.choice([2, 3, 4, 6, 8, 12]),
            scale=f"{rng.choice([2, 5, 8, 12, 30])} million",
            domain=domain,
            pct=rng.choice([18, 25, 32, 40, 55]),
            secs=rng.choice([6, 11, 14, 22]),
            ms=rng.choice([420, 650, 800, 1200]),
        )
        if junior:
            sentence = rng.choice(JUNIOR_PREFIXES) + sentence[0].lower() + sentence[1:]
        bullets.append(sentence)
        if len(bullets) >= limit:
            break
    return bullets


def render(spec: dict, index: int) -> str:
    rng = random.Random(f"attest-{spec['name']}")
    first, last = spec["name"].split(" ", 1)
    email = f"{first.lower()}.{last.lower().replace(' ', '')}@example.com"
    phone = f"+91 9{rng.randint(100000000, 899999999)}"
    core = spec["core"]
    secondary = spec["secondary"]
    weak = spec.get("weak", [])
    lines: list[str] = []
    lines.append(spec["name"])
    lines.append(f"{spec['headline']} | {spec['city']}")
    lines.append(f"{email} | {phone}")
    lines.append("")
    lines.append("SUMMARY")
    lines.append(
        f"{spec['years']:g} years building {spec['domain']} systems. "
        f"Most recent work centres on {skill_name(core[0])} and {skill_name(core[1])}."
    )
    lines.append("")
    lines.append("EXPERIENCE")
    shuffled_secondary = list(secondary)
    rng.shuffle(shuffled_secondary)

    def interleave(first, second):
        out = []
        for index in range(max(len(first), len(second))):
            if index < len(first):
                out.append(first[index])
            if index < len(second):
                out.append(second[index])
        return out

    ordered = interleave(core, shuffled_secondary)
    role_slugs = [ordered[0:5], ordered[5:10]]

    for position, (title, company, start, end) in enumerate(spec["roles"]):
        period = f"{start} - {end or 'Present'}"
        lines.append(f"{title}, {company} ({period})")
        junior = spec["years"] < 2.5
        for bullet in _bullets(role_slugs[min(position, 1)], spec["domain"], rng, 5, junior):
            lines.append(f"- {bullet}.")
    lines.append("")
    lines.append("PROJECTS")
    lines.append(f"- {spec['project']}.")
    lines.append("")
    lines.append("EDUCATION")
    lines.append(spec["education"])
    lines.append("")
    lines.append("SKILLS")
    lines.append(", ".join(skill_name(slug) for slug in core + secondary + weak))
    return "\n".join(lines) + "\n"


def all_candidates() -> list[dict]:
    out = []
    for index, spec in enumerate(POOL):
        out.append({
            "spec": spec,
            "text": render(spec, index),
            "filename": f"{spec['name'].lower().replace(' ', '_')}_resume.txt",
        })
    return out
