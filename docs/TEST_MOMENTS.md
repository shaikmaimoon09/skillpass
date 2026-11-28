# PDF “Moments that must work” — test checklist

| # | Moment | Status | How to test |
|---|---|---|---|
| 1 | Bad spreadsheet rows → full errors, nothing saved | Ready (manual + unit) | Upload `fixtures/bad-batch.xlsx`, click Validate / Create |
| 2 | Rule version change; old batches keep old rule | Partial | Publish new rule as state, create new batch, compare pinned versions |
| 3 | Concurrent district approvals → one transition | Automated | `pnpm --filter @skillpass/platform test` |
| 4 | 75 candidates + flaky WhatsApp/SMS | Partial | Needs large fixture + simulator modes |
| 5 | Certificate worker crash recovery | Partial | Kill/restart platform mid-issuance |
| 6 | Approval down; verification still works | Ready (manual) | Stop batch service / kill process; hit Verify |
| 7 | Cancel + partner webhook notify | Partial | Cancel on State page; re-verify; check webhook log |
| 8 | Name correction → REPLACED + new VALID | Partial | Correction API / seed flow |
| 9 | Delegation / SLA escalation | Partial | Create delegation + advance clock / wait due |
| 10 | Bulk 1000 + rate limit | Partial | Partner page / script with 1000 refs |
| 11 | Rebuild verification from event log | Partial | Truncate projection, replay `event_log` |

## Already proven in your manual walkthrough
- Happy path approval → issue → public VALID → partner VALID
