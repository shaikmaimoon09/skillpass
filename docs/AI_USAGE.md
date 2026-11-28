# AI usage

AI assistants helped scaffold the monorepo layout, boilerplate Express/Vite wiring, SQL migration drafts, and documentation outlines from `SKILLPASS_IMPLEMENTATION_PLAN.md` and the programme brief PDF.

Human/reviewer responsibilities applied (and still required before submission):

- Verify service boundaries and outbox/inbox semantics against the brief
- Run migrations, seed, unit/integration tests
- Manually walk centre → dual district → state → verify
- Confirm no PII in public verify responses
- Expand fault-injection coverage for remaining moments (provider crash, projection rebuild)
