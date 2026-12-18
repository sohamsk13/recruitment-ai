# .env holds DATABASE_URL for every non-docker target. make tolerates its absence.
ifneq (,$(wildcard .env))
include .env
export
endif

.PHONY: up down seed migrate test test-agents test-api eval dev install seed-local seed-check

up:            ## bring the whole stack up in docker
	docker compose up --build -d

down:
	docker compose down

seed:          ## seed demo data (idempotent) inside the agents container
	docker compose run --rm agents python -m seed.seed --reset

migrate:       ## apply db/migrations to $DATABASE_URL
	for file in db/migrations/*.sql; do psql "$$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$$file"; done

seed-local:    ## seed demo data (idempotent) without docker
	PYTHONPATH=services/agents:. python3 -m seed.seed --reset

seed-check:    ## assert the demo data still matches its expected counts
	PYTHONPATH=services/agents:. python3 -m seed.seed --check

install:       ## install both runtimes' dependencies
	pip install -r services/agents/requirements.txt
	cd apps/api && npm install
	cd apps/web && npm install

test: test-agents test-api

# Coverage is reported, not chased: the numbers in the README come from these
# two commands, run against a real Postgres.
test-agents:
	PYTHONPATH=services/agents:. python3 -m pytest services/agents/tests -q \
		--cov=services/agents/app --cov-report=term

test-api:
	cd apps/api && npx vitest run --coverage

screenshots:    ## phone (390x844, 360x800) and desktop shots of the cockpit
	/tmp/pwvenv/bin/python scripts/screenshots.py $(JOB) $(CAND)

eval:          ## precision@5 against the hand-labelled golden sets
	PYTHONPATH=services/agents:. python3 scripts/eval.py

dev:           ## run the three services locally without docker
	./scripts/dev.sh
