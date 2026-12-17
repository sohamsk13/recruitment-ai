"""Skill registry: the vocabulary both the JD analyser and the resume
extractor speak. Aliases are matched on word boundaries; the transferable
map lets a candidate get partial credit for an adjacent skill, but always
labelled as transferable rather than claimed as the real thing."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Skill:
    slug: str
    name: str
    category: str
    aliases: tuple[str, ...] = field(default_factory=tuple)


def _s(slug: str, name: str, category: str, *aliases: str) -> Skill:
    return Skill(slug, name, category, (name, *aliases) if aliases else (name,))


SKILLS: dict[str, Skill] = {
    "java": _s("java", "Java", "language", "core java", "jdk", "j2ee"),
    "python": _s("python", "Python", "language", "python3"),
    "javascript": _s("javascript", "JavaScript", "language", "js", "es6"),
    "typescript": _s("typescript", "TypeScript", "language", "ts"),
    "sql": _s("sql", "SQL", "language", "ansi sql"),
    "go": _s("go", "Go", "language", "golang"),
    "cpp": _s("cpp", "C++", "language", "cpp"),
    "csharp": _s("csharp", "C#", "language", ".net core", "dotnet"),
    "kotlin": _s("kotlin", "Kotlin", "language"),
    "scala": _s("scala", "Scala", "language"),
    "rust": _s("rust", "Rust", "language"),
    "bash": _s("bash", "Bash", "language", "shell scripting"),
    "spring-boot": _s("spring-boot", "Spring Boot", "framework", "springboot", "spring framework", "spring mvc", "spring"),
    "hibernate-jpa": _s("hibernate-jpa", "Hibernate/JPA", "framework", "hibernate", "jpa"),
    "fastapi": _s("fastapi", "FastAPI", "framework"),
    "django": _s("django", "Django", "framework"),
    "flask": _s("flask", "Flask", "framework"),
    "nodejs": _s("nodejs", "Node.js", "framework", "node", "nodejs"),
    "express": _s("express", "Express", "framework", "express.js"),
    "nestjs": _s("nestjs", "NestJS", "framework", "nest.js"),
    "react": _s("react", "React", "framework", "react.js", "reactjs"),
    "nextjs": _s("nextjs", "Next.js", "framework", "nextjs"),
    "angular": _s("angular", "Angular", "framework", "angularjs"),
    "vue": _s("vue", "Vue", "framework", "vue.js", "vuejs"),
    "langchain": _s("langchain", "LangChain", "ai"),
    "langgraph": _s("langgraph", "LangGraph", "ai"),
    "llamaindex": _s("llamaindex", "LlamaIndex", "ai"),
    "celery": _s("celery", "Celery", "framework"),
    "postgresql": _s("postgresql", "PostgreSQL", "data", "postgres", "psql"),
    "mysql": _s("mysql", "MySQL", "data", "mariadb"),
    "mongodb": _s("mongodb", "MongoDB", "data", "mongo"),
    "redis": _s("redis", "Redis", "data"),
    "kafka": _s("kafka", "Kafka", "data", "apache kafka"),
    "rabbitmq": _s("rabbitmq", "RabbitMQ", "data", "amqp"),
    "elasticsearch": _s("elasticsearch", "Elasticsearch", "data", "opensearch", "elastic search"),
    "spark": _s("spark", "Apache Spark", "data", "pyspark"),
    "airflow": _s("airflow", "Airflow", "data", "apache airflow"),
    "dynamodb": _s("dynamodb", "DynamoDB", "data"),
    "cassandra": _s("cassandra", "Cassandra", "data"),
    "snowflake": _s("snowflake", "Snowflake", "data"),
    "dbt": _s("dbt", "dbt", "data"),
    "aws": _s("aws", "AWS", "cloud", "amazon web services", "ec2", "s3", "lambda"),
    "gcp": _s("gcp", "GCP", "cloud", "google cloud", "bigquery"),
    "azure": _s("azure", "Azure", "cloud", "microsoft azure"),
    "docker": _s("docker", "Docker", "cloud", "containerisation", "containerization"),
    "kubernetes": _s("kubernetes", "Kubernetes", "cloud", "k8s", "eks", "gke"),
    "terraform": _s("terraform", "Terraform", "cloud", "infrastructure as code", "iac"),
    "github-actions": _s("github-actions", "GitHub Actions", "cloud", "github actions"),
    "jenkins": _s("jenkins", "Jenkins", "cloud"),
    "linux": _s("linux", "Linux", "cloud", "unix"),
    "nginx": _s("nginx", "Nginx", "cloud"),
    "llm": _s("llm", "LLM", "ai", "large language model", "llms", "gpt-4", "openai api"),
    "rag": _s("rag", "RAG", "ai", "retrieval augmented generation", "retrieval-augmented"),
    "embeddings": _s("embeddings", "Embeddings", "ai", "vector embeddings", "sentence transformers"),
    "vector-search": _s("vector-search", "Vector search", "ai", "pgvector", "faiss", "vector database", "qdrant", "pinecone"),
    "agentic-ai": _s("agentic-ai", "Agentic AI", "ai", "ai agents", "agent orchestration", "multi-agent", "tool calling"),
    "prompt-engineering": _s("prompt-engineering", "Prompt engineering", "ai", "prompt design"),
    "fine-tuning": _s("fine-tuning", "Fine-tuning", "ai", "finetuning", "lora"),
    "pytorch": _s("pytorch", "PyTorch", "ai", "torch"),
    "tensorflow": _s("tensorflow", "TensorFlow", "ai", "keras"),
    "scikit-learn": _s("scikit-learn", "scikit-learn", "ai", "sklearn"),
    "pandas": _s("pandas", "pandas", "ai"),
    "numpy": _s("numpy", "NumPy", "ai"),
    "mlops": _s("mlops", "MLOps", "ai", "model serving", "mlflow"),
    "microservices": _s("microservices", "Microservices", "systems", "micro-services", "service oriented"),
    "rest-api": _s("rest-api", "REST APIs", "systems", "restful", "rest api"),
    "graphql": _s("graphql", "GraphQL", "systems"),
    "grpc": _s("grpc", "gRPC", "systems"),
    "system-design": _s("system-design", "System design", "systems", "distributed systems", "scalability", "high availability"),
    "event-driven": _s("event-driven", "Event-driven architecture", "systems", "pub/sub", "pub-sub", "event streaming"),
    "observability": _s("observability", "Observability", "practice", "prometheus", "grafana", "opentelemetry", "monitoring"),
    "ci-cd": _s("ci-cd", "CI/CD", "practice", "continuous integration", "continuous delivery", "cicd"),
    "tdd": _s("tdd", "Test-driven development", "practice", "unit testing", "junit", "pytest", "test coverage"),
    "oauth": _s("oauth", "OAuth", "practice", "jwt", "sso", "authentication"),
    "agile": _s("agile", "Agile", "practice", "scrum", "kanban"),
    "code-review": _s("code-review", "Code review", "practice", "code reviews", "peer review"),
    "performance-tuning": _s("performance-tuning", "Performance tuning", "practice", "low latency", "throughput", "profiling", "query optimisation", "query optimization"),
    "data-structures": _s("data-structures", "Data structures", "practice", "algorithms", "dsa"),
    "security": _s("security", "Application security", "practice", "owasp", "secure coding", "encryption"),
    "mentoring": _s("mentoring", "Mentoring", "practice", "mentored", "mentorship", "coaching"),
}

ALIAS_TO_SLUG: dict[str, str] = {}
for _skill in SKILLS.values():
    for _alias in _skill.aliases:
        ALIAS_TO_SLUG.setdefault(_alias.lower(), _skill.slug)

# When a competency has no direct evidence, an adjacent skill can carry
# partial, clearly labelled credit. (slug -> [(adjacent_slug, factor)])
TRANSFERABLE: dict[str, list[tuple[str, float]]] = {
    "kafka": [("rabbitmq", 0.6), ("event-driven", 0.5)],
    "rabbitmq": [("kafka", 0.6), ("event-driven", 0.5)],
    "spring-boot": [("java", 0.45), ("hibernate-jpa", 0.5)],
    "hibernate-jpa": [("spring-boot", 0.5), ("sql", 0.4)],
    "postgresql": [("mysql", 0.6), ("sql", 0.45)],
    "mysql": [("postgresql", 0.6), ("sql", 0.45)],
    "kubernetes": [("docker", 0.6), ("terraform", 0.35)],
    "terraform": [("kubernetes", 0.35), ("aws", 0.4)],
    "aws": [("gcp", 0.55), ("azure", 0.55)],
    "gcp": [("aws", 0.55), ("azure", 0.5)],
    "azure": [("aws", 0.55), ("gcp", 0.5)],
    "fastapi": [("flask", 0.55), ("django", 0.5), ("python", 0.4)],
    "flask": [("fastapi", 0.55), ("django", 0.5)],
    "django": [("fastapi", 0.5), ("flask", 0.5)],
    "react": [("vue", 0.55), ("angular", 0.5), ("javascript", 0.4)],
    "vue": [("react", 0.55), ("angular", 0.5)],
    "angular": [("react", 0.5), ("vue", 0.5)],
    "typescript": [("javascript", 0.6)],
    "javascript": [("typescript", 0.55)],
    "langgraph": [("langchain", 0.65), ("agentic-ai", 0.5)],
    "langchain": [("langgraph", 0.6), ("agentic-ai", 0.5), ("llm", 0.45)],
    "rag": [("embeddings", 0.6), ("vector-search", 0.6), ("llm", 0.45)],
    "embeddings": [("rag", 0.6), ("vector-search", 0.55)],
    "vector-search": [("embeddings", 0.6), ("rag", 0.5)],
    "agentic-ai": [("llm", 0.5), ("langchain", 0.5), ("langgraph", 0.5)],
    "llm": [("rag", 0.4), ("agentic-ai", 0.4)],
    "go": [("cpp", 0.3), ("java", 0.3)],
    "elasticsearch": [("postgresql", 0.3), ("vector-search", 0.3)],
    "system-design": [("microservices", 0.5), ("event-driven", 0.4)],
    "microservices": [("rest-api", 0.5), ("event-driven", 0.45), ("docker", 0.35)],
    "observability": [("performance-tuning", 0.4), ("ci-cd", 0.3)],
    "tdd": [("code-review", 0.35)],
    "kotlin": [("java", 0.5)],
    "scala": [("java", 0.4)],
    "csharp": [("java", 0.4)],
}

# Cue words that change how strongly a sentence asserts a skill.
STRONG_CUES = (
    "led", "designed", "architected", "built", "owned", "shipped", "scaled",
    "migrated", "implemented", "developed", "maintained", "production",
    "deployed", "optimised", "optimized", "mentored", "reduced",
)
WEAK_CUES = (
    "familiar with", "exposure to", "coursework", "learning", "beginner",
    "basic knowledge", "currently exploring", "interested in", "aware of",
    "contributed to a project", "assisted the team", "graduate programme",
    "intern", "paired with",
)


def skill_name(slug: str) -> str:
    skill = SKILLS.get(slug)
    return skill.name if skill else slug.replace("-", " ").title()


def category_of(slug: str) -> str:
    skill = SKILLS.get(slug)
    return skill.category if skill else "other"


def aliases_for(slug: str) -> tuple[str, ...]:
    skill = SKILLS.get(slug)
    return skill.aliases if skill else (slug,)
