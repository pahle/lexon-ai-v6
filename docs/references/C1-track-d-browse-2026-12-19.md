# C1 Track D scripted browse evidence

Date: 2026-12-19

Automated equivalent of the brief's scripted browse. The owned e2e stack exercised the chat thread, matters, Library/document upload and viewer, and tabular-review browser journeys. Raw API stream snapshot before teardown: `docs/references/C1-track-d-api-log-2026-12-19.jsonl`. The owned stack was removed by the repo e2e runner after the run.

## Result

- Playwright result: 3 passed, 2 failed only on pre-existing visual-screenshot pixel baselines after the matters and tabular-review pages had rendered; the functional chat, document upload/viewer, and Library journeys passed.
- API log bytes inspected: 64750
- `ERR_HTTP_HEADERS_SENT` occurrences: 0
- Error-status completion entries with method and route template: 1
- `http_request_failed` entries with method and route template: 1

## Sanitized 4xx/5xx samples

Only whitelisted operational fields are copied here. Query strings, concrete ids, filenames, prompts, and document content are intentionally absent.

```json
{"level":40,"time":1797659424127,"runtime":"api","event":"http_request_failed","msg":"Runtime event","requestId":"529938f2-e264-4355-b1ef-5cf506d69609","method":"DELETE","routeTemplate":"/api/library/:scope/:kind/folders/:folderId","code":"CONFLICT"}
{"level":30,"time":1797659424129,"runtime":"api","msg":"Runtime event","requestId":"529938f2-e264-4355-b1ef-5cf506d69609","method":"DELETE","routeTemplate":"/api/library/:scope/:kind/folders/:folderId","statusCode":409,"responseTime":15}
```
