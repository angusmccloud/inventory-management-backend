# Backend

AWS SAM + Lambda + DynamoDB (single table), TypeScript strict. Specs and the constitution live in `../inventory-management-context`.

- `npm test`, `npx tsc --noEmit`, `npm run lint`; `./start-local.sh` runs DynamoDB Local and SAM Local.
- All AWS configuration goes in `template.yaml`.
- Handlers return through `src/lib/response.ts`, never hand-built responses.
- A new Lambda needs the `src/lib/warmup.ts` guard and an entry in `src/handlers/warmup/orchestrator.ts`; `tests/unit/warmupDrift.test.ts` checks this.
- Build DynamoDB keys and queries with `KeyBuilder` and `QueryPatterns` from `src/types/entities.ts`, never by hand.
- Log through `src/lib/logger.ts`, not `console.log`.
